#!/usr/bin/env tsx
import { config as dotenvConfig } from 'dotenv';
dotenvConfig();

import { initDatabase, closeDatabase } from '../db/index.js';
import { initLogger } from '../logger.js';
import { getConfig, isPaperMode } from '../config.js';
import { getBotState, getAllPositions, getOpenOrders, getDailyPnl, getTodayDateString } from '../db/queries.js';

async function main() {
  try {
    initLogger();
    initDatabase();
    const config = getConfig();
    const paper = isPaperMode(config);

    console.log('\nPolymarket Trade Bot Status');
    console.log('═'.repeat(50));

    // Bot state
    const running = getBotState('running');
    const halted = getBotState('halted');
    const startedAt = getBotState('started_at');
    const stoppedAt = getBotState('stopped_at');

    console.log(`\nState:`);
    if (halted === 'true') {
      console.log(`  Status:     🛑 HALTED`);
    } else if (running === 'true') {
      console.log(`  Status:     ✅ RUNNING`);
    } else {
      console.log(`  Status:     ⏹️  STOPPED`);
    }
    console.log(`  Mode:       ${config.mode.toUpperCase()}`);
    if (startedAt) {
      console.log(`  Started:    ${startedAt}`);
    }
    if (stoppedAt) {
      console.log(`  Stopped:    ${stoppedAt}`);
    }

    // Positions
    const positions = getAllPositions(paper);
    console.log(`\nPositions (${paper ? 'paper' : 'live'}):`);
    if (positions.length === 0) {
      console.log('  No open positions');
    } else {
      let totalNotional = 0;
      for (const pos of positions) {
        const notional = pos.size * pos.avg_entry_price;
        totalNotional += notional;
        console.log(`  ${pos.outcome.padEnd(3)} ${pos.market_id.slice(0, 20)}... ${pos.size.toFixed(2)} @ $${pos.avg_entry_price.toFixed(2)}`);
      }
      console.log(`  Total Notional: $${totalNotional.toFixed(2)}`);
    }

    // Open orders
    const openOrders = getOpenOrders(paper);
    console.log(`\nOpen Orders:`);
    if (openOrders.length === 0) {
      console.log('  No open orders');
    } else {
      console.log(`  Count: ${openOrders.length}`);
      for (const order of openOrders.slice(0, 5)) {
        console.log(`  ${order.side} ${order.outcome} @ $${order.price.toFixed(2)} x ${order.size}`);
      }
      if (openOrders.length > 5) {
        console.log(`  ... and ${openOrders.length - 5} more`);
      }
    }

    // Today's PnL
    const todayPnl = getDailyPnl(getTodayDateString());
    console.log(`\nToday's PnL:`);
    if (todayPnl) {
      console.log(`  Realized:   $${todayPnl.realized_pnl.toFixed(2)}`);
      console.log(`  Unrealized: $${todayPnl.unrealized_pnl.toFixed(2)}`);
      console.log(`  Trades:     ${todayPnl.trades_count}`);
    } else {
      console.log('  No trading activity today');
    }

    // Risk limits
    console.log(`\nRisk Limits:`);
    console.log(`  Max Daily Loss:   $${config.risk.maxDailyLoss}`);
    console.log(`  Max Position:     $${config.strategy.maxPosition}`);
    console.log(`  Max Order Rate:   ${config.risk.maxOrderRate}/min`);

    console.log('');

  } catch (error) {
    console.error('Error:', error);
    process.exit(1);
  } finally {
    closeDatabase();
  }
}

main();
