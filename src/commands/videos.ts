import { Context } from 'telegraf';
import type { Message } from 'telegraf/types';
import { QueryResult } from 'pg';
import { CourseVideoRow } from '../types';
import { PAID_CONTENT } from '../delivery/paidContent';
import { isPlatformSyncEnabled } from '../platform/config';
import { platformRequest } from '../platform/client';
import { MEDIA_SAVED, MEDIA_SAVE_FAILED } from '../messages';
import { mapWithConcurrency, safeSend } from '../delivery/safeSend';
import { logError } from '../logging';
import {
  LISTVIDEOS_ERROR,
  LISTVIDEOS_EMPTY,
  listVideos,
  ADDVIDEO_USAGE,
  ADDVIDEO_ERROR,
  ADDVIDEO_SUCCESS,
  ADDREFERENCE_USAGE,
  DELVIDEO_USAGE,
  DELVIDEO_ERROR,
  DELVIDEO_SUCCESS,
  DELVIDEO_NOT_FOUND,
  GETVIDEO_USAGE,
  GETVIDEO_NOT_FOUND,
  GETVIDEO_ERROR,
  GETVIDEO_SUCCESS,
  SENDVIDEO_USAGE,
  SENDVIDEO_START,
  SENDVIDEO_DONE,
  SENDVIDEO_ERROR,
} from '../messages';
import { isAdmin } from '../services/userService';
import { db } from '../db';
import {
  getCommandParts,
  getAdminCourseContext,
} from './helpers';

/**
 * Admin command: /getvideo <id>
 * Fetches a video by its database ID from course_videos and sends it to the admin.
 * Video IDs can be seen in /listvideos.
 */
export async function getVideoByIdCommandCallback(ctx: Context) {
  const parts = getCommandParts(ctx);
  if (parts.length !== 2) {
    return ctx.reply(GETVIDEO_USAGE);
  }

  const id = Number(parts[1]);
  if (!Number.isFinite(id) || id < 1) {
    return ctx.reply(GETVIDEO_USAGE);
  }

  try {
    const res: QueryResult<{ file_id: string }> = await db.query(
      'SELECT file_id FROM course_videos WHERE id = $1',
      [id]
    );

    if (!res.rows?.length || !res.rows[0]?.file_id) {
      return ctx.reply(GETVIDEO_NOT_FOUND(id));
    }

    const fileId = res.rows[0].file_id;
    const telegramId = ctx.from!.id;

    await ctx.telegram.sendVideo(telegramId, fileId);
    return ctx.reply(GETVIDEO_SUCCESS(id));
  } catch (e) {
    logError('videos:getvideobyid-error', e);
    return ctx.reply(GETVIDEO_ERROR);
  }
}

export async function videoUploadCallback(ctx: Context) {
  const message = ctx.message as Message.VideoMessage | undefined;
  const video = message?.video;

  if (!video?.file_id || !isAdmin(ctx)) {
    return;
  }
  await ctx.reply(video.file_id);
  // Media library on the platform: the editor picks videos from there.
  if (isPlatformSyncEnabled()) {
    const saved = await platformRequest('POST', '/media', {
      fileId: video.file_id,
      fileUniqueId: video.file_unique_id,
      title: message?.caption?.trim() || video.file_name || '',
      durationSec: video.duration ?? null,
    });
    await ctx.reply(saved.ok ? MEDIA_SAVED : MEDIA_SAVE_FAILED);
  }
}

export async function listVideosCommandCallback(ctx: Context) {
  try {
    const adminContext = await getAdminCourseContext(ctx.from!.id);
    if (!adminContext?.course_id) {
      return ctx.reply('⚠️ Спочатку встанови курс командою /setcourse <slug>');
    }

    const result: QueryResult<CourseVideoRow & { slug: string }> =
      await db.query(
        'SELECT cv.id, cv.day, cv.file_id, cv.video_type, c.slug FROM course_videos cv JOIN courses c ON c.id = cv.course_id WHERE cv.course_id = $1 ORDER BY cv.video_type, cv.day',
        [adminContext.course_id]
      );
    const rows = result.rows;

    if (!rows || rows.length === 0) {
      return ctx.reply(LISTVIDEOS_EMPTY);
    }

    const list = rows
      .map((r) => {
        const typeLabel = r.video_type === 'reference' ? ' [reference]' : '';
        return `День ${r.day}${typeLabel}: ID ${r.id} (${r.file_id.substring(0, 20)}...)`;
      })
      .join('\n');
    return ctx.reply(listVideos(list));
  } catch (err) {
    logError('videos', err);
    void ctx.reply(LISTVIDEOS_ERROR);
  }
}

export async function addVideoCommandCallback(ctx: Context) {
  const parts = getCommandParts(ctx);
  
  // Format: /addvideo <day> <file_id> - daily video for that day
  if (parts.length !== 3) {
    return ctx.reply(ADDVIDEO_USAGE);
  }

  const day = Number(parts[1]);
  const fileId = parts[2];
  
  // Validate day number
  if (!Number.isFinite(day) || day < 1) {
    return ctx.reply('⚠️ День має бути додатнім числом (1, 2, 3, ...)');
  }

  try {
    const adminContext = await getAdminCourseContext(ctx.from!.id);
    if (!adminContext?.course_id) {
      return ctx.reply('⚠️ Спочатку встанови курс командою /setcourse <slug>');
    }

    // Insert daily video, overwrite if exists for same course_id, day, and video_type
    const result: QueryResult<{ id: number }> = await db.query(
      'INSERT INTO course_videos (course_id, day, file_id, video_type) VALUES ($1, $2, $3, $4) ON CONFLICT (course_id, day, video_type) DO UPDATE SET file_id = EXCLUDED.file_id RETURNING id',
      [adminContext.course_id, day, fileId, 'daily']
    );

    if (result.rowCount && result.rowCount > 0) {
      const videoId = result.rows[0]?.id;
      if (videoId) {
        void ctx.reply(ADDVIDEO_SUCCESS(day) + ` (ID: ${videoId})`);
      }
    }
  } catch (err) {
    logError('videos', err);
    void ctx.reply(ADDVIDEO_ERROR);
  }
}

export async function addReferenceVideoCommandCallback(ctx: Context) {
  const parts = getCommandParts(ctx);
  
  // Format: /addref <file_id> - reference video (no day needed)
  if (parts.length !== 2) {
    return ctx.reply(ADDREFERENCE_USAGE);
  }

  const fileId = parts[1];

  try {
    const adminContext = await getAdminCourseContext(ctx.from!.id);
    if (!adminContext?.course_id) {
      return ctx.reply('⚠️ Спочатку встанови курс командою /setcourse <slug>');
    }

    // Find the next available day number for reference videos (start from 1000)
    const maxDayRes: QueryResult<{ max_day: number | null }> = await db.query(
      'SELECT MAX(day) as max_day FROM course_videos WHERE course_id = $1 AND video_type = $2',
      [adminContext.course_id, 'reference']
    );
    const maxDay = maxDayRes.rows[0]?.max_day;
    const day = maxDay && maxDay >= 1000 ? maxDay + 1 : 1000;

    // Insert reference video
    const result: QueryResult<{ id: number }> = await db.query(
      'INSERT INTO course_videos (course_id, day, file_id, video_type) VALUES ($1, $2, $3, $4) ON CONFLICT (course_id, day, video_type) DO UPDATE SET file_id = EXCLUDED.file_id RETURNING id',
      [adminContext.course_id, day, fileId, 'reference']
    );

    if (result.rowCount && result.rowCount > 0) {
      const videoId = result.rows[0]?.id;
      if (videoId) {
        void ctx.reply(`✅ Reference відео додано (ID: ${videoId})`);
      }
    }
  } catch (err) {
    logError('videos', err);
    void ctx.reply(ADDVIDEO_ERROR);
  }
}

export async function delVideoCommandCallback(ctx: Context) {
  const parts = getCommandParts(ctx);
  if (parts.length !== 2) {
    return ctx.reply(DELVIDEO_USAGE);
  }

  const day = Number(parts[1]);

  // Allow any positive day number
  if (!Number.isFinite(day) || day < 1) {
    return ctx.reply('⚠️ День має бути додатнім числом (1, 2, 3, ...)');
  }

  try {
    const adminContext = await getAdminCourseContext(ctx.from!.id);
    if (!adminContext?.course_id) {
      return ctx.reply('⚠️ Спочатку встанови курс командою /setcourse <slug>');
    }

    const result: QueryResult = await db.query(
      'DELETE FROM course_videos WHERE course_id = $1 AND day = $2',
      [adminContext.course_id, day]
    );

    if (result.rowCount && result.rowCount > 0) {
      void ctx.reply(DELVIDEO_SUCCESS(day));
    } else {
      void ctx.reply(DELVIDEO_NOT_FOUND(day));
    }
  } catch (err) {
    logError('videos', err);
    void ctx.reply(DELVIDEO_ERROR);
  }
}

export async function sendVideoBroadcastCommandCallback(ctx: Context) {
  const parts = getCommandParts(ctx);
  if (parts.length !== 2) {
    return ctx.reply(SENDVIDEO_USAGE);
  }

  const fileId = parts[1];
  await ctx.reply(SENDVIDEO_START);

  try {
    const adminContext = await getAdminCourseContext(ctx.from!.id);
    if (!adminContext?.course_id) {
      return ctx.reply('⚠️ Спочатку встанови курс командою /setcourse <slug>');
    }

    const res: QueryResult<{ telegram_id: string | number }> = await db.query(
      'SELECT u.telegram_id FROM users u JOIN user_courses uc ON u.id = uc.user_id WHERE uc.course_id = $1 AND u.blocked_at IS NULL',
      [adminContext.course_id]
    );

    // safeSend: retries 429 / network errors, marks blocked people, never throws.
    const outcomes = await mapWithConcurrency(res.rows, 5, (u) => {
      const telegramId = Number(u.telegram_id);
      return safeSend(telegramId, 'admin:sendvideo', () =>
        ctx.telegram.sendVideo(telegramId, fileId, PAID_CONTENT)
      );
    });
    const sent = outcomes.filter((o) => o.ok).length;

    await ctx.reply(SENDVIDEO_DONE(sent));
  } catch (e) {
    logError('admin:sendvideo', e);
    await ctx.reply(SENDVIDEO_ERROR);
  }
}
