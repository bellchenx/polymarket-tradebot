import { createChildLogger } from '../logger.js';
import { createSingleton } from '../utils.js';
import { getConfig, isPaperMode } from '../config.js';
import { getOrderBookManager, type SpreadEvent } from '../core/book.js';
import { getPositionManager } from '../core/position.js';
import { metrics, METRIC_NAMES } from '../perf/index.js';
import type { Signal, Strategy } from './types.js';
import type { ExecutionOrder } from '../core/execution.js';

interface TrackedMarket {
  id: string;
  yesTokenId: string;
  noTokenId: string;
  slug?: string;
}

interface DualOutcomeStats {
  signalsGenerated: number;
  opportunitiesFound: number;
  avgCushion: number;
  lastSignalTime: number | null;
}

export class DualOutcomeStrategy implements Strategy {
  readonly name = 'dual-outcome-arbitrage';
  readonly description = 'Buy YES + NO when combined price < $1';

  private enabled: boolean = true;
  private trackedMarkets: Map<string, TrackedMarket> = new Map();
  private stats: DualOutcomeStats = {
    signalsGenerated: 0,
    opportunitiesFound: 0,
    avgCushion: 0,
    lastSignalTime: null,
  };
  private readonly logger;
  private readonly cushionMin: number;
  private readonly maxPosition: number;
  private readonly feeRate: number;
  private readonly minOrderSize: number;
  private readonly depthUsageRatio: number;
  private readonly maxSharesPerTrade: number;

  constructor() {
    const { strategy } = getConfig();
    const {
      cushionMin,
      maxPosition,
      feeRate,
      minOrderSize,
      depthUsageRatio,
      maxSharesPerTrade,
      enabled,
    } = strategy;

    this.logger = createChildLogger({ module: 'dual-outcome' });
    this.cushionMin = cushionMin;
    this.maxPosition = maxPosition;
    this.feeRate = feeRate;
    this.minOrderSize = minOrderSize;
    this.depthUsageRatio = depthUsageRatio;
    this.maxSharesPerTrade = maxSharesPerTrade;
    this.enabled = enabled;
  }

  async initialize(): Promise<void> {
    this.logger.info(
      { cushionMin: this.cushionMin, maxPosition: this.maxPosition },
      'Dual-outcome strategy initialized'
    );
  }

  isActive(): boolean {
    return this.enabled;
  }

  enable(): void {
    this.enabled = true;
    this.logger.info('Strategy enabled');
  }

  disable(): void {
    this.enabled = false;
    this.logger.info('Strategy disabled');
  }

  /**
   * Register a market to track
   */
  trackMarket(market: TrackedMarket): void {
    this.trackedMarkets.set(market.id, market);
    this.logger.debug({ marketId: market.id }, 'Market registered for tracking');
  }

  /**
   * Stop tracking a market
   */
  untrackMarket(marketId: string): void {
    this.trackedMarkets.delete(marketId);
    this.logger.debug({ marketId }, 'Market unregistered');
  }

  /**
   * Evaluate all tracked markets and generate a signal if opportunity found
   */
  evaluate(): Signal | null {
    const start = process.hrtime.bigint();

    if (!this.enabled) {
      return null;
    }

    const bookManager = getOrderBookManager();
    const config = getConfig();
    const positionManager = getPositionManager(isPaperMode(config));

    let bestOpportunity: {
      market: TrackedMarket;
      spread: SpreadEvent;
      size: number;
    } | null = null;

    // Check each tracked market
    for (const market of this.trackedMarkets.values()) {
      const spread = bookManager.calculateCombinedSpread(
        market.yesTokenId,
        market.noTokenId
      );

      if (!spread) {
        continue;
      }

      // Check if cushion exceeds threshold (accounting for fees)
      const effectiveCushion = spread.cushion - this.feeRate;

      if (effectiveCushion < this.cushionMin) {
        continue;
      }

      this.stats.opportunitiesFound++;

      // Check position limits
      const currentNotional = positionManager.getMarketNotional(market.id);
      const remainingCapacity = this.maxPosition - currentNotional;

      if (remainingCapacity <= 0) {
        this.logger.debug(
          { marketId: market.id, currentNotional },
          'Market at position limit'
        );
        continue;
      }

      // Calculate optimal size based on depth
      const yesDepth = bookManager.getCumulativeDepth(
        market.yesTokenId,
        spread.yesAsk,
        'ask'
      );
      const noDepth = bookManager.getCumulativeDepth(
        market.noTokenId,
        spread.noAsk,
        'ask'
      );

      const availableDepth = Math.min(yesDepth, noDepth);
      const maxSizeByDepth = availableDepth * this.depthUsageRatio;
      const maxSizeByPosition = remainingCapacity / (spread.yesAsk + spread.noAsk);
      const size = Math.min(maxSizeByDepth, maxSizeByPosition, this.maxSharesPerTrade);

      if (size < this.minOrderSize) {
        // Below minimum order size
        this.logger.debug(
          { marketId: market.id, size, minOrderSize: this.minOrderSize },
          'Size too small'
        );
        continue;
      }

      // Track best opportunity
      if (!bestOpportunity || effectiveCushion > (bestOpportunity.spread.cushion - this.feeRate)) {
        bestOpportunity = { market, spread, size };
      }
    }

    if (!bestOpportunity) {
      // Record evaluation time even when no signal generated
      metrics.histogram(METRIC_NAMES.STRATEGY_EVALUATE).recordDuration(start);
      return null;
    }

    const { market, spread, size } = bestOpportunity;

    // Generate signal
    this.stats.signalsGenerated++;
    this.stats.lastSignalTime = Date.now();

    // Update running average of cushion
    const cushion = spread.cushion - this.feeRate;
    this.stats.avgCushion =
      (this.stats.avgCushion * (this.stats.signalsGenerated - 1) + cushion) /
      this.stats.signalsGenerated;

    const orders: ExecutionOrder[] = [
      {
        marketId: market.id,
        tokenId: market.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: spread.yesAsk,
        size,
        orderType: 'FAK',
        strategy: this.name,
      },
      {
        marketId: market.id,
        tokenId: market.noTokenId,
        outcome: 'NO',
        side: 'BUY',
        price: spread.noAsk,
        size,
        orderType: 'FAK',
        strategy: this.name,
      },
    ];

    this.logger.info(
      {
        marketId: market.id,
        yesAsk: spread.yesAsk,
        noAsk: spread.noAsk,
        cushion: cushion.toFixed(4),
        size,
      },
      'Arbitrage signal generated'
    );

    // Record performance metrics
    metrics.histogram(METRIC_NAMES.STRATEGY_EVALUATE).recordDuration(start);
    metrics.inc(METRIC_NAMES.SIGNALS_GENERATED);

    return {
      type: 'BUY',
      marketId: market.id,
      orders,
      timestamp: Date.now(),
      metadata: {
        yesAsk: spread.yesAsk,
        noAsk: spread.noAsk,
        combinedAsk: spread.combinedAsk,
        cushion,
        expectedProfit: cushion * size,
      },
    };
  }

  getStats(): DualOutcomeStats {
    return { ...this.stats };
  }

  getTrackedMarkets(): TrackedMarket[] {
    return Array.from(this.trackedMarkets.values());
  }

  /**
   * Get the current cushion for a specific market
   * Returns null if market is not tracked or no data available
   */
  getCurrentCushion(marketId: string): number | null {
    const market = this.trackedMarkets.get(marketId);
    if (!market) {
      return null;
    }

    const bookManager = getOrderBookManager();
    const spread = bookManager.calculateCombinedSpread(
      market.yesTokenId,
      market.noTokenId
    );

    if (!spread) {
      return null;
    }

    // Return cushion after fees
    return spread.cushion - this.feeRate;
  }
}

// Singleton using createSingleton pattern
const dualOutcomeStrategySingleton = createSingleton(
  () => new DualOutcomeStrategy()
);

export const getDualOutcomeStrategy = dualOutcomeStrategySingleton.get;

/**
 * Reset the strategy singleton (for config changes or testing)
 */
export const resetDualOutcomeStrategy = dualOutcomeStrategySingleton.reset;
