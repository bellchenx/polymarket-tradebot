/**
 * Risk Module
 *
 * Exports for Key Risk Indicators (KRI) and Circuit Breakers.
 */

// Types
export * from './types.js';

// KRI calculations
export {
  calculateFillRate,
  calculatePartialFillRate,
  calculateSpreadAvailability,
  recordSpreadAvailability,
  calculateAvgSlippage,
  calculateSharpeRatio7d,
  recordDailyReturn,
  calculateDepthRatio,
  calculateKRISnapshot,
  checkKRIThresholds,
  formatKRISnapshot,
  clearKRIBuffers,
} from './kri.js';

// Circuit breakers
export {
  CircuitBreakerManager,
  getCircuitBreakerManager,
  resetCircuitBreakerManagers,
} from './circuit-breakers.js';
