/**
 * What a failed Bot API call means for delivery.
 *
 * - blocked: the person blocked the bot, deleted the account or never pressed
 *   Start. Retrying will not help; mark them inactive.
 * - rate_limited: 429. Wait `retry_after` seconds and retry.
 * - transient: network error or Telegram 5xx. Retry with backoff.
 * - fatal: anything else (bad request, bad file_id…). Do not retry.
 */
export type TelegramFailure =
  | { kind: 'blocked' }
  | { kind: 'rate_limited'; retryAfterSec: number }
  | { kind: 'transient' }
  | { kind: 'fatal' };

type MaybeTelegramError = {
  name?: unknown;
  code?: unknown;
  response?: {
    error_code?: unknown;
    description?: unknown;
    parameters?: { retry_after?: unknown };
  };
};

/**
 * Telegraf's TelegramError keeps `name === 'Error'`, so it is recognised by
 * its `response.error_code` (the Bot API error body).
 */
export function telegramErrorBody(
  error: unknown
): { code: number; description: string; retryAfter?: unknown } | null {
  if (!error || typeof error !== 'object') {
    return null;
  }
  const response = (error as MaybeTelegramError).response;
  if (!response || typeof response !== 'object' || typeof response.error_code !== 'number') {
    return null;
  }
  return {
    code: response.error_code,
    description: typeof response.description === 'string' ? response.description : '',
    retryAfter: response.parameters?.retry_after,
  };
}

const BLOCKED_400 = [
  'chat not found',
  'user not found',
  'peer_id_invalid',
  'bot was blocked',
  'user is deactivated',
];

const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
  'UND_ERR_SOCKET',
]);

export function classifyTelegramError(error: unknown): TelegramFailure {
  if (!error || typeof error !== 'object') {
    return { kind: 'fatal' };
  }

  const err = error as MaybeTelegramError;
  const body = telegramErrorBody(error);

  if (body) {
    const description = body.description.toLowerCase();

    if (body.code === 403) {
      return { kind: 'blocked' };
    }
    if (body.code === 400 && BLOCKED_400.some((needle) => description.includes(needle))) {
      return { kind: 'blocked' };
    }
    if (body.code === 429) {
      const raw = Number(body.retryAfter);
      const retryAfterSec = Number.isFinite(raw) && raw > 0 ? raw : 1;
      return { kind: 'rate_limited', retryAfterSec };
    }
    if (body.code >= 500) {
      return { kind: 'transient' };
    }
    return { kind: 'fatal' };
  }

  // node-fetch FetchError (Telegraf's HTTP client) and raw socket errors.
  if (err.name === 'FetchError' || err.name === 'AbortError') {
    return { kind: 'transient' };
  }
  if (typeof err.code === 'string' && TRANSIENT_NETWORK_CODES.has(err.code)) {
    return { kind: 'transient' };
  }

  return { kind: 'fatal' };
}
