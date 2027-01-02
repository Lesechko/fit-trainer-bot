import { randomUUID } from 'crypto';
import { db } from '../db';
import { logError, logWarn } from '../logging';
import { PROBLEM_EVENT_PARKED } from '../messages';
import { platformRequest } from './client';
import { isPlatformSyncEnabled } from './config';
import { recordProblem } from './problems';

export type OutgoingEventType = 'bot_started' | 'blocked' | 'started' | 'lesson_delivered' | 'completed';

/**
 * Events wait here until the platform accepts them, so a platform outage
 * loses nothing. Payloads carry ids only (enrollment id, Telegram id, day).
 */
export async function enqueuePlatformEvent(
  type: OutgoingEventType,
  payload: { enrollmentId?: string | null; telegramId?: string | number | null; day?: number | null }
): Promise<void> {
  if (!isPlatformSyncEnabled()) return;
  try {
    await db.query('INSERT INTO platform_events_outbox (id, type, payload) VALUES ($1, $2, $3)', [
      randomUUID(),
      type,
      JSON.stringify({
        enrollmentId: payload.enrollmentId ?? null,
        telegramId: payload.telegramId == null ? null : String(payload.telegramId),
        day: payload.day ?? null,
      }),
    ]);
  } catch (error) {
    logError('platform:outbox', error);
  }
}

/** An event the platform has rejected this many times waits for a person. */
export const MAX_EVENT_REJECTIONS = 5;

type EventsAnswer = { accepted?: number; duplicates?: number; rejected?: unknown };

/** id → reason. Empty for a platform that does not send the list yet. */
export function readRejected(answer: EventsAnswer | null): Map<string, string> {
  const rejected = new Map<string, string>();
  if (!Array.isArray(answer?.rejected)) return rejected;
  for (const item of answer.rejected as unknown[]) {
    const entry = (typeof item === 'string' ? { id: item } : item) as { id?: unknown; reason?: unknown } | null;
    if (typeof entry?.id === 'string') {
      rejected.set(entry.id, typeof entry.reason === 'string' ? entry.reason.slice(0, 60) : 'rejected');
    }
  }
  return rejected;
}

/**
 * Accepted events leave the queue. A rejected one is tried again (the platform
 * may be mid-update) and then parked, so it never holds the others back.
 */
export async function flushPlatformEvents(): Promise<void> {
  const res = await db.query<{ id: string; type: string; payload: Record<string, unknown>; created_at: Date }>(
    `SELECT id, type, payload, created_at FROM platform_events_outbox
      WHERE sent_at IS NULL AND parked_at IS NULL ORDER BY created_at LIMIT 100`
  );
  if (res.rows.length === 0) return;
  const sent = await platformRequest<EventsAnswer>('POST', '/events', {
    events: res.rows.map((r) => ({ id: r.id, type: r.type, ...r.payload, occurredAt: new Date(r.created_at).toISOString() })),
  });
  if (!sent.ok) {
    logError('platform:events', { name: 'Error', message: sent.error });
    return;
  }
  const rejected = readRejected(sent.data);
  const accepted = res.rows.filter((r) => !rejected.has(r.id)).map((r) => r.id);
  await db.query('UPDATE platform_events_outbox SET sent_at = NOW() WHERE id = ANY($1::uuid[])', [accepted]);
  for (const row of res.rows) {
    const reason = rejected.get(row.id);
    if (reason !== undefined) await countRejection(row.id, row.type, reason);
  }
  await db.query("DELETE FROM platform_events_outbox WHERE sent_at < NOW() - INTERVAL '30 days'");
}

async function countRejection(id: string, type: string, reason: string): Promise<void> {
  const res = await db.query<{ rejections: number; parked: boolean }>(
    `UPDATE platform_events_outbox
        SET rejections = rejections + 1,
            last_error = $2,
            parked_at = CASE WHEN rejections + 1 >= $3::int THEN NOW() END
      WHERE id = $1
      RETURNING rejections, parked_at IS NOT NULL AS parked`,
    [id, reason, MAX_EVENT_REJECTIONS]
  );
  logWarn('platform:events', `${type} rejected: ${reason}`);
  const row = res.rows[0];
  if (row?.parked) await recordProblem(`event:${id}`, PROBLEM_EVENT_PARKED(type, reason, Number(row.rejections)));
}
