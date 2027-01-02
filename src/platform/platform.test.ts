import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { decodeBlockCallback, encodeBlockCallback, resolveBlockPath } from './blockPath';
import { sendCatalogBlocks } from './blockSender';
import { catalogMaxDay, catalogMotivation, planCatalogLesson, type CatalogBlock, type CatalogIntensive } from './catalogTypes';
import { validateCommand } from './commandRules';
import { readPlatformConfig } from './config';
import { catalogToScheduleConfig } from './scheduleConfig';
import { signDeliveryRequest } from './signature';
import { zonedTimeToUtc } from './zonedTime';
import type { TelegramSender } from '../delivery/paidContent';
import type { SafeSendDeps } from '../delivery/safeSend';

describe('signature matches the platform', () => {
  it('same hex as src/domain/delivery/signature.ts on the platform for the same input', () => {
    assert.equal(
      signDeliveryRequest({
        secret: 'x'.repeat(40),
        ts: 1_800_000_000,
        nonce: '0123456789abcdef0123456789abcdef',
        method: 'POST',
        path: '/api/internal/delivery/telegram/events',
        body: '{"events":[]}',
      }),
      '6e616fc5924834bc40f79be890f493a2768ebd4388b3344bf6df693dce838e85'
    );
  });
});

describe('readPlatformConfig', () => {
  const secret = 's'.repeat(32);
  it('is off without URL or a long enough secret; catalog only with an explicit true', () => {
    assert.equal(readPlatformConfig({}).apiUrl, null);
    assert.equal(readPlatformConfig({ PLATFORM_API_URL: 'https://p.test', DELIVERY_API_SECRET: 'short' }).apiUrl, null);
    const on = readPlatformConfig({ PLATFORM_API_URL: 'https://p.test/', DELIVERY_API_SECRET: secret });
    assert.equal(on.apiUrl, 'https://p.test');
    assert.equal(on.catalogEnabled, false);
    assert.equal(readPlatformConfig({ PLATFORM_API_URL: 'https://p.test', DELIVERY_API_SECRET: secret, PLATFORM_CATALOG: 'true' }).catalogEnabled, true);
  });
});

const blocks: CatalogBlock[] = [
  { type: 'media', mediaFileId: 'mf-1', telegramFileId: 'F1', caption: 'День 4' },
  {
    type: 'choice',
    prompt: 'Рівень?',
    options: [
      { label: 'Легший', blocks: [{ type: 'media', mediaFileId: 'mf-13', telegramFileId: 'F13' }] },
      { label: 'Складніший', blocks: [{ type: 'media', mediaFileId: 'mf-14', telegramFileId: 'F14' }] },
    ],
  },
  {
    type: 'text',
    text: 'Відгук',
    buttons: [
      { label: 'Форма', action: { type: 'url', url: 'https://forms.test/x' } },
      { label: 'Бонус', action: { type: 'blocks', blocks: [{ type: 'media', mediaFileId: 'mf-26', telegramFileId: 'F26' }] } },
    ],
  },
];

describe('block buttons', () => {
  it('encode → decode → resolve the nested blocks', () => {
    const data = encodeBlockCallback('il-healthy-joints-d4-p0', ['c1.1'])!;
    assert.equal(data, 'ib:il-healthy-joints-d4-p0:c1.1');
    const decoded = decodeBlockCallback(data)!;
    assert.deepEqual(resolveBlockPath(blocks, decoded.path), [{ type: 'media', mediaFileId: 'mf-14', telegramFileId: 'F14' }]);
    assert.deepEqual(resolveBlockPath(blocks, ['b2.1'])?.[0], { type: 'media', mediaFileId: 'mf-26', telegramFileId: 'F26' });
  });

  it('rejects stale or foreign paths and long ids', () => {
    assert.equal(resolveBlockPath(blocks, ['b2.0']), null); // url button, not blocks
    assert.equal(resolveBlockPath(blocks, ['c0.0']), null); // block 0 is media
    assert.equal(decodeBlockCallback('restart_1_x'), null);
    assert.equal(decodeBlockCallback('ib:lesson:zz'), null);
    assert.equal(encodeBlockCallback('x'.repeat(80), ['c0.0']), null);
  });
});

describe('sendCatalogBlocks', () => {
  const deps: SafeSendDeps = { sleep: async () => undefined, markBlocked: async () => undefined, maxRetries: 0, maxWaitMs: 0 };

  it('sends media, a choice and a text with buttons, all protected; the late label goes on the first message', async () => {
    const calls: { method: string; payload: unknown; extra: Record<string, unknown> }[] = [];
    const telegram = {
      sendVideo: async (_c: unknown, payload: unknown, extra: Record<string, unknown>) => {
        calls.push({ method: 'video', payload, extra });
        return {};
      },
      sendMessage: async (_c: unknown, payload: unknown, extra: Record<string, unknown>) => {
        calls.push({ method: 'message', payload, extra });
        return {};
      },
    } as unknown as TelegramSender;

    const outcome = await sendCatalogBlocks(telegram, 7, 'il-x', blocks, { late: true }, deps);

    assert.deepEqual(outcome, { ok: true });
    assert.deepEqual(calls.map((c) => c.method), ['video', 'message', 'message']);
    assert.ok(calls.every((c) => c.extra.protect_content === true));
    assert.match(String(calls[0]!.extra.caption), /^⏪ Вчорашній урок\n\nДень 4$/);
    assert.equal(calls[1]!.payload, 'Рівень?');
    assert.deepEqual(calls[1]!.extra.reply_markup, {
      inline_keyboard: [[{ text: 'Легший', callback_data: 'ib:il-x:c1.0' }, { text: 'Складніший', callback_data: 'ib:il-x:c1.1' }]],
    });
    assert.deepEqual(calls[2]!.extra.reply_markup, {
      inline_keyboard: [[{ text: 'Форма', url: 'https://forms.test/x' }], [{ text: 'Бонус', callback_data: 'ib:il-x:b2.1' }]],
    });
  });

  it('skips media without a Telegram file id', async () => {
    let sent = 0;
    const telegram = { sendVideo: async () => { sent += 1; return {}; }, sendMessage: async () => { sent += 1; return {}; } } as unknown as TelegramSender;
    const outcome = await sendCatalogBlocks(telegram, 7, 'il-x', [{ type: 'media', mediaFileId: 'mf', telegramFileId: null }], {}, deps);
    assert.equal(sent, 0);
    assert.deepEqual(outcome, { ok: false, reason: 'failed', unsent: 'empty' });
  });
});

const intensive: CatalogIntensive = {
  slug: 'healthy-joints',
  title: 'Суглобова гімнастика',
  durationDays: 2,
  lessonTime: '19:00',
  welcomeTime: '09:00',
  motivationTime: '10:00',
  timezone: 'Europe/Kyiv',
  welcomeText: 'Привіт',
  contentVersion: 1,
  pageUrl: 'https://p.test/intensives/healthy-joints',
  lessons: [
    { id: 'l1', day: 1, position: 0, title: 'Д1', blocks, motivation: 'М1', autoSend: false },
    { id: 'l2', day: 2, position: 0, title: 'Д2', blocks, motivation: null, autoSend: true },
    { id: 'l3', day: 3, position: 0, title: 'Відгук', blocks, motivation: null, autoSend: true },
  ],
};

describe('catalog lesson rules', () => {
  it('day 1 by button after purchase, at the lesson time for a queued start', () => {
    assert.equal(planCatalogLesson(intensive, 1, false), 'skip');
    assert.equal(planCatalogLesson(intensive, 1, true), 'send');
    assert.equal(planCatalogLesson(intensive, 2, false), 'send');
    assert.equal(planCatalogLesson(intensive, 9, false), 'skip');
  });

  it('max day includes the review day; motivation per day', () => {
    assert.equal(catalogMaxDay(intensive), 3);
    assert.equal(catalogMotivation(intensive, 1), 'М1');
    assert.equal(catalogMotivation(intensive, 2), null);
  });

  it('schedule view keeps times and the day range for the ledger', () => {
    const config = catalogToScheduleConfig(intensive);
    assert.equal(config.dailyTime, '19:00');
    assert.equal(config.motivation?.time, '10:00');
    assert.deepEqual(config.days.map((d) => d.day), [1, 2, 3]);
  });
});

describe('zonedTimeToUtc (Europe/Kyiv)', () => {
  it('09:00 in winter is 07:00 UTC, in summer 06:00 UTC', () => {
    assert.equal(zonedTimeToUtc('2026-12-01', '09:00', 'Europe/Kyiv').toISOString(), '2026-12-01T07:00:00.000Z');
    assert.equal(zonedTimeToUtc('2026-07-01', '09:00', 'Europe/Kyiv').toISOString(), '2026-07-01T06:00:00.000Z');
  });
});

describe('validateCommand', () => {
  const enroll = { id: 'dc-1', kind: 'enroll', enrollmentId: 'ie-1', recipientRef: '123', payload: { intensiveSlug: 'healthy-joints', startsOn: null, notice: 'welcome' } };
  it('accepts well-formed commands and names what is wrong otherwise', () => {
    assert.deepEqual(validateCommand(enroll), { ok: true });
    assert.deepEqual(validateCommand({ ...enroll, recipientRef: null }), { ok: false, reason: 'no_recipient' });
    assert.deepEqual(validateCommand({ ...enroll, payload: { ...enroll.payload, notice: 'x' } }), { ok: false, reason: 'bad_notice' });
    assert.deepEqual(validateCommand({ ...enroll, payload: { ...enroll.payload, startsOn: '28.11' } }), { ok: false, reason: 'bad_starts_on' });
    assert.deepEqual(validateCommand({ ...enroll, kind: 'revoke', recipientRef: null }), { ok: true });
    assert.deepEqual(validateCommand({ ...enroll, kind: 'explode' }), { ok: false, reason: 'unknown_kind' });
  });
});
