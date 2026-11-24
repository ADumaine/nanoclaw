import { describe, expect, it, vi } from 'vitest';

import { createTelegramLinkResolver, telegramIdFromThread } from './webapp-telegram-links.js';

const UUID = '6e673443-f55b-4a80-8fef-741f42680b9e';

describe('telegramIdFromThread', () => {
  it('extracts ids from telegram_<id> and telegram:<id> threads only', () => {
    expect(telegramIdFromThread('telegram_5945384141')).toBe('5945384141');
    expect(telegramIdFromThread('telegram:5945384141')).toBe('5945384141');
    expect(telegramIdFromThread('telegram_-100123_topic5')).toBeNull();
    expect(telegramIdFromThread('admin-recurring-task-recovery')).toBeNull();
  });
});

describe('createTelegramLinkResolver', () => {
  it('maps a UUID to the Telegram id the API links it to, asking only about telegram threads', async () => {
    const fetchLinks = vi.fn(async () => [{ telegram_id: '5945384141', auth_id: UUID.toUpperCase() }]);
    const resolve = createTelegramLinkResolver({
      listThreadIds: () => [
        'telegram_492261167',
        'admin-recurring-task-recovery',
        'telegram_5945384141',
        'telegram_492261167',
      ],
      fetchLinks,
    });
    expect(await resolve(UUID)).toBe('5945384141');
    expect(fetchLinks).toHaveBeenCalledWith(['492261167', '5945384141']);
  });

  it('prefers the most recently active Telegram id when one UUID has several', async () => {
    const resolve = createTelegramLinkResolver({
      listThreadIds: () => ['telegram_2', 'telegram_1'],
      fetchLinks: async () => [
        { telegram_id: '1', auth_id: UUID },
        { telegram_id: '2', auth_id: UUID },
      ],
    });
    expect(await resolve(UUID)).toBe('2');
  });

  it('returns null without calling the API when there are no telegram threads', async () => {
    const fetchLinks = vi.fn(async () => []);
    const resolve = createTelegramLinkResolver({ listThreadIds: () => ['x'], fetchLinks });
    expect(await resolve(UUID)).toBeNull();
    expect(fetchLinks).not.toHaveBeenCalled();
  });

  it('returns null when the API fails, and retries after the miss TTL', async () => {
    let t = 0;
    const fetchLinks = vi
      .fn<() => Promise<{ telegram_id: string; auth_id: string }[]>>()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue([{ telegram_id: '7', auth_id: UUID }]);
    const resolve = createTelegramLinkResolver({ listThreadIds: () => ['telegram_7'], fetchLinks, now: () => t });
    expect(await resolve(UUID)).toBeNull();
    t = 30_000;
    expect(await resolve(UUID)).toBeNull(); // still cached miss
    expect(fetchLinks).toHaveBeenCalledTimes(1);
    t = 61_000;
    expect(await resolve(UUID)).toBe('7');
  });

  it('caches hits', async () => {
    let t = 0;
    const fetchLinks = vi.fn(async () => [{ telegram_id: '7', auth_id: UUID }]);
    const resolve = createTelegramLinkResolver({ listThreadIds: () => ['telegram_7'], fetchLinks, now: () => t });
    await resolve(UUID);
    t = 5 * 60_000;
    expect(await resolve(UUID)).toBe('7');
    expect(fetchLinks).toHaveBeenCalledTimes(1);
  });
});
