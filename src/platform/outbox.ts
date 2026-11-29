import { randomUUID } from 'crypto';
import { db } from '../db';
import { logError } from '../logging';
import { platformRequest } from './client';
import { isPlatformSyncEnabled } from './config';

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

export async function flushPlatformEvents(): Promise<void> {
  const res = await db.query<{ id: string; type: string; payload: Record<string, unknown>; created_at: Date }>(
    'SELECT id, type, payload, created_at FROM platform_events_outbox WHERE sent_at IS NULL ORDER BY created_at LIMIT 100'
  );
  if (res.rows.length === 0) return;
  const sent = await platformRequest<{ accepted: number; duplicates: number }>('POST', '/events', {
    events: res.rows.map((r) => ({ id: r.id, type: r.type, ...r.payload, occurredAt: new Date(r.created_at).toISOString() })),
  });
  if (!sent.ok) {
    logError('platform:events', { name: 'Error', message: sent.error });
    return;
  }
  await db.query('UPDATE platform_events_outbox SET sent_at = NOW() WHERE id = ANY($1::uuid[])', [res.rows.map((r) => r.id)]);
  await db.query("DELETE FROM platform_events_outbox WHERE sent_at < NOW() - INTERVAL '30 days'");
}
