import type { CourseStaticConfig } from '../types';
import { lessonsForDay, type CatalogIntensive } from './catalogTypes';

/**
 * The scheduler's view of a platform intensive: times and the day range.
 * Content is not read from it — delivery uses the catalog blocks.
 */
export function catalogToScheduleConfig(intensive: CatalogIntensive): CourseStaticConfig {
  const days = [...new Set(intensive.lessons.map((l) => l.day))].sort((a, b) => a - b);
  return {
    slug: intensive.slug,
    title: intensive.title,
    welcome: intensive.welcomeText,
    dailyTime: intensive.lessonTime,
    trackLessonCompletion: false,
    ...(intensive.motivationTime ? { motivation: { time: intensive.motivationTime } } : {}),
    days: days.map((day) => ({ day, videoTitle: lessonsForDay(intensive, day)[0]?.title ?? '' })),
  };
}

