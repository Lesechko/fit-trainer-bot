import { db } from '../db';
import { logError, logInfo } from '../logging';
import { platformRequest } from './client';
import { isDeliveryCatalog, type CatalogIntensive, type DeliveryCatalog } from './catalogTypes';

/** In memory for delivery; persisted so a restart works while the platform is down. */
let current: DeliveryCatalog | null = null;

export function getCachedCatalog(): DeliveryCatalog | null {
  return current;
}

export function findCatalogIntensive(slug: string): CatalogIntensive | null {
  return current?.intensives.find((i) => i.slug === slug) ?? null;
}

export function findCatalogLesson(lessonId: string): { intensive: CatalogIntensive; lesson: CatalogIntensive['lessons'][number] } | null {
  for (const intensive of current?.intensives ?? []) {
    const lesson = intensive.lessons.find((l) => l.id === lessonId);
    if (lesson) return { intensive, lesson };
  }
  return null;
}

export async function loadCatalogFromDb(): Promise<void> {
  const res = await db.query<{ catalog: unknown }>('SELECT catalog FROM platform_catalog WHERE id = 1');
  const stored = res.rows[0]?.catalog;
  if (isDeliveryCatalog(stored)) {
    current = stored;
    logInfo('platform:catalog', `loaded from cache (${current.intensives.length} intensive(s))`);
  }
}

/**
 * Courses rows keep user_courses / course_videos foreign keys working for
 * intensives created on the platform.
 */
async function ensureCourseRows(catalog: DeliveryCatalog): Promise<void> {
  for (const intensive of catalog.intensives) {
    await db.query(
      'INSERT INTO courses (slug, title, is_active) VALUES ($1, $2, TRUE) ON CONFLICT (slug) DO UPDATE SET title = EXCLUDED.title, is_active = TRUE',
      [intensive.slug, intensive.title]
    );
  }
}

/** Fetch if changed; keep the cache on any failure. False: the platform did not give a usable catalog. */
export async function refreshCatalog(): Promise<boolean> {
  const have = current?.version ?? '';
  const res = await platformRequest<DeliveryCatalog>('GET', `/catalog${have ? `?have=${encodeURIComponent(have)}` : ''}`);
  if (!res.ok) {
    logError('platform:catalog', { name: 'Error', message: res.error });
    return false;
  }
  if (res.status === 304 || !res.data) return true;
  if (!isDeliveryCatalog(res.data)) {
    logError('platform:catalog', { name: 'Error', message: 'bad catalog shape' });
    return false;
  }
  await db.query(
    `INSERT INTO platform_catalog (id, version, catalog, fetched_at) VALUES (1, $1, $2, NOW())
     ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, catalog = EXCLUDED.catalog, fetched_at = NOW()`,
    [res.data.version, JSON.stringify(res.data)]
  );
  await ensureCourseRows(res.data);
  current = res.data;
  logInfo('platform:catalog', `updated to ${current.version} (${current.intensives.length} intensive(s))`);
  return true;
}

/** For tests: install a catalog without the database. */
export function setCachedCatalogForTests(catalog: DeliveryCatalog | null): void {
  current = catalog;
}
