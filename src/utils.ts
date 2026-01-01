/**
 * Shared utilities for the Polymarket Trade Bot
 */

import type { TickSize } from './clients/types.js';
import { ValidationError } from './errors.js';

// =============================================================================
// Singleton Factory
// =============================================================================

/**
 * Create a singleton pattern with lazy initialization and reset capability
 */
export function createSingleton<T>(
  factory: () => T,
  cleanup?: (instance: T) => void
): {
  get: () => T;
  reset: () => void;
  isInitialized: () => boolean;
} {
  let instance: T | null = null;

  return {
    get: () => {
      if (!instance) {
        instance = factory();
      }
      return instance;
    },
    reset: () => {
      if (instance && cleanup) {
        cleanup(instance);
      }
      instance = null;
    },
    isInitialized: () => instance !== null,
  };
}

// =============================================================================
// Price Rounding Utilities (Consolidated)
// =============================================================================

/**
 * Rounding configuration per tick size (matches official py-clob-client)
 * Specifies decimal places for price, size, and amount fields
 */
interface RoundingConfig {
  price: number;
  size: number;
  amount: number;
}

export const ROUNDING_CONFIG: Record<TickSize, RoundingConfig> = {
  '0.1': { price: 1, size: 2, amount: 3 },
  '0.01': { price: 2, size: 2, amount: 4 },
  '0.001': { price: 3, size: 2, amount: 5 },
  '0.0001': { price: 4, size: 2, amount: 6 },
};

/**
 * Minimum order size by tick size (per Polymarket docs)
 * tick_size 0.1 = $10 min, 0.01 = $5 min, 0.001 = $1 min, 0.0001 = $0.50 min
 */
export const MIN_ORDER_SIZE_BY_TICK: Record<TickSize, string> = {
  '0.1': '10',
  '0.01': '5',
  '0.001': '1',
  '0.0001': '0.5',
};

/**
 * Get minimum order size for a tick size
 */
export function getMinOrderSize(tickSize: TickSize): string {
  return MIN_ORDER_SIZE_BY_TICK[tickSize] ?? '5';
}

/**
 * Get decimal places for a tick size
 */
export function getDecimalsForTickSize(tickSize: TickSize): number {
  return ROUNDING_CONFIG[tickSize].price;
}

/**
 * Round down to specified decimal places (floor)
 * Used for size calculations to ensure we don't over-commit
 *
 * @throws {ValidationError} if value is NaN or Infinity
 */
export function roundDown(value: number, decimals: number): number {
  if (!Number.isFinite(value)) {
    throw new ValidationError(`Invalid value for rounding: ${value}`, ['value must be a finite number']);
  }
  const multiplier = Math.pow(10, decimals);
  return Math.floor(value * multiplier) / multiplier;
}

/**
 * Round up to specified decimal places (ceil)
 * Used for amount calculations to ensure sufficient collateral
 *
 * @throws {ValidationError} if value is NaN or Infinity
 */
export function roundUp(value: number, decimals: number): number {
  if (!Number.isFinite(value)) {
    throw new ValidationError(`Invalid value for rounding: ${value}`, ['value must be a finite number']);
  }
  const multiplier = Math.pow(10, decimals);
  return Math.ceil(value * multiplier) / multiplier;
}

// Epsilon for floating point price comparisons (handles IEEE 754 precision limits)
export const PRICE_EPSILON = 0.00001;

/**
 * Round to specified decimal places (standard rounding)
 * Used for internal calculations
 *
 * @throws {ValidationError} if value is NaN or Infinity
 */
export function roundToDecimals(value: number, decimals: number): number {
  if (!Number.isFinite(value)) {
    throw new ValidationError(`Invalid value for rounding: ${value}`, ['value must be a finite number']);
  }
  const multiplier = Math.pow(10, decimals);
  return Math.round(value * multiplier) / multiplier;
}

/**
 * Round price to tick size
 * This is the primary rounding function for order prices
 */
export function roundToTickSize(price: number, tickSize: TickSize): number {
  const decimals = getDecimalsForTickSize(tickSize);
  return roundToDecimals(price, decimals);
}

/**
 * Format price according to tick size
 */
export function formatPrice(price: number, tickSize: TickSize): string {
  const decimals = getDecimalsForTickSize(tickSize);
  return price.toFixed(decimals);
}

/**
 * Validate price conforms to tick size
 */
export function validateTickSize(price: number, tickSize: TickSize): boolean {
  const rounded = roundToTickSize(price, tickSize);
  return Math.abs(price - rounded) < PRICE_EPSILON;
}

// =============================================================================
// Financial Calculation Utilities
// =============================================================================

// USDC and conditional tokens have 6 decimals on Polymarket
export const TOKEN_DECIMALS = 6;
export const TOKEN_SCALE = 10 ** TOKEN_DECIMALS;

/**
 * Convert a human-readable amount to token units (6 decimals)
 * Uses integer math to avoid floating point issues
 *
 * @throws ValidationError if amount is NaN, negative, or exceeds safe integer range
 */
export function toTokenUnits(amount: number): bigint {
  if (isNaN(amount)) {
    throw new ValidationError('Amount must be a valid number', ['amount is NaN']);
  }
  if (amount < 0) {
    throw new ValidationError('Amount must be non-negative', ['amount is negative']);
  }
  // Check for overflow (max safe value before scaling)
  const MAX_AMOUNT = Number.MAX_SAFE_INTEGER / TOKEN_SCALE;
  if (amount > MAX_AMOUNT) {
    throw new ValidationError(
      `Amount ${amount} exceeds maximum safe value ${MAX_AMOUNT}`,
      ['amount exceeds safe integer range after scaling']
    );
  }
  // Multiply first, then convert to avoid precision loss
  const scaled = Math.round(amount * TOKEN_SCALE);
  return BigInt(scaled);
}

/**
 * Convert token units to human-readable amount
 */
export function fromTokenUnits(units: bigint): number {
  return Number(units) / TOKEN_SCALE;
}

/**
 * Calculate maker and taker amounts from price and size
 * Uses directional rounding per official py-clob-client implementation
 */
export function calculateOrderAmounts(
  price: number,
  size: number,
  side: 'BUY' | 'SELL',
  tickSize: TickSize
): { makerAmount: string; takerAmount: string } {
  const config = ROUNDING_CONFIG[tickSize];
  const roundedPrice = roundToDecimals(price, config.price);

  if (side === 'BUY') {
    // BUY: maker pays USDC (price * size), receives tokens (size)
    const rawTakerAmt = roundDown(size, config.size);
    const rawMakerAmt = roundUp(rawTakerAmt * roundedPrice, config.amount);

    const makerAmount = Math.round(rawMakerAmt * TOKEN_SCALE);
    const takerAmount = Math.round(rawTakerAmt * TOKEN_SCALE);

    return {
      makerAmount: makerAmount.toString(),
      takerAmount: takerAmount.toString(),
    };
  } else {
    // SELL: maker pays tokens (size), receives USDC (price * size)
    const rawMakerAmt = roundDown(size, config.size);
    const rawTakerAmt = roundDown(rawMakerAmt * roundedPrice, config.amount);

    const makerAmount = Math.round(rawMakerAmt * TOKEN_SCALE);
    const takerAmount = Math.round(rawTakerAmt * TOKEN_SCALE);

    return {
      makerAmount: makerAmount.toString(),
      takerAmount: takerAmount.toString(),
    };
  }
}

// =============================================================================
// Retry Utilities
// =============================================================================

export interface RetryConfig {
  maxRetries: number;
  baseDelay: number;
  maxDelay: number;
}

export const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  baseDelay: 1000,
  maxDelay: 10000,
};

/**
 * Calculate delay for exponential backoff
 */
export function calculateBackoffDelay(attempt: number, config: RetryConfig = DEFAULT_RETRY_CONFIG): number {
  return Math.min(config.baseDelay * Math.pow(2, attempt), config.maxDelay);
}

/**
 * Execute a function with retry logic
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  config: RetryConfig = DEFAULT_RETRY_CONFIG,
  shouldRetry?: (error: unknown) => boolean
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      // Check if we should retry
      if (shouldRetry && !shouldRetry(error)) {
        throw lastError;
      }

      if (attempt < config.maxRetries) {
        const delay = calculateBackoffDelay(attempt, config);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }

  throw lastError ?? new Error('Unknown error');
}

// =============================================================================
// Date Utilities
// =============================================================================

/**
 * Get today's date string in YYYY-MM-DD format
 */
export function getTodayDateString(): string {
  return new Date().toISOString().split('T')[0];
}

/**
 * Get Unix timestamp in seconds
 */
export function getUnixTimestamp(): number {
  return Math.floor(Date.now() / 1000);
}

// =============================================================================
// Validation Utilities
// =============================================================================

/**
 * Check if a string is a valid Ethereum address
 */
export function isValidAddress(address: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(address);
}

/**
 * Check if a string is a valid token ID (large decimal number)
 */
export function isValidTokenId(tokenId: string): boolean {
  return /^\d+$/.test(tokenId) && tokenId.length > 0;
}

// =============================================================================
// Object Utilities
// =============================================================================

/**
 * Deep clone an object
 */
export function deepClone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * Omit keys from an object
 */
export function omit<T extends Record<string, unknown>, K extends keyof T>(
  obj: T,
  keys: K[]
): Omit<T, K> {
  const result = { ...obj };
  for (const key of keys) {
    delete result[key];
  }
  return result;
}
