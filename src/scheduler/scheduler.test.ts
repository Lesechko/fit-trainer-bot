import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { CourseStaticConfig } from '../types';
import { isSlotDue, localClock, slotPredatesLedger } from './clock';
import {
  MAX_DAILY_ATTEMPTS,
  runDailyKind,
  type DailyKind,
  type DailyStore,
  type DailyTarget,
  type DeliveryResult,
} from './dailyDelivery';
import { lessonMaxDay, planLesson } from './lessonPlan';
import {
  dedupeKey,
  processDueMessages,
  RETRY_DELAY_MS,
  type HandleResult,
  type NewScheduledMessage,
  type ScheduledMessage,
  type ScheduledMessageStore,
} from './scheduledMessages';
import { nextFunnelStep, planFollowUps } from '../commands/user/utils/followUpPlan';

// ---------------------------------------------------------------- clock

describe('localClock (Europe/Kyiv)', () => {
  it('handles winter and summer offsets', () => {
    assert.deepEqual(localClock(new Date('2026-11-27T17:00:00Z'), 'Europe/Kyiv'), {
      date: '2026-11-27',
      minutes: 19 * 60,
    });
    assert.deepEqual(localClock(new Date('2026-07-01T16:00:00Z'), 'Europe/Kyiv'), {
      date: '2026-07-01',
      minutes: 19 * 60,
    });
  });

  it('rolls the date at local midnight, not UTC midnight', () => {
    assert.deepEqual(localClock(new Date('2026-11-27T22:30:00Z'), 'Europe/Kyiv'), {
      date: '2026-11-28',
      minutes: 30,
    });
  });
});

describe('slot gating', () => {
  const at = (date: string, hh: number, mm = 0) => ({ date, minutes: hh * 60 + mm });

  it('is due from the slot time until the end of the day', () => {
    assert.equal(isSlotDue(at('2026-11-27', 18, 59), '19:00'), false);
    assert.equal(isSlotDue(at('2026-11-27', 19, 0), '19:00'), true);
    assert.equal(isSlotDue(at('2026-11-27', 23, 59), '19:00'), true);
    assert.equal(isSlotDue(at('2026-11-27', 12, 0), 'bad'), false);
  });

  it('skips a slot the pre-ledger process already handled on deploy day', () => {
    const deployedAt = at('2026-11-27', 20, 15);

    // 19:00 lesson was the old process's job; 10:00 motivation too.
    assert.equal(slotPredatesLedger(at('2026-11-27', 20, 16), '19:00', deployedAt), true);
    assert.equal(slotPredatesLedger(at('2026-11-27', 20, 16), '10:00', deployedAt), true);
    // A slot later the same day, and every slot on the next day, is ours.
    assert.equal(slotPredatesLedger(at('2026-11-27', 21, 0), '21:00', deployedAt), false);
    assert.equal(slotPredatesLedger(at('2026-11-28', 19, 0), '19:00', deployedAt), false);
  });
});

// ---------------------------------------------------------------- lesson plan

function course(overrides: Partial<CourseStaticConfig> = {}): CourseStaticConfig {
  return {
    slug: 'healthy-joints',
    title: 'Test',
    welcome: 'hi',
    dailyTime: '19:00',
    reviewFormUrl: 'https://example.test/form',
    days: [
      { day: 1, videoTitle: 'D1', autoSend: false },
      { day: 2, videoTitle: 'D2' },
      {
        day: 3,
        videoTitle: 'D3',
        difficultyChoice: { message: '?', easyVideoId: 1, hardVideoId: 2 },
      },
    ],
    ...overrides,
  };
}

describe('planLesson', () => {
  it('keeps the existing day rules', () => {
    const config = course();
    assert.equal(lessonMaxDay(config), 4);
    assert.equal(planLesson(config, 1), 'skip'); // day 1 goes via the «Почати» button
    assert.equal(planLesson(config, 2), 'video');
    assert.equal(planLesson(config, 3), 'difficulty');
    assert.equal(planLesson(config, 4), 'review'); // day after the last
  });

  it('has no review day without a form', () => {
    const config = course({ reviewFormUrl: undefined });
    assert.equal(lessonMaxDay(config), 3);
    assert.equal(planLesson(config, 3), 'difficulty');
  });
});

// ---------------------------------------------------------------- daily ledger

type Enrollment = DailyTarget & { startDate: string; blocked?: boolean };
type LedgerRow = { status: DeliveryResult | 'sending'; attempts: number };

/** Same rules as pgDailyStore's SQL. */
class MemoryDailyStore implements DailyStore {
  ledger = new Map<string, LedgerRow>();

  constructor(private readonly enrollments: Enrollment[]) {}

  private key(userCourseId: number, kind: DailyKind, day: number): string {
    return `${userCourseId}:${kind}:${day}`;
  }

  private dayFor(e: Enrollment, localDate: string): number {
    const ms = Date.parse(`${localDate}T00:00:00Z`) - Date.parse(`${e.startDate}T00:00:00Z`);
    return Math.round(ms / 86_400_000) + 1;
  }

  async listTargets(input: {
    courseId: number;
    kind: DailyKind;
    localDate: string;
    maxDay: number;
    maxAttempts: number;
  }): Promise<DailyTarget[]> {
    return this.enrollments
      .filter((e) => !e.blocked)
      .map((e) => ({ ...e, day: this.dayFor(e, input.localDate) }))
      .filter((e) => e.day >= 1 && e.day <= input.maxDay)
      .filter((e) => {
        const row = this.ledger.get(this.key(e.userCourseId, input.kind, e.day));
        return !row || (row.status === 'failed' && row.attempts < input.maxAttempts);
      })
      .map(({ userCourseId, userId, telegramId, day }) => ({ userCourseId, userId, telegramId, day }));
  }

  async claim(input: { target: DailyTarget; kind: DailyKind; localDate: string; maxAttempts: number }) {
    const key = this.key(input.target.userCourseId, input.kind, input.target.day);
    const row = this.ledger.get(key);
    if (!row) {
      this.ledger.set(key, { status: 'sending', attempts: 1 });
      return true;
    }
    if (row.status === 'failed' && row.attempts < input.maxAttempts) {
      this.ledger.set(key, { status: 'sending', attempts: row.attempts + 1 });
      return true;
    }
    return false;
  }

  async finish(input: { target: DailyTarget; kind: DailyKind; status: DeliveryResult }) {
    const key = this.key(input.target.userCourseId, input.kind, input.target.day);
    const row = this.ledger.get(key);
    assert.ok(row, 'finish without claim');
    this.ledger.set(key, { ...row, status: input.status });
  }
}

function enrollment(id: number, startDate: string, extra: Partial<Enrollment> = {}): Enrollment {
  return { userCourseId: id, userId: id, telegramId: 1000 + id, day: 0, startDate, ...extra };
}

function recordingDeliver(results: Record<number, DeliveryResult[]> = {}) {
  const sent: { telegramId: number; day: number }[] = [];
  const deliver = async (target: DailyTarget): Promise<DeliveryResult> => {
    sent.push({ telegramId: target.telegramId, day: target.day });
    return results[target.telegramId]?.shift() ?? 'sent';
  };
  return { deliver, sent };
}

const RUN = { courseId: 1, courseSlug: 'healthy-joints', kind: 'lesson' as const, maxDay: 11 };

describe('runDailyKind', () => {
  it('sends each due person once, even when run again (catch-up after restart)', async () => {
    const store = new MemoryDailyStore([
      enrollment(1, '2026-11-25'), // day 3
      enrollment(2, '2026-11-27'), // day 1
      enrollment(3, '2026-11-10'), // day 18 — past the course
    ]);
    const { deliver, sent } = recordingDeliver();

    const first = await runDailyKind({ ...RUN, store, localDate: '2026-11-27', deliver });
    const second = await runDailyKind({ ...RUN, store, localDate: '2026-11-27', deliver });

    assert.equal(first.sent, 2);
    assert.equal(second.sent, 0);
    assert.deepEqual(sent, [
      { telegramId: 1001, day: 3 },
      { telegramId: 1002, day: 1 },
    ]);
  });

  it('never double-sends when two runs overlap', async () => {
    const store = new MemoryDailyStore([enrollment(1, '2026-11-25'), enrollment(2, '2026-11-26')]);
    const { deliver, sent } = recordingDeliver();

    await Promise.all([
      runDailyKind({ ...RUN, store, localDate: '2026-11-27', deliver }),
      runDailyKind({ ...RUN, store, localDate: '2026-11-27', deliver }),
    ]);

    assert.equal(sent.length, 2);
  });

  it('retries a failed send on later runs, up to the attempt limit', async () => {
    const store = new MemoryDailyStore([enrollment(1, '2026-11-25')]);
    const { deliver, sent } = recordingDeliver({ 1001: ['failed', 'failed', 'failed', 'sent'] });

    for (let i = 0; i < 5; i += 1) {
      await runDailyKind({ ...RUN, store, localDate: '2026-11-27', deliver });
    }

    assert.equal(sent.length, MAX_DAILY_ATTEMPTS);
    assert.deepEqual(store.ledger.get('1:lesson:3'), { status: 'failed', attempts: MAX_DAILY_ATTEMPTS });
  });

  it('does not retry someone who blocked the bot, and skips blocked people', async () => {
    const store = new MemoryDailyStore([
      enrollment(1, '2026-11-25'),
      enrollment(2, '2026-11-25', { blocked: true }),
    ]);
    const { deliver, sent } = recordingDeliver({ 1001: ['blocked'] });

    const first = await runDailyKind({ ...RUN, store, localDate: '2026-11-27', deliver });
    await runDailyKind({ ...RUN, store, localDate: '2026-11-27', deliver });

    assert.equal(first.blocked, 1);
    assert.deepEqual(sent, [{ telegramId: 1001, day: 3 }]);
  });

  it('keeps going when one delivery throws', async () => {
    const store = new MemoryDailyStore([enrollment(1, '2026-11-25'), enrollment(2, '2026-11-25')]);
    let calls = 0;
    const deliver = async (target: DailyTarget): Promise<DeliveryResult> => {
      calls += 1;
      if (target.telegramId === 1001) {
        throw new Error('db hiccup');
      }
      return 'sent';
    };

    const summary = await runDailyKind({ ...RUN, store, localDate: '2026-11-27', deliver });

    assert.equal(calls, 2);
    assert.equal(summary.failed, 1);
    assert.equal(summary.sent, 1);
  });

  it('records a skipped day so it is not re-evaluated every tick', async () => {
    const store = new MemoryDailyStore([enrollment(1, '2026-11-27')]);
    let calls = 0;
    const deliver = async (): Promise<DeliveryResult> => {
      calls += 1;
      return 'skipped';
    };

    await runDailyKind({ ...RUN, store, localDate: '2026-11-27', deliver });
    await runDailyKind({ ...RUN, store, localDate: '2026-11-27', deliver });

    assert.equal(calls, 1);
  });
});

// ---------------------------------------------------------------- delayed messages

class MemoryMessageStore implements ScheduledMessageStore {
  rows: (ScheduledMessage & { dueAt: Date; status: string; reason?: string; key: string })[] = [];
  private nextId = 1;

  constructor(private readonly now: () => Date) {}

  async schedule(message: NewScheduledMessage) {
    const key = dedupeKey(message);
    if (this.rows.some((r) => r.key === key)) {
      return;
    }
    this.rows.push({ ...message, id: this.nextId++, attempts: 0, status: 'pending', key });
  }

  async claimDue(limit: number) {
    const due = this.rows
      .filter((r) => r.status === 'pending' && r.dueAt <= this.now())
      .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
      .slice(0, limit);
    for (const row of due) {
      row.status = 'sending';
      row.attempts += 1;
    }
    return due.map(({ id, telegramId, kind, courseSlug, messageId, step, attempts }) => ({
      id,
      telegramId,
      kind,
      courseSlug,
      messageId,
      step,
      attempts,
    }));
  }

  async finish(id: number, status: 'sent' | 'failed' | 'skipped', reason?: string) {
    const row = this.rows.find((r) => r.id === id)!;
    row.status = status;
    row.reason = reason;
  }

  async retryLater(id: number, dueAt: Date, reason: string) {
    const row = this.rows.find((r) => r.id === id)!;
    row.status = 'pending';
    row.dueAt = dueAt;
    row.reason = reason;
  }

  async recoverInterrupted() {
    return 0;
  }

  async countDue() {
    return this.rows.filter((r) => r.status === 'pending' && r.dueAt <= this.now()).length;
  }

  async cancelForUser(telegramId: number) {
    this.rows = this.rows.filter((r) => r.telegramId !== telegramId);
  }
}

describe('processDueMessages', () => {
  const t0 = new Date('2026-11-27T10:00:00Z');

  function setup() {
    let now = t0;
    const store = new MemoryMessageStore(() => now);
    return {
      store,
      setNow: (d: Date) => {
        now = d;
      },
      now: () => now,
    };
  }

  async function add(store: MemoryMessageStore, telegramId: number, dueAt: Date) {
    await store.schedule({
      telegramId,
      kind: 'funnel',
      courseSlug: 'healthy-joints',
      messageId: 'followUp1',
      step: 0,
      dueAt,
    });
  }

  it('sends what is due (also after a restart) and leaves the rest', async () => {
    const { store, now } = setup();
    await add(store, 1, new Date(t0.getTime() - 60_000)); // was due while the bot was down
    await add(store, 2, new Date(t0.getTime() + 60_000));
    const handled: number[] = [];

    const summary = await processDueMessages({
      store,
      now,
      handle: async (m) => {
        handled.push(m.telegramId);
        return 'sent';
      },
    });

    assert.deepEqual(handled, [1]);
    assert.equal(summary.sent, 1);
    assert.equal(store.rows.find((r) => r.telegramId === 1)?.status, 'sent');
    assert.equal(store.rows.find((r) => r.telegramId === 2)?.status, 'pending');
  });

  it('stores the same follow-up for a person only once', async () => {
    const { store } = setup();
    await add(store, 1, t0);
    await add(store, 1, t0);
    assert.equal(store.rows.length, 1);
  });

  it('drops a message for someone who blocked the bot', async () => {
    const { store, now } = setup();
    await add(store, 1, t0);

    await processDueMessages({ store, now, handle: async () => 'blocked' });

    assert.deepEqual(
      store.rows.map((r) => [r.status, r.reason]),
      [['skipped', 'blocked']]
    );
  });

  it('retries a failed send later, then gives up', async () => {
    const { store, setNow, now } = setup();
    await add(store, 1, t0);
    const results: HandleResult[] = ['failed', 'failed', 'failed'];
    let calls = 0;
    const handle = async () => {
      calls += 1;
      return results.shift() ?? 'sent';
    };

    await processDueMessages({ store, now, handle });
    assert.equal(store.rows[0].status, 'pending');
    assert.equal(store.rows[0].dueAt.getTime(), t0.getTime() + RETRY_DELAY_MS);

    // Not due yet: nothing happens.
    await processDueMessages({ store, now, handle });
    assert.equal(calls, 1);

    setNow(new Date(t0.getTime() + RETRY_DELAY_MS));
    await processDueMessages({ store, now, handle });
    setNow(new Date(t0.getTime() + 2 * RETRY_DELAY_MS));
    await processDueMessages({ store, now, handle });

    assert.equal(calls, 3);
    assert.equal(store.rows[0].status, 'failed');
  });

  it('treats a throwing handler as a failed send', async () => {
    const { store, now } = setup();
    await add(store, 1, t0);

    const summary = await processDueMessages({
      store,
      now,
      handle: async () => {
        throw new Error('boom');
      },
    });

    assert.equal(summary.failed, 1);
    assert.equal(store.rows[0].status, 'pending');
  });
});

describe('follow-up planning', () => {
  const messages = {
    followUp1: { text: 'one' },
    reminder: { text: 'two', followUpMessages: [{ messageId: 'followUp1', delay: '2h' }] },
  };
  const t0 = new Date('2026-11-27T10:00:00Z');

  it('chains funnel steps and skips broken ones', () => {
    const steps = [
      { messageId: 'missing', delay: '5min' },
      { messageId: 'followUp1', delay: 'soon' },
      { messageId: 'followUp1', delay: '20min' },
    ];
    const skipped: string[] = [];

    const next = nextFunnelStep(steps, messages, 0, t0, (r) => skipped.push(r));

    assert.deepEqual(next, {
      step: 2,
      messageId: 'followUp1',
      dueAt: new Date(t0.getTime() + 20 * 60_000),
    });
    assert.equal(skipped.length, 2);
    assert.equal(nextFunnelStep(steps, messages, 3, t0), null);
  });

  it("plans a message's own follow-ups from its send time", () => {
    assert.deepEqual(planFollowUps(messages.reminder, messages, t0), [
      { messageId: 'followUp1', dueAt: new Date(t0.getTime() + 2 * 3_600_000) },
    ]);
    assert.deepEqual(planFollowUps(messages.followUp1, messages, t0), []);
  });
});
