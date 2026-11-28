/**
 * Logging without personal data.
 *
 * Telegraf errors carry the whole request in `error.on.payload` (chat_id, text,
 * captions). pg errors carry row values in `detail`. Neither is printed here:
 * only the error class, a code and a short message.
 */

import { telegramErrorBody } from './delivery/telegramErrors';

const MAX_MESSAGE = 200;

function truncate(text: string): string {
  return text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE)}…` : text;
}

export function describeError(error: unknown): string {
  if (error === null || error === undefined) {
    return 'unknown error';
  }

  if (typeof error !== 'object') {
    return truncate(String(error));
  }

  const telegram = telegramErrorBody(error);
  if (telegram) {
    // Never err.on / err.message beyond this: `on.payload` holds chat_id and text.
    return truncate(`telegram ${telegram.code}: ${telegram.description}`);
  }

  const err = error as { name?: unknown; code?: unknown; message?: unknown; severity?: unknown };

  // pg DatabaseError: SQLSTATE code + message. `detail` holds row values — skip it.
  if (typeof err.code === 'string' && typeof err.severity === 'string') {
    const message = typeof err.message === 'string' ? err.message : '';
    return truncate(`db ${err.code}: ${message}`);
  }

  const name = typeof err.name === 'string' ? err.name : 'Error';
  const message = typeof err.message === 'string' ? err.message : '';
  const code = typeof err.code === 'string' ? ` ${err.code}` : '';
  return truncate(`${name}${code}: ${message}`);
}

export function logError(scope: string, error: unknown): void {
  console.error(`[${scope}] ${describeError(error)}`);
}

export function logWarn(scope: string, message: string): void {
  console.warn(`[${scope}] ${message}`);
}

export function logInfo(scope: string, message: string): void {
  console.log(`[${scope}] ${message}`);
}
