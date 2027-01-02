import { logError, logWarn } from '../logging';
import { classifyTelegramError, telegramErrorBody } from './telegramErrors';

export type SendOutcome =
  | { ok: true }
  /** `refused`: Telegram's answer to a malformed request (400). The same request never succeeds. */
  | { ok: false; reason: 'blocked' | 'failed'; refused?: string };

export type SafeSendDeps = {
  sleep: (ms: number) => Promise<void>;
  /** Mark the person inactive after 403 / chat not found. Must not throw for the caller. */
  markBlocked: (telegramId: number) => Promise<void>;
  /** Retries after the first attempt (429 and transient errors). */
  maxRetries: number;
  /** Longest single wait for 429 / backoff. */
  maxWaitMs: number;
};

export async function markUserBlocked(telegramId: number): Promise<void> {
  // Lazy: keeps this module importable in unit tests without DATABASE_URL.
  const { db } = await import('../db');
  await db.query(
    'UPDATE users SET blocked_at = NOW() WHERE telegram_id = $1 AND blocked_at IS NULL',
    [telegramId]
  );
}

export const defaultSafeSendDeps: SafeSendDeps = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  markBlocked: markUserBlocked,
  maxRetries: 3,
  maxWaitMs: 60_000,
};

/**
 * Runs one Bot API call for a person and never throws.
 *
 * - 429: waits `retry_after` (capped) and retries.
 * - network / 5xx: exponential backoff, then retries.
 * - 403 / chat not found: marks the person blocked, no retry.
 * - anything else: logged without personal data, no retry.
 *
 * `scope` goes into the log line; it must not contain personal data.
 */
export async function safeSend(
  telegramId: number,
  scope: string,
  op: () => Promise<unknown>,
  deps: SafeSendDeps = defaultSafeSendDeps
): Promise<SendOutcome> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await op();
      return { ok: true };
    } catch (error) {
      const failure = classifyTelegramError(error);

      if (failure.kind === 'blocked') {
        try {
          await deps.markBlocked(telegramId);
        } catch (markError) {
          logError(`${scope}:mark-blocked`, markError);
        }
        logWarn(scope, 'recipient blocked the bot or chat not found');
        return { ok: false, reason: 'blocked' };
      }

      const canRetry = attempt < deps.maxRetries;

      if (failure.kind === 'rate_limited' && canRetry) {
        await deps.sleep(Math.min(failure.retryAfterSec * 1000, deps.maxWaitMs));
        continue;
      }

      if (failure.kind === 'transient' && canRetry) {
        await deps.sleep(Math.min(1000 * 2 ** attempt, deps.maxWaitMs));
        continue;
      }

      logError(scope, error);
      const body = telegramErrorBody(error);
      return { ok: false, reason: 'failed', ...(body?.code === 400 ? { refused: body.description.slice(0, 150) } : {}) };
    }
  }
}

/**
 * Runs `fn` over `items` with at most `limit` in flight. Keeps a burst of
 * daily sends well under Telegram's ~30 messages/second.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;

  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index]);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}
