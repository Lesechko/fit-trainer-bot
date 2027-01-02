import { db } from '../db';

/**
 * `forget`: the member asked the platform to erase her data. Everything the
 * bot holds about this Telegram account goes in one transaction; running it
 * twice, or for a stranger, changes nothing. Silent: nobody gets a message.
 *
 * If she writes to the bot again she is a new person: the deleted enrollments
 * do not come back, their `enroll` commands stay in processed_commands.
 */
export async function forgetPerson(telegramId: string): Promise<void> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // Events without her Telegram id still point at her enrollments.
    const enrollments = await client.query<{ enrollment_id: string }>(
      `SELECT enrollment_id FROM platform_enrollments WHERE telegram_id = $1
       UNION
       SELECT uc.enrollment_id FROM user_courses uc JOIN users u ON u.id = uc.user_id
        WHERE u.telegram_id = $1 AND uc.enrollment_id IS NOT NULL`,
      [telegramId]
    );
    const ids = enrollments.rows.map((row) => row.enrollment_id);
    await client.query(
      "DELETE FROM platform_events_outbox WHERE payload->>'telegramId' = $1 OR payload->>'enrollmentId' = ANY($2::text[])",
      [telegramId, ids]
    );
    await client.query('DELETE FROM platform_enrollments WHERE telegram_id = $1 OR enrollment_id = ANY($2::text[])', [telegramId, ids]);
    await client.query('DELETE FROM scheduled_messages WHERE telegram_id = $1', [telegramId]);
    await client.query('DELETE FROM admin_context WHERE telegram_id = $1', [telegramId]);
    // Cascades to user_courses, lesson_completions and daily_deliveries.
    // An access code she used stays used: only the link to her is cleared.
    await client.query('DELETE FROM users WHERE telegram_id = $1', [telegramId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
