import { Context, Telegraf } from 'telegraf';
import { ADMIN_ID } from '../config';
import { db } from '../db';
import { safeSend } from '../delivery/safeSend';
import { logError, logWarn } from '../logging';
import { ADMIN_DELIVERY_PROBLEMS } from '../messages';

const MAX_IN_ONE_NOTICE = 10;

/**
 * What an admin has to fix: a refused lesson part, an unknown block, an event
 * the platform does not take. One row per `key`, so one notice however many
 * people it concerns. `text` must not contain personal data. Never throws.
 */
export async function recordProblem(key: string, text: string): Promise<void> {
  try {
    const res = await db.query('INSERT INTO delivery_problems (key, text) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING RETURNING key', [
      key,
      text.slice(0, 300),
    ]);
    if ((res.rowCount ?? 0) > 0) logWarn('platform:problem', key);
  } catch (error) {
    logError('platform:problem', error);
  }
}

/** Each problem is told once; if the notice did not go out, the next tick tries again. */
export async function notifyProblems(bot: Telegraf<Context>): Promise<void> {
  if (!ADMIN_ID) return;
  const res = await db.query<{ key: string; text: string }>(
    'SELECT key, text FROM delivery_problems WHERE notified_at IS NULL ORDER BY created_at, key LIMIT $1',
    [MAX_IN_ONE_NOTICE]
  );
  if (res.rows.length === 0) return;
  const text = ADMIN_DELIVERY_PROBLEMS(res.rows.map((r) => r.text));
  const outcome = await safeSend(ADMIN_ID, 'platform:problem-notice', () => bot.telegram.sendMessage(ADMIN_ID!, text));
  if (!outcome.ok && outcome.reason === 'failed' && !outcome.refused) return;
  await db.query('UPDATE delivery_problems SET notified_at = NOW() WHERE key = ANY($1::text[])', [res.rows.map((r) => r.key)]);
}
