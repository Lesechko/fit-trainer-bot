/**
 * Request signature for the platform's internal delivery API. Same format as
 * the platform (src/domain/delivery/signature.ts there) — change both together.
 *
 *   X-Margo-Sig = hex HMAC-SHA256(secret, "v1\n" + ts + "\n" + nonce + "\n" + METHOD + "\n" + path + "\n" + sha256hex(body))
 */
import { createHash, createHmac, randomBytes } from 'crypto';

export function sha256Hex(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex');
}

export function signDeliveryRequest(input: {
  secret: string;
  ts: number;
  nonce: string;
  method: string;
  path: string;
  body: string;
}): string {
  const canonical = ['v1', String(input.ts), input.nonce, input.method.toUpperCase(), input.path, sha256Hex(input.body)].join('\n');
  return createHmac('sha256', input.secret).update(canonical, 'utf8').digest('hex');
}

export function signedHeaders(input: { secret: string; method: string; path: string; body: string; now?: Date }): Record<string, string> {
  const ts = Math.floor((input.now ?? new Date()).getTime() / 1000);
  const nonce = randomBytes(16).toString('hex');
  return {
    'x-margo-ts': String(ts),
    'x-margo-nonce': nonce,
    'x-margo-sig': signDeliveryRequest({ secret: input.secret, ts, nonce, method: input.method, path: input.path, body: input.body }),
  };
}
