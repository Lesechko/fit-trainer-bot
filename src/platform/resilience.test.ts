/** One bad event or lesson part does not stop or repeat the rest. Real queries on pglite; Telegram and the platform are fakes. */
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { TelegramError, type Context, type Telegraf } from 'telegraf';

import type { CatalogBlock, CatalogIntensive } from './catalogTypes';

// Read at import by the modules below.
Object.assign(process.env, {
  DATABASE_URL: 'postgresql://unused.invalid/none',
  BOT_TOKEN: 'test',
  ADMIN_ID: '900',
  PLATFORM_API_URL: 'https://platform.test',
  DELIVERY_API_SECRET: 's'.repeat(40),
});

const HER = 700100200300;
const refused = (description = "Bad Request: can't parse entities") =>
  new TelegramError({ error_code: 400, description }, { method: 'sendMessage', payload: {} });

let query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
let calls: { to: number; what: string }[] = [];
let failures: Record<string, unknown[]> = {};
let platformAnswer: (events: { id: string }[]) => { status: number; body: unknown };
let batches: { id: string; type: string }[][] = [];
const realFetch = globalThis.fetch;

/** Fails with the errors listed for this text or file, then succeeds. */
const send = async (to: number, what: string) => {
  calls.push({ to, what });
  const error = failures[what]?.shift();
  if (error) throw error;
  return {};
};
const bot = { telegram: { sendVideo: send, sendMessage: send } } as unknown as Telegraf<Context>;
const received = () => calls.filter((c) => c.to === HER).map((c) => c.what);
const notices = () => calls.filter((c) => c.to === 900).map((c) => c.what);
const rows = async (sql: string) => (await query(sql, [])).rows;

before(async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = new PGlite();
  const { db, initializeSchema } = await import('../db');
  const { runMigrations } = await import('../db/migrations');
  query = async (sql, params) => {
    const result = params ? await pg.query(sql, params) : (await pg.exec(sql)).slice(-1)[0];
    const found = (result?.rows ?? []) as Record<string, unknown>[];
    return { rows: found, rowCount: found.length || (result?.affectedRows ?? 0) };
  };
  Object.assign(db, { query });
  await initializeSchema();
  await runMigrations();
  await runMigrations(); // every start runs them again
  globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
    const { events } = JSON.parse(init.body) as { events: { id: string; type: string }[] };
    batches.push(events);
    const { status, body } = platformAnswer(events);
    return Response.json(body, { status });
  }) as unknown as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});

beforeEach(async () => {
  calls = [];
  failures = {};
  batches = [];
  await query('TRUNCATE users, courses, user_courses, daily_deliveries, platform_events_outbox, delivery_problems RESTART IDENTITY CASCADE');
  await query("INSERT INTO courses (id, slug, title) VALUES (1, 'glutes', 'Сідниці')");
  await query(`INSERT INTO users (id, telegram_id) VALUES (1, ${HER})`);
  await query("INSERT INTO user_courses (id, user_id, course_id, start_date, enrollment_id) VALUES (1, 1, 1, '2027-01-01', 'ie-1')");
});

describe('events queue', () => {
  const flush = async () => (await import('./outbox')).flushPlatformEvents();
  const notify = async () => (await import('./problems')).notifyProblems(bot);
  const waiting = () => rows('SELECT type FROM platform_events_outbox WHERE sent_at IS NULL AND parked_at IS NULL ORDER BY created_at');

  async function enqueue() {
    const { enqueuePlatformEvent } = await import('./outbox');
    await enqueuePlatformEvent('started', { enrollmentId: 'ie-1' });
    await enqueuePlatformEvent('blocked', { telegramId: HER });
    await enqueuePlatformEvent('lesson_delivered', { enrollmentId: 'ie-1', day: 1 });
  }
  const rejectBlocked = (events: { id: string; type?: string }[]) => {
    const bad = events.filter((e) => e.type === 'blocked').map((e) => ({ id: e.id, reason: 'unknown_type' }));
    return { status: 200, body: { accepted: events.length - bad.length, duplicates: 0, rejected: bad } };
  };

  it('accepted events leave at once; the rejected one is parked after 5 tries and told once', async () => {
    await enqueue();
    platformAnswer = rejectBlocked;
    await flush();
    assert.deepEqual(await waiting(), [{ type: 'blocked' }]);
    await notify();
    assert.deepEqual(notices(), []);
    for (let i = 0; i < 6; i += 1) {
      await flush();
      await notify();
    }
    assert.deepEqual(batches.map((b) => b.length), [3, 1, 1, 1, 1]);
    assert.equal(notices().length, 1);
    assert.match(notices()[0]!, /«blocked» сайт не прийняв 5 разів \(unknown_type\)/);
    assert.ok(!notices()[0]!.includes(String(HER)));
    const [parked] = await rows("SELECT payload->>'telegramId' AS id, last_error FROM platform_events_outbox WHERE parked_at IS NOT NULL");
    assert.deepEqual(parked, { id: String(HER), last_error: 'unknown_type' });
  });

  it('an old platform without the list: 200 takes everything, 400 keeps everything', async () => {
    await enqueue();
    platformAnswer = () => ({ status: 400, body: { error: 'bad_request' } });
    await flush();
    assert.equal((await waiting()).length, 3);
    platformAnswer = () => ({ status: 200, body: { accepted: 3, duplicates: 0 } });
    await flush();
    assert.equal((await waiting()).length, 0);
  });

  it('a notice that did not go out is sent on the next tick', async () => {
    const { recordProblem } = await import('./problems');
    await recordProblem('k', 'Проблема');
    await recordProblem('k', 'Проблема');
    const text = (await import('../messages')).ADMIN_DELIVERY_PROBLEMS(['Проблема']);
    failures[text] = [new Error('boom')];
    for (let i = 0; i < 3; i += 1) await notify();
    assert.equal(notices().length, 2);
  });
});

describe('a lesson of several parts', () => {
  const video = (id: string): CatalogBlock => ({ type: 'media', mediaFileId: id, telegramFileId: id });
  const text = (value: string): CatalogBlock => ({ type: 'text', text: value });
  const unknown = { type: 'quiz', question: '?' } as unknown as CatalogBlock;

  const catalog = (...lessons: CatalogBlock[][]): CatalogIntensive => ({
    slug: 'glutes', title: 'Сідниці', durationDays: 7, lessonTime: '19:00', welcomeTime: '09:00', motivationTime: null,
    timezone: 'Europe/Kyiv', welcomeText: '', contentVersion: 1, pageUrl: null,
    lessons: lessons.map((blocks, position) => ({ id: `l${position}`, day: 2, position, title: '', blocks, motivation: null, autoSend: true })),
  });

  /** The evening slot of day 2, as the scheduler runs it every 30 s. */
  async function tick(intensive: CatalogIntensive) {
    const { runDailyKind } = await import('../scheduler/dailyDelivery');
    const { pgDailyStore } = await import('../scheduler/dailyStore');
    const { deliverLesson } = await import('../scheduler/dailyContent');
    const { catalogToScheduleConfig } = await import('./scheduleConfig');
    const course = { id: 1, slug: 'glutes', config: catalogToScheduleConfig(intensive), catalog: intensive };
    return runDailyKind({
      store: pgDailyStore, courseId: 1, courseSlug: 'glutes', kind: 'lesson', localDate: '2027-01-02', maxDay: 7,
      deliver: (target) => deliverLesson(bot, course, target),
    });
  }
  const problems = async () => (await rows('SELECT key FROM delivery_problems ORDER BY key')).map((r) => r.key);

  it('Telegram refuses the text after the video: the video comes once, the rest goes, the admin knows', async () => {
    const lesson = catalog([video('V'), text('<b>bad'), text('end')]);
    failures['<b>bad'] = [refused(), refused(), refused()];
    assert.equal((await tick(lesson)).sent, 1);
    await tick(lesson);
    await tick(lesson);
    assert.deepEqual(received(), ['V', '<b>bad', 'end']);
    assert.deepEqual(await problems(), ['lesson:l0:v1:2:refused']);
    await (await import('./problems')).notifyProblems(bot);
    assert.match(notices()[0]!, /glutes, день 2, частина 2: Telegram її не прийняв \(Bad Request: can't parse entities\)/);
  });

  it('a temporary failure: the retry goes on from the part that failed, through all lessons of the day', async () => {
    const lesson = catalog([video('V1'), text('t1')], [video('V2'), text('t2')]);
    failures.t1 = [new Error('boom')];
    failures.t2 = [new Error('boom')];
    assert.equal((await tick(lesson)).failed, 1);
    assert.equal((await tick(lesson)).failed, 1);
    assert.equal((await tick(lesson)).sent, 1);
    assert.deepEqual(received(), ['V1', 't1', 't1', 'V2', 't2', 't2']);
    assert.deepEqual(await rows('SELECT status, attempts, parts_sent FROM daily_deliveries'), [{ status: 'sent', attempts: 3, parts_sent: 4 }]);
  });

  it('a refused part is not tried again when a later one fails', async () => {
    const lesson = catalog([video('V'), text('bad'), text('end')]);
    failures.bad = [refused(), refused()];
    failures.end = [new Error('boom')];
    await tick(lesson);
    assert.equal((await tick(lesson)).sent, 1);
    assert.deepEqual(received(), ['V', 'bad', 'end', 'end']);
  });

  it('everything refused: one attempt, not delivered', async () => {
    const lesson = catalog([text('bad')]);
    failures.bad = [refused(), refused(), refused()];
    assert.equal((await tick(lesson)).failed, 1);
    await tick(lesson);
    assert.deepEqual(received(), ['bad']);
    assert.deepEqual((await rows('SELECT status FROM daily_deliveries')), [{ status: 'failed' }]);
  });

  it('an unknown block is left out and reported; the lesson is delivered', async () => {
    assert.equal((await tick(catalog([video('V'), unknown, text('end')]))).sent, 1);
    assert.deepEqual(received(), ['V', 'end']);
    assert.deepEqual(await problems(), ['lesson:l0:v1:2:unknown_block']);
  });
});
