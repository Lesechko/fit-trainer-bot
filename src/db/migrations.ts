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
