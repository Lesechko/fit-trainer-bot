import { parseTimeOfDay } from './clock';
import { DEFAULT_SCHEDULE, type ScheduleSettings } from './slots';

/**
 * Test-environment knobs. Read only when BOT_ENV=test, so a stray variable on
 * production cannot move the course schedule or the clock.
 *
 * - SCHEDULE_LESSON_TIME / SCHEDULE_MOTIVATION_TIME: replace every course's
 *   dailyTime / motivation.time (HH:MM).
 * - SCHEDULE_CUTOFF_TIME / SCHEDULE_LATE_LESSON_TIME: replace 22:00 / 09:00.
 * - SCHEDULER_CLOCK_OFFSET_MINUTES: the scheduler pretends it is now + N minutes
 *   (e.g. to see the 22:00 cutoff and the 09:00 catch-up without waiting).
 */
export type SchedulerEnv = {
  /**
   * DELIVERY_PAUSED=true (any environment): scheduled lessons, motivation,
   * catch-up and delayed funnel messages are only logged, never sent. /start,
   * replies and admin commands keep working. Nothing is claimed in the ledger,
   * so lifting the pause sends what is still due (same 22:00 / 09:00 rules).
   */
  paused: boolean;
  isTest: boolean;
  settings: ScheduleSettings;
  lessonTimeOverride?: string;
  motivationTimeOverride?: string;
  clockOffsetMinutes: number;
};

function validTime(value: string | undefined): string | undefined {
  return value && parseTimeOfDay(value) !== null ? value.trim() : undefined;
}

export function readSchedulerEnv(env: Record<string, string | undefined> = process.env): SchedulerEnv {
  const paused = env.DELIVERY_PAUSED?.trim().toLowerCase() === 'true';

  if (env.BOT_ENV !== 'test') {
    return { paused, isTest: false, settings: DEFAULT_SCHEDULE, clockOffsetMinutes: 0 };
  }

  const offset = Number(env.SCHEDULER_CLOCK_OFFSET_MINUTES ?? 0);
  return {
    paused,
    isTest: true,
    settings: {
      cutoff: validTime(env.SCHEDULE_CUTOFF_TIME) ?? DEFAULT_SCHEDULE.cutoff,
      lateLessonTime: validTime(env.SCHEDULE_LATE_LESSON_TIME) ?? DEFAULT_SCHEDULE.lateLessonTime,
    },
    lessonTimeOverride: validTime(env.SCHEDULE_LESSON_TIME),
    motivationTimeOverride: validTime(env.SCHEDULE_MOTIVATION_TIME),
    clockOffsetMinutes: Number.isFinite(offset) ? Math.trunc(offset) : 0,
  };
}
