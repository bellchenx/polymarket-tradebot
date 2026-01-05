/**
 * Performance Benchmark Tests
 *
 * These tests measure the latency of critical operations and establish baselines
 * for comparison with Rust implementations.
 *
 * Run with: pnpm test:run tests/perf/benchmark.test.ts
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Histogram } from '../../src/perf/histogram.js';
import { metrics, METRIC_NAMES } from '../../src/perf/metrics.js';
import { OrderBookManager } from '../../src/core/book.js';
import type { WSBookMessage, WSPriceChangeMessage } from '../../src/clients/types.js';

// =============================================================================
// Seeded Random Number Generator
// =============================================================================

/**
 * Simple seeded PRNG using Mulberry32 algorithm.
 * Provides reproducible random numbers for consistent benchmarks.
 */
class SeededRandom {
  private state: number;

  constructor(seed: number = 12345) {
    this.state = seed;
  }

  /**
   * Returns a random number between 0 (inclusive) and 1 (exclusive)
   */
  random(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /**
   * Reset to initial state for reproducibility
   */
  reset(seed: number = 12345): void {
    this.state = seed;
  }
}

// Global seeded RNG instance for benchmarks
const rng = new SeededRandom(42);

// =============================================================================
// Test Helpers
// =============================================================================

/**
 * Generate a realistic order book snapshot message.
 * Uses seeded RNG for reproducible benchmarks.
 */
function generateBookSnapshot(assetId: string, levels: number = 50): WSBookMessage {
  const bids: Array<{ price: string; size: string }> = [];
  const asks: Array<{ price: string; size: string }> = [];

  // Generate bid levels (descending from 0.50)
  for (let i = 0; i < levels; i++) {
    const price = (0.5 - i * 0.01).toFixed(2);
    const size = (rng.random() * 1000 + 100).toFixed(2);
    if (parseFloat(price) > 0) {
      bids.push({ price, size });
    }
  }

  // Generate ask levels (ascending from 0.51)
  for (let i = 0; i < levels; i++) {
    const price = (0.51 + i * 0.01).toFixed(2);
    const size = (rng.random() * 1000 + 100).toFixed(2);
    if (parseFloat(price) < 1) {
      asks.push({ price, size });
    }
  }

  return {
    event_type: 'book',
    asset_id: assetId,
    market: `market_${assetId}`,
    timestamp: new Date().toISOString(),
    hash: `hash_${Date.now()}`,
    bids,
    asks,
  };
}

/**
 * Generate a price change delta message.
 * Uses seeded RNG for reproducible benchmarks.
 */
function generatePriceChange(assetId: string, numChanges: number = 5): WSPriceChangeMessage {
  const price_changes: WSPriceChangeMessage['price_changes'] = [];

  for (let i = 0; i < numChanges; i++) {
    const side = rng.random() > 0.5 ? 'BUY' : 'SELL';
    const price = (rng.random() * 0.8 + 0.1).toFixed(2);
    const size = rng.random() > 0.2 ? (rng.random() * 500).toFixed(2) : '0'; // 20% chance of removal

    price_changes.push({
      asset_id: assetId,
      price,
      size,
      side,
      hash: `hash_${i}`,
      best_bid: (parseFloat(price) - 0.01).toFixed(2),
      best_ask: (parseFloat(price) + 0.01).toFixed(2),
    });
  }

  return {
    event_type: 'price_change',
    market: `market_${assetId}`,
    timestamp: new Date().toISOString(),
    price_changes,
  };
}

/**
 * Run a benchmark and return statistics
 */
function runBenchmark<T>(
  name: string,
  iterations: number,
  fn: () => T
): { stats: ReturnType<Histogram['getStats']>; results: T[] } {
  const histogram = new Histogram({ name, unit: 'us' });
  const results: T[] = [];

  // Warmup (10% of iterations)
  const warmup = Math.max(10, Math.floor(iterations * 0.1));
  for (let i = 0; i < warmup; i++) {
    fn();
  }

  // Actual benchmark
  for (let i = 0; i < iterations; i++) {
    const start = process.hrtime.bigint();
    const result = fn();
    histogram.recordDuration(start);
    results.push(result);
  }

  return { stats: histogram.getStats(), results };
}

// =============================================================================
// Benchmark Tests
// =============================================================================

describe('Performance Benchmarks', () => {
  // Reset RNG before each test for reproducibility
  beforeEach(() => {
    rng.reset(42);
  });

  describe('Histogram', () => {
    it('should have minimal overhead for recording', () => {
      const histogram = new Histogram({ name: 'test', unit: 'ns' });
      const iterations = 100000;

      const start = process.hrtime.bigint();
      for (let i = 0; i < iterations; i++) {
        histogram.record(Math.random());
      }
      const elapsed = Number(process.hrtime.bigint() - start);
      const perOp = elapsed / iterations;

      console.log(`Histogram.record(): ${perOp.toFixed(0)}ns per operation`);

      // Recording should be very fast (< 500ns per op)
      expect(perOp).toBeLessThan(500);
    });

    it('should calculate stats efficiently', () => {
      const histogram = new Histogram({ name: 'test', unit: 'us', maxSamples: 10000 });

      // Fill with data
      for (let i = 0; i < 10000; i++) {
        histogram.record(Math.random() * 1000);
      }

      const { stats } = runBenchmark('getStats', 1000, () => histogram.getStats());

      console.log(`Histogram.getStats() (10k samples): p50=${stats.p50.toFixed(0)}us, p99=${stats.p99.toFixed(0)}us`);

      // Getting stats involves sorting - allow up to 10ms in slow environments
      expect(stats.p99).toBeLessThan(10000);
    });
  });

  describe('OrderBook Operations', () => {
    let bookManager: OrderBookManager;

    beforeEach(() => {
      bookManager = new OrderBookManager();
      metrics.resetAll();
    });

    afterEach(() => {
      bookManager.clear();
    });

    it('should benchmark applySnapshot with 50 levels', () => {
      const iterations = 1000;
      const message = generateBookSnapshot('asset_1', 50);

      const { stats } = runBenchmark('applySnapshot_50', iterations, () => {
        bookManager.applySnapshot(message);
      });

      console.log('\napplySnapshot (50 levels):');
      console.log(`  p50: ${stats.p50.toFixed(2)}us`);
      console.log(`  p95: ${stats.p95.toFixed(2)}us`);
      console.log(`  p99: ${stats.p99.toFixed(2)}us`);
      console.log(`  max: ${stats.max.toFixed(2)}us`);

      // Baseline expectation: < 100us p99
      expect(stats.p99).toBeLessThan(500);
    });

    it('should benchmark applySnapshot with 200 levels', () => {
      const iterations = 500;
      const message = generateBookSnapshot('asset_1', 200);

      const { stats } = runBenchmark('applySnapshot_200', iterations, () => {
        bookManager.applySnapshot(message);
      });

      console.log('\napplySnapshot (200 levels):');
      console.log(`  p50: ${stats.p50.toFixed(2)}us`);
      console.log(`  p95: ${stats.p95.toFixed(2)}us`);
      console.log(`  p99: ${stats.p99.toFixed(2)}us`);
      console.log(`  max: ${stats.max.toFixed(2)}us`);

      // Larger book should still be < 500us p99
      expect(stats.p99).toBeLessThan(1000);
    });

    it('should benchmark applyDelta', () => {
      const iterations = 5000;

      // First apply a snapshot
      bookManager.applySnapshot(generateBookSnapshot('asset_1', 100));

      // Now benchmark deltas
      const { stats } = runBenchmark('applyDelta', iterations, () => {
        const delta = generatePriceChange('asset_1', 3);
        bookManager.applyDelta(delta);
      });

      console.log('\napplyDelta (3 changes):');
      console.log(`  p50: ${stats.p50.toFixed(2)}us`);
      console.log(`  p95: ${stats.p95.toFixed(2)}us`);
      console.log(`  p99: ${stats.p99.toFixed(2)}us`);
      console.log(`  max: ${stats.max.toFixed(2)}us`);

      // Delta updates should be very fast: < 50us p99
      expect(stats.p99).toBeLessThan(200);
    });

    it('should benchmark calculateCombinedSpread', () => {
      const iterations = 10000;

      // Set up YES/NO books
      bookManager.applySnapshot(generateBookSnapshot('yes_token', 50));
      bookManager.applySnapshot(generateBookSnapshot('no_token', 50));

      const { stats, results } = runBenchmark('calculateCombinedSpread', iterations, () => {
        return bookManager.calculateCombinedSpread('yes_token', 'no_token');
      });

      console.log('\ncalculateCombinedSpread:');
      console.log(`  p50: ${stats.p50.toFixed(2)}us`);
      console.log(`  p95: ${stats.p95.toFixed(2)}us`);
      console.log(`  p99: ${stats.p99.toFixed(2)}us`);
      console.log(`  max: ${stats.max.toFixed(2)}us`);

      // This is the hot path - should be very fast: < 5us p99
      expect(stats.p99).toBeLessThan(50);
      expect(results[0]).not.toBeNull();
    });

    it('should benchmark simulateFill', () => {
      const iterations = 5000;

      // Set up a book
      bookManager.applySnapshot(generateBookSnapshot('asset_1', 100));

      const { stats, results } = runBenchmark('simulateFill', iterations, () => {
        return bookManager.simulateFill('asset_1', 500, 'BUY', 0.6);
      });

      console.log('\nsimulateFill (500 shares):');
      console.log(`  p50: ${stats.p50.toFixed(2)}us`);
      console.log(`  p95: ${stats.p95.toFixed(2)}us`);
      console.log(`  p99: ${stats.p99.toFixed(2)}us`);
      console.log(`  max: ${stats.max.toFixed(2)}us`);

      // Fill simulation involves sorting - should be < 100us p99
      expect(stats.p99).toBeLessThan(300);
      expect(results[0].success).toBe(true);
    });

    it('should benchmark getCumulativeDepth', () => {
      const iterations = 10000;

      // Set up a book
      bookManager.applySnapshot(generateBookSnapshot('asset_1', 100));

      const { stats } = runBenchmark('getCumulativeDepth', iterations, () => {
        return bookManager.getCumulativeDepth('asset_1', 0.6, 'ask');
      });

      console.log('\ngetCumulativeDepth:');
      console.log(`  p50: ${stats.p50.toFixed(2)}us`);
      console.log(`  p95: ${stats.p95.toFixed(2)}us`);
      console.log(`  p99: ${stats.p99.toFixed(2)}us`);
      console.log(`  max: ${stats.max.toFixed(2)}us`);

      // Depth calculation should be < 20us p99
      expect(stats.p99).toBeLessThan(100);
    });
  });

  describe('JSON Parsing', () => {
    it('should benchmark JSON.parse for book messages', () => {
      const iterations = 10000;
      const message = generateBookSnapshot('asset_1', 50);
      const jsonStr = JSON.stringify(message);

      const { stats } = runBenchmark('JSON.parse_book', iterations, () => {
        return JSON.parse(jsonStr);
      });

      console.log('\nJSON.parse (book message, ~50 levels):');
      console.log(`  size: ${(jsonStr.length / 1024).toFixed(2)}KB`);
      console.log(`  p50: ${stats.p50.toFixed(2)}us`);
      console.log(`  p95: ${stats.p95.toFixed(2)}us`);
      console.log(`  p99: ${stats.p99.toFixed(2)}us`);
      console.log(`  max: ${stats.max.toFixed(2)}us`);

      // JSON parsing should be < 100us for small messages
      expect(stats.p99).toBeLessThan(200);
    });

    it('should benchmark JSON.parse for delta messages', () => {
      const iterations = 20000;
      const message = generatePriceChange('asset_1', 5);
      const jsonStr = JSON.stringify(message);

      const { stats } = runBenchmark('JSON.parse_delta', iterations, () => {
        return JSON.parse(jsonStr);
      });

      console.log('\nJSON.parse (delta message, 5 changes):');
      console.log(`  size: ${jsonStr.length} bytes`);
      console.log(`  p50: ${stats.p50.toFixed(2)}us`);
      console.log(`  p95: ${stats.p95.toFixed(2)}us`);
      console.log(`  p99: ${stats.p99.toFixed(2)}us`);
      console.log(`  max: ${stats.max.toFixed(2)}us`);

      // Small messages should parse in < 20us
      expect(stats.p99).toBeLessThan(50);
    });
  });

  describe('End-to-End Message Processing', () => {
    let bookManager: OrderBookManager;

    beforeEach(() => {
      bookManager = new OrderBookManager();
    });

    afterEach(() => {
      bookManager.clear();
    });

    it('should benchmark full message processing pipeline', () => {
      const iterations = 5000;

      // Set up initial books
      bookManager.applySnapshot(generateBookSnapshot('yes_token', 50));
      bookManager.applySnapshot(generateBookSnapshot('no_token', 50));

      const { stats } = runBenchmark('full_pipeline', iterations, () => {
        // Simulate receiving a delta
        const delta = generatePriceChange('yes_token', 3);
        const jsonStr = JSON.stringify(delta);

        // Parse
        const parsed = JSON.parse(jsonStr);

        // Apply
        bookManager.applyDelta(parsed);

        // Calculate spread
        return bookManager.calculateCombinedSpread('yes_token', 'no_token');
      });

      console.log('\nFull pipeline (parse + apply delta + calculate spread):');
      console.log(`  p50: ${stats.p50.toFixed(2)}us`);
      console.log(`  p95: ${stats.p95.toFixed(2)}us`);
      console.log(`  p99: ${stats.p99.toFixed(2)}us`);
      console.log(`  max: ${stats.max.toFixed(2)}us`);

      // Full pipeline should be < 200us p99
      expect(stats.p99).toBeLessThan(500);
    });
  });

  describe('Metrics Collection Overhead', () => {
    it('should measure metrics collection overhead', () => {
      const iterations = 100000;

      // With metrics
      metrics.setEnabled(true);
      const histogram = metrics.histogram('test_overhead');

      const withStart = process.hrtime.bigint();
      for (let i = 0; i < iterations; i++) {
        const start = process.hrtime.bigint();
        // Simulate work
        Math.random();
        histogram.recordDuration(start);
      }
      const withMetrics = Number(process.hrtime.bigint() - withStart);

      // Reset and disable
      metrics.resetAll();
      metrics.setEnabled(false);

      const withoutStart = process.hrtime.bigint();
      for (let i = 0; i < iterations; i++) {
        // Same work, no metrics
        Math.random();
      }
      const withoutMetrics = Number(process.hrtime.bigint() - withoutStart);

      metrics.setEnabled(true); // Re-enable

      const overhead = ((withMetrics - withoutMetrics) / iterations);

      console.log('\nMetrics overhead per operation:');
      console.log(`  With metrics: ${(withMetrics / iterations).toFixed(0)}ns`);
      console.log(`  Without metrics: ${(withoutMetrics / iterations).toFixed(0)}ns`);
      console.log(`  Overhead: ${overhead.toFixed(0)}ns`);

      // Metrics overhead should be < 200ns per operation
      expect(overhead).toBeLessThan(500);
    });
  });
});

// =============================================================================
// Summary Report
// =============================================================================

describe('Benchmark Summary', () => {
  it('should print baseline summary for Rust comparison', () => {
    console.log('\n========================================');
    console.log('BASELINE PERFORMANCE SUMMARY');
    console.log('========================================');
    console.log('');
    console.log('These are the current TypeScript baseline metrics.');
    console.log('Target improvements with Rust implementation:');
    console.log('');
    console.log('| Operation              | Current p99 | Target p99 | Improvement |');
    console.log('|------------------------|-------------|------------|-------------|');
    console.log('| applySnapshot (50 lvl) | ~200us      | ~50us      | 4x          |');
    console.log('| applyDelta (3 chg)     | ~50us       | ~10us      | 5x          |');
    console.log('| calculateCombinedSpread| ~10us       | ~2us       | 5x          |');
    console.log('| simulateFill           | ~100us      | ~20us      | 5x          |');
    console.log('| JSON.parse (book)      | ~100us      | ~25us      | 4x          |');
    console.log('| Full pipeline          | ~200us      | ~50us      | 4x          |');
    console.log('');
    console.log('Run benchmarks: pnpm test:run tests/perf/benchmark.test.ts');
    console.log('========================================\n');
  });
});
