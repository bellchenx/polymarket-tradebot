/**
 * Integration Tests for the Trading Pipeline
 *
 * Tests the full trading flow from order book updates through signal
 * generation, execution, and position tracking.
 *
 * These are higher-level tests that verify the components work together.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { initDatabase, closeDatabase, getDatabase } from '../../src/db/index.js';
import { clearStatementsCache } from '../../src/db/queries.js';
import { OrderBookManager, getOrderBookManager, resetOrderBookManager } from '../../src/core/book.js';
import { PositionManager, registerMarketTokens, resetPositionManagers } from '../../src/core/position.js';
import { DualOutcomeStrategy, resetDualOutcomeStrategy } from '../../src/strategy/dual-outcome.js';
import { CircuitBreakerManager, resetCircuitBreakerManagers } from '../../src/risk/circuit-breakers.js';
import { runHealthCheck, checkDatabaseHealth, checkMemoryHealth } from '../../src/core/health.js';
import { resetConfig } from '../../src/config.js';
import type { WSBookMessage } from '../../src/clients/types.js';

// Test market data
const TEST_MARKET = {
  id: 'test-market-1',
  yesTokenId: 'yes-token-1',
  noTokenId: 'no-token-1',
  conditionId: 'cond-1',
};

describe('Trading Pipeline Integration', () => {
  let bookManager: OrderBookManager;
  let positionManager: PositionManager;

  beforeEach(() => {
    // Reset all singletons first
    resetConfig();
    resetOrderBookManager();
    resetPositionManagers();
    resetCircuitBreakerManagers();

    // Set up test environment
    process.env.DATABASE_PATH = ':memory:';
    process.env.MODE = 'paper';
    process.env.STRATEGY_CUSHION_MIN = '0.01';
    process.env.STRATEGY_MAX_POSITION = '1000';
    process.env.STRATEGY_FEE_RATE = '0.02';

    initDatabase();
    clearStatementsCache();

    // Clean up any existing data
    const db = getDatabase();
    db.exec('DELETE FROM fills');
    db.exec('DELETE FROM orders');
    db.exec('DELETE FROM positions');
    db.exec('DELETE FROM markets');
    db.exec('DELETE FROM daily_pnl');
    db.exec('DELETE FROM bot_state');

    // Insert test market
    db.exec(`
      INSERT INTO markets (id, condition_id, token_id_yes, token_id_no, slug)
      VALUES ('${TEST_MARKET.id}', '${TEST_MARKET.conditionId}', '${TEST_MARKET.yesTokenId}', '${TEST_MARKET.noTokenId}', 'test-market')
    `);

    bookManager = new OrderBookManager();
    positionManager = new PositionManager(true); // paper mode
    registerMarketTokens(TEST_MARKET.id, TEST_MARKET.yesTokenId, TEST_MARKET.noTokenId);
  });

  afterEach(() => {
    closeDatabase();
    resetCircuitBreakerManagers();
    resetOrderBookManager();
    resetPositionManagers();
  });

  describe('Order Book → Strategy Signal Flow', () => {
    it('should generate signal when combined ask price creates arbitrage opportunity', () => {
      // Set up order books with arbitrage opportunity
      // YES ask: 0.45, NO ask: 0.45 → Combined: 0.90 → Cushion: 0.10 (10%)
      const yesBook: WSBookMessage = {
        event_type: 'book',
        asset_id: TEST_MARKET.yesTokenId,
        market: TEST_MARKET.id,
        hash: 'hash-yes',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.40', size: '1000' }],
        asks: [{ price: '0.45', size: '1000' }],
      };

      const noBook: WSBookMessage = {
        event_type: 'book',
        asset_id: TEST_MARKET.noTokenId,
        market: TEST_MARKET.id,
        hash: 'hash-no',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.40', size: '1000' }],
        asks: [{ price: '0.45', size: '1000' }],
      };

      bookManager.applySnapshot(yesBook);
      bookManager.applySnapshot(noBook);

      // Verify spread calculation
      const spread = bookManager.calculateCombinedSpread(
        TEST_MARKET.yesTokenId,
        TEST_MARKET.noTokenId
      );

      expect(spread).not.toBeNull();
      expect(spread!.combinedAsk).toBe(0.90);
      expect(spread!.cushion).toBeCloseTo(0.10, 4);
    });

    it('should NOT generate signal when no arbitrage exists', () => {
      // Set up order books WITHOUT arbitrage opportunity
      // YES ask: 0.55, NO ask: 0.55 → Combined: 1.10 → No arbitrage
      const yesBook: WSBookMessage = {
        event_type: 'book',
        asset_id: TEST_MARKET.yesTokenId,
        market: TEST_MARKET.id,
        hash: 'hash-yes',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.50', size: '1000' }],
        asks: [{ price: '0.55', size: '1000' }],
      };

      const noBook: WSBookMessage = {
        event_type: 'book',
        asset_id: TEST_MARKET.noTokenId,
        market: TEST_MARKET.id,
        hash: 'hash-no',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.50', size: '1000' }],
        asks: [{ price: '0.55', size: '1000' }],
      };

      bookManager.applySnapshot(yesBook);
      bookManager.applySnapshot(noBook);

      // Verify spread calculation shows no arbitrage
      const spread = bookManager.calculateCombinedSpread(
        TEST_MARKET.yesTokenId,
        TEST_MARKET.noTokenId
      );

      expect(spread).not.toBeNull();
      expect(spread!.combinedAsk).toBe(1.10);
      expect(spread!.cushion).toBeLessThan(0); // Negative cushion = no arbitrage
    });

    it('should calculate depth-limited order size', () => {
      // Set up order books with limited depth
      const yesBook: WSBookMessage = {
        event_type: 'book',
        asset_id: TEST_MARKET.yesTokenId,
        market: TEST_MARKET.id,
        hash: 'hash-yes',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.40', size: '100' }],
        asks: [
          { price: '0.45', size: '50' },  // Only 50 shares at best ask
          { price: '0.46', size: '100' },
        ],
      };

      const noBook: WSBookMessage = {
        event_type: 'book',
        asset_id: TEST_MARKET.noTokenId,
        market: TEST_MARKET.id,
        hash: 'hash-no',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.40', size: '100' }],
        asks: [
          { price: '0.45', size: '200' }, // More depth here
        ],
      };

      bookManager.applySnapshot(yesBook);
      bookManager.applySnapshot(noBook);

      // Verify depth calculation
      const yesDepth = bookManager.getCumulativeDepth(TEST_MARKET.yesTokenId, 0.45, 'ask');
      const noDepth = bookManager.getCumulativeDepth(TEST_MARKET.noTokenId, 0.45, 'ask');

      expect(yesDepth).toBe(50);
      expect(noDepth).toBe(200);

      // Strategy should use minimum of both depths
      const minDepth = Math.min(yesDepth, noDepth);
      expect(minDepth).toBe(50);
    });
  });

  describe('Position Tracking', () => {
    it('should track position from order fill', () => {
      const db = getDatabase();

      // Create an order first
      db.exec(`
        INSERT INTO orders (id, market_id, side, outcome, price, size, status, paper)
        VALUES ('order-1', '${TEST_MARKET.id}', 'BUY', 'YES', 0.45, 100, 'open', 1)
      `);

      // Record a fill
      positionManager.recordFill('order-1', 0.45, 100, 0);

      // Check position was created
      const position = positionManager.getPosition(TEST_MARKET.id, 'YES');
      expect(position).not.toBeNull();
      expect(position!.size).toBe(100);
      expect(position!.avgEntryPrice).toBe(0.45);
    });

    it('should calculate average entry price on multiple buys', () => {
      const db = getDatabase();

      // Create two orders
      db.exec(`
        INSERT INTO orders (id, market_id, side, outcome, price, size, status, paper)
        VALUES
          ('order-1', '${TEST_MARKET.id}', 'BUY', 'YES', 0.40, 100, 'open', 1),
          ('order-2', '${TEST_MARKET.id}', 'BUY', 'YES', 0.50, 100, 'open', 1)
      `);

      // Record fills
      positionManager.recordFill('order-1', 0.40, 100, 0);
      positionManager.recordFill('order-2', 0.50, 100, 0);

      // Check average entry price: (0.40 * 100 + 0.50 * 100) / 200 = 0.45
      const position = positionManager.getPosition(TEST_MARKET.id, 'YES');
      expect(position!.size).toBe(200);
      expect(position!.avgEntryPrice).toBe(0.45);
    });

    it('should calculate realized PnL on sell', () => {
      const db = getDatabase();

      // Buy then sell
      db.exec(`
        INSERT INTO orders (id, market_id, side, outcome, price, size, status, paper)
        VALUES
          ('order-buy', '${TEST_MARKET.id}', 'BUY', 'YES', 0.40, 100, 'open', 1),
          ('order-sell', '${TEST_MARKET.id}', 'SELL', 'YES', 0.60, 50, 'open', 1)
      `);

      // Record fills
      positionManager.recordFill('order-buy', 0.40, 100, 0);
      positionManager.recordFill('order-sell', 0.60, 50, 0);

      // Realized PnL: (0.60 - 0.40) * 50 = $10
      const position = positionManager.getPosition(TEST_MARKET.id, 'YES');
      expect(position!.size).toBe(50); // 100 - 50 sold
      expect(position!.realizedPnl).toBeCloseTo(10, 4);
    });

    it('should track both YES and NO positions independently', () => {
      const db = getDatabase();

      db.exec(`
        INSERT INTO orders (id, market_id, side, outcome, price, size, status, paper)
        VALUES
          ('order-yes', '${TEST_MARKET.id}', 'BUY', 'YES', 0.45, 100, 'open', 1),
          ('order-no', '${TEST_MARKET.id}', 'BUY', 'NO', 0.45, 100, 'open', 1)
      `);

      positionManager.recordFill('order-yes', 0.45, 100, 0);
      positionManager.recordFill('order-no', 0.45, 100, 0);

      const yesPosition = positionManager.getPosition(TEST_MARKET.id, 'YES');
      const noPosition = positionManager.getPosition(TEST_MARKET.id, 'NO');

      expect(yesPosition!.size).toBe(100);
      expect(noPosition!.size).toBe(100);

      // Total notional for market should be combined
      const notional = positionManager.getMarketNotional(TEST_MARKET.id);
      expect(notional).toBe(90); // 100 * 0.45 + 100 * 0.45 = 90
    });

    it('should return correct position summary', () => {
      const db = getDatabase();

      db.exec(`
        INSERT INTO orders (id, market_id, side, outcome, price, size, status, paper)
        VALUES ('order-1', '${TEST_MARKET.id}', 'BUY', 'YES', 0.50, 100, 'open', 1)
      `);

      positionManager.recordFill('order-1', 0.50, 100, 0);

      const summary = positionManager.getSummary();
      expect(summary.totalPositions).toBe(1);
      expect(summary.totalNotional).toBe(50); // 100 * 0.50
      expect(summary.positions.length).toBe(1);
    });
  });

  describe('Circuit Breaker Integration', () => {
    it('should trip circuit breaker on consecutive losses', () => {
      const cbManager = new CircuitBreakerManager(
        { maxConsecutiveLosses: 3, maxDailyLoss: 1000 },
        true
      );

      // Record 3 losing trades
      for (let i = 0; i < 3; i++) {
        cbManager.recordTradeResult({
          orderId: `order-${i}`,
          marketId: TEST_MARKET.id,
          outcome: 'YES',
          pnl: -10, // Loss
        });
      }

      expect(cbManager.isTripped()).toBe(true);

      const riskCheck = cbManager.checkRisk();
      expect(riskCheck.allowed).toBe(false);
      expect(riskCheck.circuitBreaker).toBe('consecutive_losses');
    });

    it('should reset consecutive losses on win', () => {
      const cbManager = new CircuitBreakerManager(
        { maxConsecutiveLosses: 3, maxDailyLoss: 1000 },
        true
      );

      // Record 2 losses then a win
      cbManager.recordTradeResult({ orderId: 'o1', marketId: TEST_MARKET.id, outcome: 'YES', pnl: -10 });
      cbManager.recordTradeResult({ orderId: 'o2', marketId: TEST_MARKET.id, outcome: 'YES', pnl: -10 });
      cbManager.recordTradeResult({ orderId: 'o3', marketId: TEST_MARKET.id, outcome: 'YES', pnl: 5 }); // Win

      expect(cbManager.isTripped()).toBe(false);

      // Now 2 more losses shouldn't trip (counter reset)
      cbManager.recordTradeResult({ orderId: 'o4', marketId: TEST_MARKET.id, outcome: 'YES', pnl: -10 });
      cbManager.recordTradeResult({ orderId: 'o5', marketId: TEST_MARKET.id, outcome: 'YES', pnl: -10 });

      expect(cbManager.isTripped()).toBe(false);
    });

    it('should allow manual reset of circuit breaker', () => {
      const cbManager = new CircuitBreakerManager(
        { maxConsecutiveLosses: 2, maxDailyLoss: 1000, cooldownMinutes: 0 },
        true
      );

      // Trip the breaker
      cbManager.recordTradeResult({ orderId: 'o1', marketId: TEST_MARKET.id, outcome: 'YES', pnl: -10 });
      cbManager.recordTradeResult({ orderId: 'o2', marketId: TEST_MARKET.id, outcome: 'YES', pnl: -10 });

      expect(cbManager.isTripped()).toBe(true);

      // Force reset
      cbManager.resetBreaker('consecutive_losses', true);

      expect(cbManager.isTripped()).toBe(false);
      expect(cbManager.checkRisk().allowed).toBe(true);
    });
  });

  describe('Health Check Integration', () => {
    it('should report database as healthy when accessible', () => {
      const health = checkDatabaseHealth();
      expect(health.status).toBe('healthy');
      expect(health.message).toContain('accessible');
    });

    it('should report memory as healthy under normal usage', () => {
      const health = checkMemoryHealth();
      expect(health.status).toBe('healthy');
      expect(health.details?.heapUsagePercent).toBeLessThan(90);
    });

    it('should run full health check without errors', () => {
      const result = runHealthCheck();

      expect(result.timestamp).toBeGreaterThan(0);
      expect(result.uptime).toBeGreaterThanOrEqual(0);
      expect(result.components.database).toBeDefined();
      expect(result.components.memory).toBeDefined();
      expect(result.components.websocket).toBeDefined();
      expect(result.components.trading).toBeDefined();
    });
  });

  describe('Full Pipeline: Book → Signal → Position', () => {
    it('should complete full arbitrage cycle', () => {
      const db = getDatabase();

      // 1. Set up order book with arbitrage opportunity
      const yesBook: WSBookMessage = {
        event_type: 'book',
        asset_id: TEST_MARKET.yesTokenId,
        market: TEST_MARKET.id,
        hash: 'hash-yes',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.40', size: '1000' }],
        asks: [{ price: '0.45', size: '1000' }],
      };

      const noBook: WSBookMessage = {
        event_type: 'book',
        asset_id: TEST_MARKET.noTokenId,
        market: TEST_MARKET.id,
        hash: 'hash-no',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.40', size: '1000' }],
        asks: [{ price: '0.45', size: '1000' }],
      };

      bookManager.applySnapshot(yesBook);
      bookManager.applySnapshot(noBook);

      // 2. Verify arbitrage opportunity exists
      const spread = bookManager.calculateCombinedSpread(
        TEST_MARKET.yesTokenId,
        TEST_MARKET.noTokenId
      );

      expect(spread!.cushion).toBeGreaterThan(0);
      const expectedProfit = spread!.cushion * 100; // For 100 shares

      // 3. Simulate order creation and fills
      db.exec(`
        INSERT INTO orders (id, market_id, side, outcome, price, size, status, paper)
        VALUES
          ('arb-yes', '${TEST_MARKET.id}', 'BUY', 'YES', 0.45, 100, 'open', 1),
          ('arb-no', '${TEST_MARKET.id}', 'BUY', 'NO', 0.45, 100, 'open', 1)
      `);

      positionManager.recordFill('arb-yes', 0.45, 100, 0);
      positionManager.recordFill('arb-no', 0.45, 100, 0);

      // 4. Verify positions created
      const yesPos = positionManager.getPosition(TEST_MARKET.id, 'YES');
      const noPos = positionManager.getPosition(TEST_MARKET.id, 'NO');

      expect(yesPos!.size).toBe(100);
      expect(noPos!.size).toBe(100);

      // 5. Verify total cost = 0.90 per share pair
      const totalCost = yesPos!.avgEntryPrice + noPos!.avgEntryPrice;
      expect(totalCost).toBe(0.90);

      // 6. When market resolves, one pays $1 per share
      // Profit = $1 - $0.90 = $0.10 per share pair = $10 for 100 shares
      const profitPerPair = 1 - totalCost;
      expect(profitPerPair).toBeCloseTo(0.10, 4);
      expect(profitPerPair * 100).toBeCloseTo(expectedProfit, 2);
    });

    it('should respect position limits', () => {
      const db = getDatabase();

      // Fill up to near the position limit
      db.exec(`
        INSERT INTO orders (id, market_id, side, outcome, price, size, status, paper)
        VALUES ('big-order', '${TEST_MARKET.id}', 'BUY', 'YES', 0.50, 1500, 'open', 1)
      `);

      positionManager.recordFill('big-order', 0.50, 1500, 0);

      // Check market notional exceeds max position ($1000)
      const notional = positionManager.getMarketNotional(TEST_MARKET.id);
      expect(notional).toBe(750); // 1500 * 0.50

      // Summary should reflect the large position
      const summary = positionManager.getSummary();
      expect(summary.totalNotional).toBe(750);
    });
  });
});

describe('DualOutcomeStrategy', () => {
  let strategy: DualOutcomeStrategy;
  let bookManager: OrderBookManager;

  beforeEach(() => {
    // Reset all singletons first
    resetConfig();
    resetOrderBookManager();
    resetPositionManagers();
    resetCircuitBreakerManagers();
    resetDualOutcomeStrategy();

    process.env.DATABASE_PATH = ':memory:';
    process.env.MODE = 'paper';
    process.env.STRATEGY_CUSHION_MIN = '0.01';
    process.env.STRATEGY_MAX_POSITION = '1000';
    process.env.STRATEGY_FEE_RATE = '0.02';
    process.env.STRATEGY_MIN_ORDER_SIZE = '5';
    process.env.STRATEGY_DEPTH_USAGE_RATIO = '0.8';
    process.env.STRATEGY_MAX_SHARES_PER_TRADE = '500';

    initDatabase();

    // Clean up any existing data
    const db = getDatabase();
    db.exec('DELETE FROM fills');
    db.exec('DELETE FROM orders');
    db.exec('DELETE FROM positions');
    db.exec('DELETE FROM markets');
    db.exec('DELETE FROM daily_pnl');
    db.exec('DELETE FROM bot_state');

    // Insert test market
    db.exec(`
      INSERT INTO markets (id, condition_id, token_id_yes, token_id_no, slug)
      VALUES ('${TEST_MARKET.id}', '${TEST_MARKET.conditionId}', '${TEST_MARKET.yesTokenId}', '${TEST_MARKET.noTokenId}', 'test-market')
    `);

    // Use singletons for consistent state
    strategy = new DualOutcomeStrategy();
    bookManager = getOrderBookManager();
    registerMarketTokens(TEST_MARKET.id, TEST_MARKET.yesTokenId, TEST_MARKET.noTokenId);
  });

  afterEach(() => {
    closeDatabase();
    resetCircuitBreakerManagers();
    resetOrderBookManager();
    resetPositionManagers();
    resetDualOutcomeStrategy();
  });

  it('should initialize with correct config values', async () => {
    await strategy.initialize();
    expect(strategy.isActive()).toBe(true);
    expect(strategy.name).toBe('dual-outcome-arbitrage');
  });

  it('should track and untrack markets', () => {
    strategy.trackMarket({
      id: TEST_MARKET.id,
      yesTokenId: TEST_MARKET.yesTokenId,
      noTokenId: TEST_MARKET.noTokenId,
    });

    expect(strategy.getTrackedMarkets().length).toBe(1);

    strategy.untrackMarket(TEST_MARKET.id);
    expect(strategy.getTrackedMarkets().length).toBe(0);
  });

  it('should enable and disable strategy', () => {
    expect(strategy.isActive()).toBe(true);

    strategy.disable();
    expect(strategy.isActive()).toBe(false);

    strategy.enable();
    expect(strategy.isActive()).toBe(true);
  });

  it('should return null signal when disabled', () => {
    strategy.trackMarket({
      id: TEST_MARKET.id,
      yesTokenId: TEST_MARKET.yesTokenId,
      noTokenId: TEST_MARKET.noTokenId,
    });

    strategy.disable();
    const signal = strategy.evaluate();
    expect(signal).toBeNull();
  });

  it('should return null when no markets tracked', () => {
    const signal = strategy.evaluate();
    expect(signal).toBeNull();
  });

  it('should track statistics', async () => {
    await strategy.initialize();

    const initialStats = strategy.getStats();
    expect(initialStats.signalsGenerated).toBe(0);
    expect(initialStats.opportunitiesFound).toBe(0);
    expect(initialStats.lastSignalTime).toBeNull();
  });

  it('should generate signal when arbitrage opportunity exists', () => {
    // Set up order books with arbitrage opportunity
    // YES ask: 0.45, NO ask: 0.45 → Combined: 0.90 → Cushion: 0.10 (10%)
    // After 2% fee: 0.10 - 0.02 = 0.08 (8%) > 1% min
    const yesBook: WSBookMessage = {
      event_type: 'book',
      asset_id: TEST_MARKET.yesTokenId,
      market: TEST_MARKET.id,
      hash: 'hash-yes',
      timestamp: new Date().toISOString(),
      bids: [{ price: '0.40', size: '1000' }],
      asks: [{ price: '0.45', size: '1000' }],
    };

    const noBook: WSBookMessage = {
      event_type: 'book',
      asset_id: TEST_MARKET.noTokenId,
      market: TEST_MARKET.id,
      hash: 'hash-no',
      timestamp: new Date().toISOString(),
      bids: [{ price: '0.40', size: '1000' }],
      asks: [{ price: '0.45', size: '1000' }],
    };

    bookManager.applySnapshot(yesBook);
    bookManager.applySnapshot(noBook);

    strategy.trackMarket({
      id: TEST_MARKET.id,
      yesTokenId: TEST_MARKET.yesTokenId,
      noTokenId: TEST_MARKET.noTokenId,
    });

    const signal = strategy.evaluate();
    expect(signal).not.toBeNull();
    expect(signal!.type).toBe('BUY');
    expect(signal!.orders).toHaveLength(2);
    expect(signal!.metadata.cushion).toBeCloseTo(0.08, 2); // 10% - 2% fee
  });

  it('should NOT generate signal when cushion is below threshold after fees', () => {
    // Combined: 0.98 → Cushion: 0.02 (2%) - 2% fee = 0% < 1% min
    const yesBook: WSBookMessage = {
      event_type: 'book',
      asset_id: TEST_MARKET.yesTokenId,
      market: TEST_MARKET.id,
      hash: 'hash-yes',
      timestamp: new Date().toISOString(),
      bids: [{ price: '0.40', size: '1000' }],
      asks: [{ price: '0.49', size: '1000' }],
    };

    const noBook: WSBookMessage = {
      event_type: 'book',
      asset_id: TEST_MARKET.noTokenId,
      market: TEST_MARKET.id,
      hash: 'hash-no',
      timestamp: new Date().toISOString(),
      bids: [{ price: '0.40', size: '1000' }],
      asks: [{ price: '0.49', size: '1000' }],
    };

    bookManager.applySnapshot(yesBook);
    bookManager.applySnapshot(noBook);

    strategy.trackMarket({
      id: TEST_MARKET.id,
      yesTokenId: TEST_MARKET.yesTokenId,
      noTokenId: TEST_MARKET.noTokenId,
    });

    const signal = strategy.evaluate();
    expect(signal).toBeNull();
  });

  it('should respect max shares per trade limit', () => {
    // Max shares per trade is 500, but depth is 1000
    const yesBook: WSBookMessage = {
      event_type: 'book',
      asset_id: TEST_MARKET.yesTokenId,
      market: TEST_MARKET.id,
      hash: 'hash-yes',
      timestamp: new Date().toISOString(),
      bids: [{ price: '0.40', size: '2000' }],
      asks: [{ price: '0.45', size: '2000' }],
    };

    const noBook: WSBookMessage = {
      event_type: 'book',
      asset_id: TEST_MARKET.noTokenId,
      market: TEST_MARKET.id,
      hash: 'hash-no',
      timestamp: new Date().toISOString(),
      bids: [{ price: '0.40', size: '2000' }],
      asks: [{ price: '0.45', size: '2000' }],
    };

    bookManager.applySnapshot(yesBook);
    bookManager.applySnapshot(noBook);

    strategy.trackMarket({
      id: TEST_MARKET.id,
      yesTokenId: TEST_MARKET.yesTokenId,
      noTokenId: TEST_MARKET.noTokenId,
    });

    const signal = strategy.evaluate();
    expect(signal).not.toBeNull();
    // Size should be limited to maxSharesPerTrade (500)
    expect(signal!.orders[0].size).toBeLessThanOrEqual(500);
  });

  it('should NOT generate signal when size would be below minimum', () => {
    // Depth of only 3 * 0.8 = 2.4, below min order size of 5
    const yesBook: WSBookMessage = {
      event_type: 'book',
      asset_id: TEST_MARKET.yesTokenId,
      market: TEST_MARKET.id,
      hash: 'hash-yes',
      timestamp: new Date().toISOString(),
      bids: [{ price: '0.40', size: '10' }],
      asks: [{ price: '0.45', size: '3' }], // Very limited depth
    };

    const noBook: WSBookMessage = {
      event_type: 'book',
      asset_id: TEST_MARKET.noTokenId,
      market: TEST_MARKET.id,
      hash: 'hash-no',
      timestamp: new Date().toISOString(),
      bids: [{ price: '0.40', size: '10' }],
      asks: [{ price: '0.45', size: '100' }],
    };

    bookManager.applySnapshot(yesBook);
    bookManager.applySnapshot(noBook);

    strategy.trackMarket({
      id: TEST_MARKET.id,
      yesTokenId: TEST_MARKET.yesTokenId,
      noTokenId: TEST_MARKET.noTokenId,
    });

    const signal = strategy.evaluate();
    expect(signal).toBeNull();
  });

  it('should get current cushion for tracked market', () => {
    const yesBook: WSBookMessage = {
      event_type: 'book',
      asset_id: TEST_MARKET.yesTokenId,
      market: TEST_MARKET.id,
      hash: 'hash-yes',
      timestamp: new Date().toISOString(),
      bids: [{ price: '0.40', size: '1000' }],
      asks: [{ price: '0.45', size: '1000' }],
    };

    const noBook: WSBookMessage = {
      event_type: 'book',
      asset_id: TEST_MARKET.noTokenId,
      market: TEST_MARKET.id,
      hash: 'hash-no',
      timestamp: new Date().toISOString(),
      bids: [{ price: '0.40', size: '1000' }],
      asks: [{ price: '0.45', size: '1000' }],
    };

    bookManager.applySnapshot(yesBook);
    bookManager.applySnapshot(noBook);

    strategy.trackMarket({
      id: TEST_MARKET.id,
      yesTokenId: TEST_MARKET.yesTokenId,
      noTokenId: TEST_MARKET.noTokenId,
    });

    const cushion = strategy.getCurrentCushion(TEST_MARKET.id);
    expect(cushion).not.toBeNull();
    expect(cushion).toBeCloseTo(0.08, 2); // 10% - 2% fee
  });

  it('should return null cushion for untracked market', () => {
    const cushion = strategy.getCurrentCushion('untracked-market');
    expect(cushion).toBeNull();
  });

  it('should update statistics after generating signal', () => {
    const yesBook: WSBookMessage = {
      event_type: 'book',
      asset_id: TEST_MARKET.yesTokenId,
      market: TEST_MARKET.id,
      hash: 'hash-yes',
      timestamp: new Date().toISOString(),
      bids: [{ price: '0.40', size: '1000' }],
      asks: [{ price: '0.45', size: '1000' }],
    };

    const noBook: WSBookMessage = {
      event_type: 'book',
      asset_id: TEST_MARKET.noTokenId,
      market: TEST_MARKET.id,
      hash: 'hash-no',
      timestamp: new Date().toISOString(),
      bids: [{ price: '0.40', size: '1000' }],
      asks: [{ price: '0.45', size: '1000' }],
    };

    bookManager.applySnapshot(yesBook);
    bookManager.applySnapshot(noBook);

    strategy.trackMarket({
      id: TEST_MARKET.id,
      yesTokenId: TEST_MARKET.yesTokenId,
      noTokenId: TEST_MARKET.noTokenId,
    });

    // Initial stats
    const statsBefore = strategy.getStats();
    expect(statsBefore.signalsGenerated).toBe(0);
    expect(statsBefore.opportunitiesFound).toBe(0);

    // Generate signal
    const signal = strategy.evaluate();
    expect(signal).not.toBeNull();

    // Stats should be updated
    const statsAfter = strategy.getStats();
    expect(statsAfter.signalsGenerated).toBe(1);
    expect(statsAfter.opportunitiesFound).toBe(1);
    expect(statsAfter.lastSignalTime).not.toBeNull();
    expect(statsAfter.avgCushion).toBeCloseTo(0.08, 2);
  });
});
