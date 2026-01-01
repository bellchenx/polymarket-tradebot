/**
 * Risk Management Types
 *
 * Key Risk Indicators (KRI) and Circuit Breaker definitions
 */

// =============================================================================
// Key Risk Indicators (KRI)
// =============================================================================

export interface KRISnapshot {
  timestamp: number;

  // Fill metrics (rolling 24h window)
  fillRate: number; // Filled orders / Total orders (target: >90%)
  partialFillRate: number; // Partial fills / Total fills (target: <15%)

  // Spread metrics
  spreadAvailability: number; // % time cushion > threshold (0-1)

  // Execution quality
  avgSlippage: number; // Average (executed - quoted) price difference

  // Performance metrics
  sharpeRatio7d: number; // 7-day rolling Sharpe ratio

  // Depth metrics
  depthRatio: number; // Min(available depth / position size) across positions
}

export interface KRIThresholds {
  minFillRate: number; // Alert below this (default: 0.9)
  maxPartialFillRate: number; // Alert above this (default: 0.15)
  minSpreadAvailability: number; // Alert below this (default: 0.5)
  maxAvgSlippage: number; // Alert above this (default: 0.005 = 0.5%)
  minSharpeRatio: number; // Alert below this (default: 0)
  minDepthRatio: number; // Alert below this (default: 2.0)
}

export const DEFAULT_KRI_THRESHOLDS: KRIThresholds = {
  minFillRate: 0.9,
  maxPartialFillRate: 0.15,
  minSpreadAvailability: 0.5,
  maxAvgSlippage: 0.005,
  minSharpeRatio: 0,
  minDepthRatio: 2.0,
};

// =============================================================================
// Circuit Breakers
// =============================================================================

export type CircuitBreakerType =
  | 'daily_loss'
  | 'consecutive_losses'
  | 'order_rate'
  | 'position_limit';

export type CircuitBreakerState = 'active' | 'tripped' | 'cooldown';

export interface CircuitBreaker {
  type: CircuitBreakerType;
  state: CircuitBreakerState;
  limit: number;
  current: number;
  trippedAt?: number;
  cooldownUntil?: number;
  reason?: string;
}

export interface CircuitBreakerConfig {
  maxDailyLoss: number; // Max realized + unrealized loss per day (default: $200)
  maxConsecutiveLosses: number; // Max losing trades in a row (default: 5)
  cooldownMinutes: number; // Time to wait after tripping before resetting (default: 30)
}

export const DEFAULT_CIRCUIT_BREAKER_CONFIG: CircuitBreakerConfig = {
  maxDailyLoss: 200,
  maxConsecutiveLosses: 5,
  cooldownMinutes: 30,
};

// =============================================================================
// Daily PnL Tracking
// =============================================================================

export interface DailyPnL {
  date: string; // YYYY-MM-DD
  realizedPnl: number;
  unrealizedPnl: number;
  tradesCount: number;
  winCount: number;
  lossCount: number;
  consecutiveLosses: number;
}

// =============================================================================
// Trade Result (for tracking wins/losses)
// =============================================================================

export interface TradeResult {
  orderId: string;
  marketId: string;
  outcome: 'YES' | 'NO';
  pnl: number;
  timestamp: number;
}

// =============================================================================
// Risk Events
// =============================================================================

export type RiskEventType =
  | 'circuit_breaker_tripped'
  | 'circuit_breaker_reset'
  | 'kri_threshold_breach'
  | 'daily_loss_updated'
  | 'consecutive_loss_updated';

export interface RiskEvent {
  type: RiskEventType;
  timestamp: number;
  data: Record<string, unknown>;
}

// =============================================================================
// Risk Manager Interface
// =============================================================================

export interface RiskCheck {
  allowed: boolean;
  reason?: string;
  circuitBreaker?: CircuitBreakerType;
}
