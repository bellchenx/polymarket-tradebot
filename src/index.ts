import { config as dotenvConfig } from 'dotenv';
dotenvConfig();

import { getConfig, validateConfig, isPaperMode } from './config.js';
import { initLogger } from './logger.js';
import { initDatabase, closeDatabase } from './db/index.js';
import { getClobWSClient } from './clients/clob-ws.js';
import { getGammaClient } from './clients/gamma.js';
import { getOrderBookManager } from './core/book.js';
import { getExecutionEngine } from './core/execution.js';
import { getPositionManager, registerMarketTokens } from './core/position.js';
import { getDualOutcomeStrategy } from './strategy/dual-outcome.js';
import { setBotState, getBotState } from './db/queries.js';
import {
  getCircuitBreakerManager,
  calculateKRISnapshot,
  recordSpreadAvailability,
  checkKRIThresholds,
} from './risk/index.js';

// Parse CLI arguments
const args = process.argv.slice(2);
const paperMode = args.includes('--paper');
const dryRunMode = args.includes('--dry-run');

// Override mode from CLI
if (paperMode) {
  process.env.MODE = 'paper';
} else if (dryRunMode) {
  process.env.MODE = 'dry-run';
}

// Bot state
let isRunning = false;
let isShuttingDown = false;
let strategyInterval: NodeJS.Timeout | null = null;
let riskMonitorInterval: NodeJS.Timeout | null = null;

async function main() {
  // Validate configuration
  const validation = validateConfig();
  if (!validation.valid) {
    console.error('Configuration errors:');
    validation.errors.forEach(e => console.error(`  - ${e}`));
    process.exit(1);
  }

  const config = getConfig();

  // Initialize logger
  const logger = initLogger();

  // Initialize database
  initDatabase();

  logger.info(
    {
      mode: config.mode,
      strategy: 'dual-outcome',
      cushionMin: config.strategy.cushionMin,
      maxPosition: config.strategy.maxPosition,
    },
    'Polymarket Trade Bot starting'
  );

  // Check if bot was halted
  const haltState = getBotState('halted');
  if (haltState === 'true') {
    logger.warn('Bot was previously halted. Run `pnpm run resume` to restart.');
    process.exit(1);
  }

  // Initialize components
  const wsClient = getClobWSClient();
  const gammaClient = getGammaClient();
  const bookManager = getOrderBookManager();
  const strategy = getDualOutcomeStrategy();
  const executionEngine = getExecutionEngine();
  const positionManager = getPositionManager(isPaperMode(config));

  // Set up WebSocket event handlers
  wsClient.on('book', (message) => {
    bookManager.applySnapshot(message);
  });

  wsClient.on('price_change', (message) => {
    bookManager.applyDelta(message);
  });

  wsClient.on('market:connected', () => {
    logger.info('Market WebSocket connected');
  });

  wsClient.on('market:disconnected', ({ code, reason }) => {
    logger.warn({ code, reason }, 'Market WebSocket disconnected');
  });

  wsClient.on('market:error', (error) => {
    logger.error({ error: error.message }, 'Market WebSocket error');
  });

  // Connect to WebSocket
  try {
    await wsClient.connectMarket();
    logger.info('Connected to CLOB WebSocket');
  } catch (error) {
    logger.error({ error }, 'Failed to connect to CLOB WebSocket');
    process.exit(1);
  }

  // Fetch and subscribe to markets
  try {
    logger.info({ tags: config.strategy.markets }, 'Fetching markets from Gamma API');

    const markets = await gammaClient.getCachedMarkets({
      tags: config.strategy.markets,
      active: true,
    });

    logger.info({ count: markets.length }, 'Markets fetched');

    // Filter for binary markets only (case-insensitive)
    const binaryMarkets = markets.filter(m =>
      m.tokens.length === 2 &&
      m.tokens.some(t => t.outcome.toLowerCase() === 'yes') &&
      m.tokens.some(t => t.outcome.toLowerCase() === 'no')
    );

    if (binaryMarkets.length === 0) {
      logger.warn('No binary markets found');
    } else {
      // Subscribe to market data (limited to configured max)
      const allTokenIds: string[] = [];
      const maxMarkets = config.strategy.maxMarketsToTrack;

      for (const market of binaryMarkets.slice(0, maxMarkets)) {
        // Case-insensitive outcome matching
        const yesToken = market.tokens.find(t => t.outcome.toLowerCase() === 'yes');
        const noToken = market.tokens.find(t => t.outcome.toLowerCase() === 'no');

        if (yesToken && noToken) {
          allTokenIds.push(yesToken.token_id, noToken.token_id);

          // Register market with strategy
          strategy.trackMarket({
            id: market.id,
            yesTokenId: yesToken.token_id,
            noTokenId: noToken.token_id,
            slug: market.slug,
          });

          // Register tokens for unrealized PnL calculation
          registerMarketTokens(market.id, yesToken.token_id, noToken.token_id);
        }
      }

      if (allTokenIds.length > 0) {
        await wsClient.subscribeMarkets(allTokenIds);
        logger.info({ count: allTokenIds.length / 2 }, 'Subscribed to markets');
      }
    }
  } catch (error) {
    logger.error({ error }, 'Failed to fetch markets');
    // Continue anyway - can work with cached data
  }

  // Initialize strategy
  await strategy.initialize();

  // Mark bot as running
  isRunning = true;
  setBotState('running', 'true');
  setBotState('started_at', new Date().toISOString());

  // Log startup summary
  const positions = positionManager.getSummary();
  logger.info(
    {
      mode: config.mode,
      trackedMarkets: strategy.getTrackedMarkets().length,
      openPositions: positions.totalPositions,
      totalNotional: positions.totalNotional.toFixed(2),
    },
    'Bot started successfully'
  );

  // Track if we're currently executing to avoid overlapping evaluations
  let isEvaluating = false;
  let pendingEvaluation = false;

  // Event-driven strategy evaluation - trigger on book updates
  const evaluateStrategy = async () => {
    if (!isRunning || isShuttingDown) return;
    if (isEvaluating) {
      pendingEvaluation = true;
      return;
    }

    isEvaluating = true;
    try {
      const signal = strategy.evaluate();

      if (signal) {
        logger.info(
          {
            marketId: signal.marketId,
            orders: signal.orders.length,
            metadata: signal.metadata,
          },
          'Signal generated'
        );

        // Execute orders
        const results = await executionEngine.executeOrders(signal.orders);

        for (const result of results) {
          if (result.success) {
            logger.info({ orderId: result.orderId }, 'Order executed');
          } else {
            logger.warn({ orderId: result.orderId, error: result.error }, 'Order failed');
          }
        }
      }
    } catch (error) {
      logger.error({ error }, 'Strategy evaluation error');
    } finally {
      isEvaluating = false;
      // If there was a pending evaluation, run it
      if (pendingEvaluation) {
        pendingEvaluation = false;
        // Use setImmediate to avoid stack overflow
        setImmediate(evaluateStrategy);
      }
    }
  };

  // Listen to book updates and evaluate strategy
  bookManager.on('book:updated', () => {
    evaluateStrategy();
  });

  // Also run periodic evaluation as a fallback (every 5 seconds)
  strategyInterval = setInterval(() => {
    evaluateStrategy();
  }, 5000);

  // Initialize circuit breaker manager and risk monitoring
  const circuitBreakerManager = getCircuitBreakerManager(isPaperMode(config));

  // Listen for circuit breaker events
  circuitBreakerManager.on('tripped', ({ type, reason }) => {
    logger.error({ type, reason }, 'Circuit breaker tripped - trading halted');
  });

  circuitBreakerManager.on('reset', ({ type, force }) => {
    logger.info({ type, force }, 'Circuit breaker reset - trading resumed');
  });

  // Periodic risk monitoring (every 30 seconds)
  riskMonitorInterval = setInterval(() => {
    if (!isRunning || isShuttingDown) return;

    try {
      // Update daily PnL for circuit breakers
      circuitBreakerManager.updateDailyPnl();

      // Record spread availability from current cushion levels
      const trackedMarkets = strategy.getTrackedMarkets();
      let anySpreadAvailable = false;
      for (const market of trackedMarkets) {
        const cushion = strategy.getCurrentCushion(market.id);
        if (cushion !== null && cushion > config.strategy.cushionMin) {
          anySpreadAvailable = true;
          break;
        }
      }
      recordSpreadAvailability(anySpreadAvailable);

      // Calculate KRI snapshot periodically (every 5 minutes)
      const now = Date.now();
      if (now % (5 * 60 * 1000) < 30000) {
        const snapshot = calculateKRISnapshot(isPaperMode(config));
        const breaches = checkKRIThresholds(snapshot);
        if (breaches.length > 0) {
          logger.warn({ breaches }, 'KRI thresholds breached');
        }
      }
    } catch (error) {
      logger.error({ error }, 'Risk monitoring error');
    }
  }, 30000);

  // Handle shutdown signals
  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;

    logger.info({ signal }, 'Shutting down...');

    // Stop strategy loop
    if (strategyInterval) {
      clearInterval(strategyInterval);
      strategyInterval = null;
    }

    // Stop risk monitoring
    if (riskMonitorInterval) {
      clearInterval(riskMonitorInterval);
      riskMonitorInterval = null;
    }

    // Cancel all open orders
    try {
      const cancelled = await executionEngine.cancelAllOrders();
      logger.info({ cancelled }, 'Cancelled open orders');
    } catch (error) {
      logger.error({ error }, 'Failed to cancel orders');
    }

    // Disconnect WebSocket
    wsClient.disconnect();

    // Update bot state
    setBotState('running', 'false');
    setBotState('stopped_at', new Date().toISOString());

    // Close database
    closeDatabase();

    logger.info('Shutdown complete');
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  // Keep the process running
  logger.info('Bot is running. Press Ctrl+C to stop.');
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
