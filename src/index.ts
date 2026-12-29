import { Telegraf, Context } from 'telegraf';
import { BOT_TOKEN } from './config';
import { db, initializeSchema, migrateTelegramIdToBigint } from './db';
import { runMigrations } from './db/migrations';
import { whitelistGuard } from './middleware';
import { registerCommands } from './commands';
import { startScheduler, type SchedulerHandle } from './scheduler';
import { startPlatformSync, type SyncHandle } from './platform/sync';
import { startMemberReminders, type MemberRemindersHandle } from './platform/memberReminders';
import { startHealthcheck, type HealthcheckHandle } from './healthcheck';
import { handleBotError } from './botErrors';
import { logError, logInfo } from './logging';

let bot: Telegraf<Context> | null = null;
let scheduler: SchedulerHandle | null = null;
let platformSync: SyncHandle | null = null;
let memberReminders: MemberRemindersHandle | null = null;
let healthcheck: HealthcheckHandle | null = null;

function shutdown(signal: string, exitCode: number): void {
  logInfo('process', `shutting down (${signal})`);
  scheduler?.stop();
  platformSync?.stop();
  memberReminders?.stop();
  healthcheck?.stop();
  try {
    bot?.stop(signal);
  } catch (error) {
    // bot.stop throws when polling never started.
    logError('process:stop', error);
  }
  process.exit(exitCode);
}

// A stray rejected promise must not take the whole bot down (Node's default is to exit).
process.on('unhandledRejection', (reason) => {
  logError('process:unhandledRejection', reason);
});

// After a synchronous throw nobody caught, state may be inconsistent: log and
// exit so Railway restarts a clean process. The scheduler ledger prevents
// duplicate sends after the restart.
process.on('uncaughtException', (error) => {
  logError('process:uncaughtException', error);
  shutdown('uncaughtException', 1);
});

process.once('SIGINT', () => shutdown('SIGINT', 0));
process.once('SIGTERM', () => shutdown('SIGTERM', 0));

async function startBot(): Promise<void> {
  try {
    logInfo('startup', 'initializing database schema');
    await initializeSchema();

    // Run one-off migration to ensure telegram_id columns are BIGINT on existing DBs.
    // Safe to keep during deploys; it becomes a no-op once columns are already BIGINT.
    await migrateTelegramIdToBigint();

    await runMigrations();

    bot = new Telegraf<Context>(BOT_TOKEN);

    // Without this, Telegraf rethrows handler errors, which stops polling and
    // exits the process — and the same update arrives again after the restart.
    bot.catch(handleBotError);

    bot.use(whitelistGuard);
    registerCommands(bot);

    platformSync = await startPlatformSync(bot);
    scheduler = await startScheduler(bot);
    memberReminders = startMemberReminders();
    healthcheck = startHealthcheck(() => db.query('SELECT 1'));

    // launch() resolves only when polling stops; it rejects on 401 / 409
    // (another process polls this token). Then exit and let Railway restart.
    await bot.launch(() => logInfo('startup', 'bot started (long polling)'));
  } catch (error) {
    logError('startup', error);
    scheduler?.stop();
    process.exit(1);
  }
}

void startBot();
