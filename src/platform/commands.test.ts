/** Commands that depend on the catalog. Real queries on pglite; Telegram and the platform are fakes. */
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { Context, Telegraf } from 'telegraf';

import type { LeasedCommand } from './commandRules';

// Read at import by the modules below.
Object.assign(process.env, {
  DATABASE_URL: 'postgresql://unused.invalid/none',
  BOT_TOKEN: 'test',
  PLATFORM_API_URL: 'https://platform.test',
  DELIVERY_API_SECRET: 's'.repeat(40),
  PLATFORM_CATALOG: 'true',
});

const HER = '700100200300';
const intensive = (slug: string) => ({
  slug, title: slug, durationDays: 7, lessonTime: '19:00', welcomeTime: '09:00', motivationTime: null, timezone: 'Europe/Kyiv',
  welcomeText: 'Привіт', contentVersion: 1, pageUrl: null,
  lessons: [{ id: 'l1', day: 1, position: 0, title: '', blocks: [{ type: 'text', text: 'Урок' }], motivation: null, autoSend: false }],
});

let query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
let pull: () => Promise<void>;
let queue: LeasedCommand[] = [];
let published: string[] = [];
let catalogDown = false;
/** An old platform answers 400 to an outcome it does not know. */
let knowsRetry = true;
let catalogRequests = 0;
let acks: { id: string; outcome: string; reason?: string }[][] = [];
let refusedAcks = 0;
const realFetch = globalThis.fetch;

const enroll = (id: string, slug: string): LeasedCommand => ({
  id, kind: 'enroll', enrollmentId: `ie-${id}`, recipientRef: HER, payload: { intensiveSlug: slug, startsOn: null, notice: 'welcome' },
});
const catalogChanged = (id: string): LeasedCommand => ({ id, kind: 'catalog_changed', enrollmentId: null, recipientRef: null, payload: {} });
const courses = async () => (await query("SELECT c.slug, uc.enrollment_id FROM user_courses uc JOIN courses c ON c.id = uc.course_id ORDER BY uc.id")).rows;
const remembered = async () => (await query('SELECT id, outcome FROM processed_commands ORDER BY id')).rows;

before(async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = new PGlite();
  const { db, initializeSchema } = await import('../db');
  const { runMigrations } = await import('../db/migrations');
  const run = async (sql: string, params?: unknown[]) => {
    const result = params ? await pg.query(sql, params) : (await pg.exec(sql)).slice(-1)[0];
    const rows = (result?.rows ?? []) as Record<string, unknown>[];
    return { rows, rowCount: rows.length || (result?.affectedRows ?? 0) };
  };
  Object.assign(db, { query: run, connect: async () => ({ query: run, release: () => undefined }) });
  query = run;
  await initializeSchema();
  await runMigrations();
  const { pullCommands } = await import('./commands');
  const bot = { telegram: { sendMessage: async () => ({}) } } as unknown as Telegraf<Context>;
  pull = () => pullCommands(bot);

  globalThis.fetch = (async (url: string, init: { body?: string }) => {
    if (url.endsWith('/commands/lease')) return Response.json({ commands: queue });
    if (url.endsWith('/commands/ack')) {
      const { results } = JSON.parse(init.body!) as { results: { id: string; outcome: string }[] };
      if (!knowsRetry && results.some((r) => r.outcome === 'retry')) {
        refusedAcks += 1;
        return Response.json({ error: 'bad_request' }, { status: 400 });
      }
      acks.push(results);
      return Response.json({ acked: results.length });
    }
    assert.match(url, /\/catalog(\?|$)/);
    catalogRequests += 1;
    if (catalogDown) return Response.json({ error: 'internal' }, { status: 500 });
    const version = published.join('+') || 'empty';
    if (new URL(url).searchParams.get('have') === version) return new Response(null, { status: 304 });
    return Response.json({ version, intensives: published.map(intensive) });
  }) as unknown as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});
beforeEach(async () => {
  await query('TRUNCATE users, courses, user_courses, platform_enrollments, processed_commands RESTART IDENTITY CASCADE');
  await query(`INSERT INTO users (id, telegram_id) VALUES (1, ${HER})`);
  (await import('./catalogStore')).setCachedCatalogForTests({ version: 'old', intensives: [] });
  published = [];
  catalogDown = false;
  knowsRetry = true;
  catalogRequests = 0;
  refusedAcks = 0;
  acks = [];
});

describe('an intensive this bot does not know', () => {
  it('bought a minute after it was published: the catalog is refreshed and she is enrolled at once', async () => {
    published = ['glutes'];
    queue = [enroll('1', 'glutes')];
    await pull();
    assert.deepEqual(acks, [[{ id: '1', outcome: 'applied' }]]);
    assert.deepEqual(await courses(), [{ slug: 'glutes', enrollment_id: 'ie-1' }]);
    assert.equal(catalogRequests, 1);
  });

  it('still unknown: «later», not remembered, and applied once the catalog has it', async () => {
    queue = [enroll('1', 'glutes')];
    await pull();
    assert.deepEqual(acks, [[{ id: '1', outcome: 'retry', reason: 'unknown_intensive' }]]);
    assert.deepEqual(await remembered(), []);
    assert.deepEqual(await courses(), []);
    published = ['glutes'];
    await pull();
    assert.deepEqual(acks[1], [{ id: '1', outcome: 'applied' }]);
  });

  it('an old platform refuses «later»: the other answers of the batch still reach it', async () => {
    knowsRetry = false;
    published = ['joints'];
    queue = [enroll('1', 'glutes'), enroll('2', 'joints')];
    await pull();
    assert.deepEqual(acks, [[{ id: '2', outcome: 'applied' }]]);
    assert.equal(refusedAcks, 1);
  });
});

describe('a rejected command whose answer was lost', () => {
  it('is rejected again with the same reason, not reported as done', async () => {
    published = ['joints'];
    queue = [enroll('1', 'joints')];
    await pull();
    queue = [enroll('2', 'joints')];
    await pull();
    await pull();
    assert.deepEqual(acks.slice(1), [[{ id: '2', outcome: 'rejected', reason: 'already_active' }], [{ id: '2', outcome: 'rejected', reason: 'already_active' }]]);
  });
});

describe('catalog_changed', () => {
  it('refreshes the catalog at once', async () => {
    const { findCatalogIntensive } = await import('./catalogStore');
    published = ['glutes'];
    queue = [catalogChanged('1')];
    await pull();
    assert.ok(findCatalogIntensive('glutes'));
    assert.deepEqual(acks, [[{ id: '1', outcome: 'applied' }]]);
  });

  it('the catalog could not be read: «later»', async () => {
    catalogDown = true;
    queue = [catalogChanged('1')];
    await pull();
    assert.deepEqual(acks, [[{ id: '1', outcome: 'retry', reason: 'catalog_unavailable' }]]);
    assert.deepEqual(await remembered(), []);
  });
});
