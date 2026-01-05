#!/usr/bin/env tsx
/**
 * Polymarket Trading Bot CLI
 *
 * Main entry point for all bot commands using Commander.
 */

import { config as dotenvConfig } from 'dotenv';
dotenvConfig();

import { Command } from 'commander';
import { initDatabase, closeDatabase } from '../db/index.js';
import { initLogger } from '../logger.js';
import { getConfig, isPaperMode } from '../config.js';
import {
  getBotState,
  setBotState,
  getAllPositions,
  getOpenOrders,
  getDailyPnl,
  getTodayDateString,
  insertAlert,
  insertEvent,
  getAllRuntimeConfig,
  getRuntimeConfig,
  setRuntimeConfig,
  getActiveTrackedMarkets,
} from '../db/queries.js';
import { isServerRunning } from '../tui/ipc/index.js';
import type { GammaMarket, OrderBook } from '../clients/types.js';

const program = new Command();

program
  .name('stquant')
  .description('STQuant Polymarket dual-outcome arbitrage trading bot')
  .version('1.0.0')
  .option('--bot', 'Run bot server only (no TUI)')
  .option('--paper', 'Run in paper trading mode')
  .option('--dry-run', 'Validate but do not execute orders')
  .action(async (options) => {
    // Default action when no subcommand is provided
    await handleStart(options);
  });

// =============================================================================
// Start Command (alias for default behavior)
// =============================================================================

program
  .command('start')
  .description('Start the trading bot (default command)')
  .option('--bot', 'Run bot server only (no TUI)')
  .option('--paper', 'Run in paper trading mode')
  .option('--dry-run', 'Validate but do not execute orders')
  .action(async (options) => {
    await handleStart(options);
  });

async function handleStart(options: { bot?: boolean; paper?: boolean; dryRun?: boolean }): Promise<void> {
  // Check if daemon is already running (also cleans up stale sockets)
  if (await isServerRunning()) {
    console.error('Error: Bot daemon is already running.');
    console.log('Use "stquant attach" to connect to it.');
    process.exit(1);
  }

  if (options.bot) {
    // Start in daemon mode (no TUI)
    console.log('Starting bot server...');
    await startDaemon(options);
  } else {
    // Start in unified mode (bot + TUI)
    // No console output - TUI will render immediately
    await startUnified(options);
  }
}

// =============================================================================
// Attach Command
// =============================================================================

program
  .command('attach')
  .description('Attach TUI to a running bot server')
  .action(async () => {
    if (!(await isServerRunning())) {
      console.error('Error: No running bot server found.');
      console.log('Start the bot first with "stquant --bot"');
      process.exit(1);
    }

    await attachTUI();
  });

// =============================================================================
// Status Command
// =============================================================================

program
  .command('status')
  .description('Show bot status')
  .option('--json', 'Output as JSON')
  .action(async (options) => {
    try {
      initLogger();
      initDatabase();
      const config = getConfig();
      const paper = isPaperMode(config);

      const status = {
        running: getBotState('running') === 'true',
        halted: getBotState('halted') === 'true',
        mode: config.mode,
        startedAt: getBotState('started_at'),
        stoppedAt: getBotState('stopped_at'),
        daemonRunning: await isServerRunning(),
        positions: getAllPositions(paper),
        openOrders: getOpenOrders(paper),
        todayPnl: getDailyPnl(getTodayDateString(), paper),
      };

      if (options.json) {
        console.log(JSON.stringify(status, null, 2));
      } else {
        printStatus(status, config, paper);
      }
    } finally {
      closeDatabase();
    }
  });

// =============================================================================
// Halt Command
// =============================================================================

program
  .command('halt')
  .description('Halt trading (preserves positions)')
  .option('--reason <reason>', 'Reason for halting')
  .action(async (options) => {
    try {
      initLogger();
      initDatabase();

      const reason = options.reason ?? 'Manual halt via CLI';

      setBotState('halted', 'true');
      setBotState('halted_at', new Date().toISOString());

      insertAlert({
        severity: 'critical',
        code: 'MANUAL_HALT',
        title: 'Trading Halted',
        body: reason,
        context: null,
        strategy: null,
      });

      insertEvent({
        event_type: 'HALT',
        entity_type: 'bot',
        entity_id: null,
        payload: JSON.stringify({ reason }),
      });

      console.log(`Trading halted: ${reason}`);

      // Notify daemon if running
      if (await isServerRunning()) {
        // TODO: Send halt command via IPC
        console.log('Note: Daemon is running. It will pick up the halt state on next check.');
      }
    } finally {
      closeDatabase();
    }
  });

// =============================================================================
// Resume Command
// =============================================================================

program
  .command('resume')
  .description('Resume trading after halt')
  .action(async () => {
    try {
      initLogger();
      initDatabase();

      const wasHalted = getBotState('halted') === 'true';
      if (!wasHalted) {
        console.log('Bot is not halted.');
        return;
      }

      setBotState('halted', 'false');
      setBotState('resumed_at', new Date().toISOString());

      insertEvent({
        event_type: 'RESUME',
        entity_type: 'bot',
        entity_id: null,
        payload: null,
      });

      console.log('Trading resumed.');

      if (await isServerRunning()) {
        console.log('Note: Daemon is running. It will pick up the resume state on next check.');
      }
    } finally {
      closeDatabase();
    }
  });

// =============================================================================
// Health Command
// =============================================================================

program
  .command('health')
  .description('Run health check')
  .option('--json', 'Output as JSON')
  .action(async (options) => {
    // Dynamic import to avoid loading health module for other commands
    const { runHealthCheck } = await import('../core/health.js');

    try {
      initLogger();
      initDatabase();

      const health = await runHealthCheck();

      if (options.json) {
        console.log(JSON.stringify(health, null, 2));
      } else {
        console.log('\nHealth Check Results');
        console.log('═'.repeat(50));
        const statusIcon = health.status === 'healthy' ? '✅' : health.status === 'degraded' ? '⚠️' : '❌';
        console.log(`Overall: ${statusIcon} ${health.status.toUpperCase()}`);
        console.log(`\nComponents:`);
        for (const [name, componentStatus] of Object.entries(health.components)) {
          const icon = componentStatus.status === 'healthy' ? '✅' : componentStatus.status === 'degraded' ? '⚠️' : '❌';
          console.log(`  ${icon} ${name}: ${componentStatus.message || 'OK'}`);
        }
        if (health.components.memory?.details?.heapUsed) {
          const heapMB = (health.components.memory.details.heapUsed as number) / 1024 / 1024;
          console.log(`\nMemory: ${heapMB.toFixed(1)} MB`);
        }
      }
    } finally {
      closeDatabase();
    }
  });

// =============================================================================
// Config Commands
// =============================================================================

const configCmd = program.command('config').description('Manage runtime configuration');

configCmd
  .command('list')
  .description('List all configuration values')
  .action(async () => {
    try {
      initLogger();
      initDatabase();

      const configs = getAllRuntimeConfig();

      if (configs.length === 0) {
        console.log('No runtime configuration set.');
        console.log('Use "stquant config set <key> <value>" to set values.');
        return;
      }

      console.log('\nRuntime Configuration');
      console.log('═'.repeat(60));
      for (const cfg of configs) {
        console.log(`  ${cfg.key}: ${cfg.value}`);
        if (cfg.description) {
          console.log(`    └─ ${cfg.description}`);
        }
      }
    } finally {
      closeDatabase();
    }
  });

configCmd
  .command('get <key>')
  .description('Get a configuration value')
  .action(async (key) => {
    try {
      initLogger();
      initDatabase();

      const value = getRuntimeConfig(key);
      if (value === undefined) {
        console.log(`Config key "${key}" not found.`);
        process.exit(1);
      }
      console.log(value);
    } finally {
      closeDatabase();
    }
  });

configCmd
  .command('set <key> <value>')
  .description('Set a configuration value')
  .option('-d, --description <desc>', 'Description for the config value')
  .action(async (key, value, options) => {
    try {
      initLogger();
      initDatabase();

      setRuntimeConfig(key, value, options.description);
      console.log(`Set ${key} = ${value}`);
    } finally {
      closeDatabase();
    }
  });

// =============================================================================
// Markets Commands
// =============================================================================

const marketsCmd = program.command('markets').description('Manage tracked markets');

marketsCmd
  .command('list')
  .description('List tracked markets')
  .action(async () => {
    try {
      initLogger();
      initDatabase();

      const markets = getActiveTrackedMarkets();

      if (markets.length === 0) {
        console.log('No markets are being tracked.');
        return;
      }

      console.log('\nTracked Markets');
      console.log('═'.repeat(60));
      for (const market of markets) {
        console.log(`  ${market.slug ?? market.market_id}`);
        console.log(`    ID: ${market.market_id}`);
        console.log(`    Added: ${new Date(market.added_at * 1000).toISOString()}`);
      }
    } finally {
      closeDatabase();
    }
  });

// =============================================================================
// Market Command - Show market information
// =============================================================================

const marketCmd = program.command('market').description('View market information and order books');

marketCmd
  .command('show <slugOrId>')
  .description('Show detailed market information (by slug or ID)')
  .option('--json', 'Output as JSON')
  .action(async (slugOrId, options) => {
    const { GammaClient } = await import('../clients/gamma.js');
    const gammaClient = new GammaClient();

    try {
      initLogger();

      console.log(`Fetching market: ${slugOrId}...`);

      // First try direct lookup by ID (if it looks like an ID)
      let market: GammaMarket | null = null;

      if (/^\d+$/.test(slugOrId)) {
        // It's a numeric ID, try direct lookup
        try {
          market = await gammaClient.getMarketBySlug(slugOrId);
        } catch {
          // Fallback to search
        }
      }

      // If not found or it's a slug, search in the markets list
      if (!market) {
        console.log('Searching markets...');
        const markets = await gammaClient.getMarkets({ active: true, limit: 500 });
        market = markets.find(m =>
          m.slug === slugOrId ||
          m.slug.includes(slugOrId) ||
          m.id === slugOrId
        ) ?? null;
      }

      if (!market) {
        console.error(`Market not found: ${slugOrId}`);
        console.log('Tip: Use "stquant market search <keyword>" to find markets.');
        process.exit(1);
      }

      if (options.json) {
        console.log(JSON.stringify(market, null, 2));
        return;
      }

      printMarketInfo(market);
    } catch (error) {
      console.error('Failed to fetch market:', error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

marketCmd
  .command('search <query>')
  .description('Search for markets by keyword')
  .option('-l, --limit <n>', 'Maximum results to show', '10')
  .option('--active', 'Only show active markets')
  .option('--json', 'Output as JSON')
  .action(async (query, options) => {
    const { GammaClient } = await import('../clients/gamma.js');
    const gammaClient = new GammaClient();

    try {
      initLogger();

      console.log(`Searching for: ${query}...`);

      // Fetch a reasonable number of markets to search
      const fetchLimit = Math.max(500, parseInt(options.limit, 10) * 10);
      const allMarkets = await gammaClient.getMarkets({
        active: options.active ?? undefined,
        limit: fetchLimit,
      });

      // Filter markets by query (case-insensitive search in question and slug)
      const queryLower = query.toLowerCase();
      const filtered = allMarkets
        .filter(m =>
          m.question?.toLowerCase().includes(queryLower) ||
          m.slug?.toLowerCase().includes(queryLower) ||
          (m.tags && m.tags.some(t => t.toLowerCase().includes(queryLower)))
        )
        .slice(0, parseInt(options.limit, 10));

      if (options.json) {
        console.log(JSON.stringify(filtered, null, 2));
        return;
      }

      if (filtered.length === 0) {
        console.log('No markets found matching your query.');
        return;
      }

      console.log(`\nFound ${filtered.length} markets:`);
      console.log('═'.repeat(80));

      for (const market of filtered) {
        const status = market.closed ? '🔒 Closed' : market.active ? '✅ Active' : '⏸️  Inactive';
        console.log(`\n${status} ${market.question}`);
        console.log(`  Slug: ${market.slug}`);
        console.log(`  Volume: $${formatNumber(parseFloat(market.volume || '0'))}`);
        console.log(`  Liquidity: $${formatNumber(parseFloat(market.liquidity || '0'))}`);

        // Show current prices
        if (market.tokens && market.tokens.length > 0) {
          const prices = market.tokens.map(t => `${t.outcome}: ${(parseFloat(t.price) * 100).toFixed(1)}%`);
          console.log(`  Prices: ${prices.join(' | ')}`);
        }
      }
    } catch (error) {
      console.error('Failed to search markets:', error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

marketCmd
  .command('book <slugOrId>')
  .description('Show order book for a market (by slug or ID)')
  .option('-d, --depth <n>', 'Number of price levels to show', '5')
  .option('--json', 'Output as JSON')
  .action(async (slugOrId, options) => {
    const { GammaClient } = await import('../clients/gamma.js');
    const { ClobRestClient } = await import('../clients/clob-rest.js');
    const gammaClient = new GammaClient();

    try {
      initLogger();

      console.log(`Fetching market: ${slugOrId}...`);

      // Find market by slug or ID
      let market: GammaMarket | null = null;

      if (/^\d+$/.test(slugOrId)) {
        try {
          market = await gammaClient.getMarketBySlug(slugOrId);
        } catch {
          // Fallback to search
        }
      }

      if (!market) {
        console.log('Searching markets...');
        const markets = await gammaClient.getMarkets({ active: true, limit: 500 });
        market = markets.find(m =>
          m.slug === slugOrId ||
          m.slug.includes(slugOrId) ||
          m.id === slugOrId
        ) ?? null;
      }

      if (!market) {
        console.error(`Market not found: ${slugOrId}`);
        console.log('Tip: Use "stquant market search <keyword>" to find markets.');
        process.exit(1);
      }

      const tokenIds = gammaClient.getMarketTokenIds(market);
      const depth = parseInt(options.depth, 10);

      // Fetch order books for both YES and NO tokens
      const clobClient = new ClobRestClient();

      console.log('Fetching order books...\n');

      const books = await clobClient.getOrderBooks([tokenIds.yes, tokenIds.no]);
      const yesBook = books.find(b => b.asset_id === tokenIds.yes);
      const noBook = books.find(b => b.asset_id === tokenIds.no);

      if (!yesBook || !noBook) {
        console.error('Failed to fetch order books for this market.');
        process.exit(1);
      }

      if (options.json) {
        console.log(JSON.stringify({
          market: { slug: market.slug, question: market.question },
          yes: yesBook,
          no: noBook,
        }, null, 2));
        return;
      }

      // Print market header
      console.log(`Market: ${market.question}`);
      console.log('═'.repeat(80));

      // Print YES order book
      console.log('\n📗 YES Token Order Book');
      printOrderBook(yesBook, depth);

      // Print NO order book
      console.log('\n📕 NO Token Order Book');
      printOrderBook(noBook, depth);

      // Calculate and print combined spread (arbitrage opportunity)
      const yesBestAsk = yesBook.asks.length > 0 ? parseFloat(yesBook.asks[0].price) : null;
      const noBestAsk = noBook.asks.length > 0 ? parseFloat(noBook.asks[0].price) : null;

      if (yesBestAsk !== null && noBestAsk !== null) {
        const combinedAsk = yesBestAsk + noBestAsk;
        const cushion = 1 - combinedAsk;

        console.log('\n📊 Combined Analysis');
        console.log('─'.repeat(40));
        console.log(`  YES Best Ask: ${(yesBestAsk * 100).toFixed(2)}%`);
        console.log(`  NO Best Ask:  ${(noBestAsk * 100).toFixed(2)}%`);
        console.log(`  Combined Ask: ${(combinedAsk * 100).toFixed(2)}%`);

        if (cushion > 0) {
          console.log(`  Cushion:      ${(cushion * 100).toFixed(2)}% ✨ (arbitrage potential)`);
        } else {
          console.log(`  Cushion:      ${(cushion * 100).toFixed(2)}% (no arbitrage)`);
        }
      }

      console.log('');
    } catch (error) {
      console.error('Failed to fetch order book:', error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

marketCmd
  .command('top')
  .description('Show top markets by volume or liquidity')
  .option('-n, --limit <n>', 'Number of markets to show', '10')
  .option('--by <metric>', 'Sort by: volume or liquidity', 'volume')
  .option('--json', 'Output as JSON')
  .action(async (options) => {
    const { GammaClient } = await import('../clients/gamma.js');
    const gammaClient = new GammaClient();

    try {
      initLogger();

      console.log('Fetching markets...');
      // Fetch enough markets to find the top ones (API returns sorted by volume by default)
      const limit = parseInt(options.limit, 10);
      const markets = await gammaClient.getMarkets({ active: true, limit: Math.max(100, limit * 2) });

      // Sort by metric
      const sortBy = options.by === 'liquidity' ? 'liquidity' : 'volume';
      const sorted = [...markets].sort((a, b) =>
        parseFloat(b[sortBy]) - parseFloat(a[sortBy])
      ).slice(0, limit);

      if (options.json) {
        console.log(JSON.stringify(sorted, null, 2));
        return;
      }

      console.log(`\nTop ${sorted.length} Markets by ${sortBy.charAt(0).toUpperCase() + sortBy.slice(1)}`);
      console.log('═'.repeat(80));

      for (let i = 0; i < sorted.length; i++) {
        const market = sorted[i];
        const rank = i + 1;

        console.log(`\n#${rank} ${market.question}`);
        console.log(`   Slug: ${market.slug}`);
        console.log(`   Volume: $${formatNumber(parseFloat(market.volume || '0'))} | Liquidity: $${formatNumber(parseFloat(market.liquidity || '0'))}`);

        // Show current prices
        if (market.tokens && market.tokens.length > 0) {
          const prices = market.tokens.map(t => `${t.outcome}: ${(parseFloat(t.price) * 100).toFixed(1)}%`);
          console.log(`   Prices: ${prices.join(' | ')}`);
        }
      }

      console.log('');
    } catch (error) {
      console.error('Failed to fetch markets:', error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

// =============================================================================
// Helper Functions
// =============================================================================

function formatNumber(num: number): string {
  if (num >= 1_000_000) {
    return (num / 1_000_000).toFixed(2) + 'M';
  }
  if (num >= 1_000) {
    return (num / 1_000).toFixed(2) + 'K';
  }
  return num.toFixed(2);
}

function printMarketInfo(market: GammaMarket): void {
  const status = market.closed ? '🔒 Closed' : market.active ? '✅ Active' : '⏸️  Inactive';

  console.log('\nMarket Information');
  console.log('═'.repeat(80));

  console.log(`\nQuestion: ${market.question}`);
  console.log(`Status:   ${status}`);
  console.log(`Slug:     ${market.slug}`);
  console.log(`ID:       ${market.id}`);

  console.log(`\nMetrics:`);
  console.log(`  Volume:    $${formatNumber(parseFloat(market.volume || '0'))}`);
  console.log(`  Liquidity: $${formatNumber(parseFloat(market.liquidity || '0'))}`);
  console.log(`  End Date:  ${market.endDate ? new Date(market.endDate).toLocaleString() : 'N/A'}`);

  console.log(`\nOutcomes & Prices:`);
  if (market.tokens && market.tokens.length > 0) {
    for (const token of market.tokens) {
      const price = parseFloat(token.price);
      const pct = (price * 100).toFixed(1);
      const bar = '█'.repeat(Math.round(price * 20)) + '░'.repeat(20 - Math.round(price * 20));
      console.log(`  ${token.outcome.padEnd(4)}: ${pct.padStart(5)}%  ${bar}  (${token.token_id.slice(0, 8)}...)`);
    }
  } else {
    console.log('  No token data available');
  }

  const tags = market.tags && market.tags.length > 0 ? market.tags.join(', ') : 'None';
  console.log(`\nTags: ${tags}`);
  console.log(`Negative Risk: ${market.neg_risk ? 'Yes' : 'No'}`);
  console.log(`Condition ID: ${market.conditionId}`);
  console.log('');
}

function printOrderBook(book: OrderBook, depth: number): void {
  // Sort asks ascending (best ask = lowest price at top)
  const asks = [...book.asks]
    .map(l => ({ price: parseFloat(l.price), size: parseFloat(l.size) }))
    .sort((a, b) => a.price - b.price)
    .slice(0, depth);

  // Sort bids descending (best bid = highest price at top)
  const bids = [...book.bids]
    .map(l => ({ price: parseFloat(l.price), size: parseFloat(l.size) }))
    .sort((a, b) => b.price - a.price)
    .slice(0, depth);

  const maxSize = Math.max(
    ...asks.map(l => l.size),
    ...bids.map(l => l.size),
    1
  );

  console.log('─'.repeat(50));
  console.log('     ASKS (Sellers)');
  console.log('  Price     Size        Depth');
  console.log('─'.repeat(50));

  // Print asks in reverse order (highest at top, lowest near spread)
  for (const level of [...asks].reverse()) {
    const barLen = Math.round((level.size / maxSize) * 20);
    const bar = '▓'.repeat(barLen);
    console.log(`  ${(level.price * 100).toFixed(2).padStart(6)}%  ${level.size.toFixed(2).padStart(10)}  ${bar}`);
  }

  // Spread line
  const bestBid = bids.length > 0 ? bids[0].price : 0;
  const bestAsk = asks.length > 0 ? asks[0].price : 1;
  const spread = bestAsk - bestBid;
  console.log('─'.repeat(50));
  console.log(`  Spread: ${(spread * 100).toFixed(2)}% | Mid: ${((bestBid + bestAsk) / 2 * 100).toFixed(2)}%`);
  console.log('─'.repeat(50));

  console.log('     BIDS (Buyers)');
  console.log('  Price     Size        Depth');
  console.log('─'.repeat(50));

  for (const level of bids) {
    const barLen = Math.round((level.size / maxSize) * 20);
    const bar = '▓'.repeat(barLen);
    console.log(`  ${(level.price * 100).toFixed(2).padStart(6)}%  ${level.size.toFixed(2).padStart(10)}  ${bar}`);
  }
}

interface StatusData {
  running: boolean;
  halted: boolean;
  mode: string;
  startedAt: string | undefined;
  stoppedAt: string | undefined;
  daemonRunning: boolean;
  positions: unknown[];
  openOrders: unknown[];
  todayPnl: unknown;
}

function printStatus(status: StatusData, _config: ReturnType<typeof getConfig>, paper: boolean): void {
  console.log('\nSTQuant Status');
  console.log('═'.repeat(50));

  console.log(`\nState:`);
  if (status.halted) {
    console.log(`  Status:     🛑 HALTED`);
  } else if (status.running) {
    console.log(`  Status:     ✅ RUNNING`);
  } else {
    console.log(`  Status:     ⏹️  STOPPED`);
  }
  console.log(`  Mode:       ${status.mode.toUpperCase()}`);
  console.log(`  Daemon:     ${status.daemonRunning ? '✅ Running' : '⏹️  Not running'}`);
  if (status.startedAt) {
    console.log(`  Started:    ${status.startedAt}`);
  }

  console.log(`\nPositions (${paper ? 'paper' : 'live'}): ${status.positions.length}`);
  console.log(`Open Orders: ${status.openOrders.length}`);

  if (status.todayPnl) {
    const pnl = status.todayPnl as { realized_pnl: number; unrealized_pnl: number; trades_count: number };
    console.log(`\nToday's PnL:`);
    console.log(`  Realized:   $${pnl.realized_pnl.toFixed(2)}`);
    console.log(`  Unrealized: $${pnl.unrealized_pnl.toFixed(2)}`);
    console.log(`  Trades:     ${pnl.trades_count}`);
  }

  console.log('');
}

async function startDaemon(options: { paper?: boolean; dryRun?: boolean }): Promise<void> {
  try {
    initLogger();
    initDatabase();

    // Set environment for the main bot
    if (options.paper) {
      process.env.PAPER = 'true';
    }
    if (options.dryRun) {
      process.env.DRY_RUN = 'true';
    }

    // Mark bot as running
    setBotState('running', 'true');
    setBotState('halted', 'false');
    setBotState('started_at', new Date().toISOString());

    insertEvent({
      event_type: 'START',
      entity_type: 'bot',
      entity_id: null,
      payload: JSON.stringify({ mode: 'daemon', paper: options.paper, dryRun: options.dryRun }),
    });

    // Start the IPC server with request handler
    const { IPCServer } = await import('../tui/ipc/server.js');
    const { attachRequestHandler } = await import('../tui/ipc/handler.js');
    const ipcServer = new IPCServer();
    attachRequestHandler(ipcServer);
    await ipcServer.start();

    console.log('Bot server started. Use "stquant attach" to connect TUI.');
    console.log('Press Ctrl+C to stop.');

    // Handle shutdown
    const shutdown = async () => {
      console.log('\nShutting down daemon...');
      setBotState('running', 'false');
      setBotState('stopped_at', new Date().toISOString());
      ipcServer.stop();
      closeDatabase();
      process.exit(0);
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    // Keep process running
    await new Promise(() => {}); // Never resolves
  } catch (error) {
    console.error('Failed to start daemon:', error);
    closeDatabase();
    process.exit(1);
  }
}

async function startUnified(options: { paper?: boolean; dryRun?: boolean }): Promise<void> {
  try {
    // Set silent console BEFORE initializing logger to prevent log messages from
    // appearing in the TUI. The TUI handles its own display.
    const { setSilentConsole } = await import('../logger.js');
    setSilentConsole(true);

    initLogger();
    initDatabase();

    // Set environment for the main bot
    if (options.paper) {
      process.env.MODE = 'paper';
    }
    if (options.dryRun) {
      process.env.MODE = 'dry-run';
    }

    // Clear halted state for fresh start
    setBotState('halted', 'false');

    insertEvent({
      event_type: 'START',
      entity_type: 'bot',
      entity_id: null,
      payload: JSON.stringify({ mode: 'unified', paper: options.paper, dryRun: options.dryRun }),
    });

    // Start the IPC server with request handler (needed for TUI to connect)
    const { IPCServer } = await import('../tui/ipc/server.js');
    const { attachRequestHandler, handlerEvents } = await import('../tui/ipc/handler.js');
    const ipcServer = new IPCServer();
    attachRequestHandler(ipcServer);
    await ipcServer.start();

    // Import bot starter - but don't start yet (TUI will trigger after sync)
    const { startBot } = await import('../index.js');
    let botHandle: Awaited<ReturnType<typeof startBot>> | null = null;

    // Handle restart requests from TUI
    let isRestarting = false;
    handlerEvents.on('restart', async () => {
      if (isRestarting || !botHandle) return;
      isRestarting = true;
      try {
        // Shutdown current bot
        await botHandle.shutdown();

        // Start a fresh bot
        botHandle = await startBot({
          skipDbInit: true,
          skipLoggerInit: true,
        });

        // Notify all TUI clients that restart is complete
        ipcServer.notifyAll({ type: 'STATE_UPDATE', state: { running: true } });
      } catch (error) {
        // Error during restart - logged silently
      } finally {
        isRestarting = false;
      }
    });

    // Handle shutdown
    const shutdown = async () => {
      if (botHandle) {
        await botHandle.shutdown();
      }
      await ipcServer.stop();
      closeDatabase();
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    // Start the TUI FIRST (shows sync screen immediately)
    // Bot will start after sync completes via onSyncComplete callback
    const { startTUI } = await import('../tui/index.js');

    await startTUI({
      mode: 'unified',
      runSync: true,
      onSyncComplete: async () => {
        // Start the trading bot after sync completes
        // This runs in background while TUI continues
        try {
          botHandle = await startBot({
            skipDbInit: true,      // Already initialized above
            skipLoggerInit: true,  // Already initialized above
            skipSync: true,        // Sync already done by TUI
          });
        } catch (error) {
          // Bot startup error - will be visible in TUI via daemon connection
        }
      },
    });

    // TUI exited, shut down
    await shutdown();
  } catch (error) {
    // Silently exit on error (TUI already handled display)
    closeDatabase();
    process.exit(1);
  }
}

async function attachTUI(): Promise<void> {
  try {
    const { startTUI } = await import('../tui/index.js');

    // Start TUI in client mode
    await startTUI({ mode: 'client' });
  } catch (error) {
    console.error('Failed to attach TUI:', error);
    process.exit(1);
  }
}

// =============================================================================
// Main
// =============================================================================

program.parse();
