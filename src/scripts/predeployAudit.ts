/**
 * Pre-deploy audit for fix/bot-reliability: what the new version will send,
 * as counts only (no ids, names or texts).
 *
 * Read-only: one `BEGIN READ ONLY` transaction, rolled back at the end. Does
 * not import config/db, so it needs no BOT_TOKEN and never touches Telegram.
 *
 *   AUDIT_DATABASE_URL='postgresql://…' npm run audit:predeploy
 */
import { Client } from 'pg';

const TZ = 'Europe/Kyiv';

type Row = Record<string, string | number | null>;

async function main(): Promise<void> {
  const url = process.env.AUDIT_DATABASE_URL;
  if (!url) {
    console.error('Set AUDIT_DATABASE_URL (the bot database). Nothing was run.');
    process.exit(2);
  }

  const client = new Client({
    connectionString: url,
    ssl: url.includes('localhost') ? false : { rejectUnauthorized: false },
  });
  await client.connect();

  const q = async (title: string, sql: string, params: unknown[] = []) => {
    const res = await client.query<Row>(sql, params);
    console.log(`\n## ${title}`);
    console.table(res.rows);
  };

  try {
    await client.query('BEGIN READ ONLY');

    await q(
      'Local time used by the schedule',
      `SELECT to_char(NOW() AT TIME ZONE $1, 'YYYY-MM-DD HH24:MI') AS kyiv_now`,
      [TZ]
    );

    await q(
      'Enrollments by course and current course day (Kyiv date)',
      `SELECT c.slug,
              ((NOW() AT TIME ZONE $1)::date - uc.start_date::date + 1) AS day,
              COUNT(*)::int AS people
         FROM user_courses uc
         JOIN courses c ON c.id = uc.course_id
        GROUP BY 1, 2
        ORDER BY 1, 2`,
      [TZ]
    );

    // healthy-joints: 10 days + review form on day 11. Today's 19:00 slot and
    // tomorrow's 10:00 motivation go to days 1..11 / 1..10 (day 1 is a button).
    await q(
      'Will receive scheduled content (still on the course)',
      `SELECT c.slug,
              COUNT(*) FILTER (WHERE d BETWEEN 2 AND 10)::int AS lesson_tonight,
              COUNT(*) FILTER (WHERE d = 11)::int AS review_form_tonight,
              COUNT(*) FILTER (WHERE d = 1)::int AS day1_button_only,
              COUNT(*) FILTER (WHERE d BETWEEN 1 AND 10)::int AS motivation_next_10am,
              COUNT(*) FILTER (WHERE d > 11)::int AS finished
         FROM (
           SELECT uc.course_id, ((NOW() AT TIME ZONE $1)::date - uc.start_date::date + 1) AS d
             FROM user_courses uc
         ) x
         JOIN courses c ON c.id = x.course_id
        GROUP BY 1
        ORDER BY 1`,
      [TZ]
    );

    // In-memory follow-ups of the old process die with it (20 min after the funnel).
    await q(
      'Instagram funnel starts (follow-ups in the old process memory)',
      `SELECT COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '20 minutes')::int AS last_20_min,
              COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours')::int AS last_24_h,
              COUNT(*)::int AS all_time
         FROM users
        WHERE entry_source = 'instagram'`
    );

    await q(
      'Tables and column the new version adds (null = not yet created)',
      `SELECT to_regclass('public.daily_deliveries')::text AS daily_deliveries,
              to_regclass('public.scheduled_messages')::text AS scheduled_messages,
              to_regclass('public.bot_state')::text AS bot_state,
              EXISTS (
                SELECT 1 FROM information_schema.columns
                 WHERE table_name = 'users' AND column_name = 'blocked_at'
              ) AS users_blocked_at`
    );

    await q(
      'Size',
      `SELECT (SELECT COUNT(*) FROM users)::int AS users,
              (SELECT COUNT(*) FROM user_courses)::int AS enrollments,
              (SELECT COUNT(*) FROM course_videos)::int AS videos`
    );

    console.log(
      '\nCatch-up on first start: none. Slots due before the first start are treated as sent by the old process (bot_state.daily_ledger_epoch).'
    );
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    await client.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Audit failed: ${message}`);
  process.exit(1);
});
