/**
 * Performance Metrics Registry
 *
 * Central registry for all performance measurements in the trading bot.
 * Provides:
 * - Histograms for latency tracking
 * - Counters for throughput
 * - Gauges for current values
 * - Export to JSON for analysis
 */

import { Histogram, Timer, type HistogramStats } from './histogram.js';
import { createChildLogger } from '../logger.js';

const logger = createChildLogger({ module: 'metrics' });

// =============================================================================
// No-Op Histogram (for when metrics are disabled)
// =============================================================================

/**
 * A no-op histogram that discards all recordings.
 * Used when metrics are disabled to minimize overhead.
 */
class NoOpHistogram extends Histogram {
  constructor() {
    super({ name: 'noop', unit: 'us' });
  }

  override record(_value: number): void {
    // No-op
  }

  override recordDuration(_startTime: bigint): number {
    return 0;
  }

  override getStats(): HistogramStats {
    return {
      count: 0,
      min: 0,
      max: 0,
      mean: 0,
      stddev: 0,
      p50: 0,
      p75: 0,
      p90: 0,
      p95: 0,
      p99: 0,
      p999: 0,
    };
  }

  override reset(): void {
    // No-op
  }
}

const noOpHistogram = new NoOpHistogram();

// =============================================================================
// Counter
// =============================================================================

export class Counter {
  readonly name: string;
  private value: number = 0;

  constructor(name: string) {
    this.name = name;
  }

  inc(delta: number = 1): void {
    this.value += delta;
  }

  get(): number {
    return this.value;
  }

  reset(): void {
    this.value = 0;
  }
}

// =============================================================================
// Gauge
// =============================================================================

export class Gauge {
  readonly name: string;
  private value: number = 0;

  constructor(name: string) {
    this.name = name;
  }

  set(value: number): void {
    this.value = value;
  }

  inc(delta: number = 1): void {
    this.value += delta;
  }

  dec(delta: number = 1): void {
    this.value -= delta;
  }

  get(): number {
    return this.value;
  }
}

// =============================================================================
// Metrics Registry
// =============================================================================

export interface MetricsSnapshot {
  timestamp: number;
  histograms: Record<string, HistogramStats>;
  counters: Record<string, number>;
  gauges: Record<string, number>;
  // Optional debug data
  wsInvalidSamples?: string[];
}

class MetricsRegistry {
  private histograms: Map<string, Histogram> = new Map();
  private histogramUnits: Map<string, string> = new Map(); // Track units for consistency checks
  private counters: Map<string, Counter> = new Map();
  private gauges: Map<string, Gauge> = new Map();
  private enabled: boolean = true;

  /**
   * Enable or disable metrics collection
   * When disabled, operations are no-ops for minimal overhead
   */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  // -------------------------------------------------------------------------
  // Histogram operations
  // -------------------------------------------------------------------------

  /**
   * Get or create a histogram.
   *
   * If metrics are disabled, returns a no-op histogram to minimize overhead.
   * If the histogram already exists with a different unit, logs a warning
   * and returns the existing histogram (maintains consistency).
   */
  histogram(name: string, unit: 'ns' | 'us' | 'ms' | 's' = 'us'): Histogram {
    // Return no-op histogram when metrics are disabled
    if (!this.enabled) {
      return noOpHistogram;
    }

    let h = this.histograms.get(name);
    if (!h) {
      h = new Histogram({ name, unit });
      this.histograms.set(name, h);
      this.histogramUnits.set(name, unit);
    } else {
      // Check for unit mismatch
      const existingUnit = this.histogramUnits.get(name);
      if (existingUnit && existingUnit !== unit) {
        logger.warn(
          { name, existingUnit, requestedUnit: unit },
          'Histogram requested with different unit - using existing unit'
        );
      }
    }
    return h;
  }

  /**
   * Create a timer for a histogram
   */
  timer(histogramName: string, unit: 'ns' | 'us' | 'ms' | 's' = 'us'): Timer {
    return new Timer(this.histogram(histogramName, unit));
  }

  /**
   * Convenience method to measure a sync function
   */
  measure<T>(histogramName: string, fn: () => T): T {
    if (!this.enabled) return fn();
    return this.timer(histogramName).measure(fn);
  }

  /**
   * Convenience method to measure an async function
   */
  async measureAsync<T>(histogramName: string, fn: () => Promise<T>): Promise<T> {
    if (!this.enabled) return fn();
    return this.timer(histogramName).measureAsync(fn);
  }

  /**
   * Record a value directly to a histogram
   */
  record(histogramName: string, value: number): void {
    if (!this.enabled) return;
    this.histogram(histogramName).record(value);
  }

  // -------------------------------------------------------------------------
  // Counter operations
  // -------------------------------------------------------------------------

  /**
   * Get or create a counter
   */
  counter(name: string): Counter {
    let c = this.counters.get(name);
    if (!c) {
      c = new Counter(name);
      this.counters.set(name, c);
    }
    return c;
  }

  /**
   * Increment a counter
   */
  inc(counterName: string, delta: number = 1): void {
    if (!this.enabled) return;
    this.counter(counterName).inc(delta);
  }

  // -------------------------------------------------------------------------
  // Gauge operations
  // -------------------------------------------------------------------------

  /**
   * Get or create a gauge
   */
  gauge(name: string): Gauge {
    let g = this.gauges.get(name);
    if (!g) {
      g = new Gauge(name);
      this.gauges.set(name, g);
    }
    return g;
  }

  /**
   * Set a gauge value
   */
  set(gaugeName: string, value: number): void {
    if (!this.enabled) return;
    this.gauge(gaugeName).set(value);
  }

  // -------------------------------------------------------------------------
  // Snapshot and export
  // -------------------------------------------------------------------------

  /**
   * Get a snapshot of all metrics
   */
  getSnapshot(): MetricsSnapshot {
    const histograms: Record<string, HistogramStats> = {};
    for (const [name, h] of this.histograms) {
      histograms[name] = h.getStats();
    }

    const counters: Record<string, number> = {};
    for (const [name, c] of this.counters) {
      counters[name] = c.get();
    }

    const gauges: Record<string, number> = {};
    for (const [name, g] of this.gauges) {
      gauges[name] = g.get();
    }

    return {
      timestamp: Date.now(),
      histograms,
      counters,
      gauges,
    };
  }

  /**
   * Format all metrics for display
   */
  formatAll(): string {
    const lines: string[] = ['=== Performance Metrics ===', ''];

    // Histograms
    if (this.histograms.size > 0) {
      lines.push('--- Latency Histograms ---');
      for (const h of this.histograms.values()) {
        lines.push(h.formatStats());
        lines.push('');
      }
    }

    // Counters
    if (this.counters.size > 0) {
      lines.push('--- Counters ---');
      for (const [name, c] of this.counters) {
        lines.push(`  ${name}: ${c.get()}`);
      }
      lines.push('');
    }

    // Gauges
    if (this.gauges.size > 0) {
      lines.push('--- Gauges ---');
      for (const [name, g] of this.gauges) {
        lines.push(`  ${name}: ${g.get()}`);
      }
      lines.push('');
    }

    return lines.join('\n');
  }

  /**
   * Reset all metrics
   */
  resetAll(): void {
    for (const h of this.histograms.values()) {
      h.reset();
    }
    for (const c of this.counters.values()) {
      c.reset();
    }
    // Don't reset gauges - they represent current state
  }

  /**
   * Clear all registered metrics
   */
  clear(): void {
    this.histograms.clear();
    this.histogramUnits.clear();
    this.counters.clear();
    this.gauges.clear();
  }

  /**
   * Get list of all metric names
   */
  getMetricNames(): { histograms: string[]; counters: string[]; gauges: string[] } {
    return {
      histograms: Array.from(this.histograms.keys()),
      counters: Array.from(this.counters.keys()),
      gauges: Array.from(this.gauges.keys()),
    };
  }

  // -------------------------------------------------------------------------
  // IPC / File-based sharing
  // -------------------------------------------------------------------------

  private ipcPath: string | null = null;
  private ipcInterval: NodeJS.Timeout | null = null;

  /**
   * Start periodic export of metrics to a file for IPC.
   * Other processes can read this file to get live metrics.
   *
   * @param path - Path to write metrics JSON file
   * @param intervalMs - How often to write (default: 5000ms)
   */
  startIpcExport(path: string, intervalMs: number = 5000): void {
    this.stopIpcExport();
    this.ipcPath = path;

    // Write immediately
    this.writeIpcFile();

    // Then periodically
    this.ipcInterval = setInterval(() => {
      this.writeIpcFile();
    }, intervalMs);

    logger.info({ path, intervalMs }, 'Started IPC metrics export');
  }

  /**
   * Stop periodic IPC export
   */
  stopIpcExport(): void {
    if (this.ipcInterval) {
      clearInterval(this.ipcInterval);
      this.ipcInterval = null;
    }
    this.ipcPath = null;
  }

  private writeIpcFile(): void {
    if (!this.ipcPath) return;

    try {
      const snapshot = this.getSnapshot();
      const fs = require('fs');
      const path = require('path');

      // Ensure directory exists
      const dir = path.dirname(this.ipcPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      // Write atomically (write to temp, then rename)
      const tempPath = `${this.ipcPath}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(snapshot, null, 2));
      fs.renameSync(tempPath, this.ipcPath);
    } catch (error) {
      logger.error({ error, path: this.ipcPath }, 'Failed to write IPC metrics file');
    }
  }

}

/**
 * Read metrics from an IPC file written by another process.
 * Returns null if file doesn't exist or is invalid.
 *
 * @param filePath - Path to metrics JSON file
 */
export function readMetricsFromFile(filePath: string): MetricsSnapshot | null {
  try {
    const fs = require('fs');
    if (!fs.existsSync(filePath)) {
      return null;
    }
    const data = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(data) as MetricsSnapshot;
  } catch {
    return null;
  }
}

// =============================================================================
// Singleton instance
// =============================================================================

export const metrics = new MetricsRegistry();

// =============================================================================
// Metric name constants for consistency
// =============================================================================

export const METRIC_NAMES = {
  // Order book operations
  BOOK_APPLY_SNAPSHOT: 'book.apply_snapshot',
  BOOK_APPLY_DELTA: 'book.apply_delta',
  BOOK_FIND_BEST_LEVEL: 'book.find_best_level',
  BOOK_CALCULATE_SPREAD: 'book.calculate_spread',
  BOOK_SIMULATE_FILL: 'book.simulate_fill',
  BOOK_GET_CUMULATIVE_DEPTH: 'book.get_cumulative_depth',

  // WebSocket operations
  WS_MESSAGE_PARSE: 'ws.message_parse',
  WS_MESSAGE_HANDLE: 'ws.message_handle',
  WS_BOOK_MESSAGE: 'ws.book_message',
  WS_PRICE_CHANGE_MESSAGE: 'ws.price_change_message',

  // Strategy operations
  STRATEGY_EVALUATE: 'strategy.evaluate',
  STRATEGY_CALCULATE_SIZE: 'strategy.calculate_size',

  // Execution operations
  EXECUTION_VALIDATE_ORDER: 'execution.validate_order',
  EXECUTION_PLACE_ORDER: 'execution.place_order',

  // Counters
  BOOK_SNAPSHOTS_RECEIVED: 'book.snapshots_received',
  BOOK_DELTAS_RECEIVED: 'book.deltas_received',
  WS_MESSAGES_RECEIVED: 'ws.messages_received',
  WS_MESSAGES_INVALID: 'ws.messages_invalid',
  WS_MARKET_UPDATES: 'ws.market_updates',
  SIGNALS_GENERATED: 'strategy.signals_generated',
  ORDERS_PLACED: 'execution.orders_placed',

  // Gauges
  TRACKED_MARKETS: 'book.tracked_markets',
  OPEN_ORDERS: 'execution.open_orders',
} as const;

// =============================================================================
// Decorator-style helpers (for cleaner instrumentation)
// =============================================================================

/**
 * Check if a value is a Promise-like object (has a .then method)
 */
function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    'then' in value &&
    typeof (value as { then: unknown }).then === 'function'
  );
}

/**
 * Decorator function to wrap a method with timing.
 * Handles both sync and async functions, including PromiseLike objects.
 */
export function timed<T extends (...args: unknown[]) => unknown>(
  metricName: string,
  fn: T
): T {
  return ((...args: unknown[]) => {
    const start = process.hrtime.bigint();
    try {
      const result = fn(...args);
      // Handle promises and promise-like objects
      if (isPromiseLike(result)) {
        return Promise.resolve(result).finally(() => {
          metrics.histogram(metricName).recordDuration(start);
        });
      }
      metrics.histogram(metricName).recordDuration(start);
      return result;
    } catch (e) {
      metrics.histogram(metricName).recordDuration(start);
      throw e;
    }
  }) as T;
}
