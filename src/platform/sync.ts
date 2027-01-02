import { Context, Telegraf } from 'telegraf';
import { recordLoopTick, registerLoop } from '../healthcheck';
import { logError, logInfo, logWarn } from '../logging';
import { readSchedulerEnv } from '../scheduler/settings';
import { getCachedCatalog, loadCatalogFromDb, refreshCatalog } from './catalogStore';
import { platformRequest } from './client';
import { pullCommands } from './commands';
import { isPlatformSyncEnabled, platformConfig } from './config';
import { flushPlatformEvents } from './outbox';
import { notifyProblems } from './problems';
import { getDeliveryHealth, heartbeatHealth, type DeliveryHealth } from '../scheduler/health';

const TICK_MS = 30_000;
const CATALOG_EVERY_TICKS = 10; // 5 min
const HEARTBEAT_EVERY_TICKS = 120; // 1 h
const BOT_VERSION = process.env.npm_package_version ?? 'unknown';

export type SyncHandle = { stop: () => void };

/**
 * Pull + ack commands every 30 s, push events, refresh the catalog every
 * 5 min, heartbeat every hour. Off unless PLATFORM_API_URL and
 * DELIVERY_API_SECRET are set. While DELIVERY_PAUSED, commands are not taken
 * (they wait on the platform), so nobody gets a message.
 */
export async function startPlatformSync(bot: Telegraf<Context>): Promise<SyncHandle | null> {
  if (!isPlatformSyncEnabled()) {
    logInfo('platform', 'sync off (PLATFORM_API_URL / DELIVERY_API_SECRET not set)');
    return null;
  }
  const paused = readSchedulerEnv().paused;
  await loadCatalogFromDb().catch((error) => logError('platform:catalog', error));
  logInfo('platform', `sync on, catalog ${platformConfig.catalogEnabled ? 'from platform' : 'from code'}${paused ? ', commands held (DELIVERY_PAUSED)' : ''}`);

  let tickNo = 0;
  let lastReportedState: DeliveryHealth['state'] | null = null;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      if (tickNo % CATALOG_EVERY_TICKS === 0) await refreshCatalog();
      if (!paused) await pullCommands(bot);
      await flushPlatformEvents();
      await notifyProblems(bot).catch((error) => logError('platform:problem-notice', error));
      // Hourly, and at once when delivery health changes (so the admin page shows «з помилкою»).
      const health = getDeliveryHealth();
      if (tickNo % HEARTBEAT_EVERY_TICKS === 0 || health.state !== lastReportedState) {
        const hb = await platformRequest('POST', '/heartbeat', {
          botVersion: BOT_VERSION,
          contentVersion: getCachedCatalog()?.version ?? null,
          ...heartbeatHealth(health),
        });
        if (!hb.ok) logWarn('platform:heartbeat', hb.error);
        else lastReportedState = health.state;
      }
    } catch (error) {
      logError('platform:sync', error);
    } finally {
      tickNo += 1;
      running = false;
      recordLoopTick('platform-sync');
    }
  };
  registerLoop('platform-sync');
  const timer = setInterval(() => void tick(), TICK_MS);
  void tick();
  return { stop: () => clearInterval(timer) };
}
