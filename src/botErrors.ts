import type { Context } from 'telegraf';
import { logError } from './logging';

/**
 * Last resort for errors thrown out of update handlers. Logs the update type
 * and id only (never the update itself: it holds names, usernames and text),
 * then lets polling continue.
 */
export async function handleBotError(error: unknown, ctx: Context): Promise<void> {
  logError(`update:${ctx.updateType}:${ctx.update?.update_id ?? '?'}`, error);

  // Stop the spinner on the button the person pressed; ignore if the query expired.
  if (ctx.callbackQuery) {
    try {
      await ctx.answerCbQuery('⚠️ Помилка. Спробуй ще раз трохи пізніше.');
    } catch {
      // Query too old or already answered.
    }
  }
}
