import { Context, Telegraf } from 'telegraf';
import { message } from 'telegraf/filters';
import {
  startCommandCallback,
  redeemCommandCallback,
  lessonCompletionCallback,
  disabledButtonCallback,
  restartCourseCallback,
  cancelRestartCallback,
  startDay1Callback,
  reviewCompletionCallback,
  instagramVideoCallback,
  instagramFeedbackCallback,
} from './commands/user';
import { customButtonCallback } from './commands/user/customButtons';
import { difficultyChoiceCallback } from './commands/user/difficultyChoice';
import {
  genAccessCodeCommandCallback,
  listUsersCommandCallback,
  listUsersPaginationCallback,
  listSiteUsersCommandCallback,
  listSiteUsersPaginationCallback,
  listCoursesCommandCallback,
  setCourseContextCommandCallback,
  syncCoursesFromConfigCommandCallback,
  contextCommandCallback,
  removeUserCommandCallback,
  deleteUserCommandCallback,
  sendDayToUserCommandCallback,
} from './commands/admin';
import {
  videoUploadCallback,
  listVideosCommandCallback,
  addVideoCommandCallback,
  addReferenceVideoCommandCallback,
  delVideoCommandCallback,
  sendVideoBroadcastCommandCallback,
  getVideoByIdCommandCallback,
} from './commands/videos';
import { sendDailyCommandCallback } from './commands/misc';
import { ADMIN_COMMANDS_HELP } from './messages';
import { adminGuard } from './commands/helpers';
import { platformConfig } from './platform/config';
import { blockButtonCallback } from './platform/lessons';
import { importPlatformCommandCallback } from './platform/importCommand';
import { PLATFORM_MANAGED } from './messages';

/** With PLATFORM_CATALOG on, courses and videos are edited in the platform admin. */
function platformManaged<T extends Context>(callback: (ctx: T) => unknown): (ctx: T) => unknown {
  return (ctx: T) => (platformConfig.catalogEnabled ? ctx.reply(PLATFORM_MANAGED) : callback(ctx));
}

export function registerCommands(bot: Telegraf<Context>) {
  // User commands
  bot.start(startCommandCallback(bot));
  bot.command('redeem', redeemCommandCallback(bot));

  // Callback handlers
  bot.action(/^complete_\d+_\d+$/, lessonCompletionCallback);
  bot.action('disabled', disabledButtonCallback);
  bot.action(/^restart_\d+_.+$/, (ctx) => restartCourseCallback(bot, ctx));
  bot.action('cancel_restart', cancelRestartCallback);
  bot.action(/^start_day_1_\d+$/, (ctx) => startDay1Callback(bot, ctx));
  bot.action(/^custom_\d+_\d+_.+$/, (ctx) => customButtonCallback(bot, ctx));
  bot.action(/^difficulty_\d+_\d+_(easy|hard)$/, (ctx) => difficultyChoiceCallback(bot, ctx));
  bot.action(/^review_completed_\d+$/, (ctx) => reviewCompletionCallback(bot, ctx));
  bot.action(/^instagram_video_.+$/, (ctx) => instagramVideoCallback(bot, ctx));
  bot.action(/^instagram_feedback_.+$/, (ctx) => instagramFeedbackCallback(bot, ctx));
  bot.action(/^ib:/, (ctx) => blockButtonCallback(bot, ctx));
  bot.action(/^listusers_page_\d+/, adminGuard(listUsersPaginationCallback));
  bot.action(/^listsiteusers_page_\d+/, adminGuard(listSiteUsersPaginationCallback));

  // Admin course management
  bot.command('genaccess', adminGuard(platformManaged(genAccessCodeCommandCallback)));
  bot.command('listusers', adminGuard(listUsersCommandCallback));
  bot.command('listsiteusers', adminGuard(listSiteUsersCommandCallback));
  bot.command('removeuser', adminGuard(removeUserCommandCallback));
  bot.command('deleteuser', adminGuard(deleteUserCommandCallback));
  bot.command('sendday', adminGuard(sendDayToUserCommandCallback(bot)));
  bot.command('courses', adminGuard(listCoursesCommandCallback));
  bot.command('setcourse', adminGuard(setCourseContextCommandCallback));
  bot.command('synccourses', adminGuard(platformManaged(syncCoursesFromConfigCommandCallback)));
  bot.command('context', adminGuard(contextCommandCallback));
  bot.command('importplatform', adminGuard(importPlatformCommandCallback));

  // Video management commands
  bot.on(message('video'), videoUploadCallback);
  bot.command('listvideos', adminGuard(listVideosCommandCallback));
  bot.command('getvideo', adminGuard(getVideoByIdCommandCallback));
  bot.command('addvideo', adminGuard(platformManaged(addVideoCommandCallback)));
  bot.command('addref', adminGuard(platformManaged(addReferenceVideoCommandCallback)));
  bot.command('delvideo', adminGuard(platformManaged(delVideoCommandCallback)));
  bot.command('sendvideo', adminGuard(sendVideoBroadcastCommandCallback));

  // Misc commands
  bot.command('senddaily', adminGuard(sendDailyCommandCallback(bot)));

  // Admin help
  bot.command('helpadmin', adminGuard((ctx) => {
    return ctx.reply(ADMIN_COMMANDS_HELP);
  }));
}
