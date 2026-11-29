/**
 * Platform link (env of the bot service). Both off = the bot works exactly as
 * before, from its own code catalog.
 *
 * - PLATFORM_API_URL + DELIVERY_API_SECRET: sync is on (commands, events,
 *   heartbeat, media library). Secret ≥ 32 chars, same as the platform's.
 * - PLATFORM_CATALOG=true: lessons, schedule and «Купити» come from the
 *   platform catalog (cached in this database).
 */
export type PlatformConfig = {
  apiUrl: string | null;
  secret: string | null;
  catalogEnabled: boolean;
};

export function readPlatformConfig(env: Record<string, string | undefined> = process.env): PlatformConfig {
  const apiUrl = env.PLATFORM_API_URL?.trim().replace(/\/+$/, '') || null;
  const secret = env.DELIVERY_API_SECRET?.trim() || null;
  const usable = Boolean(apiUrl && /^https?:\/\//.test(apiUrl) && secret && secret.length >= 32);
  return {
    apiUrl: usable ? apiUrl : null,
    secret: usable ? secret : null,
    catalogEnabled: usable && env.PLATFORM_CATALOG?.trim().toLowerCase() === 'true',
  };
}

export const platformConfig = readPlatformConfig();

export function isPlatformSyncEnabled(config: PlatformConfig = platformConfig): boolean {
  return Boolean(config.apiUrl && config.secret);
}
