import 'dotenv/config';
import { runMigrations } from '../db/migrations';
import { logError } from '../logging';

/**
 * Standalone script to run database migrations
 * Usage: npm run migrate
 */
async function main() {
  try {
    await runMigrations();
    console.log('✅ Migration script completed successfully');
    process.exit(0);
  } catch (error) {
    logError('runMigrations:migration-script-failed', error);
    process.exit(1);
  }
}

main();
