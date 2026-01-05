/**
 * Integration Tests for book.ts (OrderBookManager)
 *
 * Tests order book management and fill simulation.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { OrderBookManager } from '../../src/core/book.js';
import type { WSBookMessage, WSPriceChangeMessage } from '../../src/clients/types.js';

describe('OrderBookManager', () => {
  let manager: OrderBookManager;

  beforeEach(() => {
    // Create fresh instance for each test
    manager = new OrderBookManager();
  });

  describe('applySnapshot', () => {
    it('should apply a full book snapshot', () => {
      const snapshot: WSBookMessage = {
        event_type: 'book',
        asset_id: 'token-1',
        market: 'market-1',
        hash: 'hash-1',
        timestamp: new Date().toISOString(),
        bids: [
          { price: '0.45', size: '100' },
          { price: '0.44', size: '200' },
        ],
        asks: [
          { price: '0.50', size: '100' },
          { price: '0.51', size: '200' },
        ],
      };

      manager.applySnapshot(snapshot);

      expect(manager.hasBook('token-1')).toBe(true);
      const book = manager.getBook('token-1');
      expect(book?.bids.size).toBe(2);
      expect(book?.asks.size).toBe(2);
      expect(book?.bestBid?.price).toBe(0.45);
      expect(book?.bestAsk?.price).toBe(0.50);
    });

    it('should ignore invalid price levels', () => {
      const snapshot: WSBookMessage = {
        event_type: 'book',
        asset_id: 'token-1',
        market: 'market-1',
        hash: 'hash-1',
        timestamp: new Date().toISOString(),
        bids: [
          { price: '0.45', size: '100' },
          { price: 'invalid', size: '50' },
          { price: '1.5', size: '50' }, // Out of range
        ],
        asks: [
          { price: '0.50', size: '100' },
          { price: '0.55', size: '0' }, // Zero size
        ],
      };

      manager.applySnapshot(snapshot);

      const book = manager.getBook('token-1');
      expect(book?.bids.size).toBe(1); // Only valid bid
      expect(book?.asks.size).toBe(1); // Only valid ask
    });

    it('should replace existing book', () => {
      const snapshot1: WSBookMessage = {
        event_type: 'book',
        asset_id: 'token-1',
        market: 'market-1',
        hash: 'hash-1',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.45', size: '100' }],
        asks: [{ price: '0.50', size: '100' }],
      };

      const snapshot2: WSBookMessage = {
        event_type: 'book',
        asset_id: 'token-1',
        market: 'market-1',
        hash: 'hash-2',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.46', size: '150' }],
        asks: [{ price: '0.51', size: '150' }],
      };

      manager.applySnapshot(snapshot1);
      manager.applySnapshot(snapshot2);

      const book = manager.getBook('token-1');
      expect(book?.hash).toBe('hash-2');
      expect(book?.bestBid?.price).toBe(0.46);
      expect(book?.bestAsk?.price).toBe(0.51);
    });
  });

  describe('applyDelta', () => {
    beforeEach(() => {
      // Set up initial book
      const snapshot: WSBookMessage = {
        event_type: 'book',
        asset_id: 'token-1',
        market: 'market-1',
        hash: 'hash-1',
        timestamp: new Date().toISOString(),
        bids: [
          { price: '0.45', size: '100' },
          { price: '0.44', size: '200' },
        ],
        asks: [
          { price: '0.50', size: '100' },
          { price: '0.51', size: '200' },
        ],
      };
      manager.applySnapshot(snapshot);
    });

    it('should update existing levels', () => {
      const delta: WSPriceChangeMessage = {
        event_type: 'price_change',
        market: 'market-1',
        timestamp: new Date().toISOString(),
        price_changes: [
          { asset_id: 'token-1', price: '0.45', size: '150', side: 'BUY', hash: 'h1', best_bid: '0.45', best_ask: '0.50' },
        ],
      };

      manager.applyDelta(delta);

      const book = manager.getBook('token-1');
      expect(book?.bids.get('0.45')).toBe(150);
    });

    it('should add new levels', () => {
      const delta: WSPriceChangeMessage = {
        event_type: 'price_change',
        market: 'market-1',
        timestamp: new Date().toISOString(),
        price_changes: [
          { asset_id: 'token-1', price: '0.46', size: '50', side: 'BUY', hash: 'h1', best_bid: '0.46', best_ask: '0.50' },
        ],
      };

      manager.applyDelta(delta);

      const book = manager.getBook('token-1');
      expect(book?.bids.get('0.46')).toBe(50);
      expect(book?.bestBid?.price).toBe(0.46); // New best bid
    });

    it('should remove levels with zero size', () => {
      const delta: WSPriceChangeMessage = {
        event_type: 'price_change',
        market: 'market-1',
        timestamp: new Date().toISOString(),
        price_changes: [
          { asset_id: 'token-1', price: '0.45', size: '0', side: 'BUY', hash: 'h1', best_bid: '0.44', best_ask: '0.50' },
        ],
      };

      manager.applyDelta(delta);

      const book = manager.getBook('token-1');
      expect(book?.bids.has('0.45')).toBe(false);
      expect(book?.bestBid?.price).toBe(0.44); // Updated best bid
    });

    it('should handle multiple changes in one delta', () => {
      const delta: WSPriceChangeMessage = {
        event_type: 'price_change',
        market: 'market-1',
        timestamp: new Date().toISOString(),
        price_changes: [
          { asset_id: 'token-1', price: '0.45', size: '0', side: 'BUY', hash: 'h1', best_bid: '0.46', best_ask: '0.50' }, // Remove
          { asset_id: 'token-1', price: '0.46', size: '100', side: 'BUY', hash: 'h2', best_bid: '0.46', best_ask: '0.50' }, // Add
          { asset_id: 'token-1', price: '0.50', size: '150', side: 'SELL', hash: 'h3', best_bid: '0.46', best_ask: '0.50' }, // Update
        ],
      };

      manager.applyDelta(delta);

      const book = manager.getBook('token-1');
      expect(book?.bids.has('0.45')).toBe(false);
      expect(book?.bids.get('0.46')).toBe(100);
      expect(book?.asks.get('0.50')).toBe(150);
    });

    it('should ignore delta for unknown book', () => {
      const delta: WSPriceChangeMessage = {
        event_type: 'price_change',
        market: 'market-1',
        timestamp: new Date().toISOString(),
        price_changes: [
          { asset_id: 'unknown-token', price: '0.45', size: '150', side: 'BUY', hash: 'h1', best_bid: '0.45', best_ask: '0.50' },
        ],
      };

      // Should not throw
      expect(() => manager.applyDelta(delta)).not.toThrow();
      expect(manager.hasBook('unknown-token')).toBe(false);
    });
  });

  describe('getMetrics', () => {
    beforeEach(() => {
      const snapshot: WSBookMessage = {
        event_type: 'book',
        asset_id: 'token-1',
        market: 'market-1',
        hash: 'hash-1',
        timestamp: new Date().toISOString(),
        bids: [
          { price: '0.45', size: '100' },
          { price: '0.44', size: '200' },
          { price: '0.43', size: '300' },
        ],
        asks: [
          { price: '0.50', size: '100' },
          { price: '0.51', size: '200' },
          { price: '0.52', size: '300' },
        ],
      };
      manager.applySnapshot(snapshot);
    });

    it('should return correct metrics', () => {
      const metrics = manager.getMetrics('token-1');

      expect(metrics).not.toBeNull();
      expect(metrics?.assetId).toBe('token-1');
      expect(metrics?.marketId).toBe('market-1');
      expect(metrics?.bestBid).toBe(0.45);
      expect(metrics?.bestAsk).toBe(0.50);
      expect(metrics?.spread).toBeCloseTo(0.05);
      expect(metrics?.midPrice).toBeCloseTo(0.475);
    });

    it('should calculate depth correctly', () => {
      const metrics = manager.getMetrics('token-1');

      // Top 3 levels
      expect(metrics?.bidDepth).toBe(600); // 100 + 200 + 300
      expect(metrics?.askDepth).toBe(600); // 100 + 200 + 300
    });

    it('should return null for unknown asset', () => {
      const metrics = manager.getMetrics('unknown');
      expect(metrics).toBeNull();
    });
  });

  describe('calculateCombinedSpread', () => {
    beforeEach(() => {
      // YES token book
      const yesSnapshot: WSBookMessage = {
        event_type: 'book',
        asset_id: 'yes-token',
        market: 'market-1',
        hash: 'hash-1',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.45', size: '100' }],
        asks: [{ price: '0.48', size: '100' }],
      };

      // NO token book
      const noSnapshot: WSBookMessage = {
        event_type: 'book',
        asset_id: 'no-token',
        market: 'market-1',
        hash: 'hash-2',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.50', size: '100' }],
        asks: [{ price: '0.53', size: '100' }],
      };

      manager.applySnapshot(yesSnapshot);
      manager.applySnapshot(noSnapshot);
    });

    it('should calculate combined spread', () => {
      const spread = manager.calculateCombinedSpread('yes-token', 'no-token');

      expect(spread).not.toBeNull();
      expect(spread?.yesAsk).toBe(0.48);
      expect(spread?.noAsk).toBe(0.53);
      expect(spread?.combinedAsk).toBeCloseTo(1.01); // 0.48 + 0.53
      expect(spread?.cushion).toBeCloseTo(-0.01); // 1 - 1.01 (negative = no arb)
    });

    it('should detect arbitrage opportunity', () => {
      // Update to create arb opportunity
      const delta: WSPriceChangeMessage = {
        event_type: 'price_change',
        market: 'market-1',
        timestamp: new Date().toISOString(),
        price_changes: [
          { asset_id: 'yes-token', price: '0.45', size: '100', side: 'SELL', hash: 'h1', best_bid: '0.44', best_ask: '0.45' }, // Lower ask
        ],
      };
      manager.applyDelta(delta);

      const spread = manager.calculateCombinedSpread('yes-token', 'no-token');

      // 0.45 + 0.53 = 0.98 < 1.0 = arbitrage!
      expect(spread?.combinedAsk).toBeCloseTo(0.98);
      expect(spread?.cushion).toBeCloseTo(0.02); // Positive cushion = arb opportunity
    });

    it('should return null if either book is missing', () => {
      expect(manager.calculateCombinedSpread('yes-token', 'unknown')).toBeNull();
      expect(manager.calculateCombinedSpread('unknown', 'no-token')).toBeNull();
    });
  });

  describe('simulateFill', () => {
    beforeEach(() => {
      const snapshot: WSBookMessage = {
        event_type: 'book',
        asset_id: 'token-1',
        market: 'market-1',
        hash: 'hash-1',
        timestamp: new Date().toISOString(),
        bids: [
          { price: '0.45', size: '100' },
          { price: '0.44', size: '200' },
          { price: '0.43', size: '300' },
        ],
        asks: [
          { price: '0.50', size: '100' },
          { price: '0.51', size: '200' },
          { price: '0.52', size: '300' },
        ],
      };
      manager.applySnapshot(snapshot);
    });

    describe('BUY orders', () => {
      it('should simulate full fill at best ask', () => {
        const result = manager.simulateFill('token-1', 50, 'BUY');

        expect(result.success).toBe(true);
        expect(result.fullFill).toBe(true);
        expect(result.filledSize).toBe(50);
        expect(result.avgFillPrice).toBe(0.50);
        expect(result.fills).toHaveLength(1);
        expect(result.remainingSize).toBe(0);
      });

      it('should walk multiple levels', () => {
        const result = manager.simulateFill('token-1', 150, 'BUY');

        expect(result.success).toBe(true);
        expect(result.fullFill).toBe(true);
        expect(result.filledSize).toBe(150);
        expect(result.fills).toHaveLength(2); // 100 @ 0.50, 50 @ 0.51
        // Weighted avg: (100*0.50 + 50*0.51) / 150 = 0.5033...
        expect(result.avgFillPrice).toBeCloseTo(0.5033, 3);
      });

      it('should respect limit price', () => {
        const result = manager.simulateFill('token-1', 500, 'BUY', 0.51);

        expect(result.success).toBe(true);
        expect(result.fullFill).toBe(false);
        expect(result.filledSize).toBe(300); // 100 + 200 (stops at 0.51)
        expect(result.remainingSize).toBe(200);
      });

      it('should handle insufficient liquidity', () => {
        const result = manager.simulateFill('token-1', 1000, 'BUY');

        expect(result.success).toBe(true);
        expect(result.fullFill).toBe(false);
        expect(result.filledSize).toBe(600); // All available asks
        expect(result.remainingSize).toBe(400);
      });
    });

    describe('SELL orders', () => {
      it('should simulate full fill at best bid', () => {
        const result = manager.simulateFill('token-1', 50, 'SELL');

        expect(result.success).toBe(true);
        expect(result.fullFill).toBe(true);
        expect(result.filledSize).toBe(50);
        expect(result.avgFillPrice).toBe(0.45);
        expect(result.fills).toHaveLength(1);
      });

      it('should walk bids from high to low', () => {
        const result = manager.simulateFill('token-1', 200, 'SELL');

        expect(result.success).toBe(true);
        expect(result.filledSize).toBe(200);
        expect(result.fills).toHaveLength(2); // 100 @ 0.45, 100 @ 0.44
        // Weighted avg: (100*0.45 + 100*0.44) / 200 = 0.445
        expect(result.avgFillPrice).toBeCloseTo(0.445, 3);
      });

      it('should respect limit price', () => {
        const result = manager.simulateFill('token-1', 500, 'SELL', 0.44);

        expect(result.success).toBe(true);
        expect(result.filledSize).toBe(300); // 100 + 200 (stops at 0.44)
        expect(result.remainingSize).toBe(200);
      });
    });

    it('should return unsuccessful for unknown book', () => {
      const result = manager.simulateFill('unknown', 100, 'BUY');

      expect(result.success).toBe(false);
      expect(result.filledSize).toBe(0);
      expect(result.avgFillPrice).toBe(0);
    });
  });

  describe('getDepthAtPrice', () => {
    beforeEach(() => {
      const snapshot: WSBookMessage = {
        event_type: 'book',
        asset_id: 'token-1',
        market: 'market-1',
        hash: 'hash-1',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.45', size: '100' }],
        asks: [{ price: '0.50', size: '200' }],
      };
      manager.applySnapshot(snapshot);
    });

    it('should return depth at specific price', () => {
      expect(manager.getDepthAtPrice('token-1', 0.45, 'bid')).toBe(100);
      expect(manager.getDepthAtPrice('token-1', 0.50, 'ask')).toBe(200);
    });

    it('should return 0 for non-existent price', () => {
      expect(manager.getDepthAtPrice('token-1', 0.46, 'bid')).toBe(0);
      expect(manager.getDepthAtPrice('unknown', 0.45, 'bid')).toBe(0);
    });
  });

  describe('getCumulativeDepth', () => {
    beforeEach(() => {
      const snapshot: WSBookMessage = {
        event_type: 'book',
        asset_id: 'token-1',
        market: 'market-1',
        hash: 'hash-1',
        timestamp: new Date().toISOString(),
        bids: [
          { price: '0.45', size: '100' },
          { price: '0.44', size: '200' },
        ],
        asks: [
          { price: '0.50', size: '100' },
          { price: '0.51', size: '200' },
        ],
      };
      manager.applySnapshot(snapshot);
    });

    it('should calculate cumulative ask depth', () => {
      expect(manager.getCumulativeDepth('token-1', 0.50, 'ask')).toBe(100);
      expect(manager.getCumulativeDepth('token-1', 0.51, 'ask')).toBe(300);
    });

    it('should calculate cumulative bid depth', () => {
      expect(manager.getCumulativeDepth('token-1', 0.45, 'bid')).toBe(100);
      expect(manager.getCumulativeDepth('token-1', 0.44, 'bid')).toBe(300);
    });
  });

  describe('Event emission', () => {
    it('should emit book:updated on snapshot', () => {
      let emittedAssetId: string | null = null;
      manager.on('book:updated', (assetId) => {
        emittedAssetId = assetId;
      });

      const snapshot: WSBookMessage = {
        event_type: 'book',
        asset_id: 'token-1',
        market: 'market-1',
        hash: 'hash-1',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.45', size: '100' }],
        asks: [{ price: '0.50', size: '100' }],
      };
      manager.applySnapshot(snapshot);

      expect(emittedAssetId).toBe('token-1');
    });

    it('should emit book:updated on delta', () => {
      // First add a book
      const snapshot: WSBookMessage = {
        event_type: 'book',
        asset_id: 'token-1',
        market: 'market-1',
        hash: 'hash-1',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.45', size: '100' }],
        asks: [{ price: '0.50', size: '100' }],
      };
      manager.applySnapshot(snapshot);

      let emittedAssetId: string | null = null;
      manager.on('book:updated', (assetId) => {
        emittedAssetId = assetId;
      });

      const delta: WSPriceChangeMessage = {
        event_type: 'price_change',
        market: 'market-1',
        timestamp: new Date().toISOString(),
        price_changes: [
          { asset_id: 'token-1', price: '0.45', size: '150', side: 'BUY', hash: 'h1', best_bid: '0.45', best_ask: '0.50' },
        ],
      };
      manager.applyDelta(delta);

      expect(emittedAssetId).toBe('token-1');
    });
  });

  describe('clear and utility methods', () => {
    it('should clear all books', () => {
      const snapshot: WSBookMessage = {
        event_type: 'book',
        asset_id: 'token-1',
        market: 'market-1',
        hash: 'hash-1',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.45', size: '100' }],
        asks: [{ price: '0.50', size: '100' }],
      };
      manager.applySnapshot(snapshot);

      expect(manager.hasBook('token-1')).toBe(true);

      manager.clear();

      expect(manager.hasBook('token-1')).toBe(false);
    });

    it('should return tracked assets', () => {
      const snapshot1: WSBookMessage = {
        event_type: 'book',
        asset_id: 'token-1',
        market: 'market-1',
        hash: 'hash-1',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.45', size: '100' }],
        asks: [{ price: '0.50', size: '100' }],
      };
      const snapshot2: WSBookMessage = {
        event_type: 'book',
        asset_id: 'token-2',
        market: 'market-1',
        hash: 'hash-2',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.45', size: '100' }],
        asks: [{ price: '0.50', size: '100' }],
      };

      manager.applySnapshot(snapshot1);
      manager.applySnapshot(snapshot2);

      const tracked = manager.getTrackedAssets();
      expect(tracked).toContain('token-1');
      expect(tracked).toContain('token-2');
      expect(tracked).toHaveLength(2);
    });
  });
});
