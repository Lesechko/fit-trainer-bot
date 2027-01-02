import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import type { Context, Telegraf } from 'telegraf';

import type { LeasedCommand } from './commandRules';
import { validateCommand } from './commandRules';

// No real database: the modules below read these at import, pglite answers.
process.env.DATABASE_URL = 'postgresql://unused.invalid/none';
process.env.BOT_TOKEN ??= 'test';

const HER = '700100200300';
const OTHER = '700100200301';
const TABLES = [
  'users', 'user_courses', 'lesson_completions', 'daily_deliveries', 'scheduled_messages',
  'platform_enrollments', 'platform_events_outbox', 'admin_context',
];

const forget = (id: string, recipientRef: string | null = HER): LeasedCommand => ({
  id, kind: 'forget', enrollmentId: null, recipientRef, payload: {},
});

describe('forget: command rules', () => {
  it('needs a Telegram id and no enrollment', () => {
    assert.deepEqual(validateCommand(forget('1')), { ok: true });
    for (const bad of [null, '', '0', 'deleted-auth-1', '12x', '-5']) {
      assert.deepEqual(validateCommand(forget('1', bad)), { ok: false, reason: 'no_recipient' });
    }
  });
});

describe('forget: the database', () => {
  let query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
  let apply: (cmd: LeasedCommand) => Promise<{ outcome: string }>;
  let sent = 0;
  let failOn: string | null = null;

  before(async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const pg = new PGlite();
    const { db, initializeSchema } = await import('../db');
    const { runMigrations } = await import('../db/migrations');
    const run = async (sql: string, params?: unknown[]) => {
      if (failOn && sql.includes(failOn)) throw new Error('boom');
      const result = params ? await pg.query(sql, params) : (await pg.exec(sql)).slice(-1)[0];
      const rows = (result?.rows ?? []) as Record<string, unknown>[];
      return { rows, rowCount: rows.length || (result?.affectedRows ?? 0) };
    };
    Object.assign(db, { query: run, connect: async () => ({ query: run, release: () => undefined }) });
    query = run;
    await initializeSchema();
    await runMigrations();

    const { applyCommand } = await import('./commands');
    const telegram = new Proxy({}, { get: () => async () => { sent += 1; return {}; } });
    apply = (cmd) => applyCommand({ telegram } as unknown as Telegraf<Context>, cmd);
  });

  async function addPerson(telegramId: string, n: number) {
    await query("INSERT INTO courses (slug, title) VALUES ('c', 'C') ON CONFLICT (slug) DO NOTHING");
    await query("INSERT INTO users (id, telegram_id, username, first_name) VALUES ($1, $2, 'nick', 'Name')", [n, telegramId]);
    await query(
      "INSERT INTO user_courses (id, user_id, course_id, start_date, enrollment_id) SELECT $1::int, $1::int, id, '2027-01-01', $2::text FROM courses LIMIT 1",
      [n, `ie-${n}`]
    );
    await query('INSERT INTO lesson_completions (user_id, course_id, day) SELECT $1::int, id, 1 FROM courses LIMIT 1', [n]);
    await query("INSERT INTO daily_deliveries (user_course_id, kind, day, local_date, status) VALUES ($1, 'lesson', 1, '2027-01-01', 'sent')", [n]);
    await query(
      "INSERT INTO scheduled_messages (telegram_id, kind, course_slug, message_id, dedupe_key, due_at) VALUES ($1, 'funnel', 'c', 'm', $2, NOW())",
      [telegramId, `k-${n}`]
    );
    await query("INSERT INTO platform_enrollments (enrollment_id, telegram_id, intensive_slug, notice) VALUES ($1, $2, 'c', 'welcome')", [`ie-${n}`, telegramId]);
    await query("INSERT INTO platform_events_outbox (id, type, payload) VALUES (gen_random_uuid(), 'bot_started', $1)", [JSON.stringify({ telegramId })]);
    await query("INSERT INTO platform_events_outbox (id, type, payload) VALUES (gen_random_uuid(), 'lesson_delivered', $1)", [
      JSON.stringify({ enrollmentId: `ie-${n}`, telegramId: null }),
    ]);
    await query('INSERT INTO admin_context (telegram_id) VALUES ($1)', [telegramId]);
    await query("INSERT INTO course_access_codes (code, course_id, is_used, used_by) SELECT $1::text, id, TRUE, $2::int FROM courses LIMIT 1", [`code-${n}`, n]);
  }

  async function counts() {
    const result: Record<string, number> = {};
    for (const table of TABLES) result[table] = Number((await query(`SELECT COUNT(*)::int AS n FROM ${table}`, [])).rows[0]!.n);
    return result;
  }

  it('a failure half way rolls back and is not acked, so the command comes again', async () => {
    await addPerson(HER, 1);
    await addPerson(OTHER, 2);
    const before = await counts();
    failOn = 'DELETE FROM users';
    await assert.rejects(apply(forget('cmd-1')), /boom/);
    failOn = null;
    assert.deepEqual(await counts(), before);
    assert.equal((await query('SELECT 1 FROM processed_commands', [])).rows.length, 0);
  });

  it('erases her everywhere, leaves the other person, keeps the code used, sends nothing', async () => {
    const before = await counts();
    assert.equal((await apply(forget('cmd-1'))).outcome, 'applied');
    const after = await counts();
    for (const table of TABLES) assert.equal(after[table], before[table]! / 2, table);
    for (const table of TABLES) {
      const { rows } = await query(`SELECT t::text AS row FROM ${table} t`, []);
      assert.ok(rows.every((r) => !String(r.row).includes(HER) && !String(r.row).includes('ie-1')), table);
    }
    assert.deepEqual((await query("SELECT is_used, used_by FROM course_access_codes WHERE code = 'code-1'", [])).rows, [{ is_used: true, used_by: null }]);
    assert.equal(sent, 0);
  });

  it('a repeat is a duplicate; a new command for someone unknown is applied too', async () => {
    assert.equal((await apply(forget('cmd-1'))).outcome, 'duplicate');
    assert.equal((await apply(forget('cmd-2'))).outcome, 'applied');
  });
});
