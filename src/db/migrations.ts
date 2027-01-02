import { db } from '../db';
import { logError } from '../logging';

/**
 * Migration system for database schema changes
 * Each migration should be idempotent (safe to run multiple times)
 */

export interface Migration {
  name: string;
  up: () => Promise<void>;
}

/**
 * List of all migrations in chronological order
 */
const migrations: Migration[] = [
  {
    name: 'add_entry_source_column',
    up: async () => {
      await db.query(`
        DO $$ 
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns 
            WHERE table_name = 'users' AND column_name = 'entry_source'
          ) THEN
            ALTER TABLE users ADD COLUMN entry_source TEXT;
            CREATE INDEX IF NOT EXISTS idx_users_entry_source ON users(entry_source);
          END IF;
        END $$;
      `);
    },
  },
  {
    // 403 / chat not found → the person is skipped by scheduled sends until
    // they interact with the bot again (ensureUserExists clears it).
    name: 'add_users_blocked_at',
    up: async () => {
      await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ');
    },
  },
  {
    // One row per (enrollment, kind, day): the evening lesson and the morning
    // motivation are sent at most once, and a restart sends what today missed.
    // Restart / removal deletes the enrollment row and cascades these away.
    name: 'create_daily_deliveries',
    up: async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS daily_deliveries (
          id SERIAL PRIMARY KEY,
          user_course_id INTEGER NOT NULL REFERENCES user_courses(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK (kind IN ('lesson', 'motivation')),
          day INTEGER NOT NULL CHECK (day > 0),
          local_date DATE NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'failed', 'blocked', 'skipped')),
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          sent_at TIMESTAMPTZ,
          UNIQUE (user_course_id, kind, day)
        )
      `);
    },
  },
  {
    // Delayed messages (Instagram funnel follow-ups) that used to live in setTimeout.
    name: 'create_scheduled_messages',
    up: async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS scheduled_messages (
          id SERIAL PRIMARY KEY,
          telegram_id BIGINT NOT NULL,
          kind TEXT NOT NULL CHECK (kind IN ('funnel', 'followup')),
          course_slug TEXT NOT NULL,
          message_id TEXT NOT NULL,
          step INTEGER,
          dedupe_key TEXT NOT NULL UNIQUE,
          due_at TIMESTAMPTZ NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'skipped')),
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.query(`
        CREATE INDEX IF NOT EXISTS idx_scheduled_messages_pending_due
          ON scheduled_messages (due_at) WHERE status = 'pending'
      `);
    },
  },
  {
    // Small key/value store for process-wide facts (e.g. when the delivery ledger started).
    name: 'create_bot_state',
    up: async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS bot_state (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
    },
  },
  {
    // Platform intensives: which platform enrollment a delivery row belongs to,
    // revoke without deleting progress, day 1 at the lesson time for a queued start.
    name: 'platform_user_courses_columns',
    up: async () => {
      await db.query('ALTER TABLE user_courses ADD COLUMN IF NOT EXISTS enrollment_id TEXT');
      await db.query("ALTER TABLE user_courses ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'");
      await db.query('ALTER TABLE user_courses ADD COLUMN IF NOT EXISTS day1_auto BOOLEAN NOT NULL DEFAULT FALSE');
      await db.query(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_user_courses_enrollment_id ON user_courses (enrollment_id) WHERE enrollment_id IS NOT NULL'
      );
      await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS platform_started_reported_at TIMESTAMPTZ');
    },
  },
  {
    // Cached platform catalog (the bot keeps working while the platform is down),
    // enrollments received from the platform, applied commands, outgoing events.
    name: 'create_platform_sync_tables',
    up: async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS platform_catalog (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          version TEXT NOT NULL,
          catalog JSONB NOT NULL,
          fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS platform_enrollments (
          enrollment_id TEXT PRIMARY KEY,
          telegram_id BIGINT NOT NULL,
          intensive_slug TEXT NOT NULL,
          starts_on DATE,
          notice TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending', 'queued', 'applied', 'revoked', 'rejected')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.query(
        "CREATE INDEX IF NOT EXISTS idx_platform_enrollments_pending ON platform_enrollments (telegram_id) WHERE status = 'pending'"
      );
      await db.query(`
        CREATE TABLE IF NOT EXISTS processed_commands (
          id TEXT PRIMARY KEY,
          outcome TEXT NOT NULL,
          processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS platform_events_outbox (
          id UUID PRIMARY KEY,
          type TEXT NOT NULL,
          payload JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          sent_at TIMESTAMPTZ
        )
      `);
      await db.query(
        'CREATE INDEX IF NOT EXISTS idx_platform_events_unsent ON platform_events_outbox (created_at) WHERE sent_at IS NULL'
      );
      // 09:00 welcome of a queued intensive is a stored delayed message too.
      await db.query('ALTER TABLE scheduled_messages DROP CONSTRAINT IF EXISTS scheduled_messages_kind_check');
      await db.query(
        "ALTER TABLE scheduled_messages ADD CONSTRAINT scheduled_messages_kind_check CHECK (kind IN ('funnel', 'followup', 'welcome'))"
      );
    },
  },
  {
    // 29.11: pg returned platform_enrollments.starts_on as a Date and String()
    // wrote "Sun Nov 29" into user_courses.start_date. Same rule as
    // platform/dates.ts repairStartDate. Only touches rows that are not YYYY-MM-DD.
    name: 'repair_invalid_start_dates',
    up: async () => {
      await db.query(`
        UPDATE user_courses uc
           SET start_date = to_char(
                 CASE
                   WHEN pe.notice = 'welcome_scheduled' AND pe.starts_on IS NOT NULL THEN pe.starts_on
                   ELSE GREATEST(
                     COALESCE(pe.starts_on, (pe.updated_at AT TIME ZONE 'Europe/Kyiv')::date),
                     (pe.updated_at AT TIME ZONE 'Europe/Kyiv')::date
                   )
                 END,
                 'YYYY-MM-DD')
          FROM platform_enrollments pe
         WHERE pe.enrollment_id = uc.enrollment_id
           AND uc.start_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      `);
      // Anything else still broken: the day the row was created (stored in server UTC).
      await db.query(`
        UPDATE user_courses
           SET start_date = to_char((created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Kyiv')::date, 'YYYY-MM-DD')
         WHERE start_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      `);
    },
  },
  {
    // One bad event or lesson part must not stop or repeat the rest: how often an
    // event was rejected, how far a lesson got, what the admin was told about.
    // Only additions: the previous version works with them.
    name: 'delivery_resilience',
    up: async () => {
      await db.query('ALTER TABLE platform_events_outbox ADD COLUMN IF NOT EXISTS rejections INTEGER NOT NULL DEFAULT 0');
      await db.query('ALTER TABLE platform_events_outbox ADD COLUMN IF NOT EXISTS parked_at TIMESTAMPTZ');
      await db.query('ALTER TABLE platform_events_outbox ADD COLUMN IF NOT EXISTS last_error TEXT');
      await db.query('ALTER TABLE daily_deliveries ADD COLUMN IF NOT EXISTS parts_sent INTEGER NOT NULL DEFAULT 0');
      await db.query(`
        CREATE TABLE IF NOT EXISTS delivery_problems (
          key TEXT PRIMARY KEY,
          text TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          notified_at TIMESTAMPTZ
        )
      `);
    },
  },
  // Add future migrations here
];

/**
 * Run all pending migrations
 */
export async function runMigrations(): Promise<void> {
  console.log('Running database migrations...');
  
  for (const migration of migrations) {
    try {
      console.log(`Running migration: ${migration.name}`);
      await migration.up();
      console.log(`✅ Migration ${migration.name} completed`);
    } catch (error) {
      logError('migrations:migration-migration-name-failed', error);
      throw error;
    }
  }
  
  console.log('✅ All migrations completed');
}
