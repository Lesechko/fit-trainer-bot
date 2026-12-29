import { logError, logInfo, logWarn } from './logging';

/**
 * Tells Healthchecks.io every 5 minutes that the bot is alive. The ping goes
 * out only when the database answers and every work loop has finished a tick
 * lately; otherwise nothing is sent and Healthchecks raises the alarm.
 * Never throws: a failed ping is a log line.
 */
export const PING_EVERY_MS = 5 * 60_000;
/**
 * Not at once: a process that starts and dies in a loop must not look alive.
 * By then every loop has normally finished its first tick.
 */
export const FIRST_PING_AFTER_MS = 60_000;
export const PING_TIMEOUT_MS = 5_000;
export const DB_TIMEOUT_MS = 5_000;
/** Loops tick every 30 s; a big mailing with Telegram's 429 waits takes minutes. */
export const LOOP_STALE_AFTER_MS = 10 * 60_000;

export type LoopName = 'scheduler' | 'platform-sync';

/** Last finished tick per running loop; null until the first one ends. In memory. */
const loops = new Map<LoopName, Date | null>();

export function registerLoop(name: LoopName): void {
  loops.set(name, null);
}

export function recordLoopTick(name: LoopName, now: Date = new Date()): void {
  if (loops.has(name)) loops.set(name, now);
}

export function resetLoopsForTests(): void {
  loops.clear();
}

/** Loops that have not finished a tick within the limit. */
export function staleLoops(now: Date): LoopName[] {
  return [...loops]
    .filter(([, last]) => last === null || now.getTime() - last.getTime() > LOOP_STALE_AFTER_MS)
    .map(([name]) => name);
}

function isHttpUrl(value: string): boolean {
  try {
    return ['https:', 'http:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export type HealthcheckDeps = {
  url: string;
  /** Resolves when the database answered a trivial query. */
  checkDatabase: () => Promise<unknown>;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  dbTimeoutMs?: number;
  pingTimeoutMs?: number;
};

export type HealthcheckOutcome = 'pinged' | 'ping_failed' | 'loop_stale' | 'database_down';

export async function runHealthcheck(deps: HealthcheckDeps): Promise<HealthcheckOutcome> {
  const stale = staleLoops((deps.now ?? (() => new Date()))());
  if (stale.length > 0) {
    logWarn('healthcheck', `no ping: ${stale.join(', ')} has not finished a tick lately`);
    return 'loop_stale';
  }
  try {
    await withTimeout(deps.checkDatabase(), deps.dbTimeoutMs ?? DB_TIMEOUT_MS);
  } catch (error) {
    logError('healthcheck:database', error);
    return 'database_down';
  }
  try {
    const response = await (deps.fetchImpl ?? fetch)(deps.url, {
      method: 'POST',
      signal: AbortSignal.timeout(deps.pingTimeoutMs ?? PING_TIMEOUT_MS),
    });
    if (response.ok) return 'pinged';
    logWarn('healthcheck:ping', `answered ${response.status}`);
  } catch (error) {
    logError('healthcheck:ping', error);
  }
  return 'ping_failed';
}

export type HealthcheckHandle = { stop: () => void };

/** Off without a valid HEALTHCHECK_BOT_URL; the bot then works as before. */
export function startHealthcheck(
  checkDatabase: () => Promise<unknown>,
  url: string = process.env.HEALTHCHECK_BOT_URL?.trim() ?? ''
): HealthcheckHandle | null {
  if (!url) {
    logInfo('healthcheck', 'off (HEALTHCHECK_BOT_URL not set)');
    return null;
  }
  if (!isHttpUrl(url)) {
    logWarn('healthcheck', 'off (HEALTHCHECK_BOT_URL is not a http(s) address)');
    return null;
  }
  // Every step inside has its own timeout, far below the interval: runs never overlap.
  const run = () => void runHealthcheck({ url, checkDatabase });
  let interval: NodeJS.Timeout | undefined;
  const first = setTimeout(() => {
    run();
    interval = setInterval(run, PING_EVERY_MS);
  }, FIRST_PING_AFTER_MS);
  logInfo('healthcheck', `on (every ${PING_EVERY_MS / 60_000} min)`);
  return {
    stop: () => {
      clearTimeout(first);
      clearInterval(interval);
    },
  };
}
