/**
 * Key Risk Indicator (KRI) Calculator
 *
 * Calculates and tracks key risk metrics for monitoring trading performance.
 */

import { createChildLogger } from '../logger.js';
import { getDatabase } from '../db/index.js';
import { getOrderBookManager } from '../core/book.js';
import { getPositionManager } from '../core/position.js';
import { getConfig, isPaperMode } from '../config.js';
import type { KRISnapshot, KRIThresholds } from './types.js';
import { DEFAULT_KRI_THRESHOLDS } from './types.js';

const logger = createChildLogger({ module: 'kri' });

// Rolling window for spread availability tracking
const SPREAD_AVAILABILITY_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const spreadAvailabilityBuffer: Array<{ timestamp: number; available: boolean }> = [];

// Daily returns buffer for Sharpe calculation
const dailyReturnsBuffer: Array<{ date: string; return: number }> = [];
const SHARPE_WINDOW_DAYS = 7;

/**
 * Calculate fill rate over the last 24 hours
 * Fill rate = Filled orders / Total orders (excluding pending)
 */
export function calculateFillRate(paper: boolean = false): number {
  const db = getDatabase();
  const oneDayAgo = Math.floor(Date.now() / 1000) - 24 * 60 * 60;

  const result = db
    .prepare(
      `
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 'filled' THEN 1 ELSE 0 END) as filled
    FROM orders
    WHERE paper = ?
      AND created_at >= ?
      AND status NOT IN ('pending', 'open')
  `
    )
    .get(paper ? 1 : 0, oneDayAgo) as { total: number; filled: number } | undefined;

  if (!result || result.total === 0) {
    return 1.0; // No orders = 100% fill rate (no issues)
  }

  return result.filled / result.total;
}

/**
 * Calculate partial fill rate over the last 24 hours
 * Partial fill rate = Orders with partial fills / Total filled orders
 */
export function calculatePartialFillRate(paper: boolean = false): number {
  const db = getDatabase();
  const oneDayAgo = Math.floor(Date.now() / 1000) - 24 * 60 * 60;

  const result = db
    .prepare(
      `
    SELECT
      COUNT(*) as total_fills,
      SUM(CASE WHEN status = 'partial' OR (filled_size > 0 AND filled_size < size) THEN 1 ELSE 0 END) as partial_fills
    FROM orders
    WHERE paper = ?
      AND created_at >= ?
      AND (status = 'filled' OR status = 'partial')
  `
    )
    .get(paper ? 1 : 0, oneDayAgo) as { total_fills: number; partial_fills: number } | undefined;

  if (!result || result.total_fills === 0) {
    return 0; // No fills = 0% partial fill rate
  }

  return result.partial_fills / result.total_fills;
}

/**
 * Record a spread availability data point
 * Call this periodically (e.g., every 5 seconds) with whether spread is available
 */
export function recordSpreadAvailability(available: boolean): void {
  const now = Date.now();

  // Add new data point
  spreadAvailabilityBuffer.push({ timestamp: now, available });

  // Remove old data points outside the window
  const cutoff = now - SPREAD_AVAILABILITY_WINDOW_MS;
  while (spreadAvailabilityBuffer.length > 0 && spreadAvailabilityBuffer[0].timestamp < cutoff) {
    spreadAvailabilityBuffer.shift();
  }
}

/**
 * Calculate spread availability percentage
 * Returns the percentage of time that cushion > threshold in the rolling window
 */
export function calculateSpreadAvailability(): number {
  if (spreadAvailabilityBuffer.length === 0) {
    return 1.0; // No data = assume available
  }

  const availableCount = spreadAvailabilityBuffer.filter((d) => d.available).length;
  return availableCount / spreadAvailabilityBuffer.length;
}

/**
 * Calculate average slippage over the last 24 hours
 * Slippage = (executed price - order price) / order price
 * Positive = worse execution, Negative = better execution
 */
export function calculateAvgSlippage(paper: boolean = false): number {
  const db = getDatabase();
  const oneDayAgo = Math.floor(Date.now() / 1000) - 24 * 60 * 60;

  // Get filled orders with their fills
  const orders = db
    .prepare(
      `
    SELECT o.id, o.price as order_price, o.side,
           AVG(f.price) as avg_fill_price,
           SUM(f.size) as total_fill_size
    FROM orders o
    JOIN fills f ON f.order_id = o.id
    WHERE o.paper = ?
      AND o.created_at >= ?
      AND o.status IN ('filled', 'partial')
    GROUP BY o.id
  `
    )
    .all(paper ? 1 : 0, oneDayAgo) as Array<{
    id: string;
    order_price: number;
    side: string;
    avg_fill_price: number;
    total_fill_size: number;
  }>;

  if (orders.length === 0) {
    return 0; // No fills = no slippage
  }

  let totalSlippage = 0;
  let totalSize = 0;

  for (const order of orders) {
    // For BUY orders: higher fill price = worse (positive slippage)
    // For SELL orders: lower fill price = worse (positive slippage)
    const slippage =
      order.side === 'BUY'
        ? (order.avg_fill_price - order.order_price) / order.order_price
        : (order.order_price - order.avg_fill_price) / order.order_price;

    totalSlippage += slippage * order.total_fill_size;
    totalSize += order.total_fill_size;
  }

  return totalSize > 0 ? totalSlippage / totalSize : 0;
}

/**
 * Record daily return for Sharpe ratio calculation
 */
export function recordDailyReturn(date: string, returnPct: number): void {
  // Check if we already have an entry for this date
  const existingIndex = dailyReturnsBuffer.findIndex((d) => d.date === date);
  if (existingIndex >= 0) {
    dailyReturnsBuffer[existingIndex].return = returnPct;
  } else {
    dailyReturnsBuffer.push({ date, return: returnPct });
  }

  // Keep only the last N days
  while (dailyReturnsBuffer.length > SHARPE_WINDOW_DAYS) {
    dailyReturnsBuffer.shift();
  }
}

/**
 * Calculate 7-day rolling Sharpe ratio
 * Sharpe = (mean return - risk-free rate) / std deviation
 * Using 0% risk-free rate for simplicity
 */
export function calculateSharpeRatio7d(): number {
  if (dailyReturnsBuffer.length < 2) {
    return 0; // Need at least 2 days of data
  }

  const returns = dailyReturnsBuffer.map((d) => d.return);
  const n = returns.length;

  // Calculate mean
  const mean = returns.reduce((a, b) => a + b, 0) / n;

  // Calculate standard deviation
  const squaredDiffs = returns.map((r) => Math.pow(r - mean, 2));
  const variance = squaredDiffs.reduce((a, b) => a + b, 0) / (n - 1);
  const stdDev = Math.sqrt(variance);

  if (stdDev === 0) {
    return mean > 0 ? Infinity : mean < 0 ? -Infinity : 0;
  }

  // Annualize: multiply by sqrt(365) for daily returns
  const annualizationFactor = Math.sqrt(365);
  return (mean / stdDev) * annualizationFactor;
}

/**
 * Calculate depth ratio for all positions
 * Depth ratio = available depth / position size
 * Returns the minimum ratio across all positions (worst case)
 */
export function calculateDepthRatio(paper: boolean = false): number {
  const positionManager = getPositionManager(paper);
  const bookManager = getOrderBookManager();

  const positions = positionManager.getAllPositions();

  if (positions.length === 0) {
    return Infinity; // No positions = infinite depth ratio
  }

  let minRatio = Infinity;

  // Get all tracked assets to check depth
  const trackedAssets = bookManager.getTrackedAssets();

  for (const position of positions) {
    // Check depth across all tracked assets
    for (const assetId of trackedAssets) {
      const depth = bookManager.getCumulativeDepth(assetId, position.avgEntryPrice, 'ask');
      if (depth > 0 && position.size > 0) {
        const ratio = depth / position.size;
        minRatio = Math.min(minRatio, ratio);
      }
    }
  }

  return minRatio === Infinity ? 10 : minRatio; // Default to 10 if no data
}

/**
 * Calculate all KRIs and return a snapshot
 */
export function calculateKRISnapshot(paper?: boolean): KRISnapshot {
  const config = getConfig();
  const isPaper = paper ?? isPaperMode(config);

  const snapshot: KRISnapshot = {
    timestamp: Date.now(),
    fillRate: calculateFillRate(isPaper),
    partialFillRate: calculatePartialFillRate(isPaper),
    spreadAvailability: calculateSpreadAvailability(),
    avgSlippage: calculateAvgSlippage(isPaper),
    sharpeRatio7d: calculateSharpeRatio7d(),
    depthRatio: calculateDepthRatio(isPaper),
  };

  logger.debug({ snapshot }, 'KRI snapshot calculated');

  return snapshot;
}

/**
 * Check KRI thresholds and return any breaches
 */
export function checkKRIThresholds(
  snapshot: KRISnapshot,
  thresholds: KRIThresholds = DEFAULT_KRI_THRESHOLDS
): Array<{ metric: string; value: number; threshold: number; breach: 'above' | 'below' }> {
  const breaches: Array<{
    metric: string;
    value: number;
    threshold: number;
    breach: 'above' | 'below';
  }> = [];

  if (snapshot.fillRate < thresholds.minFillRate) {
    breaches.push({
      metric: 'fillRate',
      value: snapshot.fillRate,
      threshold: thresholds.minFillRate,
      breach: 'below',
    });
  }

  if (snapshot.partialFillRate > thresholds.maxPartialFillRate) {
    breaches.push({
      metric: 'partialFillRate',
      value: snapshot.partialFillRate,
      threshold: thresholds.maxPartialFillRate,
      breach: 'above',
    });
  }

  if (snapshot.spreadAvailability < thresholds.minSpreadAvailability) {
    breaches.push({
      metric: 'spreadAvailability',
      value: snapshot.spreadAvailability,
      threshold: thresholds.minSpreadAvailability,
      breach: 'below',
    });
  }

  if (snapshot.avgSlippage > thresholds.maxAvgSlippage) {
    breaches.push({
      metric: 'avgSlippage',
      value: snapshot.avgSlippage,
      threshold: thresholds.maxAvgSlippage,
      breach: 'above',
    });
  }

  if (snapshot.sharpeRatio7d < thresholds.minSharpeRatio) {
    breaches.push({
      metric: 'sharpeRatio7d',
      value: snapshot.sharpeRatio7d,
      threshold: thresholds.minSharpeRatio,
      breach: 'below',
    });
  }

  if (snapshot.depthRatio < thresholds.minDepthRatio) {
    breaches.push({
      metric: 'depthRatio',
      value: snapshot.depthRatio,
      threshold: thresholds.minDepthRatio,
      breach: 'below',
    });
  }

  if (breaches.length > 0) {
    logger.warn({ breaches }, 'KRI threshold breaches detected');
  }

  return breaches;
}

/**
 * Format KRI snapshot for display
 */
export function formatKRISnapshot(snapshot: KRISnapshot): string {
  const lines = [
    '=== Key Risk Indicators ===',
    '',
    `Fill Rate:           ${(snapshot.fillRate * 100).toFixed(1)}%`,
    `Partial Fill Rate:   ${(snapshot.partialFillRate * 100).toFixed(1)}%`,
    `Spread Availability: ${(snapshot.spreadAvailability * 100).toFixed(1)}%`,
    `Avg Slippage:        ${(snapshot.avgSlippage * 100).toFixed(3)}%`,
    `Sharpe Ratio (7d):   ${snapshot.sharpeRatio7d.toFixed(2)}`,
    `Depth Ratio:         ${snapshot.depthRatio.toFixed(2)}x`,
    '',
    `Last Updated: ${new Date(snapshot.timestamp).toISOString()}`,
  ];

  return lines.join('\n');
}

/**
 * Clear KRI buffers (for testing)
 */
export function clearKRIBuffers(): void {
  spreadAvailabilityBuffer.length = 0;
  dailyReturnsBuffer.length = 0;
}
