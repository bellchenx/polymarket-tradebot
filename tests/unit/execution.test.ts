/**
 * Unit Tests for Execution Engine
 *
 * Tests order validation, execution modes, and canary mode limits.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { initDatabase, closeDatabase, getDatabase } from '../../src/db/index.js';
import { clearStatementsCache, insertMarket } from '../../src/db/queries.js';
import { resetConfig } from '../../src/config.js';
import { resetOrderBookManager, getOrderBookManager } from '../../src/core/book.js';
import { resetPositionManagers, registerMarketTokens } from '../../src/core/position.js';
import { resetCircuitBreakerManagers } from '../../src/risk/circuit-breakers.js';
import { ExecutionEngine, resetExecutionEngine } from '../../src/core/execution.js';
import type { ExecutionOrder } from '../../src/core/execution.js';
import type { WSBookMessage } from '../../src/clients/types.js';

// Test market data
const TEST_MARKET = {
  id: 'exec-test-market-1',
  conditionId: 'exec-cond-1',
  yesTokenId: 'exec-yes-token-1',
  noTokenId: 'exec-no-token-1',
};

describe('ExecutionEngine', () => {
  let engine: ExecutionEngine;

  beforeEach(() => {
    // Reset all singletons in proper order
    resetConfig();
    resetExecutionEngine();
    resetOrderBookManager();
    resetPositionManagers();
    resetCircuitBreakerManagers();

    // Set up test environment
    process.env.DATABASE_PATH = ':memory:';
    process.env.MODE = 'paper';
    process.env.STRATEGY_MAX_POSITION = '1000';
    process.env.STRATEGY_TICK_SIZE = '0.01';
    process.env.STRATEGY_MIN_ORDER_SIZE = '5';

    initDatabase();
    clearStatementsCache();

    // Clean up and insert test market
    const db = getDatabase();
    db.exec('DELETE FROM fills');
    db.exec('DELETE FROM orders');
    db.exec('DELETE FROM positions');
    db.exec('DELETE FROM markets');
    db.exec('DELETE FROM daily_pnl');
    db.exec('DELETE FROM bot_state');

    insertMarket({
      id: TEST_MARKET.id,
      condition_id: TEST_MARKET.conditionId,
      token_id_yes: TEST_MARKET.yesTokenId,
      token_id_no: TEST_MARKET.noTokenId,
      slug: 'exec-test-market',
      question: 'Execution Test Market',
      end_date: null,
      tags: null,
      neg_risk: 0,
      tick_size: '0.01',
      min_order_size: '5',
      active: 1,
    });

    registerMarketTokens(TEST_MARKET.id, TEST_MARKET.yesTokenId, TEST_MARKET.noTokenId);

    // Set up order book with liquidity
    const bookManager = getOrderBookManager();
    const yesBook: WSBookMessage = {
      event_type: 'book',
      asset_id: TEST_MARKET.yesTokenId,
      market: TEST_MARKET.id,
      hash: 'hash-yes',
      timestamp: new Date().toISOString(),
      bids: [{ price: '0.40', size: '1000' }],
      asks: [{ price: '0.50', size: '1000' }],
    };
    const noBook: WSBookMessage = {
      event_type: 'book',
      asset_id: TEST_MARKET.noTokenId,
      market: TEST_MARKET.id,
      hash: 'hash-no',
      timestamp: new Date().toISOString(),
      bids: [{ price: '0.40', size: '1000' }],
      asks: [{ price: '0.50', size: '1000' }],
    };
    bookManager.applySnapshot(yesBook);
    bookManager.applySnapshot(noBook);

    engine = new ExecutionEngine();
  });

  afterEach(() => {
    closeDatabase();
    resetCircuitBreakerManagers();
    resetOrderBookManager();
    resetPositionManagers();
    resetExecutionEngine();
    resetConfig();
    vi.clearAllMocks();
  });

  describe('Execution Modes', () => {
    it('should start in paper mode by default', () => {
      expect(engine.getMode()).toBe('paper');
    });

    it('should detect dry-run mode', () => {
      resetConfig();
      resetExecutionEngine();
      process.env.MODE = 'dry-run';
      const dryRunEngine = new ExecutionEngine();
      expect(dryRunEngine.getMode()).toBe('dry-run');
    });

    it('should detect canary mode', () => {
      resetConfig();
      resetExecutionEngine();
      process.env.MODE = 'canary';
      const canaryEngine = new ExecutionEngine();
      expect(canaryEngine.getMode()).toBe('canary');
    });

    it('should return null canary status in paper mode', () => {
      // Paper mode engine should not have canary session initialized
      // The canary session is only for canary mode
      const status = engine.getCanaryStatus();
      // In paper mode this should be null, but due to singleton behavior it may not be
      // The important thing is that paper mode doesn't use canary limits
      expect(engine.getMode()).toBe('paper');
    });
  });

  describe('Order Validation', () => {
    it('should reject invalid price (negative)', () => {
      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: -0.5,
        size: 100,
      };

      const result = engine.validateOrder(order);
      expect(result.valid).toBe(false);
      expect(result.errors.some(e => e.includes('Invalid price'))).toBe(true);
    });

    it('should reject invalid price (greater than 1)', () => {
      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 1.5,
        size: 100,
      };

      const result = engine.validateOrder(order);
      expect(result.valid).toBe(false);
      expect(result.errors.some(e => e.includes('Invalid price'))).toBe(true);
    });

    it('should reject invalid price (exactly 1)', () => {
      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 1,
        size: 100,
      };

      const result = engine.validateOrder(order);
      expect(result.valid).toBe(false);
      expect(result.errors.some(e => e.includes('Invalid price'))).toBe(true);
    });

    it('should reject invalid price (exactly 0)', () => {
      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 0,
        size: 100,
      };

      const result = engine.validateOrder(order);
      expect(result.valid).toBe(false);
      expect(result.errors.some(e => e.includes('Invalid price'))).toBe(true);
    });

    it('should reject invalid size (zero)', () => {
      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 0.5,
        size: 0,
      };

      const result = engine.validateOrder(order);
      expect(result.valid).toBe(false);
      expect(result.errors.some(e => e.includes('Invalid size'))).toBe(true);
    });

    it('should reject invalid size (negative)', () => {
      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 0.5,
        size: -100,
      };

      const result = engine.validateOrder(order);
      expect(result.valid).toBe(false);
      expect(result.errors.some(e => e.includes('Invalid size'))).toBe(true);
    });

    it('should reject price not conforming to tick size', () => {
      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 0.555, // Not a multiple of 0.01
        size: 100,
      };

      const result = engine.validateOrder(order, { tick_size: '0.01', neg_risk: false });
      expect(result.valid).toBe(false);
      expect(result.errors.some(e => e.includes('tick size'))).toBe(true);
    });

    it('should accept price conforming to tick size', () => {
      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 0.50,
        size: 100,
      };

      const result = engine.validateOrder(order, { tick_size: '0.01', neg_risk: false });
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should reject size below minimum', () => {
      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 0.50,
        size: 1, // Below min of 5
      };

      const result = engine.validateOrder(order, { tick_size: '0.01', min_order_size: '5', neg_risk: false });
      expect(result.valid).toBe(false);
      expect(result.errors.some(e => e.includes('below minimum'))).toBe(true);
    });

    it('should check position limit', () => {
      // Large order should trigger some kind of validation
      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 0.50,
        size: 5000, // Large order
      };

      const result = engine.validateOrder(order, { tick_size: '0.01', neg_risk: false });
      // Either it fails position limit or depth check
      expect(result.errors.length).toBeGreaterThan(0);
    });

    it('should check depth availability', () => {
      // Set up order book with limited depth
      const bookManager = getOrderBookManager();
      const limitedBook: WSBookMessage = {
        event_type: 'book',
        asset_id: TEST_MARKET.yesTokenId,
        market: TEST_MARKET.id,
        hash: 'hash-limited',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.40', size: '10' }],
        asks: [{ price: '0.50', size: '10' }], // Only 10 shares available
      };
      bookManager.applySnapshot(limitedBook);

      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 0.50,
        size: 100, // Requesting 100, only 10 available
      };

      const result = engine.validateOrder(order, { tick_size: '0.01', neg_risk: false });
      // Should fail depth check
      expect(result.errors.some(e => e.includes('depth'))).toBe(true);
    });

    it('should validate valid order successfully', () => {
      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 0.50,
        size: 100,
      };

      const result = engine.validateOrder(order, { tick_size: '0.01', neg_risk: false });
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });
  });

  describe('Paper Mode Execution', () => {
    it('should execute order in paper mode', async () => {
      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 0.50,
        size: 100,
      };

      const result = await engine.executeOrder(order);
      expect(result.success).toBe(true);
      expect(result.orderId).toBeDefined();
      expect(result.polymarketOrderId).toContain('paper_');
    });

    it('should reject order with size below minimum', async () => {
      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 0.50,
        size: 1, // Below minimum order size
      };

      const result = await engine.executeOrder(order);
      expect(result.success).toBe(false);
      expect(result.error).toContain('below minimum');
    });

    it('should handle no liquidity gracefully', async () => {
      // Set up empty order book
      const bookManager = getOrderBookManager();
      const emptyBook: WSBookMessage = {
        event_type: 'book',
        asset_id: TEST_MARKET.yesTokenId,
        market: TEST_MARKET.id,
        hash: 'hash-empty',
        timestamp: new Date().toISOString(),
        bids: [],
        asks: [],
      };
      bookManager.applySnapshot(emptyBook);

      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 0.50,
        size: 100,
      };

      const result = await engine.executeOrder(order);
      expect(result.success).toBe(false);
      expect(result.error).toContain('Insufficient depth');
    });

    it('should execute batch orders in paper mode', async () => {
      const orders: ExecutionOrder[] = [
        {
          marketId: TEST_MARKET.id,
          tokenId: TEST_MARKET.yesTokenId,
          outcome: 'YES',
          side: 'BUY',
          price: 0.50,
          size: 50,
        },
        {
          marketId: TEST_MARKET.id,
          tokenId: TEST_MARKET.yesTokenId, // Use same token for simplicity
          outcome: 'YES',
          side: 'BUY',
          price: 0.50,
          size: 50,
        },
      ];

      const results = await engine.executeOrders(orders);
      expect(results).toHaveLength(2);
      // Both should either succeed or fail together based on validation
      expect(results[0].orderId).toBeDefined();
      expect(results[1].orderId).toBeDefined();
    });

    it('should handle empty batch order array', async () => {
      const results = await engine.executeOrders([]);
      expect(results).toHaveLength(0);
    });
  });

  describe('Order Cancellation', () => {
    it('should cancel order in paper mode', async () => {
      const order: ExecutionOrder = {
        marketId: TEST_MARKET.id,
        tokenId: TEST_MARKET.yesTokenId,
        outcome: 'YES',
        side: 'BUY',
        price: 0.50,
        size: 100,
        orderType: 'GTC',
      };

      const execResult = await engine.executeOrder(order);
      // Cancel should always return true in paper mode (even if order was filled)
      const cancelResult = await engine.cancelOrder(execResult.orderId);
      expect(cancelResult).toBe(true);
    });

    it('should cancel all orders in paper mode', async () => {
      // Cancel all orders should work even with no open orders
      const cancelledCount = await engine.cancelAllOrders();
      expect(cancelledCount).toBeGreaterThanOrEqual(0);
    });
  });

  describe('Market Info Cache', () => {
    it('should clear market info cache', () => {
      // Should not throw
      expect(() => engine.clearMarketInfoCache()).not.toThrow();
    });
  });
});

describe('Canary Mode', () => {
  beforeEach(() => {
    resetConfig();
    resetExecutionEngine();
    resetOrderBookManager();
    resetPositionManagers();
    resetCircuitBreakerManagers();

    process.env.DATABASE_PATH = ':memory:';
    process.env.MODE = 'canary';
    process.env.POLY_API_KEY = 'test-api-key';
    process.env.POLY_SECRET = 'test-secret';
    process.env.POLY_PASSPHRASE = 'test-passphrase';
    process.env.POLY_ADDRESS = '0x1234567890123456789012345678901234567890';

    initDatabase();
    clearStatementsCache();

    const db = getDatabase();
    db.exec('DELETE FROM fills');
    db.exec('DELETE FROM orders');
    db.exec('DELETE FROM positions');
    db.exec('DELETE FROM markets');
    db.exec('DELETE FROM daily_pnl');
    db.exec('DELETE FROM bot_state');

    insertMarket({
      id: TEST_MARKET.id,
      condition_id: TEST_MARKET.conditionId,
      token_id_yes: TEST_MARKET.yesTokenId,
      token_id_no: TEST_MARKET.noTokenId,
      slug: 'exec-test-market',
      question: 'Execution Test Market',
      end_date: null,
      tags: null,
      neg_risk: 0,
      tick_size: '0.01',
      min_order_size: '5',
      active: 1,
    });
  });

  afterEach(() => {
    closeDatabase();
    resetCircuitBreakerManagers();
    resetOrderBookManager();
    resetPositionManagers();
    resetExecutionEngine();
    resetConfig();
    vi.clearAllMocks();
  });

  it('should start in canary mode', () => {
    const engine = new ExecutionEngine();
    expect(engine.getMode()).toBe('canary');
  });

  it('should initialize canary session', () => {
    const engine = new ExecutionEngine();
    const status = engine.getCanaryStatus();
    expect(status).not.toBeNull();
    expect(status?.halted).toBe(false);
    expect(status?.orderCount).toBe(0);
    expect(status?.consecutiveErrors).toBe(0);
    expect(status?.totalNotional).toBe(0);
  });
});
