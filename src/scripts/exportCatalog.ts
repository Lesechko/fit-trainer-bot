/**
 * Prints the course catalog that lives in this repo's code (texts, days,
 * schedule, video ids) as JSON, for the platform's intensives import.
 * No database, no BOT_TOKEN, no Telegram: it imports the course modules only.
 *
 *   npm run export:catalog > catalog.json
 */
import { healthyJoints } from '../courses/1_healthy-joints';
import type { CourseStaticConfig } from '../types';

const COURSES_FOR_EXPORT: CourseStaticConfig[] = [healthyJoints];

export type CatalogExportV1 = {
  version: 1;
  exportedAt: string;
  courses: {
    slug: string;
    title: string;
    welcome: string;
    dailyTime: string | null;
    motivationTime: string | null;
    trackLessonCompletion: boolean;
    reviewFormUrl: string | null;
    /** course_videos.id in the bot database */
    bonusVideoId: number | null;
    days: {
      day: number;
      videoTitle: string;
      videoDescription: string | null;
      motivationMessage: string | null;
      autoSend: boolean;
      difficultyChoice: {
        message: string;
        easyButtonText: string | null;
        hardButtonText: string | null;
        easyVideoId: number;
        hardVideoId: number;
      } | null;
      customButtons: { id: string; text: string; action: unknown; oneTime: boolean }[];
    }[];
  }[];
};

export function buildCatalogExport(courses: readonly CourseStaticConfig[], now = new Date()): CatalogExportV1 {
  return {
    version: 1,
    exportedAt: now.toISOString(),
    courses: courses.map((c) => ({
      slug: c.slug,
      title: c.title,
      welcome: c.welcome,
      dailyTime: c.dailyTime ?? null,
      motivationTime: c.motivation?.time ?? null,
      trackLessonCompletion: c.trackLessonCompletion !== false,
      reviewFormUrl: c.reviewFormUrl ?? null,
      bonusVideoId: c.bonusVideoId ?? null,
      days: c.days.map((d) => ({
        day: d.day,
        videoTitle: d.videoTitle,
        videoDescription: d.videoDescription ?? null,
        motivationMessage: d.motivationMessage ?? null,
        autoSend: d.autoSend !== false,
        difficultyChoice: d.difficultyChoice
          ? {
              message: d.difficultyChoice.message,
              easyButtonText: d.difficultyChoice.easyButtonText ?? null,
              hardButtonText: d.difficultyChoice.hardButtonText ?? null,
              easyVideoId: d.difficultyChoice.easyVideoId,
              hardVideoId: d.difficultyChoice.hardVideoId,
            }
          : null,
        customButtons: (d.customButtons ?? []).map((b) => ({
          id: b.id,
          text: b.text,
          action: b.action,
          oneTime: b.oneTime === true,
        })),
      })),
    })),
  };
}

if (require.main === module) {
  process.stdout.write(`${JSON.stringify(buildCatalogExport(COURSES_FOR_EXPORT), null, 2)}\n`);
}
