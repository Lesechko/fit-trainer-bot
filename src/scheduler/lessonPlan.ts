import type { CourseStaticConfig } from '../types';

/** Last day the lesson slot covers: course days, plus one for the review form. */
export function lessonMaxDay(config: CourseStaticConfig): number {
  return config.reviewFormUrl ? config.days.length + 1 : config.days.length;
}

/** What the evening slot sends on `day`. Pure, so the rules are testable. */
export type LessonPlan = 'review' | 'skip' | 'difficulty' | 'video';

export function planLesson(config: CourseStaticConfig, day: number): LessonPlan {
  if (config.reviewFormUrl && day === lessonMaxDay(config)) {
    return 'review';
  }
  const dayConfig = config.days.find((d) => d.day === day);
  if (dayConfig?.autoSend === false) {
    return 'skip';
  }
  if (dayConfig?.difficultyChoice) {
    return 'difficulty';
  }
  return 'video';
}
