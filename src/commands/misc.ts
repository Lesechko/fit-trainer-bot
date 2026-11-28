import { Context, Telegraf } from 'telegraf';
import {
  SEND_DAILY_START,
  SEND_DAILY_SUMMARY,
  SEND_DAILY_ERROR,
} from '../messages';
import { sendTodaysLessonsNow } from '../scheduler';
import { logError } from '../logging';

/**
 * /senddaily — sends today's lesson to everyone who has not got it yet.
 * Safe to repeat: people who already received today's lesson are skipped.
 */
export function sendDailyCommandCallback(bot: Telegraf<Context>) {
  return async (ctx: Context) => {
    await ctx.reply(SEND_DAILY_START);

    try {
      const summary = await sendTodaysLessonsNow(bot);
      await ctx.reply(SEND_DAILY_SUMMARY(summary.sent, summary.failed, summary.blocked));
    } catch (error) {
      logError('admin:senddaily', error);
      await ctx.reply(SEND_DAILY_ERROR);
    }
  };
}
