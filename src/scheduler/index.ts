import { Context, Telegraf } from 'telegraf';
import { QueryResult } from 'pg';
import { db } from '../db';
import { COURSES, TIMEZONE } from '../config';
import { logError, logInfo, logWarn } from '../logging';
import type { CourseRow } from '../types';
import { createScheduledMessageHandler } from '../commands/user/utils/messageHelpers';
import { localClock, type LocalClock } from './clock';
import { runDailyKind, type DailyRunSummary } from './dailyDelivery';
import { pgDailyStore } from './dailyStore';
import { deliverLesson, deliverMotivation, lessonMaxDay, type ScheduledCourse } from './dailyContent';
import { processDueMessages } from './scheduledMessages';
import { pgScheduledMessageStore } from './scheduledMessageStore';
import { readSchedulerEnv } from './settings';
import { planDailySlots, type PlannedSlot } from './slots';
import { decideHealthAlert, getDeliveryHealth, recordTick } from './health';
import { recordLoopTick, registerLoop } from '../healthcheck';
import { ADMIN_ID } from '../config';
import { safeSend } from '../delivery/safeSend';
import { ADMIN_DELIVERY_FAILING, ADMIN_DELIVERY_RECOVERED } from '../messages';
import { findCatalogIntensive } from '../platform/catalogStore';
import { platformConfig } from '../platform/config';
import { catalogToScheduleConfig, reportLessonDelivered } from '../platform/lessons';
import { createChangeLogger } from './pausedLog';
import { MAX_DAILY_ATTEMPTS } from './dailyDelivery';

const TICK_MS = 30_000;
const LEDGER_EPOCH_KEY = 'daily_ledger_epoch';

const schedulerEnv = readSchedulerEnv();

function schedulerNow(): Date {
  return new Date(Date.now() + schedulerEnv.clockOffsetMinutes * 60_000);
}

async function loadActiveCourses(): Promise<ScheduledCourse[]> {
  const res: QueryResult<Pick<CourseRow, 'id' | 'slug'>> = await db.query(
    'SELECT id, slug FROM courses WHERE is_active = TRUE'
  );
  const courses: ScheduledCourse[] = [];
  for (const row of res.rows) {
    // PLATFORM_CATALOG=true: the platform's intensive wins over the code config.
    const catalog = platformConfig.catalogEnabled ? findCatalogIntensive(row.slug) : null;
    if (catalog) {
      courses.push({ id: Number(row.id), slug: row.slug, config: catalogToScheduleConfig(catalog), catalog });
      continue;
    }
    const config = COURSES.find((c) => c.slug === row.slug);
    if (config) {
      courses.push({ id: Number(row.id), slug: row.slug, config });
    }
  }
  return courses;
}

/**
 * First start with the ledger records "now". Slots that were already due
 * before that moment belong to the previous process (no ledger) and are not
 * re-sent.
 */
async function loadLedgerEpoch(): Promise<LocalClock> {
  await db.query(
    'INSERT INTO bot_state (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
    [LEDGER_EPOCH_KEY, schedulerNow().toISOString()]
  );
  const res: QueryResult<{ value: string }> = await db.query(
    'SELECT value FROM bot_state WHERE key = $1',
    [LEDGER_EPOCH_KEY]
  );
  return localClock(new Date(res.rows[0].value), TIMEZONE);
}

function runSlot(
  bot: Telegraf<Context>,
  course: ScheduledCourse,
  slot: PlannedSlot
): Promise<DailyRunSummary> {
  return runDailyKind({
    store: pgDailyStore,
    courseId: course.id,
    courseSlug: course.slug,
    kind: slot.kind,
    localDate: slot.localDate,
    maxDay: slot.kind === 'lesson' ? lessonMaxDay(course.config) : course.config.days.length,
    deliver: async (target) => {
      if (slot.kind !== 'lesson') {
        return deliverMotivation(bot, course, target);
      }
      const result = await deliverLesson(bot, course, target, { late: slot.late });
      if (result === 'sent') {
        // Rows from before the platform link use the importer's id (ie-bot-<user_courses.id>).
        await reportLessonDelivered({
          intensive: course.catalog ?? null,
          maxDay: lessonMaxDay(course.config),
          enrollmentId: target.enrollmentId ?? `ie-bot-${target.userCourseId}`,
          telegramId: target.telegramId,
          day: target.day,
        });
      }
      return result;
    },
  });
}

/**
 * /senddaily: today's lesson for everyone who has not received it yet,
 * regardless of the time of day (the admin's call). Never sends twice (ledger).
 */
export async function sendTodaysLessonsNow(bot: Telegraf<Context>): Promise<DailyRunSummary> {
  const total: DailyRunSummary = { sent: 0, blocked: 0, failed: 0, skipped: 0, claimedElsewhere: 0 };
  const today = localClock(schedulerNow(), TIMEZONE);
  for (const course of await loadActiveCourses()) {
    if (!course.config.dailyTime) {
      continue;
    }
    const summary = await runSlot(bot, course, { kind: 'lesson', localDate: today.date, late: false });
    for (const key of Object.keys(total) as (keyof DailyRunSummary)[]) {
      total[key] += summary[key];
    }
  }
  return total;
}

export type SchedulerHandle = { stop: () => void };

let lastAlertAt: Date | null = null;
let alertedFailing = false;

/** Bot admin: «розсилка з помилкою» at most hourly, then one «знову працює». Never throws. */
async function alertOnHealth(bot: Telegraf<Context>): Promise<void> {
  const health = getDeliveryHealth();
  const now = new Date();
  const alert = decideHealthAlert({ state: health.state, lastAlertAt, alertedFailing, now });
  if (!alert || !ADMIN_ID) return;
  const text = alert === 'failing' ? ADMIN_DELIVERY_FAILING(health.error ?? 'невідома помилка') : ADMIN_DELIVERY_RECOVERED;
  await safeSend(ADMIN_ID, 'scheduler:health-alert', () => bot.telegram.sendMessage(ADMIN_ID!, text));
  if (alert === 'failing') {
    lastAlertAt = now;
    alertedFailing = true;
  } else {
    alertedFailing = false;
    lastAlertAt = null;
  }
}

/**
 * Every 30 s: daily slots (see planDailySlots: until 22:00, yesterday's
 * missed lesson at 09:00) and due delayed messages. One tick at a time.
 */
export async function startScheduler(bot: Telegraf<Context>): Promise<SchedulerHandle> {
  if (schedulerEnv.paused) {
    logWarn('scheduler', 'DELIVERY_PAUSED=true: scheduled sends are logged only, nothing is sent');
  }
  const logPaused = createChangeLogger((line) => logInfo('scheduler:paused', `would send ${line}`));

  if (schedulerEnv.isTest) {
    logWarn(
      'scheduler',
      `BOT_ENV=test: lesson ${schedulerEnv.lessonTimeOverride ?? 'course'}, motivation ${schedulerEnv.motivationTimeOverride ?? 'course'}, cutoff ${schedulerEnv.settings.cutoff}, late ${schedulerEnv.settings.lateLessonTime}, clock offset ${schedulerEnv.clockOffsetMinutes} min`
    );
  }

  const ledgerEpoch = await loadLedgerEpoch();

  const recovered = await pgScheduledMessageStore.recoverInterrupted(
    new Date(Date.now() - 2 * 60 * 1000)
  );
  if (recovered > 0) {
    logInfo('scheduler', `${recovered} delayed message(s) interrupted by the previous process were not resent`);
  }

  const handleScheduled = createScheduledMessageHandler(bot);
  let running = false;
  let stopped = false;

  async function tick(): Promise<void> {
    if (running || stopped) {
      return;
    }
    running = true;
    const errors: unknown[] = [];
    try {
      const now = localClock(schedulerNow(), TIMEZONE);

      for (const course of await loadActiveCourses()) {
        const slots = planDailySlots({
          now,
          lessonTime: schedulerEnv.lessonTimeOverride ?? course.config.dailyTime,
          motivationTime: schedulerEnv.motivationTimeOverride ?? course.config.motivation?.time,
          settings: schedulerEnv.settings,
          ledgerEpoch,
        });
        for (const slot of slots) {
          const label = `${slot.kind}${slot.late ? ':late' : ''}`;
          try {
            if (schedulerEnv.paused) {
              // Read-only: who is due. Nothing is claimed, nothing is sent.
              const targets = await pgDailyStore.listTargets({
                courseId: course.id,
                kind: slot.kind,
                localDate: slot.localDate,
                maxDay: slot.kind === 'lesson' ? lessonMaxDay(course.config) : course.config.days.length,
                maxAttempts: MAX_DAILY_ATTEMPTS,
              });
              logPaused(`${label} ${course.slug} ${slot.localDate}`, targets.length);
            } else {
              await runSlot(bot, course, slot);
            }
          } catch (error) {
            logError(`scheduler:${label}`, error);
            errors.push(error);
          }
        }
      }

      if (schedulerEnv.paused) {
        logPaused('delayed messages due', await pgScheduledMessageStore.countDue());
      } else {
        await processDueMessages({
          store: pgScheduledMessageStore,
          handle: handleScheduled,
          now: () => new Date(),
        });
      }
    } catch (error) {
      logError('scheduler:tick', error);
      errors.push(error);
    } finally {
      recordTick(errors, new Date());
      await alertOnHealth(bot);
      running = false;
      recordLoopTick('scheduler');
    }
  }

  registerLoop('scheduler');
  const timer = setInterval(() => {
    void tick();
  }, TICK_MS);
  void tick();

  logInfo('scheduler', `started (tick ${TICK_MS / 1000}s, ${TIMEZONE})`);

  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
