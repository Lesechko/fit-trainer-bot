import { Context, Telegraf } from 'telegraf';
import { ADMIN_ID } from '../config';
import { COURSES } from '../config';
import { NEW_USER_ENROLLMENT_NOTIFICATION, NEW_INSTAGRAM_USER_NOTIFICATION } from '../messages';
import { formatUserDisplayName } from './userHelpers';
import { logError } from '../logging';

export function isAdmin(ctx: Context): boolean {
  return Boolean(ADMIN_ID && ctx.from && ctx.from.id === ADMIN_ID);
}

export async function notifyAdminNewEnrollment(
  bot: Telegraf<Context>,
  user: {
    telegram_id: number;
    username: string | null;
    first_name: string | null;
    last_name: string | null;
  },
  courseSlug: string,
  startDate: string
): Promise<void> {
  if (!ADMIN_ID) {
    console.log('ADMIN_ID not set, skipping notification');
    return;
  }

  try {
    const courseConfig = COURSES.find((c) => c.slug === courseSlug);
    const courseTitle = courseConfig?.title || courseSlug;

    const userDisplayName = formatUserDisplayName(user);

    const notificationMessage = NEW_USER_ENROLLMENT_NOTIFICATION(
      userDisplayName,
      user.telegram_id,
      courseTitle,
      courseSlug,
      startDate
    );

    await bot.telegram.sendMessage(ADMIN_ID, notificationMessage);
  } catch (error) {
    logError('userService:failed-to-send-admin', error);
  }
}

export async function notifyAdminNewInstagramUser(
  bot: Telegraf<Context>,
  user: {
    telegram_id: number;
    username: string | null;
    first_name: string | null;
    last_name: string | null;
  },
  funnelName: string,
  courseTitle: string
): Promise<void> {
  if (!ADMIN_ID) {
    return;
  }
  try {
    const userDisplayName = formatUserDisplayName(user);
    const message = NEW_INSTAGRAM_USER_NOTIFICATION(
      userDisplayName,
      user.telegram_id,
      funnelName,
      courseTitle
    );
    await bot.telegram.sendMessage(ADMIN_ID, message);
  } catch (error) {
    logError('userService:failed-to-send-admin', error);
  }
}
