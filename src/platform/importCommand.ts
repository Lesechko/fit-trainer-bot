import { Context } from 'telegraf';
import { COURSES } from '../config';
import { db } from '../db';
import { logError } from '../logging';
import { buildCatalogExport } from '../scripts/exportCatalog';
import { platformRequest } from './client';
import { isPlatformSyncEnabled } from './config';

type ImportSummary = {
  planned: Record<string, number>;
  inserted: Record<string, number> | null;
  report: Record<string, unknown>;
};

/**
 * /importplatform — dry run; /importplatform confirm — write.
 * Sends this bot's course (code catalog + course_videos + user_courses with
 * Telegram ids) to the platform over the signed internal API. The reply in
 * the admin chat holds counts only.
 */
export async function importPlatformCommandCallback(ctx: Context): Promise<unknown> {
  if (!isPlatformSyncEnabled()) {
    return ctx.reply('⚠️ Зв’язок із платформою не налаштовано (PLATFORM_API_URL, DELIVERY_API_SECRET).');
  }
  const text = ctx.message && 'text' in ctx.message ? ctx.message.text : '';
  const confirm = text.trim().split(/\s+/)[1] === 'confirm';
  try {
    const courses = await db.query<{ id: number; slug: string }>('SELECT id, slug FROM courses ORDER BY id');
    const videos = await db.query<{ id: number; course_id: number; day: number; file_id: string; video_type: string | null }>(
      'SELECT id, course_id, day, file_id, video_type FROM course_videos ORDER BY id'
    );
    const enrollments = await db.query<{ id: number; course_id: number; telegram_id: string; start_date: string }>(
      `SELECT uc.id, uc.course_id, u.telegram_id::text AS telegram_id, uc.start_date
         FROM user_courses uc JOIN users u ON u.id = uc.user_id ORDER BY uc.id`
    );
    const res = await platformRequest<ImportSummary>('POST', '/legacy-import', {
      confirm,
      catalog: buildCatalogExport(COURSES),
      bot: {
        courses: courses.rows.map((c) => ({ id: Number(c.id), slug: c.slug })),
        videos: videos.rows.map((v) => ({
          id: Number(v.id),
          courseId: Number(v.course_id),
          day: Number(v.day),
          fileId: v.file_id,
          videoType: v.video_type ?? 'daily',
        })),
        enrollments: enrollments.rows.map((r) => ({
          userCourseId: Number(r.id),
          courseId: Number(r.course_id),
          telegramId: String(r.telegram_id),
          startDate: String(r.start_date).slice(0, 10),
        })),
      },
    });
    if (!res.ok || !res.data) {
      return ctx.reply(`⚠️ Імпорт не вдався: ${res.ok ? 'порожня відповідь' : res.error}`);
    }
    const s = res.data;
    const counts = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `${k}: ${v}`).join(', ');
    return ctx.reply(
      [
        confirm ? '✅ Імпорт виконано (нові рядки):' : '🔎 Пробний запуск — нічого не записано. Для запису: /importplatform confirm',
        `Заплановано — ${counts(s.planned)}`,
        s.inserted ? `Вставлено — ${counts(s.inserted)}` : null,
        `Звіт — ${JSON.stringify(s.report)}`,
      ]
        .filter(Boolean)
        .join('\n')
    );
  } catch (error) {
    logError('admin:importplatform', error);
    return ctx.reply('⚠️ Імпорт не вдався. Деталі в логах.');
  }
}
