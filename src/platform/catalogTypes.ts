/** The platform's delivery catalog (src/domain/delivery/catalog.ts there). */
export type CatalogBlock =
  | { type: 'media'; mediaFileId: string; telegramFileId: string | null; caption?: string }
  | { type: 'text'; text: string; buttons?: CatalogButton[] }
  | { type: 'choice'; prompt: string; options: { label: string; blocks: CatalogBlock[] }[] };

export type CatalogButton = {
  label: string;
  action: { type: 'url'; url: string } | { type: 'blocks'; blocks: CatalogBlock[] };
};

export type CatalogLesson = {
  id: string;
  day: number;
  position: number;
  title: string;
  blocks: CatalogBlock[];
  motivation: string | null;
  autoSend: boolean;
};

export type CatalogIntensive = {
  slug: string;
  title: string;
  durationDays: number;
  lessonTime: string;
  welcomeTime: string;
  motivationTime: string | null;
  timezone: string;
  welcomeText: string;
  contentVersion: number;
  pageUrl: string | null;
  lessons: CatalogLesson[];
};

export type DeliveryCatalog = { version: string; intensives: CatalogIntensive[] };

export function isDeliveryCatalog(value: unknown): value is DeliveryCatalog {
  const v = value as DeliveryCatalog | null;
  return Boolean(v && typeof v.version === 'string' && Array.isArray(v.intensives));
}

/** Last day the evening slot covers (the review day included, if it is a lesson). */
export function catalogMaxDay(intensive: CatalogIntensive): number {
  return intensive.lessons.reduce((max, l) => Math.max(max, l.day), 0);
}

export function lessonsForDay(intensive: CatalogIntensive, day: number): CatalogLesson[] {
  return intensive.lessons.filter((l) => l.day === day).sort((a, b) => a.position - b.position);
}

/**
 * Evening slot for a platform intensive. Day 1 without auto-send goes via the
 * «Почати» button after purchase — except for a queued start, where day 1
 * comes at the usual lesson time (`day1Auto`).
 */
export function planCatalogLesson(intensive: CatalogIntensive, day: number, day1Auto: boolean): 'send' | 'skip' {
  const lessons = lessonsForDay(intensive, day);
  if (lessons.length === 0) return 'skip';
  if (lessons.every((l) => !l.autoSend) && !(day === 1 && day1Auto)) return 'skip';
  return 'send';
}

export function catalogMotivation(intensive: CatalogIntensive, day: number): string | null {
  return lessonsForDay(intensive, day).map((l) => l.motivation).find((m): m is string => Boolean(m)) ?? null;
}
