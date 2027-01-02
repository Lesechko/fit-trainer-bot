import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TelegramError } from 'telegraf';

import { describeError } from '../logging';
import { classifyTelegramError } from './telegramErrors';
import { safeSend, mapWithConcurrency, type SafeSendDeps } from './safeSend';
import { PAID_CONTENT, buildLessonButtons, sendLessonContent, type TelegramSender } from './paidContent';

function tgError(code: number, description: string, retryAfter?: number): TelegramError {
  return new TelegramError(
    {
      error_code: code,
      description,
      ...(retryAfter !== undefined ? { parameters: { retry_after: retryAfter } } : {}),
    },
    { method: 'sendMessage', payload: { chat_id: 987654321, text: 'Привіт, Олено' } }
  );
}

function fetchError(): Error {
  const err = new Error('request to https://api.telegram.org failed, reason: socket hang up');
  err.name = 'FetchError';
  return err;
}

function fakeDeps(overrides: Partial<SafeSendDeps> = {}) {
  const sleeps: number[] = [];
  const blocked: number[] = [];
  const deps: SafeSendDeps = {
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    markBlocked: async (id) => {
      blocked.push(id);
    },
    maxRetries: 3,
    maxWaitMs: 60_000,
    ...overrides,
  };
  return { deps, sleeps, blocked };
}

/** op that fails with the given errors in order, then succeeds. */
function failingThen(errors: unknown[]) {
  let calls = 0;
  const op = async () => {
    calls += 1;
    const next = errors.shift();
    if (next) {
      throw next;
    }
    return true;
  };
  return { op, calls: () => calls };
}

describe('classifyTelegramError', () => {
  it('treats 403 and "chat not found" as blocked', () => {
    assert.deepEqual(classifyTelegramError(tgError(403, 'Forbidden: bot was blocked by the user')), {
      kind: 'blocked',
    });
    assert.deepEqual(classifyTelegramError(tgError(400, 'Bad Request: chat not found')), {
      kind: 'blocked',
    });
  });

  it('reads retry_after from 429', () => {
    assert.deepEqual(classifyTelegramError(tgError(429, 'Too Many Requests', 7)), {
      kind: 'rate_limited',
      retryAfterSec: 7,
    });
  });

  it('retries 5xx and network errors, not other 400s', () => {
    assert.equal(classifyTelegramError(tgError(502, 'Bad Gateway')).kind, 'transient');
    assert.equal(classifyTelegramError(fetchError()).kind, 'transient');
    assert.equal(
      classifyTelegramError(tgError(400, 'Bad Request: message is too long')).kind,
      'fatal'
    );
    assert.equal(classifyTelegramError(new Error('boom')).kind, 'fatal');
  });
});

describe('safeSend', () => {
  it('waits retry_after on 429 and then succeeds', async () => {
    const { deps, sleeps, blocked } = fakeDeps();
    const { op, calls } = failingThen([tgError(429, 'Too Many Requests', 7)]);

    const outcome = await safeSend(1, 'test', op, deps);

    assert.deepEqual(outcome, { ok: true });
    assert.equal(calls(), 2);
    assert.deepEqual(sleeps, [7000]);
    assert.deepEqual(blocked, []);
  });

  it('caps a long retry_after', async () => {
    const { deps, sleeps } = fakeDeps({ maxWaitMs: 10_000 });
    const { op } = failingThen([tgError(429, 'Too Many Requests', 300)]);

    await safeSend(1, 'test', op, deps);

    assert.deepEqual(sleeps, [10_000]);
  });

  it('marks the person blocked on 403 and does not retry', async () => {
    const { deps, sleeps, blocked } = fakeDeps();
    const { op, calls } = failingThen([tgError(403, 'Forbidden: bot was blocked by the user')]);

    const outcome = await safeSend(42, 'test', op, deps);

    assert.deepEqual(outcome, { ok: false, reason: 'blocked' });
    assert.equal(calls(), 1);
    assert.deepEqual(blocked, [42]);
    assert.deepEqual(sleeps, []);
  });

  it('still reports blocked when marking fails', async () => {
    const { deps } = fakeDeps({
      markBlocked: async () => {
        throw new Error('db down');
      },
    });
    const { op } = failingThen([tgError(403, 'Forbidden: user is deactivated')]);

    assert.deepEqual(await safeSend(42, 'test', op, deps), { ok: false, reason: 'blocked' });
  });

  it('backs off on network errors and gives up after maxRetries', async () => {
    const { deps, sleeps } = fakeDeps();
    const { op, calls } = failingThen([
      tgError(502, 'Bad Gateway'),
      fetchError(),
      tgError(500, 'Internal Server Error'),
      tgError(502, 'Bad Gateway'),
    ]);

    const outcome = await safeSend(1, 'test', op, deps);

    assert.deepEqual(outcome, { ok: false, reason: 'failed' });
    assert.equal(calls(), 4);
    assert.deepEqual(sleeps, [1000, 2000, 4000]);
  });

  it('does not retry a bad request and never throws', async () => {
    const { deps, sleeps, blocked } = fakeDeps();
    const { op, calls } = failingThen([tgError(400, 'Bad Request: wrong file identifier')]);

    const outcome = await safeSend(1, 'test', op, deps);

    assert.deepEqual(outcome, { ok: false, reason: 'failed', refused: 'Bad Request: wrong file identifier' });
    assert.equal(calls(), 1);
    assert.deepEqual(sleeps, []);
    assert.deepEqual(blocked, []);
  });
});

describe('mapWithConcurrency', () => {
  it('keeps order and never exceeds the limit', async () => {
    let inFlight = 0;
    let peak = 0;
    const result = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
      return n * 10;
    });

    assert.deepEqual(result, [10, 20, 30, 40, 50, 60, 70]);
    assert.ok(peak <= 3);
  });
});

describe('sendLessonContent', () => {
  type Call = { method: string; chatId: unknown; extra: Record<string, unknown> };

  function fakeTelegram(failVideoWith?: unknown) {
    const calls: Call[] = [];
    const telegram = {
      sendVideo: async (chatId: unknown, _video: unknown, extra: Record<string, unknown>) => {
        calls.push({ method: 'sendVideo', chatId, extra });
        if (failVideoWith) {
          throw failVideoWith;
        }
        return {};
      },
      sendMessage: async (chatId: unknown, _text: unknown, extra: Record<string, unknown>) => {
        calls.push({ method: 'sendMessage', chatId, extra });
        return {};
      },
    } as unknown as TelegramSender;
    return { telegram, calls };
  }

  it('protects the video and the description', async () => {
    const { telegram, calls } = fakeTelegram();
    const { deps } = fakeDeps();
    const buttons = buildLessonButtons({
      courseId: 3,
      day: 5,
      trackCompletion: true,
      isCompleted: false,
      customButtons: [{ id: 'extra', text: 'Ще', action: { type: 'message', text: 'x' } }],
    });

    const outcome = await sendLessonContent(
      telegram,
      7,
      { videoFileId: 'FILE', caption: 'День 5', description: 'Опис', buttons },
      'test',
      deps
    );

    assert.deepEqual(outcome, { ok: true });
    assert.deepEqual(
      calls.map((c) => c.method),
      ['sendVideo', 'sendMessage']
    );
    for (const call of calls) {
      assert.equal(call.extra.protect_content, PAID_CONTENT.protect_content);
    }
    assert.deepEqual(calls[1].extra.reply_markup, {
      inline_keyboard: [
        [
          { text: '💪 Виконано!', callback_data: 'complete_3_5' },
          { text: 'Ще', callback_data: 'custom_3_5_extra' },
        ],
      ],
    });
  });

  it('stops after the video when the person blocked the bot', async () => {
    const { telegram, calls } = fakeTelegram(tgError(403, 'Forbidden: bot was blocked by the user'));
    const { deps, blocked } = fakeDeps();

    const outcome = await sendLessonContent(
      telegram,
      7,
      { videoFileId: 'FILE', caption: 'День 5', description: 'Опис', buttons: [] },
      'test',
      deps
    );

    assert.deepEqual(outcome, { ok: false, reason: 'blocked' });
    assert.equal(calls.length, 1);
    assert.deepEqual(blocked, [7]);
  });
});

describe('describeError', () => {
  it('drops the Telegram request payload (chat id, text)', () => {
    const text = describeError(tgError(403, 'Forbidden: bot was blocked by the user'));

    assert.equal(text, 'telegram 403: Forbidden: bot was blocked by the user');
    assert.ok(!text.includes('987654321'));
    assert.ok(!text.includes('Олено'));
  });

  it('drops pg row details', () => {
    const pgError = Object.assign(new Error('duplicate key value violates unique constraint "users_telegram_id_key"'), {
      code: '23505',
      severity: 'ERROR',
      detail: 'Key (telegram_id)=(555000111) already exists.',
    });

    const text = describeError(pgError);

    assert.ok(text.startsWith('db 23505: duplicate key'));
    assert.ok(!text.includes('555000111'));
  });
});
