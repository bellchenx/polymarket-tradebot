/**
 * High-Resolution Histogram for Latency Measurement
 *
 * Provides percentile calculations (p50, p95, p99, p99.9) with minimal overhead.
 * Uses a circular buffer to track recent measurements for rolling statistics.
 *
 * ## Statistics Scope
 *
 * This histogram tracks two sets of statistics:
 *
 * 1. **All-time statistics** (count, min, max, mean, stddev):
 *    These reflect ALL values ever recorded, providing a complete picture
 *    of the metric's behavior over the lifetime of the histogram.
 *
 * 2. **Rolling percentiles** (p50, p75, p90, p95, p99, p99.9):
 *    These are calculated from the most recent `maxSamples` values only,
 *    using a circular buffer. This provides insight into recent behavior
 *    without being skewed by historical data.
 *
 * This dual approach allows you to see both long-term trends (via mean/stddev)
 * and recent performance (via percentiles) in latency-sensitive applications.
 */

export interface HistogramStats {
  count: number;
  min: number;
  max: number;
  mean: number;
  stddev: number;
  p50: number;
  p75: number;
  p90: number;
  p95: number;
  p99: number;
  p999: number;
}

export interface HistogramOptions {
  /** Maximum number of samples to keep (circular buffer size) */
  maxSamples?: number;
  /** Name for this histogram */
  name?: string;
  /** Unit of measurement (for display) */
  unit?: 'ns' | 'us' | 'ms' | 's';
}

const DEFAULT_MAX_SAMPLES = 10000;

export class Histogram {
  readonly name: string;
  readonly unit: string;

  private samples: Float64Array;
  private index: number = 0;
  private count: number = 0;
  private totalCount: number = 0;
  private min: number = Infinity;
  private max: number = -Infinity;
  private sum: number = 0;
  private sumOfSquares: number = 0;

  constructor(options: HistogramOptions = {}) {
    this.name = options.name ?? 'histogram';
    this.unit = options.unit ?? 'us';
    this.samples = new Float64Array(options.maxSamples ?? DEFAULT_MAX_SAMPLES);
  }

  /**
   * Record a value
   */
  record(value: number): void {
    // Update circular buffer
    this.samples[this.index] = value;
    this.index = (this.index + 1) % this.samples.length;
    if (this.count < this.samples.length) {
      this.count++;
    }

    // Update running statistics
    this.totalCount++;
    this.sum += value;
    this.sumOfSquares += value * value;

    if (value < this.min) this.min = value;
    if (value > this.max) this.max = value;
  }

  /**
   * Record a duration using hrtime
   * @param startTime - Result of process.hrtime.bigint()
   */
  recordDuration(startTime: bigint): number {
    const elapsed = Number(process.hrtime.bigint() - startTime);
    // Convert nanoseconds to the configured unit
    let value: number;
    switch (this.unit) {
      case 'ns':
        value = elapsed;
        break;
      case 'us':
        value = elapsed / 1000;
        break;
      case 'ms':
        value = elapsed / 1_000_000;
        break;
      case 's':
        value = elapsed / 1_000_000_000;
        break;
      default:
        value = elapsed / 1000; // default to microseconds
    }
    this.record(value);
    return value;
  }

  /**
   * Get statistics for the recorded samples
   */
  getStats(): HistogramStats {
    if (this.count === 0) {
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

    // Get active samples and sort them for percentile calculation
    const activeSamples = this.samples.slice(0, this.count);
    const sorted = Float64Array.from(activeSamples).sort();

    const mean = this.sum / this.totalCount;
    const variance = this.sumOfSquares / this.totalCount - mean * mean;
    const stddev = Math.sqrt(Math.max(0, variance));

    return {
      count: this.totalCount,
      min: this.min,
      max: this.max,
      mean,
      stddev,
      p50: this.percentile(sorted, 0.5),
      p75: this.percentile(sorted, 0.75),
      p90: this.percentile(sorted, 0.9),
      p95: this.percentile(sorted, 0.95),
      p99: this.percentile(sorted, 0.99),
      p999: this.percentile(sorted, 0.999),
    };
  }

  /**
   * Calculate the p-th percentile using linear interpolation.
   * This follows the "exclusive" percentile method (R6 in R terminology).
   */
  private percentile(sorted: Float64Array, p: number): number {
    if (sorted.length === 0) return 0;
    if (sorted.length === 1) return sorted[0];

    // Use linear interpolation for more accurate percentiles
    const n = sorted.length;
    const rank = p * (n - 1);
    const lowerIdx = Math.floor(rank);
    const upperIdx = Math.ceil(rank);
    const fraction = rank - lowerIdx;

    if (lowerIdx === upperIdx) {
      return sorted[lowerIdx];
    }

    // Linear interpolation between adjacent values
    return sorted[lowerIdx] * (1 - fraction) + sorted[upperIdx] * fraction;
  }

  /**
   * Reset all statistics
   */
  reset(): void {
    this.index = 0;
    this.count = 0;
    this.totalCount = 0;
    this.min = Infinity;
    this.max = -Infinity;
    this.sum = 0;
    this.sumOfSquares = 0;
    this.samples.fill(0);
  }

  /**
   * Format stats as a string for display
   */
  formatStats(): string {
    const stats = this.getStats();
    const u = this.unit;
    return [
      `${this.name} (n=${stats.count})`,
      `  min: ${stats.min.toFixed(2)}${u}`,
      `  max: ${stats.max.toFixed(2)}${u}`,
      `  mean: ${stats.mean.toFixed(2)}${u}`,
      `  stddev: ${stats.stddev.toFixed(2)}${u}`,
      `  p50: ${stats.p50.toFixed(2)}${u}`,
      `  p95: ${stats.p95.toFixed(2)}${u}`,
      `  p99: ${stats.p99.toFixed(2)}${u}`,
      `  p99.9: ${stats.p999.toFixed(2)}${u}`,
    ].join('\n');
  }
}

/**
 * Timer helper for measuring code blocks.
 *
 * Note: Each Timer instance should only be used for one measurement at a time.
 * For concurrent measurements, create separate Timer instances or use the
 * `measure`/`measureAsync` methods which handle timing internally.
 */
export class Timer {
  private startTime: bigint | null = null;
  private readonly histogram: Histogram;

  constructor(histogram: Histogram) {
    this.histogram = histogram;
  }

  /**
   * Start the timer. Throws if timer is already running.
   */
  start(): void {
    if (this.startTime !== null) {
      throw new Error('Timer already started - call stop() first or use a new Timer instance');
    }
    this.startTime = process.hrtime.bigint();
  }

  /**
   * Stop the timer and record the duration. Throws if timer was not started.
   */
  stop(): number {
    if (this.startTime === null) {
      throw new Error('Timer not started');
    }
    const duration = this.histogram.recordDuration(this.startTime);
    this.startTime = null;
    return duration;
  }

  /**
   * Check if the timer is currently running
   */
  isRunning(): boolean {
    return this.startTime !== null;
  }

  /**
   * Execute a function and measure its duration.
   * This method is safe to call concurrently from multiple contexts.
   */
  measure<T>(fn: () => T): T {
    const localStart = process.hrtime.bigint();
    try {
      return fn();
    } finally {
      this.histogram.recordDuration(localStart);
    }
  }

  /**
   * Execute an async function and measure its duration.
   * This method is safe to call concurrently from multiple contexts.
   */
  async measureAsync<T>(fn: () => Promise<T>): Promise<T> {
    const localStart = process.hrtime.bigint();
    try {
      return await fn();
    } finally {
      this.histogram.recordDuration(localStart);
    }
  }
}
