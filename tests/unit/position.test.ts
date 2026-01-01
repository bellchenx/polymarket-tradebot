/**
 * Unit Tests for Position Manager
 *
 * Tests position tracking, PnL calculation, and fill recording.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  PositionManager,
  getPositionManager,
  resetPositionManagers,
  registerMarketTokens,
} from '../../src/core/position.js';
import { resetOrderBookManager } from '../../src/core/book.js';
import { initDatabase, closeDatabase } from '../../src/db/index.js';
import { insertOrder, clearStatementsCache, insertMarket } from '../../src/db/queries.js';
import { resetConfig } from '../../src/config.js';
import { ValidationError } from '../../src/errors.js';

// Global counter for unique IDs
let idCounter = 0;
function uniqueId(prefix: string): string {
  return `${prefix}-${Date.now()}-${++idCounter}`;
}

describe('PositionManager', () => {
  let manager: PositionManager;

  beforeEach(() => {
    // Reset everything in proper order
    resetConfig();
    resetPositionManagers();
    resetOrderBookManager();

    process.env.DATABASE_PATH = ':memory:';
    initDatabase();
    clearStatementsCache();

    manager = getPositionManager(true); // Use paper mode for testing
  });

  afterEach(() => {
    closeDatabase();
    resetPositionManagers();
    resetOrderBookManager();
    resetConfig();
    vi.clearAllMocks();
  });

  // Helper to create a test market
  function createTestMarket(marketId: string): void {
    insertMarket({
      id: marketId,
      condition_id: marketId,
      token_id_yes: `${marketId}-yes`,
      token_id_no: `${marketId}-no`,
      slug: null,
      question: 'Test Market',
      end_date: null,
      tags: null,
      neg_risk: 0,
      tick_size: null,
      min_order_size: null,
      active: 1,
    });
  }

  // Helper to create a test order in the database
  function createTestOrder(
    marketId: string,
    outcome: 'YES' | 'NO',
    side: 'BUY' | 'SELL',
    price: number,
    size: number,
    paper: boolean = true
  ): string {
    const orderId = uniqueId('order');

    insertOrder({
      id: orderId,
      market_id: marketId,
      polymarket_order_id: null,
      outcome,
      side,
      price,
      size,
      filled_size: 0,
      order_type: 'GTC',
      status: 'open',
      strategy: null,
      hash: null,
      paper: paper ? 1 : 0,
    });

    return orderId;
  }

  describe('Basic Position Management', () => {
    it('should start with no positions', () => {
      const positions = manager.getAllPositions();
      expect(positions).toHaveLength(0);
    });

    it('should record a buy fill and create position', () => {
      const marketId = uniqueId('market');
      createTestMarket(marketId);
      const orderId = createTestOrder(marketId, 'YES', 'BUY', 0.50, 100);

      manager.recordFill(orderId, 0.50, 100);

      const position = manager.getPosition(marketId, 'YES');
      expect(position).not.toBeNull();
      expect(position?.size).toBe(100);
      expect(position?.avgEntryPrice).toBe(0.50);
    });

    it('should add to existing position on additional buy', () => {
      const marketId = uniqueId('market');
      createTestMarket(marketId);
      const orderId1 = createTestOrder(marketId, 'YES', 'BUY', 0.50, 100);
      const orderId2 = createTestOrder(marketId, 'YES', 'BUY', 0.60, 100);

      manager.recordFill(orderId1, 0.50, 100);
      manager.recordFill(orderId2, 0.60, 100);

      const position = manager.getPosition(marketId, 'YES');
      expect(position?.size).toBe(200);
      // Average price: (0.50 * 100 + 0.60 * 100) / 200 = 0.55
      expect(position?.avgEntryPrice).toBe(0.55);
    });

    it('should reduce position on sell', () => {
      const marketId = uniqueId('market');
      createTestMarket(marketId);
      const orderId1 = createTestOrder(marketId, 'YES', 'BUY', 0.50, 100);
      const orderId2 = createTestOrder(marketId, 'YES', 'SELL', 0.60, 50);

      manager.recordFill(orderId1, 0.50, 100);
      manager.recordFill(orderId2, 0.60, 50);

      const position = manager.getPosition(marketId, 'YES');
      expect(position?.size).toBe(50);
      expect(position?.avgEntryPrice).toBe(0.50); // Entry price unchanged
      // Realized PnL: (0.60 - 0.50) * 50 = 5.0
      expect(position?.realizedPnl).toBeCloseTo(5.0, 4);
    });

    it('should close position completely on full sell', () => {
      const marketId = uniqueId('market');
      createTestMarket(marketId);
      const orderId1 = createTestOrder(marketId, 'YES', 'BUY', 0.50, 100);
      const orderId2 = createTestOrder(marketId, 'YES', 'SELL', 0.70, 100);

      manager.recordFill(orderId1, 0.50, 100);
      manager.recordFill(orderId2, 0.70, 100);

      const position = manager.getPosition(marketId, 'YES');
      expect(position).toBeNull(); // Position is closed (size = 0)
    });

    it('should throw error when selling without position', () => {
      const marketId = uniqueId('market');
      createTestMarket(marketId);
      const orderId = createTestOrder(marketId, 'YES', 'SELL', 0.60, 50);

      expect(() => manager.recordFill(orderId, 0.60, 50)).toThrow(ValidationError);
    });
  });

  describe('PnL Calculations', () => {
    it('should calculate realized PnL on partial close', () => {
      const marketId = uniqueId('market');
      createTestMarket(marketId);
      const orderId1 = createTestOrder(marketId, 'YES', 'BUY', 0.40, 100);
      const orderId2 = createTestOrder(marketId, 'YES', 'SELL', 0.60, 50);

      manager.recordFill(orderId1, 0.40, 100);
      manager.recordFill(orderId2, 0.60, 50);

      const position = manager.getPosition(marketId, 'YES');
      // Realized PnL: (0.60 - 0.40) * 50 = 10.0
      expect(position?.realizedPnl).toBeCloseTo(10.0, 4);
    });

    it('should accumulate realized PnL across multiple sales', () => {
      const marketId = uniqueId('market');
      createTestMarket(marketId);
      const orderId1 = createTestOrder(marketId, 'YES', 'BUY', 0.40, 100);
      const orderId2 = createTestOrder(marketId, 'YES', 'SELL', 0.50, 50);
      const orderId3 = createTestOrder(marketId, 'YES', 'SELL', 0.60, 25); // Partial to keep position open

      manager.recordFill(orderId1, 0.40, 100);
      manager.recordFill(orderId2, 0.50, 50);
      manager.recordFill(orderId3, 0.60, 25);

      // Check accumulated PnL on remaining position
      const position = manager.getPosition(marketId, 'YES');
      // First sale: (0.50 - 0.40) * 50 = 5.0
      // Second sale: (0.60 - 0.40) * 25 = 5.0
      // Total realized: 10.0
      expect(position?.realizedPnl).toBeCloseTo(10.0, 4);
      expect(position?.size).toBe(25); // 25 remaining
    });

    it('should handle negative PnL (loss)', () => {
      const marketId = uniqueId('market');
      createTestMarket(marketId);
      const orderId1 = createTestOrder(marketId, 'YES', 'BUY', 0.60, 100);
      const orderId2 = createTestOrder(marketId, 'YES', 'SELL', 0.40, 50); // Partial sell to keep position open

      manager.recordFill(orderId1, 0.60, 100);
      manager.recordFill(orderId2, 0.40, 50);

      const position = manager.getPosition(marketId, 'YES');
      // Realized PnL: (0.40 - 0.60) * 50 = -10.0
      expect(position?.realizedPnl).toBeCloseTo(-10.0, 4);
      expect(position?.size).toBe(50); // 50 remaining
    });
  });

  describe('Multiple Outcomes', () => {
    it('should track YES and NO positions independently', () => {
      const marketId = uniqueId('market');
      createTestMarket(marketId);
      const orderId1 = createTestOrder(marketId, 'YES', 'BUY', 0.45, 100);
      const orderId2 = createTestOrder(marketId, 'NO', 'BUY', 0.45, 100);

      manager.recordFill(orderId1, 0.45, 100);
      manager.recordFill(orderId2, 0.45, 100);

      const yesPos = manager.getPosition(marketId, 'YES');
      const noPos = manager.getPosition(marketId, 'NO');

      expect(yesPos?.size).toBe(100);
      expect(noPos?.size).toBe(100);
    });

    it('should calculate combined market notional', () => {
      const marketId = uniqueId('market');
      createTestMarket(marketId);
      const orderId1 = createTestOrder(marketId, 'YES', 'BUY', 0.45, 100);
      const orderId2 = createTestOrder(marketId, 'NO', 'BUY', 0.45, 100);

      manager.recordFill(orderId1, 0.45, 100);
      manager.recordFill(orderId2, 0.45, 100);

      const notional = manager.getMarketNotional(marketId);
      // YES: 100 * 0.45 = 45, NO: 100 * 0.45 = 45, Total: 90
      expect(notional).toBe(90);
    });
  });

  describe('Position Queries', () => {
    it('should check if market has position', () => {
      const marketId = uniqueId('market');
      expect(manager.hasPosition(marketId)).toBe(false);

      createTestMarket(marketId);
      const orderId = createTestOrder(marketId, 'YES', 'BUY', 0.50, 100);
      manager.recordFill(orderId, 0.50, 100);

      expect(manager.hasPosition(marketId)).toBe(true);
    });

    it('should return market notional of zero for no position', () => {
      const notional = manager.getMarketNotional('non-existent');
      expect(notional).toBe(0);
    });

    it('should get position summary', () => {
      const marketId1 = uniqueId('market');
      const marketId2 = uniqueId('market');
      createTestMarket(marketId1);
      createTestMarket(marketId2);
      const orderId1 = createTestOrder(marketId1, 'YES', 'BUY', 0.45, 100);
      const orderId2 = createTestOrder(marketId2, 'NO', 'BUY', 0.55, 200);

      manager.recordFill(orderId1, 0.45, 100);
      manager.recordFill(orderId2, 0.55, 200);

      const summary = manager.getSummary();
      expect(summary.totalPositions).toBe(2);
      // YES: 100 * 0.45 = 45, NO: 200 * 0.55 = 110, Total: 155
      expect(summary.totalNotional).toBe(155);
    });
  });

  describe('Partial Fills', () => {
    it('should handle partial fills correctly', () => {
      const marketId = uniqueId('market');
      createTestMarket(marketId);
      const orderId = createTestOrder(marketId, 'YES', 'BUY', 0.50, 100);

      // First partial fill
      manager.recordFill(orderId, 0.50, 30);
      let position = manager.getPosition(marketId, 'YES');
      expect(position?.size).toBe(30);

      // Second partial fill
      manager.recordFill(orderId, 0.50, 70);
      position = manager.getPosition(marketId, 'YES');
      expect(position?.size).toBe(100);
    });

    it('should limit sell size to position size', () => {
      const marketId = uniqueId('market');
      createTestMarket(marketId);
      const orderId1 = createTestOrder(marketId, 'YES', 'BUY', 0.50, 50);
      const orderId2 = createTestOrder(marketId, 'YES', 'SELL', 0.60, 100); // Trying to sell more than owned

      manager.recordFill(orderId1, 0.50, 50);
      manager.recordFill(orderId2, 0.60, 100); // Should only sell 50

      const position = manager.getPosition(marketId, 'YES');
      expect(position).toBeNull(); // Fully closed
    });
  });

  describe('Paper vs Live Positions', () => {
    it('should keep paper and live positions separate', () => {
      const paperManager = getPositionManager(true);
      const liveManager = getPositionManager(false);

      const marketId = uniqueId('market');
      createTestMarket(marketId);
      const orderId1 = createTestOrder(marketId, 'YES', 'BUY', 0.50, 100, true);
      const orderId2 = createTestOrder(marketId, 'YES', 'BUY', 0.60, 200, false);

      paperManager.recordFill(orderId1, 0.50, 100);
      liveManager.recordFill(orderId2, 0.60, 200);

      const paperPos = paperManager.getPosition(marketId, 'YES');
      const livePos = liveManager.getPosition(marketId, 'YES');

      expect(paperPos?.size).toBe(100);
      expect(paperPos?.paper).toBe(true);
      expect(livePos?.size).toBe(200);
      expect(livePos?.paper).toBe(false);
    });
  });

  describe('Market Token Registration', () => {
    it('should register market tokens for unrealized PnL', () => {
      registerMarketTokens('market-1', 'yes-token-123', 'no-token-456');
      // Token registration should not throw
      expect(() => registerMarketTokens('market-2', 'yes-token-789', 'no-token-012')).not.toThrow();
    });
  });

  describe('Order Not Found', () => {
    it('should handle fill for non-existent order gracefully', () => {
      // This should log an error but not throw
      expect(() => manager.recordFill('non-existent-order', 0.50, 100)).not.toThrow();
    });
  });

  describe('Singleton Management', () => {
    it('should return same instance for same mode', () => {
      const manager1 = getPositionManager(true);
      const manager2 = getPositionManager(true);
      expect(manager1).toBe(manager2);
    });

    it('should return different instances for different modes', () => {
      const paperManager = getPositionManager(true);
      const liveManager = getPositionManager(false);
      expect(paperManager).not.toBe(liveManager);
    });

    it('should reset managers correctly', () => {
      const manager1 = getPositionManager(true);
      resetPositionManagers();
      const manager2 = getPositionManager(true);
      expect(manager1).not.toBe(manager2);
    });
  });
});
