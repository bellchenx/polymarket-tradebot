#!/usr/bin/env tsx
/**
 * Health Check CLI Command
 *
 * Usage:
 *   pnpm run health          # Run health check and print results
 *   pnpm run health --json   # Output as JSON (for monitoring systems)
 */

import { config as dotenvConfig } from 'dotenv';
dotenvConfig();

import { initDatabase, closeDatabase } from '../db/index.js';
import { initLogger } from '../logger.js';
import { runHealthCheck, formatHealthCheck } from '../core/health.js';

async function main() {
  const args = process.argv.slice(2);
  const jsonOutput = args.includes('--json');

  try {
    initLogger();
    initDatabase();

    const result = runHealthCheck();

    if (jsonOutput) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log('\nPolymarket Trade Bot Health Check');
      console.log(formatHealthCheck(result));
    }

    // Exit with appropriate code based on health status
    if (result.status === 'unhealthy') {
      process.exit(1);
    } else if (result.status === 'degraded') {
      process.exit(2);
    }
    process.exit(0);

  } catch (error) {
    if (jsonOutput) {
      console.log(JSON.stringify({
        status: 'unhealthy',
        timestamp: Date.now(),
        error: error instanceof Error ? error.message : String(error),
      }));
    } else {
      console.error('Health check failed:', error);
    }
    process.exit(1);
  } finally {
    closeDatabase();
  }
}

main();
