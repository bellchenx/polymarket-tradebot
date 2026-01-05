import { config as dotenvConfig } from 'dotenv';
dotenvConfig();

import { getConfig, validateConfig, isPaperMode } from './config.js';
import { initLogger, getLogger } from './logger.js';
import { initDatabase, closeDatabase } from './db/index.js';
import { getClobWSClient } from './clients/clob-ws.js';
import { getClobRestClient } from './clients/clob-rest.js';
import { getOrderBookManager } from './core/book.js';
import { getExecutionEngine } from './core/execution.js';
import { getPositionManager, registerMarketTokens } from './core/position.js';
import { getPriorityManager } from './core/priority-manager.js';
import { getDualOutcomeStrategy } from './strategy/dual-outcome.js';
import { setBotState, getBotState, insertAlert, addTrackedMarket, acknowledgeAlertsByCode, getRuntimeConfig, removeTrackedMarket, getLowestPriorityMarket, recordMarketOpportunity, getHighPriorityMarkets, getTrackedMarketsCount } from './db/queries.js';
import { syncMarketsFromGamma } from './core/market-sync.js';
import type { WSNewMarketMessage, WSMarketResolvedMessage } from './clients/types.js';
import {
  getCircuitBreakerManager,
  calculateKRISnapshot,
  recordSpreadAvailability,
  checkKRIThresholds,
} from './risk/index.js';
import { broadcastInfo } from './tui/ipc/handler.js';

// Bot state
let isRunning = false;
let isShuttingDown = false;
let strategyInterval: NodeJS.Timeout | null = null;
let riskMonitorInterval: NodeJS.Timeout | null = null;

/**
 * Bot shutdown handle returned by startBot()
 */
export interface BotHandle {
  shutdown: () => Promise<void>;
}

/**
 * Start the trading bot
 * @param options.skipDbInit - Skip database initialization (if already initialized)
 * @param options.skipLoggerInit - Skip logger initialization (if already initialized)
 * @param options.skipSync - Skip market sync (if TUI will handle it visually)
 * @returns Handle with shutdown function
 */
export async function startBot(options: {
  skipDbInit?: boolean;
  skipLoggerInit?: boolean;
  skipSync?: boolean;
} = {}): Promise<BotHandle> {
  // Validate configuration
  const validation = validateConfig();
  if (!validation.valid) {
    throw new Error(`Configuration errors: ${validation.errors.join(', ')}`);
  }

  const config = getConfig();

  // Initialize logger if not already done
  if (!options.skipLoggerInit) {
    initLogger();
  }
  const logger = getLogger();

  // Initialize database if not already done
  if (!options.skipDbInit) {
    initDatabase();
  }

  // Clear stale WebSocket validation alerts from previous sessions
  // These are transient runtime errors that don't persist across restarts
  const clearedAlerts = acknowledgeAlertsByCode('WS_VALIDATION_ERRORS');
  if (clearedAlerts > 0) {
    logger.debug({ count: clearedAlerts }, 'Cleared stale WebSocket validation alerts');
  }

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
    logger.warn('Bot was previously halted. Use /resume or run `pnpm stquant:resume` to restart.');
    // Don't exit - just log warning and continue (halted state is checked during trading)
  }

  // Initialize components
  const wsClient = getClobWSClient();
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

  // Handle WebSocket validation error thresholds - create alerts
  wsClient.on('error_threshold', ({ count, threshold, sample }) => {
    logger.error({ count, threshold }, 'WebSocket validation errors exceed threshold');

    // Determine severity based on threshold
    const severity = threshold >= 100 ? 'critical' : threshold >= 50 ? 'warning' : 'info';

    insertAlert({
      severity,
      code: 'WS_VALIDATION_ERRORS',
      title: `WebSocket validation errors: ${count}`,
      body: `Message validation failures have reached ${count}. This may indicate a schema mismatch with the Polymarket API. Use /debug ws to see details.`,
      context: JSON.stringify({ sample: sample.slice(0, 100), threshold }),
      strategy: null,
    });
  });

  // Handle individual WebSocket validation errors - broadcast to TUI for visibility
  wsClient.on('validation_error', ({ eventType, error, sample }) => {
    // Broadcast to TUI terminal so user can see validation failures in real-time
    broadcastInfo(`[WS] Validation failed for ${eventType || 'unknown'}: ${error}`);
    logger.debug({ eventType, error, sample }, 'WebSocket message validation error');
  });

  // Handle new market discovery via WebSocket (real-time)
  // New markets always get priority - will replace lowest priority market if at capacity
  // Schema: { event_type, id, question, market (=condition_id), slug, description, assets_ids, outcomes, timestamp }
  wsClient.on('new_market', async (message: WSNewMarketMessage) => {
    // Log at info level so it's always visible
    logger.info(
      { conditionId: message.market, slug: message.slug, question: message.question },
      'Received new_market WebSocket event'
    );

    // Also broadcast to TUI terminal immediately
    broadcastInfo(`[MARKET] New market detected: ${message.slug || message.question}`);

    try {
      const maxMarkets = parseInt(getRuntimeConfig('strategy.maxMarketsToTrack') ?? '', 10) || config.strategy.maxMarketsToTrack;
      const currentMarkets = strategy.getTrackedMarkets();

      // Check if it's a binary market (YES/NO) - outcomes array should have exactly 2 entries
      // assets_ids corresponds 1:1 with outcomes (assets_ids[0] is outcomes[0] token, etc.)
      const yesIndex = message.outcomes.findIndex(o => o.toLowerCase() === 'yes');
      const noIndex = message.outcomes.findIndex(o => o.toLowerCase() === 'no');

      if (yesIndex === -1 || noIndex === -1 || message.outcomes.length !== 2) {
        logger.debug(
          { conditionId: message.market, outcomes: message.outcomes },
          'New market is not binary - skipping'
        );
        broadcastInfo(`[MARKET] Skipped (not binary): ${message.slug}`);
        return;
      }

      const yesTokenId = message.assets_ids[yesIndex];
      const noTokenId = message.assets_ids[noIndex];

      // Check if already tracked (use message.market which is the condition_id)
      if (currentMarkets.some(m => m.id === message.market)) {
        logger.debug({ conditionId: message.market }, 'Market already tracked');
        return;
      }

      // If at capacity, replace the lowest priority market
      let replacedMarket: string | null = null;
      if (currentMarkets.length >= maxMarkets) {
        // Get priority thresholds from config
        const newMarketMins = parseInt(getRuntimeConfig('priority.newMarketMins') ?? '120', 10);
        const endingSoonMins = parseInt(getRuntimeConfig('priority.endingSoonMins') ?? '600', 10);
        const lowestPriority = getLowestPriorityMarket(newMarketMins, endingSoonMins);
        if (lowestPriority) {
          replacedMarket = lowestPriority.market_id;

          // Unsubscribe from old market's tokens
          await wsClient.unsubscribeMarkets([lowestPriority.token_id_yes, lowestPriority.token_id_no]);

          // Remove from strategy and database
          strategy.untrackMarket(lowestPriority.market_id);
          removeTrackedMarket(lowestPriority.market_id);

          logger.info(
            {
              replaced: lowestPriority.slug || lowestPriority.market_id,
              newMarket: message.slug,
            },
            'Replacing lowest priority market with new market'
          );
        } else {
          logger.debug(
            { conditionId: message.market, currentCount: currentMarkets.length, max: maxMarkets },
            'New market discovered but at capacity and no market to replace'
          );
          broadcastInfo(`[MARKET] At capacity, cannot add: ${message.slug}`);
          return;
        }
      }

      logger.info(
        { conditionId: message.market, slug: message.slug, replaced: replacedMarket },
        'New binary market discovered via WebSocket'
      );

      // Broadcast info to TUI
      const marketName = message.slug || message.question || message.market.slice(0, 16) + '...';
      if (replacedMarket) {
        broadcastInfo(`[MARKET] Added: ${marketName} (replaced lowest priority)`);
      } else {
        broadcastInfo(`[MARKET] Added: ${marketName}`);
      }

      // Subscribe to the new market's tokens
      await wsClient.addMarketSubscriptions([yesTokenId, noTokenId]);

      // Register with strategy (use message.market as condition_id, message.slug as slug)
      strategy.trackMarket({
        id: message.market,
        yesTokenId: yesTokenId,
        noTokenId: noTokenId,
        slug: message.slug,
      });

      // Persist to database (new markets have highest priority - added_at is now)
      addTrackedMarket({
        market_id: message.market,
        condition_id: message.market,
        token_id_yes: yesTokenId,
        token_id_no: noTokenId,
        slug: message.slug,
        // Note: end_date not available from new_market event, will be updated when we fetch from Gamma
      });

      // Register tokens for PnL calculation
      registerMarketTokens(message.market, yesTokenId, noTokenId);

      // Fetch initial order book for the new market
      try {
        const clobClient = getClobRestClient();
        const books = await clobClient.getOrderBooks([yesTokenId, noTokenId]);
        for (const book of books) {
          bookManager.applySnapshot({
            event_type: 'book',
            asset_id: book.asset_id,
            market: book.market,
            timestamp: book.timestamp,
            hash: book.hash,
            bids: book.bids,
            asks: book.asks,
          });
        }
        logger.debug({ conditionId: message.market }, 'Initial order book loaded for new market');
      } catch (bookError) {
        const errMsg = bookError instanceof Error ? bookError.message : String(bookError);
        logger.warn({ error: errMsg, conditionId: message.market }, 'Failed to fetch initial order book for new market');
        broadcastInfo(`[MARKET] Order book fetch failed: ${message.slug}`);
      }

      // Create an info alert for TUI visibility
      insertAlert({
        severity: 'info',
        code: 'NEW_MARKET_DISCOVERED',
        title: 'New market discovered',
        body: replacedMarket
          ? `${message.slug || message.question} (replaced: ${replacedMarket})`
          : (message.slug || message.question),
        context: JSON.stringify({
          conditionId: message.market,
          slug: message.slug,
          yesTokenId,
          noTokenId,
          replaced: replacedMarket,
        }),
        strategy: 'dual-outcome',
      });

    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      logger.error({ error: errMsg, conditionId: message.market }, 'Failed to handle new market');
      broadcastInfo(`[MARKET] Error: Failed to handle ${message.slug}`);
    }
  });

  // Handle market resolution
  // Schema: { event_type, id, question, market (=condition_id), slug, winning_asset_id, winning_outcome, ... }
  wsClient.on('market_resolved', (message: WSMarketResolvedMessage) => {
    logger.info(
      { conditionId: message.market, slug: message.slug, outcome: message.winning_outcome },
      'Market resolved via WebSocket'
    );

    // Broadcast info to TUI
    const marketName = message.slug || message.question || message.market.slice(0, 16) + '...';
    broadcastInfo(`[MARKET] Resolved: ${marketName} → ${message.winning_outcome}`);

    // Remove from tracking (strategy will handle position cleanup)
    removeTrackedMarket(message.market);

    // Create alert for visibility
    insertAlert({
      severity: 'info',
      code: 'MARKET_RESOLVED',
      title: 'Market resolved',
      body: `${marketName} resolved to: ${message.winning_outcome}`,
      context: JSON.stringify({
        conditionId: message.market,
        slug: message.slug,
        winningOutcome: message.winning_outcome,
        winningAssetId: message.winning_asset_id,
      }),
      strategy: 'dual-outcome',
    });
  });

  // Connect to WebSocket
  try {
    await wsClient.connectMarket();
    logger.info('Connected to CLOB WebSocket');
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error({ error: errorMessage }, 'Failed to connect to CLOB WebSocket');
    throw new Error(`Failed to connect to CLOB WebSocket: ${errorMessage}`);
  }

  // =============================================================================
  // Step 1: Sync markets from Gamma API to database
  // =============================================================================
  // This stores metadata for ALL markets ending within the sync window (default: 1 year)
  // It's fast because we only store metadata, not order books
  // Skip if TUI will handle sync visually
  if (!options.skipSync) {
    try {
      const syncWithinDays = parseInt(getRuntimeConfig('strategy.syncWithinDays') ?? '', 10) || 365;
      const tagId = getRuntimeConfig('strategy.tagId') || undefined; // undefined = all tags
      const existingCount = getTrackedMarketsCount();

      logger.info({ syncWithinDays, tagId: tagId ?? 'all', existingCount }, 'Syncing markets from Gamma API (press ESC to skip)');

      // Set up abort controller for ESC key
      const abortController = new AbortController();
      let keyListener: (() => void) | null = null;

      // Only set up ESC listener if stdin is a TTY
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(true);
        process.stdin.resume();
        process.stdin.setEncoding('utf8');

        keyListener = () => {
          process.stdin.once('data', (key: string) => {
            // ESC key is \x1b (27)
            if (key === '\x1b' || key === '\u001b') {
              logger.info('ESC pressed - aborting sync');
              abortController.abort();
            } else if (key === '\x03') {
              // Ctrl+C - let it propagate
              process.emit('SIGINT');
            } else if (!abortController.signal.aborted) {
              // Keep listening if not aborted
              keyListener?.();
            }
          });
        };
        keyListener();
      }

      const syncResult = await syncMarketsFromGamma({
        withinDays: syncWithinDays,
        tagId,
        signal: abortController.signal,
      });

      // Clean up keyboard listener
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(false);
        process.stdin.pause();
      }

      if (syncResult.aborted) {
        logger.warn(
          { totalFetched: syncResult.totalFetched, elapsedMs: syncResult.elapsedMs },
          'Market sync skipped by user - using partial data'
        );
      } else {
        logger.info(
          {
            totalFetched: syncResult.totalFetched,
            newMarkets: syncResult.newMarkets,
            updatedMarkets: syncResult.updatedMarkets,
            expiredMarkets: syncResult.expiredMarkets,
            elapsedMs: syncResult.elapsedMs,
          },
          'Market sync completed'
        );
      }
    } catch (error) {
      // Make sure to clean up stdin on error
      if (process.stdin.isTTY) {
        try {
          process.stdin.setRawMode(false);
          process.stdin.pause();
        } catch {
          // Ignore cleanup errors
        }
      }
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({ error: errorMessage }, 'Failed to sync markets from Gamma');
      // Continue - we'll use whatever we have in the database
    }
  } else {
    logger.debug('Skipping market sync (TUI will handle it)');
  }

  // =============================================================================
  // Step 2: Select high-priority markets for WebSocket monitoring
  // =============================================================================
  // We can't subscribe to ALL markets (too many), so we pick the highest priority ones
  try {
    const monitorLimit = parseInt(getRuntimeConfig('strategy.monitorLimit') ?? '', 10) || 1000;
    const newMarketMins = parseInt(getRuntimeConfig('priority.newMarketMins') ?? '120', 10);
    const endingSoonMins = parseInt(getRuntimeConfig('priority.endingSoonMins') ?? '600', 10);

    // Get high-priority markets from database
    const priorityMarkets = getHighPriorityMarkets(monitorLimit, newMarketMins, endingSoonMins);

    if (priorityMarkets.length === 0) {
      logger.warn('No markets available for monitoring');
    } else {
      logger.info(
        { count: priorityMarkets.length, monitorLimit },
        'Selected high-priority markets for monitoring'
      );

      // Subscribe to WebSocket and register with strategy
      const allTokenIds: string[] = [];

      for (const market of priorityMarkets) {
        allTokenIds.push(market.token_id_yes, market.token_id_no);

        // Register market with strategy
        strategy.trackMarket({
          id: market.market_id,
          yesTokenId: market.token_id_yes,
          noTokenId: market.token_id_no,
          slug: market.slug ?? undefined,
        });

        // Register tokens for unrealized PnL calculation
        registerMarketTokens(market.market_id, market.token_id_yes, market.token_id_no);
      }

      if (allTokenIds.length > 0) {
        await wsClient.subscribeMarkets(allTokenIds);
        logger.info({ count: allTokenIds.length / 2 }, 'Subscribed to markets via WebSocket');

        // Fetch initial order books via REST API to seed the book manager
        // WebSocket may not send book snapshots immediately after subscription
        try {
          const clobClient = getClobRestClient();
          logger.info({ count: allTokenIds.length }, 'Fetching initial order books');

          // Fetch books in batches to avoid rate limiting
          const BATCH_SIZE = 20;
          for (let i = 0; i < allTokenIds.length; i += BATCH_SIZE) {
            const batch = allTokenIds.slice(i, i + BATCH_SIZE);
            const books = await clobClient.getOrderBooks(batch);

            for (const book of books) {
              // Convert REST API response to WSBookMessage format for consistency
              bookManager.applySnapshot({
                event_type: 'book',
                asset_id: book.asset_id,
                market: book.market,
                timestamp: book.timestamp,
                hash: book.hash,
                bids: book.bids,
                asks: book.asks,
              });
            }
          }
          logger.info({ count: allTokenIds.length }, 'Initial order books loaded');
        } catch (bookError) {
          const errMsg = bookError instanceof Error ? bookError.message : String(bookError);
          logger.warn({ error: errMsg }, 'Failed to fetch initial order books - will rely on WebSocket snapshots');
        }
      }
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error({ error: errorMessage }, 'Failed to set up market monitoring');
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

    // Check if halted
    if (getBotState('halted') === 'true') return;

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

        // Record opportunity for priority protection (prevents market from being replaced)
        recordMarketOpportunity(signal.marketId);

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

  // Start priority manager for periodic reshuffling of monitored markets
  const priorityManager = getPriorityManager();
  priorityManager.start();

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

  // Shutdown function
  const shutdown = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;

    logger.info('Shutting down bot...');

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

    // Stop priority manager
    priorityManager.stop();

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
    isRunning = false;
    setBotState('running', 'false');
    setBotState('stopped_at', new Date().toISOString());

    logger.info('Bot shutdown complete');
  };

  logger.info('Bot is running.');

  return { shutdown };
}

// =============================================================================
// Standalone execution (when run directly via `pnpm start`)
// =============================================================================

// Only run main() when executed directly (not imported)
const isMainModule = import.meta.url === `file://${process.argv[1]}`;

if (isMainModule) {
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

  startBot()
    .then((handle) => {
      // Handle shutdown signals
      process.on('SIGINT', async () => {
        await handle.shutdown();
        closeDatabase();
        process.exit(0);
      });
      process.on('SIGTERM', async () => {
        await handle.shutdown();
        closeDatabase();
        process.exit(0);
      });

      console.log('Bot is running. Press Ctrl+C to stop.');
    })
    .catch((error) => {
      console.error('Fatal error:', error);
      process.exit(1);
    });
}
