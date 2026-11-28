import { platformConfig, type PlatformConfig } from './config';
import { signedHeaders } from './signature';

export const API_BASE_PATH = '/api/internal/delivery/telegram';

export type PlatformResponse<T> =
  | { ok: true; status: number; data: T | null }
  | { ok: false; status: number | null; error: string };

/** Signed request to the platform. Never throws; 10 s timeout. */
export async function platformRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  body: unknown = undefined,
  config: PlatformConfig = platformConfig,
  fetchImpl: typeof fetch = fetch
): Promise<PlatformResponse<T>> {
  if (!config.apiUrl || !config.secret) {
    return { ok: false, status: null, error: 'not_configured' };
  }
  const fullPath = `${API_BASE_PATH}${path}`;
  const raw = body === undefined ? '' : JSON.stringify(body);
  try {
    const response = await fetchImpl(`${config.apiUrl}${fullPath}`, {
      method,
      headers: {
        ...signedHeaders({ secret: config.secret, method, path: fullPath, body: raw }),
        ...(raw ? { 'content-type': 'application/json' } : {}),
      },
      body: raw || undefined,
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 304) {
      return { ok: true, status: 304, data: null };
    }
    if (!response.ok) {
      const err = (await response.json().catch(() => ({}))) as { error?: string };
      return { ok: false, status: response.status, error: err.error ?? `http_${response.status}` };
    }
    return { ok: true, status: response.status, data: (await response.json()) as T };
  } catch (error) {
    return { ok: false, status: null, error: error instanceof Error ? error.name : 'network' };
  }
}
