import { db } from '../db';
import { logError } from '../logging';
import type { LessonProgress } from '../platform/lessons';
import { MAX_DAILY_ATTEMPTS } from './dailyDelivery';

/** Kept in the ledger row of the day, which the run has already claimed. */
export function pgLessonProgress(userCourseId: number, day: number): LessonProgress {
  const ROW = "user_course_id = $1 AND kind = 'lesson' AND day = $2";
  return {
    async load() {
      const res = await db.query<{ parts_sent: number }>(`SELECT parts_sent FROM daily_deliveries WHERE ${ROW}`, [userCourseId, day]);
      return Number(res.rows[0]?.parts_sent ?? 0);
    },
    async save(parts) {
      try {
        await db.query(`UPDATE daily_deliveries SET parts_sent = $3, updated_at = NOW() WHERE ${ROW}`, [userCourseId, day, parts]);
      } catch (error) {
        // The part has been sent: stopping here would not take it back.
        logError('daily:lesson:progress', error);
      }
    },
    async giveUp() {
      await db.query(`UPDATE daily_deliveries SET attempts = GREATEST(attempts, $3) WHERE ${ROW}`, [userCourseId, day, MAX_DAILY_ATTEMPTS]);
    },
  };
}
