#!/usr/bin/env tsx
import { config as dotenvConfig } from 'dotenv';
dotenvConfig();

import { initDatabase, closeDatabase } from '../db/index.js';
import { initLogger } from '../logger.js';
import { setBotState, insertAlert, insertEvent } from '../db/queries.js';

async function main() {
  try {
    const logger = initLogger();
    initDatabase();

    console.log('\n🛑 Halting Polymarket Trade Bot...\n');

    // Set halt state
    setBotState('halted', 'true');
    setBotState('halted_at', new Date().toISOString());
    setBotState('running', 'false');

    // Log alert
    insertAlert({
      severity: 'critical',
      code: 'MANUAL_HALT',
      title: 'Bot manually halted',
      body: 'Bot was halted via CLI command',
      context: null,
      strategy: null,
    });

    // Log event
    insertEvent({
      event_type: 'BOT_HALTED',
      entity_type: 'bot',
      entity_id: 'main',
      payload: JSON.stringify({ reason: 'manual', timestamp: new Date().toISOString() }),
    });

    console.log('✅ Bot halted successfully');
    console.log('\nTo resume, run: pnpm run resume');
    console.log('');

    logger.info('Bot halted via CLI');

  } catch (error) {
    console.error('Error halting bot:', error);
    process.exit(1);
  } finally {
    closeDatabase();
  }
}

main();
