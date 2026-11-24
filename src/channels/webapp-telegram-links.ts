/**
 * UUID -> Telegram id resolution for the webapp bridge.
 *
 * Admin and member rows may be keyed by a MonDAI profile UUID (`auth_id`), but
 * the host addresses a cold DM by finding the approver's most recent session
 * thread, and those threads are keyed by Telegram id (`telegram_<id>`), never
 * by UUID. The API's POST /agent/onboarding/telegram-links maps Telegram ids to
 * profile UUIDs, so we ask it about every Telegram thread we have seen and pick
 * the one whose auth_id matches.
 *
 * Positive results are cached for 10 minutes, misses (including API failures)
 * for 1 minute, so a flapping API cannot turn approvals into a request storm.
 */
export const TELEGRAM_THREAD_RE = /^telegram[_:](\d+)$/;

const HIT_TTL_MS = 10 * 60 * 1000;
const MISS_TTL_MS = 60 * 1000;

export interface TelegramLink {
  telegram_id: string;
  auth_id: string;
}

export interface TelegramLinkDeps {
  /** Webapp thread ids, most recently active first. */
  listThreadIds(): string[];
  /** Ask the API which of these Telegram ids are linked. Must reject on failure. */
  fetchLinks(telegramIds: string[]): Promise<TelegramLink[]>;
  now?: () => number;
}

export function telegramIdFromThread(threadId: string): string | null {
  return TELEGRAM_THREAD_RE.exec(threadId)?.[1] ?? null;
}

export function createTelegramLinkResolver(deps: TelegramLinkDeps): (uuid: string) => Promise<string | null> {
  const now = deps.now ?? Date.now;
  const cache = new Map<string, { telegramId: string | null; at: number }>();

  return async function telegramIdForUuid(uuid: string): Promise<string | null> {
    const key = uuid.toLowerCase();
    const hit = cache.get(key);
    if (hit && now() - hit.at < (hit.telegramId ? HIT_TTL_MS : MISS_TTL_MS)) return hit.telegramId;

    const ids: string[] = [];
    for (const threadId of deps.listThreadIds()) {
      const id = telegramIdFromThread(threadId);
      if (id && !ids.includes(id)) ids.push(id);
    }

    let found: string | null = null;
    if (ids.length > 0) {
      try {
        const links = await deps.fetchLinks(ids);
        // Most recently active Telegram thread wins if one UUID is linked to several ids.
        const rank = (l: TelegramLink) => ids.indexOf(String(l.telegram_id));
        const seen = new Set<string>();
        for (const link of [...links].sort((x, y) => rank(x) - rank(y))) {
          const k = String(link.auth_id).toLowerCase();
          if (seen.has(k)) continue;
          seen.add(k);
          cache.set(k, { telegramId: String(link.telegram_id), at: now() });
        }
        found = cache.get(key)?.telegramId ?? null;
      } catch {
        found = null;
      }
    }
    if (!found) cache.set(key, { telegramId: null, at: now() });
    return found;
  };
}
