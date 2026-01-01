import { createChildLogger } from '../logger.js';
import { ValidationError } from '../errors.js';
import {
  upsertPosition,
  getPosition,
  getAllPositions,
  insertFill,
  getOrder,
  updateOrderFill,
  transaction,
} from '../db/queries.js';
import type { Position, Order } from '../db/queries.js';
import { getOrderBookManager } from './book.js';

// Cache market ID to token ID mapping for unrealized PnL calculation
const marketTokenCache: Map<string, { yesTokenId: string; noTokenId: string }> = new Map();

export function registerMarketTokens(marketId: string, yesTokenId: string, noTokenId: string): void {
  marketTokenCache.set(marketId, { yesTokenId, noTokenId });
}

export interface PositionState {
  marketId: string;
  outcome: 'YES' | 'NO';
  size: number;
  avgEntryPrice: number;
  realizedPnl: number;
  unrealizedPnl: number;
  paper: boolean;
}

export interface PositionSummary {
  totalPositions: number;
  totalNotional: number;
  totalUnrealizedPnl: number;
  totalRealizedPnl: number;
  positions: PositionState[];
}

export class PositionManager {
  private readonly logger;
  private readonly paper: boolean;

  constructor(paper: boolean = false) {
    this.logger = createChildLogger({ module: 'position' });
    this.paper = paper;
  }

  /**
   * Record a fill and update position (atomic operation)
   */
  recordFill(
    orderId: string,
    price: number,
    size: number,
    fee: number = 0
  ): void {
    const order = getOrder(orderId);
    if (!order) {
      this.logger.error({ orderId }, 'Order not found for fill');
      return;
    }

    // Wrap all updates in a transaction for atomicity
    transaction(() => {
      // Insert fill record
      insertFill({
        order_id: orderId,
        price,
        size,
        fee,
      });

      // Update order fill status
      const newFilledSize = order.filled_size + size;
      const newStatus: Order['status'] =
        newFilledSize >= order.size ? 'filled' : 'partial';
      updateOrderFill(orderId, newFilledSize, newStatus);

      // Update position
      this.updatePositionAtomic(order.market_id, order.outcome, order.side, price, size);
    });

    this.logger.info(
      { orderId, price, size, fee },
      'Fill recorded'
    );
  }

  /**
   * Update position based on a trade (called within transaction)
   */
  private updatePositionAtomic(
    marketId: string,
    outcome: 'YES' | 'NO',
    side: 'BUY' | 'SELL',
    price: number,
    size: number
  ): void {
    const existing = getPosition(marketId, outcome, this.paper);

    if (side === 'BUY') {
      if (existing && existing.size > 0) {
        // Add to position
        const newSize = existing.size + size;
        const newAvgPrice =
          (existing.avg_entry_price * existing.size + price * size) / newSize;

        upsertPosition({
          market_id: marketId,
          outcome,
          size: newSize,
          avg_entry_price: newAvgPrice,
          realized_pnl: existing.realized_pnl,
          paper: this.paper ? 1 : 0,
        });
      } else {
        // New position
        upsertPosition({
          market_id: marketId,
          outcome,
          size,
          avg_entry_price: price,
          realized_pnl: existing?.realized_pnl ?? 0,
          paper: this.paper ? 1 : 0,
        });
      }
    } else {
      // SELL - reduce or close position
      if (!existing || existing.size === 0) {
        throw new ValidationError(
          `Cannot sell ${outcome} position in market ${marketId}: no position exists`,
          ['No existing position to sell'],
          { marketId, outcome, side }
        );
      }

      const sellSize = Math.min(size, existing.size);
      const newSize = existing.size - sellSize;
      const realizedPnl = (price - existing.avg_entry_price) * sellSize;

      upsertPosition({
        market_id: marketId,
        outcome,
        size: newSize,
        avg_entry_price: newSize > 0 ? existing.avg_entry_price : 0,
        realized_pnl: existing.realized_pnl + realizedPnl,
        paper: this.paper ? 1 : 0,
      });

      this.logger.info(
        { marketId, outcome, soldSize: sellSize, realizedPnl, newSize },
        'Position reduced'
      );
    }
  }

  /**
   * Get position for a specific market and outcome
   */
  getPosition(marketId: string, outcome: 'YES' | 'NO'): PositionState | null {
    const pos = getPosition(marketId, outcome, this.paper);
    if (!pos || pos.size === 0) return null;

    const unrealizedPnl = this.calculateUnrealizedPnl(pos);

    return {
      marketId: pos.market_id,
      outcome: pos.outcome as 'YES' | 'NO',
      size: pos.size,
      avgEntryPrice: pos.avg_entry_price,
      realizedPnl: pos.realized_pnl,
      unrealizedPnl,
      paper: pos.paper === 1,
    };
  }

  /**
   * Get all positions
   */
  getAllPositions(): PositionState[] {
    const positions = getAllPositions(this.paper);
    return positions
      .filter(p => p.size > 0)
      .map(pos => ({
        marketId: pos.market_id,
        outcome: pos.outcome as 'YES' | 'NO',
        size: pos.size,
        avgEntryPrice: pos.avg_entry_price,
        realizedPnl: pos.realized_pnl,
        unrealizedPnl: this.calculateUnrealizedPnl(pos),
        paper: pos.paper === 1,
      }));
  }

  /**
   * Get position summary
   */
  getSummary(): PositionSummary {
    const positions = this.getAllPositions();

    let totalNotional = 0;
    let totalUnrealizedPnl = 0;
    let totalRealizedPnl = 0;

    for (const pos of positions) {
      totalNotional += pos.size * pos.avgEntryPrice;
      totalUnrealizedPnl += pos.unrealizedPnl;
      totalRealizedPnl += pos.realizedPnl;
    }

    return {
      totalPositions: positions.length,
      totalNotional,
      totalUnrealizedPnl,
      totalRealizedPnl,
      positions,
    };
  }

  /**
   * Calculate unrealized PnL for a position
   */
  private calculateUnrealizedPnl(position: Position): number {
    // For arbitrage positions (YES + NO), the unrealized PnL is:
    // Current value = current_price * size
    // Entry value = avg_entry_price * size
    // Unrealized = (current_price - avg_entry_price) * size

    const bookManager = getOrderBookManager();

    // Look up the correct token ID from the cache
    const tokens = marketTokenCache.get(position.market_id);
    if (!tokens) {
      // Can't calculate without token mapping
      return 0;
    }

    const tokenId = position.outcome === 'YES' ? tokens.yesTokenId : tokens.noTokenId;
    const metrics = bookManager.getMetrics(tokenId);

    if (!metrics) {
      // Can't calculate without market data
      return 0;
    }

    const currentPrice = metrics.midPrice ?? position.avg_entry_price;
    return (currentPrice - position.avg_entry_price) * position.size;
  }

  /**
   * Check if we have an open position for a market
   * @param marketId - The market condition ID
   * @returns True if there's a non-zero position in either YES or NO outcome
   */
  hasPosition(marketId: string): boolean {
    const yes = getPosition(marketId, 'YES', this.paper);
    const no = getPosition(marketId, 'NO', this.paper);
    return (yes?.size ?? 0) > 0 || (no?.size ?? 0) > 0;
  }

  /**
   * Get total position notional for a market (sum of YES and NO positions)
   * Used for position limit checks
   * @param marketId - The market condition ID
   * @returns Combined notional value (size * avg_entry_price) of both outcomes
   */
  getMarketNotional(marketId: string): number {
    const yes = getPosition(marketId, 'YES', this.paper);
    const no = getPosition(marketId, 'NO', this.paper);

    const yesNotional = (yes?.size ?? 0) * (yes?.avg_entry_price ?? 0);
    const noNotional = (no?.size ?? 0) * (no?.avg_entry_price ?? 0);

    return yesNotional + noNotional;
  }
}

// Create paper and live position managers
let paperPositionManager: PositionManager | null = null;
let livePositionManager: PositionManager | null = null;

export function getPositionManager(paper: boolean = false): PositionManager {
  if (paper) {
    if (!paperPositionManager) {
      paperPositionManager = new PositionManager(true);
    }
    return paperPositionManager;
  } else {
    if (!livePositionManager) {
      livePositionManager = new PositionManager(false);
    }
    return livePositionManager;
  }
}

/**
 * Reset position manager singletons (for config changes or testing)
 */
export function resetPositionManagers(): void {
  paperPositionManager = null;
  livePositionManager = null;
  marketTokenCache.clear();
}
