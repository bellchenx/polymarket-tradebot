/**
 * Centralized constants for the Polymarket Trade Bot
 *
 * This file consolidates magic numbers and configuration values
 * to improve maintainability and consistency across the codebase.
 */

// =============================================================================
// Timing Constants (in milliseconds)
// =============================================================================

/** Heartbeat interval for keeping CLOB orders alive (must be < 10s per docs) */
export const HEARTBEAT_INTERVAL_MS = 5000;

/** Strategy evaluation interval */
export const STRATEGY_EVAL_INTERVAL_MS = 5000;

/** WebSocket ping/pong heartbeat interval */
export const WS_HEARTBEAT_INTERVAL_MS = 30000;

/** Base delay for reconnection attempts */
export const RECONNECT_BASE_DELAY_MS = 1000;

/** Maximum delay for reconnection attempts */
export const RECONNECT_MAX_DELAY_MS = 30000;

/** Cache TTL for market info (5 minutes) */
export const MARKET_INFO_CACHE_TTL_MS = 5 * 60 * 1000;

/** Cache TTL for Gamma API markets (15 minutes) */
export const GAMMA_CACHE_TTL_MS = 15 * 60 * 1000;

/** Server time sync interval */
export const TIME_SYNC_INTERVAL_MS = 60 * 1000;

// =============================================================================
// API Limits
// =============================================================================

/** Maximum orders per batch request */
export const MAX_ORDERS_PER_BATCH = 15;

/** Default pagination limit */
export const DEFAULT_PAGINATION_LIMIT = 100;

/** Maximum consecutive failures before stopping */
export const MAX_CONSECUTIVE_FAILURES = 3;

// =============================================================================
// Rate Limit Configurations
// =============================================================================

/** Order endpoint rate limit (per Polymarket docs) */
export const ORDER_RATE_LIMIT = {
  maxTokens: 3500, // 3500 req/10s burst
  refillRate: 60, // 36000 req/10min = 60/sec sustained
} as const;

/** General endpoint rate limit (book, price queries) */
export const GENERAL_RATE_LIMIT = {
  maxTokens: 1500, // 1500 req/10s
  refillRate: 150, // 15000 req/10min = 150/sec
} as const;

/** Data endpoint rate limit (trades) */
export const DATA_RATE_LIMIT = {
  maxTokens: 200, // 200 req/10s
  refillRate: 20, // 20/sec
} as const;

// =============================================================================
// Default Strategy Parameters
// =============================================================================

/** Default depth usage ratio for order sizing */
export const DEFAULT_DEPTH_USAGE_RATIO = 0.8;

/** Default fee rate (0.2%) */
export const DEFAULT_FEE_RATE = 0.002;

/** Minimum cushion for arbitrage opportunities (0.5%) */
export const DEFAULT_MIN_CUSHION = 0.005;

// =============================================================================
// Canary Mode Limits (Safety limits for live testing)
// =============================================================================

/**
 * Canary mode enforces strict limits to minimize risk during live testing.
 * These limits CANNOT be overridden by environment variables.
 */
export const CANARY_LIMITS = {
  /** Maximum position size in USD */
  maxPositionUsd: 10,
  /** Maximum single order size in USD */
  maxOrderSizeUsd: 5,
  /** Maximum daily loss before auto-halt in USD */
  maxDailyLossUsd: 20,
  /** Maximum number of orders per session */
  maxOrdersPerSession: 10,
  /** Maximum runtime in minutes before auto-stop */
  maxRuntimeMinutes: 30,
  /** Maximum consecutive errors before halt */
  maxConsecutiveErrors: 2,
  /** Minimum balance required to start (USD) */
  minBalanceRequired: 5,
  /** Maximum time drift allowed with server (seconds) */
  maxTimeDriftSeconds: 5,
} as const;

/** Pre-flight check timeout in milliseconds */
export const PREFLIGHT_TIMEOUT_MS = 10000;
