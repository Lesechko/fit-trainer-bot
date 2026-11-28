import { QueryResult } from 'pg';
import { db } from '../db';
import {
  dedupeKey,
  type ScheduledKind,
  type ScheduledMessage,
  type ScheduledMessageStore,
} from './scheduledMessages';

type Row = {
  id: number;
  telegram_id: string | number;
  kind: ScheduledKind;
  course_slug: string;
  message_id: string;
  step: number | null;
  attempts: number;
};

function fromRow(row: Row): ScheduledMessage {
  return {
    id: Number(row.id),
    telegramId: Number(row.telegram_id),
    kind: row.kind,
    courseSlug: row.course_slug,
    messageId: row.message_id,
    step: row.step === null ? null : Number(row.step),
    attempts: Number(row.attempts),
  };
}

export const pgScheduledMessageStore: ScheduledMessageStore = {
  async schedule(message) {
    await db.query(
      `INSERT INTO scheduled_messages
         (telegram_id, kind, course_slug, message_id, step, dedupe_key, due_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        message.telegramId,
        message.kind,
        message.courseSlug,
        message.messageId,
        message.step,
        dedupeKey(message),
        message.dueAt.toISOString(),
      ]
    );
  },

  async claimDue(limit) {
    const res: QueryResult<Row> = await db.query(
      `UPDATE scheduled_messages
          SET status = 'sending', attempts = attempts + 1, updated_at = NOW()
        WHERE id IN (
          SELECT id FROM scheduled_messages
           WHERE status = 'pending' AND due_at <= NOW()
           ORDER BY due_at
           LIMIT $1
           FOR UPDATE SKIP LOCKED
        )
       RETURNING id, telegram_id, kind, course_slug, message_id, step, attempts`,
      [limit]
    );
    return res.rows.map(fromRow);
  },

  async finish(id, status, reason) {
    await db.query(
      `UPDATE scheduled_messages
          SET status = $2, last_error = $3, updated_at = NOW()
        WHERE id = $1`,
      [id, status, reason ?? null]
    );
  },

  async retryLater(id, dueAt, reason) {
    await db.query(
      `UPDATE scheduled_messages
          SET status = 'pending', due_at = $2, last_error = $3, updated_at = NOW()
        WHERE id = $1`,
      [id, dueAt.toISOString(), reason]
    );
  },

  async recoverInterrupted(olderThan) {
    const res = await db.query(
      `UPDATE scheduled_messages
          SET status = 'failed', last_error = 'interrupted', updated_at = NOW()
        WHERE status = 'sending' AND updated_at < $1`,
      [olderThan.toISOString()]
    );
    return res.rowCount ?? 0;
  },

  async countDue() {
    const res: QueryResult<{ count: string }> = await db.query(
      "SELECT COUNT(*)::text AS count FROM scheduled_messages WHERE status = 'pending' AND due_at <= NOW()"
    );
    return Number(res.rows[0]?.count ?? 0);
  },

  async cancelForUser(telegramId) {
    await db.query('DELETE FROM scheduled_messages WHERE telegram_id = $1', [telegramId]);
  },
};
