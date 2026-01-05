/**
 * Priority Manager for Market Monitoring
 *
 * Handles periodic recalculation of market priorities and reshuffling of
 * monitored markets based on priority scores and liquidity status.
 *
 * Every minute:
 * 1. Updates liquidity status for all monitored markets
 * 2. Recalculates priority scores (SQL query with liquidity tiebreaker)
 * 3. Swaps out low-priority markets for higher-priority ones from the tracked pool
 */

import { EventEmitter } from 'events';
import { createChildLogger } from '../logger.js';
import { createSingleton } from '../utils.js';
import { getOrderBookManager } from './book.js';
import { getClobWSClient } from '../clients/clob-ws.js';
import { getClobRestClient } from '../clients/clob-rest.js';
import { getDualOutcomeStrategy } from '../strategy/dual-outcome.js';
import {
  getHighPriorityMarkets,
  bulkUpdateMarketLiquidity,
  getRuntimeConfig,
  type TrackedMarketRow,
} from '../db/queries.js';
import { registerMarketTokens } from './position.js';

const logger = createChildLogger({ module: 'priority-manager' });

/** Reshuffle interval in milliseconds (1 minute) */
const RESHUFFLE_INTERVAL_MS = 60_000;

export interface ReshuffleResult {
  /** Market IDs added to monitoring */
  promoted: string[];
  /** Market IDs removed from monitoring */
  demoted: string[];
  /** Number of liquidity status updates */
  liquidityUpdates: number;
  /** Total time taken in ms */
  elapsedMs: number;
}

export interface PriorityManagerEvents {
  reshuffle: (result: ReshuffleResult) => void;
}

export class PriorityManager extends EventEmitter {
  private reshuffleInterval: NodeJS.Timeout | null = null;
  private isRunning = false;
  private lastReshuffleTime: number | null = null;

  /**
   * Start the priority manager
   * Begins periodic reshuffling of monitored markets
   */
  start(): void {
    if (this.isRunning) {
      logger.debug('Priority manager already running');
      return;
    }

    this.isRunning = true;
    logger.info('Starting priority manager (reshuffle every 60s)');

    // Schedule recurring reshuffles
    this.reshuffleInterval = setInterval(() => {
      this.reshuffle().catch((error) => {
        logger.error({ error: error instanceof Error ? error.message : String(error) }, 'Reshuffle failed');
      });
    }, RESHUFFLE_INTERVAL_MS);
  }

  /**
   * Stop the priority manager
   */
  stop(): void {
    if (!this.isRunning) {
      return;
    }

    if (this.reshuffleInterval) {
      clearInterval(this.reshuffleInterval);
      this.reshuffleInterval = null;
    }

    this.isRunning = false;
    logger.info('Priority manager stopped');
  }

  /**
   * Check if the priority manager is running
   */
  isActive(): boolean {
    return this.isRunning;
  }

  /**
   * Get time since last reshuffle (ms)
   */
  getTimeSinceLastReshuffle(): number | null {
    if (!this.lastReshuffleTime) return null;
    return Date.now() - this.lastReshuffleTime;
  }

  /**
   * Check if a market has liquidity based on its order books
   * A market has liquidity when BOTH YES and NO tokens have bids AND asks
   */
  checkMarketLiquidity(yesTokenId: string, noTokenId: string): boolean {
    const bookManager = getOrderBookManager();

    const yesBook = bookManager.getBook(yesTokenId);
    const noBook = bookManager.getBook(noTokenId);

    // Both tokens must have both bid AND ask
    const yesHasLiquidity = yesBook?.bestBid !== null && yesBook?.bestAsk !== null;
    const noHasLiquidity = noBook?.bestBid !== null && noBook?.bestAsk !== null;

    return yesHasLiquidity && noHasLiquidity;
  }

  /**
   * Update liquidity status for all monitored markets
   * @returns Number of markets with changed liquidity status
   */
  updateLiquidityStatus(): number {
    const strategy = getDualOutcomeStrategy();
    const monitoredMarkets = strategy.getTrackedMarkets();

    const updates: Array<{ marketId: string; hasLiquidity: boolean }> = [];

    for (const market of monitoredMarkets) {
      const hasLiquidity = this.checkMarketLiquidity(market.yesTokenId, market.noTokenId);
      updates.push({ marketId: market.id, hasLiquidity });
    }

    if (updates.length > 0) {
      return bulkUpdateMarketLiquidity(updates);
    }

    return 0;
  }

  /**
   * Reshuffle monitored markets based on current priorities
   * This is the main entry point called every minute
   */
  async reshuffle(): Promise<ReshuffleResult> {
    const startTime = Date.now();

    const result: ReshuffleResult = {
      promoted: [],
      demoted: [],
      liquidityUpdates: 0,
      elapsedMs: 0,
    };

    try {
      // Step 1: Update liquidity status in database
      result.liquidityUpdates = this.updateLiquidityStatus();

      // Step 2: Get current monitored markets
      const strategy = getDualOutcomeStrategy();
      const currentMonitored = strategy.getTrackedMarkets();
      const currentMonitoredIds = new Set(currentMonitored.map((m) => m.id));

      // Step 3: Get high-priority markets from database (with updated liquidity)
      const monitorLimit = parseInt(getRuntimeConfig('strategy.monitorLimit') ?? '', 10) || 1000;
      const newMarketMins = parseInt(getRuntimeConfig('priority.newMarketMins') ?? '120', 10);
      const endingSoonMins = parseInt(getRuntimeConfig('priority.endingSoonMins') ?? '600', 10);

      const highPriorityMarkets = getHighPriorityMarkets(monitorLimit, newMarketMins, endingSoonMins);
      const highPriorityIds = new Set(highPriorityMarkets.map((m) => m.market_id));

      // Step 4: Find markets to promote (in high priority but not currently monitored)
      const toPromote: TrackedMarketRow[] = [];
      for (const market of highPriorityMarkets) {
        if (!currentMonitoredIds.has(market.market_id)) {
          toPromote.push(market);
        }
      }

      // Step 5: Find markets to demote (currently monitored but not in high priority)
      const toDemote: string[] = [];
      for (const market of currentMonitored) {
        if (!highPriorityIds.has(market.id)) {
          toDemote.push(market.id);
        }
      }

      // Step 6: Execute swaps (demote first, then promote)
      if (toDemote.length > 0 || toPromote.length > 0) {
        const wsClient = getClobWSClient();

        // Demote markets
        for (const marketId of toDemote) {
          const market = currentMonitored.find((m) => m.id === marketId);
          if (market) {
            // Unsubscribe from WebSocket
            await wsClient.unsubscribeMarkets([market.yesTokenId, market.noTokenId]);
            // Remove from strategy
            strategy.untrackMarket(marketId);
            result.demoted.push(marketId);
          }
        }

        // Promote markets
        const tokensToSubscribe: string[] = [];
        for (const market of toPromote) {
          // Add to strategy
          strategy.trackMarket({
            id: market.market_id,
            yesTokenId: market.token_id_yes,
            noTokenId: market.token_id_no,
            slug: market.slug ?? undefined,
          });

          // Register tokens for PnL calculation
          registerMarketTokens(market.market_id, market.token_id_yes, market.token_id_no);

          tokensToSubscribe.push(market.token_id_yes, market.token_id_no);
          result.promoted.push(market.market_id);
        }

        // Subscribe to WebSocket for all promoted markets at once
        if (tokensToSubscribe.length > 0) {
          await wsClient.addMarketSubscriptions(tokensToSubscribe);

          // Fetch initial order books for promoted markets
          try {
            const clobClient = getClobRestClient();
            const BATCH_SIZE = 20;
            const bookManager = getOrderBookManager();

            for (let i = 0; i < tokensToSubscribe.length; i += BATCH_SIZE) {
              const batch = tokensToSubscribe.slice(i, i + BATCH_SIZE);
              const books = await clobClient.getOrderBooks(batch);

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
            }
          } catch (error) {
            logger.warn(
              { error: error instanceof Error ? error.message : String(error) },
              'Failed to fetch order books for promoted markets'
            );
          }
        }

        logger.info(
          {
            promoted: result.promoted.length,
            demoted: result.demoted.length,
            liquidityUpdates: result.liquidityUpdates,
          },
          'Market reshuffle complete'
        );
      }

      this.lastReshuffleTime = Date.now();
      result.elapsedMs = Date.now() - startTime;

      // Emit event for listeners
      this.emit('reshuffle', result);

      return result;
    } catch (error) {
      result.elapsedMs = Date.now() - startTime;
      logger.error({ error: error instanceof Error ? error.message : String(error) }, 'Reshuffle error');
      throw error;
    }
  }
}

// Singleton using createSingleton pattern
const priorityManagerSingleton = createSingleton(
  () => new PriorityManager(),
  (manager) => manager.stop()
);

/**
 * Get or create the priority manager singleton
 */
export const getPriorityManager = priorityManagerSingleton.get;

/**
 * Reset the priority manager singleton (for testing)
 */
export const resetPriorityManager = priorityManagerSingleton.reset;
