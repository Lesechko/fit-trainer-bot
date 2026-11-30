import { QueryResult } from 'pg';
import { db } from '../db';
import type { DailyKind, DailyStore, DailyTarget } from './dailyDelivery';

type TargetRow = {
  user_course_id: number;
  user_id: number;
  telegram_id: string | number;
  day: number;
  enrollment_id: string | null;
  day1_auto: boolean | null;
};

/**
 * Course day for $localDate: start_date is day 1 (in the course time zone).
 * Only well-formed dates are cast: one broken row must not fail the query
 * (and the delivery) for everyone — it just gets no day (NULL) and is skipped.
 */
export const VALID_START_DATE = "(CASE WHEN uc.start_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN uc.start_date::date END)";
const DAY_EXPR = `($2::date - ${VALID_START_DATE} + 1)`;

export const pgDailyStore: DailyStore = {
  async listTargets({ courseId, kind, localDate, maxDay, maxAttempts }) {
    const res: QueryResult<TargetRow> = await db.query(
      `SELECT uc.id AS user_course_id, u.id AS user_id, u.telegram_id,
              ${DAY_EXPR}::int AS day, uc.enrollment_id, uc.day1_auto
         FROM user_courses uc
         JOIN users u ON u.id = uc.user_id
         LEFT JOIN daily_deliveries dd
           ON dd.user_course_id = uc.id
          AND dd.kind = $3
          AND dd.day = ${DAY_EXPR}
        WHERE uc.course_id = $1
          AND u.blocked_at IS NULL
          AND uc.status <> 'revoked'
          AND ${DAY_EXPR} BETWEEN 1 AND $4
          AND (dd.id IS NULL OR (dd.status = 'failed' AND dd.attempts < $5))
        ORDER BY uc.id`,
      [courseId, localDate, kind, maxDay, maxAttempts]
    );

    return res.rows.map(
      (row): DailyTarget => ({
        userCourseId: Number(row.user_course_id),
        userId: Number(row.user_id),
        telegramId: Number(row.telegram_id),
        day: Number(row.day),
        enrollmentId: row.enrollment_id,
        day1Auto: row.day1_auto === true,
      })
    );
  },

  async claim({ target, kind, localDate, maxAttempts }) {
    const res = await db.query(
      `INSERT INTO daily_deliveries (user_course_id, kind, day, local_date, status, attempts)
       VALUES ($1, $2, $3, $4::date, 'sending', 1)
       ON CONFLICT (user_course_id, kind, day) DO UPDATE
          SET status = 'sending',
              attempts = daily_deliveries.attempts + 1,
              local_date = EXCLUDED.local_date,
              updated_at = NOW()
        WHERE daily_deliveries.status = 'failed'
          AND daily_deliveries.attempts < $5
       RETURNING id`,
      [target.userCourseId, kind, target.day, localDate, maxAttempts]
    );
    return (res.rowCount ?? 0) > 0;
  },

  async finish({ target, kind, status }) {
    await db.query(
      `UPDATE daily_deliveries
          SET status = $3,
              updated_at = NOW(),
              sent_at = CASE WHEN $3 = 'sent' THEN NOW() ELSE sent_at END
        WHERE user_course_id = $1 AND kind = $2 AND day = $4`,
      [target.userCourseId, kind as DailyKind, status, target.day]
    );
  },
};
