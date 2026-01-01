#!/usr/bin/env tsx
import { config as dotenvConfig } from 'dotenv';
dotenvConfig();

import { initDatabase, closeDatabase } from '../db/index.js';
import { initLogger } from '../logger.js';
import { setBotState, getBotState, insertAlert, insertEvent } from '../db/queries.js';

async function main() {
  try {
    const logger = initLogger();
    initDatabase();

    const halted = getBotState('halted');

    if (halted !== 'true') {
      console.log('\n⚠️  Bot is not halted. Nothing to resume.\n');
      return;
    }

    console.log('\n▶️  Resuming Polymarket Trade Bot...\n');

    // Clear halt state
    setBotState('halted', 'false');
    setBotState('resumed_at', new Date().toISOString());

    // Log alert
    insertAlert({
      severity: 'info',
      code: 'BOT_RESUMED',
      title: 'Bot resumed',
      body: 'Bot was resumed via CLI command',
      context: null,
      strategy: null,
    });

    // Log event
    insertEvent({
      event_type: 'BOT_RESUMED',
      entity_type: 'bot',
      entity_id: 'main',
      payload: JSON.stringify({ timestamp: new Date().toISOString() }),
    });

    console.log('✅ Bot resumed successfully');
    console.log('\nTo start the bot, run: pnpm start');
    console.log('');

    logger.info('Bot resumed via CLI');

  } catch (error) {
    console.error('Error resuming bot:', error);
    process.exit(1);
  } finally {
    closeDatabase();
  }
}

main();
