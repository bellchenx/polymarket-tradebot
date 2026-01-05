import { EventEmitter } from 'events';
import { createChildLogger } from '../logger.js';
import { createSingleton } from '../utils.js';
import { metrics, METRIC_NAMES } from '../perf/index.js';
import type {
  LocalOrderBook,
  WSBookMessage,
  WSPriceChangeMessage,
} from '../clients/types.js';

export interface BookMetrics {
  assetId: string;
  marketId: string;
  bestBid: number | null;
  bestAsk: number | null;
  spread: number | null;
  midPrice: number | null;
  bidDepth: number; // Total size at top N levels
  askDepth: number;
}

/**
 * Result of simulating a fill against the order book
 */
export interface SimulatedFill {
  /** Whether any fill occurred */
  success: boolean;
  /** Total size that would be filled */
  filledSize: number;
  /** Volume-weighted average fill price */
  avgFillPrice: number;
  /** Whether the full requested size was filled */
  fullFill: boolean;
  /** Individual fills at each price level */
  fills: Array<{ price: number; size: number }>;
  /** Remaining unfilled size */
  remainingSize: number;
}

export interface SpreadEvent {
  yesAssetId: string;
  noAssetId: string;
  marketId: string;
  yesAsk: number;
  noAsk: number;
  combinedAsk: number;
  cushion: number; // 1 - combinedAsk
  timestamp: number;
}

export class OrderBookManager extends EventEmitter {
  private books: Map<string, LocalOrderBook> = new Map();
  private readonly logger;

  constructor() {
    super();
    this.logger = createChildLogger({ module: 'order-book' });
  }

  /**
   * Apply a full order book snapshot
   */
  applySnapshot(message: WSBookMessage): void {
    const start = process.hrtime.bigint();

    const book: LocalOrderBook = {
      assetId: message.asset_id,
      marketId: message.market,
      hash: message.hash,
      timestamp: new Date(message.timestamp).getTime(),
      bids: new Map(),
      asks: new Map(),
      bestBid: null,
      bestAsk: null,
    };

    // Parse bids
    for (const level of message.bids) {
      const price = parseFloat(level.price);
      const size = parseFloat(level.size);
      // Skip invalid or zero-size levels
      if (isNaN(price) || isNaN(size) || size <= 0 || price < 0 || price > 1) {
        continue;
      }
      book.bids.set(level.price, size);
      if (!book.bestBid || price > book.bestBid.price) {
        book.bestBid = { price, size };
      }
    }

    // Parse asks
    for (const level of message.asks) {
      const price = parseFloat(level.price);
      const size = parseFloat(level.size);
      // Skip invalid or zero-size levels
      if (isNaN(price) || isNaN(size) || size <= 0 || price < 0 || price > 1) {
        continue;
      }
      book.asks.set(level.price, size);
      if (!book.bestAsk || price < book.bestAsk.price) {
        book.bestAsk = { price, size };
      }
    }

    this.books.set(message.asset_id, book);

    // Record performance metrics
    metrics.histogram(METRIC_NAMES.BOOK_APPLY_SNAPSHOT).recordDuration(start);
    metrics.inc(METRIC_NAMES.BOOK_SNAPSHOTS_RECEIVED);
    metrics.set(METRIC_NAMES.TRACKED_MARKETS, this.books.size);

    this.logger.debug(
      { assetId: message.asset_id, bids: book.bids.size, asks: book.asks.size },
      'Applied book snapshot'
    );

    this.emit('book:updated', message.asset_id);
  }

  /**
   * Apply incremental price changes
   * Note: price_change messages have asset_id inside each price_changes item, not at top level
   */
  applyDelta(message: WSPriceChangeMessage): void {
    const start = process.hrtime.bigint();

    // Group changes by asset_id since one message can contain changes for multiple assets
    const changesByAsset = new Map<string, typeof message.price_changes>();
    for (const change of message.price_changes) {
      const existing = changesByAsset.get(change.asset_id) ?? [];
      existing.push(change);
      changesByAsset.set(change.asset_id, existing);
    }

    // Process changes for each asset
    for (const [assetId, changes] of changesByAsset) {
      const book = this.books.get(assetId);
      if (!book) {
        this.logger.warn({ assetId }, 'Received delta for unknown book');
        continue;
      }

      let hasBestBidUpdate = false;
      let hasBestAskUpdate = false;

      for (const change of changes) {
        const priceStr = change.price;
        const priceNum = parseFloat(priceStr);
        const size = parseFloat(change.size);
        const side = change.side;

        // Skip invalid price/size values
        if (isNaN(priceNum) || isNaN(size) || priceNum < 0 || priceNum > 1) {
          continue;
        }

        const map = side === 'BUY' ? book.bids : book.asks;

        if (size === 0) {
          map.delete(priceStr);
        } else {
          map.set(priceStr, size);
        }

        // Update best bid/ask from the change (always provided in new schema)
        if (change.best_bid) {
          hasBestBidUpdate = true;
          const bestBidPrice = parseFloat(change.best_bid);
          const bestBidSize = book.bids.get(change.best_bid) ?? 0;
          book.bestBid = bestBidSize > 0 ? { price: bestBidPrice, size: bestBidSize } : null;
        }

        if (change.best_ask) {
          hasBestAskUpdate = true;
          const bestAskPrice = parseFloat(change.best_ask);
          const bestAskSize = book.asks.get(change.best_ask) ?? 0;
          book.bestAsk = bestAskSize > 0 ? { price: bestAskPrice, size: bestAskSize } : null;
        }
      }

      // Recalculate best bid/ask if not provided in any change
      if (!hasBestBidUpdate) {
        book.bestBid = this.findBestLevel(book.bids, 'bid');
      }
      if (!hasBestAskUpdate) {
        book.bestAsk = this.findBestLevel(book.asks, 'ask');
      }

      book.timestamp = Date.now();
      this.emit('book:updated', assetId);
    }

    // Record performance metrics
    metrics.histogram(METRIC_NAMES.BOOK_APPLY_DELTA).recordDuration(start);
    metrics.inc(METRIC_NAMES.BOOK_DELTAS_RECEIVED);
  }

  private findBestLevel(
    levels: Map<string, number>,
    side: 'bid' | 'ask'
  ): { price: number; size: number } | null {
    let best: { price: number; size: number } | null = null;

    for (const [priceStr, size] of levels) {
      if (size <= 0) continue;
      const price = parseFloat(priceStr);
      // Skip invalid prices
      if (isNaN(price) || price < 0 || price > 1) continue;

      if (!best) {
        best = { price, size };
      } else if (side === 'bid' && price > best.price) {
        best = { price, size };
      } else if (side === 'ask' && price < best.price) {
        best = { price, size };
      }
    }

    return best;
  }

  /**
   * Get order book for an asset
   */
  getBook(assetId: string): LocalOrderBook | undefined {
    return this.books.get(assetId);
  }

  /**
   * Get metrics for an asset
   */
  getMetrics(assetId: string): BookMetrics | null {
    const book = this.books.get(assetId);
    if (!book) return null;

    const bestBid = book.bestBid?.price ?? null;
    const bestAsk = book.bestAsk?.price ?? null;

    let spread: number | null = null;
    let midPrice: number | null = null;

    if (bestBid !== null && bestAsk !== null) {
      spread = bestAsk - bestBid;
      midPrice = (bestBid + bestAsk) / 2;
    }

    // Calculate depth at top 3 levels
    const bidDepth = this.calculateDepth(book.bids, 'bid', 3);
    const askDepth = this.calculateDepth(book.asks, 'ask', 3);

    return {
      assetId,
      marketId: book.marketId,
      bestBid,
      bestAsk,
      spread,
      midPrice,
      bidDepth,
      askDepth,
    };
  }

  private calculateDepth(levels: Map<string, number>, side: 'bid' | 'ask', topN: number): number {
    const sorted = Array.from(levels.entries())
      .map(([price, size]) => ({ price: parseFloat(price), size }))
      .filter(l => l.size > 0)
      .sort((a, b) => (side === 'bid' ? b.price - a.price : a.price - b.price))
      .slice(0, topN);

    return sorted.reduce((sum, l) => sum + l.size, 0);
  }

  /**
   * Calculate combined spread for YES/NO pair (for arbitrage)
   */
  calculateCombinedSpread(yesAssetId: string, noAssetId: string): SpreadEvent | null {
    const start = process.hrtime.bigint();

    const yesBook = this.books.get(yesAssetId);
    const noBook = this.books.get(noAssetId);

    if (!yesBook || !noBook) {
      return null;
    }

    const yesAsk = yesBook.bestAsk?.price;
    const noAsk = noBook.bestAsk?.price;

    if (yesAsk === undefined || noAsk === undefined) {
      return null;
    }

    const combinedAsk = yesAsk + noAsk;
    const cushion = 1 - combinedAsk;

    // Record performance metrics
    metrics.histogram(METRIC_NAMES.BOOK_CALCULATE_SPREAD).recordDuration(start);

    return {
      yesAssetId,
      noAssetId,
      marketId: yesBook.marketId,
      yesAsk,
      noAsk,
      combinedAsk,
      cushion,
      timestamp: Date.now(),
    };
  }

  /**
   * Get available depth at a price level
   */
  getDepthAtPrice(assetId: string, price: number, side: 'bid' | 'ask'): number {
    const book = this.books.get(assetId);
    if (!book) return 0;

    const priceStr = price.toFixed(2);
    const map = side === 'bid' ? book.bids : book.asks;

    return map.get(priceStr) ?? 0;
  }

  /**
   * Get cumulative depth up to a price level
   */
  getCumulativeDepth(assetId: string, targetPrice: number, side: 'ask' | 'bid'): number {
    const start = process.hrtime.bigint();

    const book = this.books.get(assetId);
    if (!book) {
      metrics.histogram(METRIC_NAMES.BOOK_GET_CUMULATIVE_DEPTH).recordDuration(start);
      return 0;
    }

    const map = side === 'ask' ? book.asks : book.bids;
    let total = 0;

    for (const [priceStr, size] of map) {
      const price = parseFloat(priceStr);
      if (side === 'ask' && price <= targetPrice) {
        total += size;
      } else if (side === 'bid' && price >= targetPrice) {
        total += size;
      }
    }

    metrics.histogram(METRIC_NAMES.BOOK_GET_CUMULATIVE_DEPTH).recordDuration(start);
    return total;
  }

  /**
   * Simulate a fill against the order book
   *
   * This walks the book from best price to worse prices, accumulating fills
   * at each level until the requested size is filled or liquidity is exhausted.
   *
   * For BUY orders: consumes asks (starting at best ask, going up in price)
   * For SELL orders: consumes bids (starting at best bid, going down in price)
   *
   * @param assetId - The token ID to simulate fill for
   * @param size - The size to fill
   * @param side - BUY or SELL
   * @param limitPrice - Optional limit price (won't fill beyond this price)
   * @returns SimulatedFill with fill details
   */
  simulateFill(
    assetId: string,
    size: number,
    side: 'BUY' | 'SELL',
    limitPrice?: number
  ): SimulatedFill {
    const start = process.hrtime.bigint();

    const book = this.books.get(assetId);

    if (!book) {
      return {
        success: false,
        filledSize: 0,
        avgFillPrice: 0,
        fullFill: false,
        fills: [],
        remainingSize: size,
      };
    }

    // For BUY: we consume asks (we pay the ask price)
    // For SELL: we consume bids (we receive the bid price)
    const levels = side === 'BUY' ? book.asks : book.bids;

    // Sort levels by price
    // BUY: ascending (best ask = lowest price first)
    // SELL: descending (best bid = highest price first)
    const sortedLevels = Array.from(levels.entries())
      .map(([priceStr, levelSize]) => ({
        price: parseFloat(priceStr),
        size: levelSize,
      }))
      .filter(l => l.size > 0)
      .sort((a, b) => side === 'BUY' ? a.price - b.price : b.price - a.price);

    const fills: Array<{ price: number; size: number }> = [];
    let remainingSize = size;
    let totalCost = 0;
    let totalFilled = 0;

    for (const level of sortedLevels) {
      // Check limit price
      if (limitPrice !== undefined) {
        if (side === 'BUY' && level.price > limitPrice) {
          // Price too high for buy order
          break;
        }
        if (side === 'SELL' && level.price < limitPrice) {
          // Price too low for sell order
          break;
        }
      }

      // How much can we fill at this level?
      const fillAtLevel = Math.min(remainingSize, level.size);

      if (fillAtLevel > 0) {
        fills.push({ price: level.price, size: fillAtLevel });
        totalCost += level.price * fillAtLevel;
        totalFilled += fillAtLevel;
        remainingSize -= fillAtLevel;
      }

      if (remainingSize <= 0) {
        break;
      }
    }

    const avgFillPrice = totalFilled > 0 ? totalCost / totalFilled : 0;
    const fullFill = remainingSize < 0.0001; // Account for floating point

    // Record performance metrics
    metrics.histogram(METRIC_NAMES.BOOK_SIMULATE_FILL).recordDuration(start);

    return {
      success: totalFilled > 0,
      filledSize: totalFilled,
      avgFillPrice,
      fullFill,
      fills,
      remainingSize: Math.max(0, remainingSize),
    };
  }

  /**
   * Clear all books
   */
  clear(): void {
    this.books.clear();
    this.logger.info('All order books cleared');
  }

  /**
   * Get all tracked asset IDs
   */
  getTrackedAssets(): string[] {
    return Array.from(this.books.keys());
  }

  /**
   * Check if we have a book for an asset
   */
  hasBook(assetId: string): boolean {
    return this.books.has(assetId);
  }
}

// Singleton using createSingleton pattern
const orderBookManagerSingleton = createSingleton(
  () => new OrderBookManager(),
  (manager) => {
    manager.clear();
    manager.removeAllListeners();
  }
);

export const getOrderBookManager = orderBookManagerSingleton.get;

/**
 * Reset the order book manager singleton (for config changes or testing)
 */
export const resetOrderBookManager = orderBookManagerSingleton.reset;
