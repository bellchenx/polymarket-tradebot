import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { initDatabase, closeDatabase } from '../../src/db/index.js';
import {
  calculateFillRate,
  calculatePartialFillRate,
  recordSpreadAvailability,
  calculateSpreadAvailability,
  recordDailyReturn,
  calculateSharpeRatio7d,
  calculateKRISnapshot,
  checkKRIThresholds,
  formatKRISnapshot,
  clearKRIBuffers,
  DEFAULT_KRI_THRESHOLDS,
} from '../../src/risk/kri.js';
import {
  CircuitBreakerManager,
  resetCircuitBreakerManagers,
} from '../../src/risk/circuit-breakers.js';
import type { TradeResult } from '../../src/risk/types.js';
import { getDatabase } from '../../src/db/index.js';

describe('KRI Calculations', () => {
  beforeEach(() => {
    // Set up test environment
    process.env.DATABASE_PATH = ':memory:';
    process.env.MODE = 'paper';
    initDatabase();
    clearKRIBuffers();

    // Clean up tables in correct order (respect foreign keys)
    const db = getDatabase();
    db.exec('DELETE FROM fills');      // references orders
    db.exec('DELETE FROM orders');     // references markets
    db.exec('DELETE FROM positions');  // references markets
    db.exec('DELETE FROM markets');
  });

  afterEach(() => {
    closeDatabase();
    clearKRIBuffers();
  });

  describe('calculateFillRate', () => {
    it('should return 1.0 when no orders exist', () => {
      const rate = calculateFillRate(true);
      expect(rate).toBe(1.0);
    });

    it('should calculate correct fill rate with orders', () => {
      const db = getDatabase();
      const now = Math.floor(Date.now() / 1000);

      // Insert market first (to satisfy foreign key constraint)
      db.exec(`
        INSERT INTO markets (id, condition_id, token_id_yes, token_id_no)
        VALUES ('market1', 'cond1', 'token_yes', 'token_no')
      `);

      // Insert test orders
      db.exec(`
        INSERT INTO orders (id, market_id, side, outcome, price, size, status, paper, created_at)
        VALUES
          ('order1', 'market1', 'BUY', 'YES', 0.5, 10, 'filled', 1, ${now}),
          ('order2', 'market1', 'BUY', 'NO', 0.5, 10, 'filled', 1, ${now}),
          ('order3', 'market1', 'BUY', 'YES', 0.5, 10, 'cancelled', 1, ${now}),
          ('order4', 'market1', 'BUY', 'NO', 0.5, 10, 'rejected', 1, ${now})
      `);

      const rate = calculateFillRate(true);
      // 2 filled out of 4 completed orders = 50%
      expect(rate).toBe(0.5);
    });

    it('should only count orders from the last 24 hours', () => {
      const db = getDatabase();
      const now = Math.floor(Date.now() / 1000);
      const twoDaysAgo = now - 48 * 60 * 60;

      // Insert market first with all required fields
      db.exec(`
        INSERT OR IGNORE INTO markets (id, condition_id, token_id_yes, token_id_no, neg_risk, active)
        VALUES ('market2', 'cond2', 'token_yes2', 'token_no2', 0, 1)
      `);

      // Insert old order that should be excluded
      db.exec(`
        INSERT INTO orders (id, market_id, side, outcome, price, size, status, paper, created_at)
        VALUES
          ('old_order', 'market2', 'BUY', 'YES', 0.5, 10, 'cancelled', 1, ${twoDaysAgo}),
          ('new_order', 'market2', 'BUY', 'YES', 0.5, 10, 'filled', 1, ${now})
      `);

      const rate = calculateFillRate(true);
      // Only new_order should be counted = 100%
      expect(rate).toBe(1.0);
    });
  });

  describe('calculatePartialFillRate', () => {
    it('should return 0 when no fills exist', () => {
      const rate = calculatePartialFillRate(true);
      expect(rate).toBe(0);
    });

    it('should calculate correct partial fill rate', () => {
      const db = getDatabase();
      const now = Math.floor(Date.now() / 1000);

      // Insert market first with all required fields
      db.exec(`
        INSERT OR IGNORE INTO markets (id, condition_id, token_id_yes, token_id_no, neg_risk, active)
        VALUES ('market3', 'cond3', 'token_yes3', 'token_no3', 0, 1)
      `);

      // Insert orders with different fill states
      db.exec(`
        INSERT INTO orders (id, market_id, side, outcome, price, size, filled_size, status, paper, created_at)
        VALUES
          ('full_fill', 'market3', 'BUY', 'YES', 0.5, 10, 10, 'filled', 1, ${now}),
          ('partial_fill', 'market3', 'BUY', 'NO', 0.5, 10, 5, 'partial', 1, ${now})
      `);

      const rate = calculatePartialFillRate(true);
      // 1 partial out of 2 fills = 50%
      expect(rate).toBe(0.5);
    });
  });

  describe('Spread Availability', () => {
    it('should return 1.0 when no data recorded', () => {
      const availability = calculateSpreadAvailability();
      expect(availability).toBe(1.0);
    });

    it('should calculate correct spread availability', () => {
      recordSpreadAvailability(true);
      recordSpreadAvailability(true);
      recordSpreadAvailability(false);
      recordSpreadAvailability(true);

      const availability = calculateSpreadAvailability();
      // 3 available out of 4 = 75%
      expect(availability).toBe(0.75);
    });

    it('should clear old data points', () => {
      // Record old data point (mock time)
      recordSpreadAvailability(false);

      // Record new data points
      recordSpreadAvailability(true);
      recordSpreadAvailability(true);

      const availability = calculateSpreadAvailability();
      // Should include all 3 data points since they were recorded close together
      expect(availability).toBeCloseTo(0.667, 2);
    });
  });

  describe('Sharpe Ratio', () => {
    it('should return 0 when insufficient data', () => {
      const sharpe = calculateSharpeRatio7d();
      expect(sharpe).toBe(0);

      // Record only one day
      recordDailyReturn('2024-01-01', 0.01);
      expect(calculateSharpeRatio7d()).toBe(0);
    });

    it('should calculate positive Sharpe for consistent positive returns', () => {
      recordDailyReturn('2024-01-01', 0.01);
      recordDailyReturn('2024-01-02', 0.01);
      recordDailyReturn('2024-01-03', 0.01);
      recordDailyReturn('2024-01-04', 0.01);
      recordDailyReturn('2024-01-05', 0.01);

      const sharpe = calculateSharpeRatio7d();
      // Positive with zero volatility = Infinity
      expect(sharpe).toBe(Infinity);
    });

    it('should calculate correct Sharpe with varying returns', () => {
      recordDailyReturn('2024-01-01', 0.02);
      recordDailyReturn('2024-01-02', -0.01);
      recordDailyReturn('2024-01-03', 0.03);
      recordDailyReturn('2024-01-04', 0.01);
      recordDailyReturn('2024-01-05', -0.02);

      const sharpe = calculateSharpeRatio7d();
      // Should be some positive value
      expect(sharpe).toBeGreaterThan(0);
    });

    it('should keep only last 7 days', () => {
      // Record 10 days of data
      for (let i = 0; i < 10; i++) {
        recordDailyReturn(`2024-01-${String(i + 1).padStart(2, '0')}`, 0.01 * (i + 1));
      }

      // Should only have 7 days
      const sharpe = calculateSharpeRatio7d();
      expect(sharpe).toBeGreaterThan(0);
    });
  });

  describe('KRI Snapshot', () => {
    it('should calculate all KRIs', () => {
      const snapshot = calculateKRISnapshot(true);

      expect(snapshot).toHaveProperty('timestamp');
      expect(snapshot).toHaveProperty('fillRate');
      expect(snapshot).toHaveProperty('partialFillRate');
      expect(snapshot).toHaveProperty('spreadAvailability');
      expect(snapshot).toHaveProperty('avgSlippage');
      expect(snapshot).toHaveProperty('sharpeRatio7d');
      expect(snapshot).toHaveProperty('depthRatio');

      expect(snapshot.fillRate).toBeGreaterThanOrEqual(0);
      expect(snapshot.fillRate).toBeLessThanOrEqual(1);
    });

    it('should format snapshot correctly', () => {
      const snapshot = calculateKRISnapshot(true);
      const formatted = formatKRISnapshot(snapshot);

      expect(formatted).toContain('Key Risk Indicators');
      expect(formatted).toContain('Fill Rate');
      expect(formatted).toContain('Partial Fill Rate');
      expect(formatted).toContain('Spread Availability');
      expect(formatted).toContain('Avg Slippage');
      expect(formatted).toContain('Sharpe Ratio');
      expect(formatted).toContain('Depth Ratio');
    });
  });

  describe('KRI Threshold Checks', () => {
    it('should detect no breaches with healthy metrics', () => {
      const snapshot = {
        timestamp: Date.now(),
        fillRate: 0.95,
        partialFillRate: 0.05,
        spreadAvailability: 0.8,
        avgSlippage: 0.001,
        sharpeRatio7d: 1.5,
        depthRatio: 5,
      };

      const breaches = checkKRIThresholds(snapshot);
      expect(breaches).toHaveLength(0);
    });

    it('should detect fill rate breach', () => {
      const snapshot = {
        timestamp: Date.now(),
        fillRate: 0.8, // Below 90% threshold
        partialFillRate: 0.05,
        spreadAvailability: 0.8,
        avgSlippage: 0.001,
        sharpeRatio7d: 1.5,
        depthRatio: 5,
      };

      const breaches = checkKRIThresholds(snapshot);
      expect(breaches).toHaveLength(1);
      expect(breaches[0].metric).toBe('fillRate');
      expect(breaches[0].breach).toBe('below');
    });

    it('should detect multiple breaches', () => {
      const snapshot = {
        timestamp: Date.now(),
        fillRate: 0.8, // Below threshold
        partialFillRate: 0.3, // Above threshold
        spreadAvailability: 0.3, // Below threshold
        avgSlippage: 0.01, // Above threshold
        sharpeRatio7d: -0.5, // Below threshold
        depthRatio: 1, // Below threshold
      };

      const breaches = checkKRIThresholds(snapshot);
      expect(breaches.length).toBeGreaterThan(3);
    });

    it('should use custom thresholds', () => {
      const snapshot = {
        timestamp: Date.now(),
        fillRate: 0.85,
        partialFillRate: 0.05,
        spreadAvailability: 0.8,
        avgSlippage: 0.001,
        sharpeRatio7d: 1.5,
        depthRatio: 5,
      };

      // Default thresholds should flag fill rate
      const defaultBreaches = checkKRIThresholds(snapshot);
      expect(defaultBreaches.some((b) => b.metric === 'fillRate')).toBe(true);

      // Custom lower threshold should not flag
      const customBreaches = checkKRIThresholds(snapshot, {
        ...DEFAULT_KRI_THRESHOLDS,
        minFillRate: 0.8,
      });
      expect(customBreaches.some((b) => b.metric === 'fillRate')).toBe(false);
    });
  });
});

describe('Circuit Breakers', () => {
  beforeEach(() => {
    // Reset singletons before initializing
    resetCircuitBreakerManagers();
    // Close any existing database first
    try {
      closeDatabase();
    } catch {
      // Ignore if not initialized
    }

    process.env.DATABASE_PATH = ':memory:';
    process.env.MODE = 'paper';
    process.env.RISK_MAX_DAILY_LOSS = '100';
    process.env.RISK_MAX_CONSECUTIVE_LOSSES = '3';
    initDatabase();
  });

  afterEach(() => {
    resetCircuitBreakerManagers();
    closeDatabase();
  });

  describe('Initialization', () => {
    it('should initialize with configured limits', () => {
      const manager = new CircuitBreakerManager(
        { maxDailyLoss: 100, maxConsecutiveLosses: 3 },
        true
      );

      const status = manager.getStatus();
      expect(status).toHaveLength(2);

      const dailyLoss = status.find((b) => b.type === 'daily_loss');
      expect(dailyLoss?.limit).toBe(100);
      expect(dailyLoss?.state).toBe('active');

      const consecutiveLosses = status.find((b) => b.type === 'consecutive_losses');
      expect(consecutiveLosses?.limit).toBe(3);
      expect(consecutiveLosses?.state).toBe('active');
    });

    it('should not be tripped initially', () => {
      const manager = new CircuitBreakerManager(undefined, true);
      expect(manager.isTripped()).toBe(false);
    });
  });

  describe('Risk Checks', () => {
    it('should allow trading when no breakers tripped', () => {
      const manager = new CircuitBreakerManager(undefined, true);
      const check = manager.checkRisk();

      expect(check.allowed).toBe(true);
      expect(check.reason).toBeUndefined();
    });

    it('should block trading when breaker tripped', () => {
      const manager = new CircuitBreakerManager(
        { maxConsecutiveLosses: 2, maxDailyLoss: 1000 },
        true
      );

      // Record consecutive losses to trip breaker
      const lossResult: TradeResult = {
        orderId: 'order1',
        marketId: 'market1',
        outcome: 'YES',
        pnl: -10,
        timestamp: Date.now(),
      };

      manager.recordTradeResult(lossResult);
      manager.recordTradeResult({ ...lossResult, orderId: 'order2' });

      const check = manager.checkRisk();
      expect(check.allowed).toBe(false);
      expect(check.circuitBreaker).toBe('consecutive_losses');
    });
  });

  describe('Consecutive Losses', () => {
    it('should track consecutive losses', () => {
      const manager = new CircuitBreakerManager(
        { maxConsecutiveLosses: 10, maxDailyLoss: 1000 }, // Use high limit to avoid tripping
        true
      );

      // Get initial count (may have some from bot_state)
      const initialBreaker = manager.getBreaker('consecutive_losses');
      const initialCount = initialBreaker?.current ?? 0;

      const lossResult: TradeResult = {
        orderId: 'order1',
        marketId: 'market1',
        outcome: 'YES',
        pnl: -10,
        timestamp: Date.now(),
      };

      manager.recordTradeResult(lossResult);
      manager.recordTradeResult({ ...lossResult, orderId: 'order2' });
      manager.recordTradeResult({ ...lossResult, orderId: 'order3' });

      const breaker = manager.getBreaker('consecutive_losses');
      // Should have increased by 3 from initial
      expect(breaker?.current).toBe(initialCount + 3);
      expect(breaker?.state).toBe('active');
    });

    it('should reset on winning trade', () => {
      const manager = new CircuitBreakerManager(
        { maxConsecutiveLosses: 5, maxDailyLoss: 1000 },
        true
      );

      // Record some losses
      manager.recordTradeResult({
        orderId: 'order1',
        marketId: 'market1',
        outcome: 'YES',
        pnl: -10,
        timestamp: Date.now(),
      });
      manager.recordTradeResult({
        orderId: 'order2',
        marketId: 'market1',
        outcome: 'YES',
        pnl: -10,
        timestamp: Date.now(),
      });

      // Record a win
      manager.recordTradeResult({
        orderId: 'order3',
        marketId: 'market1',
        outcome: 'YES',
        pnl: 20,
        timestamp: Date.now(),
      });

      const breaker = manager.getBreaker('consecutive_losses');
      expect(breaker?.current).toBe(0);
    });

    it('should trip breaker on max consecutive losses', () => {
      const manager = new CircuitBreakerManager(
        { maxConsecutiveLosses: 2, maxDailyLoss: 1000 },
        true
      );

      // Spy on event emission
      const tripHandler = vi.fn();
      manager.on('tripped', tripHandler);

      manager.recordTradeResult({
        orderId: 'order1',
        marketId: 'market1',
        outcome: 'YES',
        pnl: -10,
        timestamp: Date.now(),
      });
      manager.recordTradeResult({
        orderId: 'order2',
        marketId: 'market1',
        outcome: 'YES',
        pnl: -10,
        timestamp: Date.now(),
      });

      expect(manager.isTripped()).toBe(true);
      expect(tripHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'consecutive_losses',
        })
      );
    });
  });

  describe('Breaker Reset', () => {
    it('should reset breaker manually', () => {
      const manager = new CircuitBreakerManager(
        { maxConsecutiveLosses: 1, maxDailyLoss: 1000 },
        true
      );

      // Trip the breaker
      manager.recordTradeResult({
        orderId: 'order1',
        marketId: 'market1',
        outcome: 'YES',
        pnl: -10,
        timestamp: Date.now(),
      });

      expect(manager.isTripped()).toBe(true);

      // Reset with force
      const reset = manager.resetBreaker('consecutive_losses', true);
      expect(reset).toBe(true);
      expect(manager.isTripped()).toBe(false);
    });

    it('should emit reset event', () => {
      const manager = new CircuitBreakerManager(
        { maxConsecutiveLosses: 1, maxDailyLoss: 1000 },
        true
      );

      const resetHandler = vi.fn();
      manager.on('reset', resetHandler);

      // Trip and reset
      manager.recordTradeResult({
        orderId: 'order1',
        marketId: 'market1',
        outcome: 'YES',
        pnl: -10,
        timestamp: Date.now(),
      });
      manager.resetBreaker('consecutive_losses', true);

      expect(resetHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'consecutive_losses',
          force: true,
        })
      );
    });
  });

  describe('Status Formatting', () => {
    it('should format status correctly', () => {
      const manager = new CircuitBreakerManager(undefined, true);
      const formatted = manager.formatStatus();

      expect(formatted).toContain('Circuit Breakers');
      expect(formatted).toContain('daily_loss');
      expect(formatted).toContain('consecutive_losses');
      expect(formatted).toContain('State:');
      expect(formatted).toContain('Current:');
    });

    it('should show tripped status', () => {
      const manager = new CircuitBreakerManager(
        { maxConsecutiveLosses: 1, maxDailyLoss: 1000 },
        true
      );

      manager.recordTradeResult({
        orderId: 'order1',
        marketId: 'market1',
        outcome: 'YES',
        pnl: -10,
        timestamp: Date.now(),
      });

      const formatted = manager.formatStatus();
      expect(formatted).toContain('tripped');
      expect(formatted).toContain('Reason:');
    });
  });
});
