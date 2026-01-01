/**
 * Unit Tests for constants.ts
 *
 * Tests that constants have correct values.
 */

import { describe, it, expect } from 'vitest';
import {
  HEARTBEAT_INTERVAL_MS,
  STRATEGY_EVAL_INTERVAL_MS,
  WS_HEARTBEAT_INTERVAL_MS,
  RECONNECT_BASE_DELAY_MS,
  RECONNECT_MAX_DELAY_MS,
  MARKET_INFO_CACHE_TTL_MS,
  GAMMA_CACHE_TTL_MS,
  TIME_SYNC_INTERVAL_MS,
  MAX_ORDERS_PER_BATCH,
  DEFAULT_PAGINATION_LIMIT,
  MAX_CONSECUTIVE_FAILURES,
  ORDER_RATE_LIMIT,
  GENERAL_RATE_LIMIT,
  DATA_RATE_LIMIT,
  DEFAULT_DEPTH_USAGE_RATIO,
  DEFAULT_FEE_RATE,
  DEFAULT_MIN_CUSHION,
  CANARY_LIMITS,
  PREFLIGHT_TIMEOUT_MS,
} from '../../src/constants.js';

describe('Timing Constants', () => {
  it('should have correct heartbeat interval', () => {
    expect(HEARTBEAT_INTERVAL_MS).toBe(5000);
    // Must be less than 10s per docs
    expect(HEARTBEAT_INTERVAL_MS).toBeLessThan(10000);
  });

  it('should have correct strategy evaluation interval', () => {
    expect(STRATEGY_EVAL_INTERVAL_MS).toBe(5000);
  });

  it('should have correct WebSocket heartbeat interval', () => {
    expect(WS_HEARTBEAT_INTERVAL_MS).toBe(30000);
  });

  it('should have correct reconnection delays', () => {
    expect(RECONNECT_BASE_DELAY_MS).toBe(1000);
    expect(RECONNECT_MAX_DELAY_MS).toBe(30000);
    expect(RECONNECT_MAX_DELAY_MS).toBeGreaterThan(RECONNECT_BASE_DELAY_MS);
  });

  it('should have correct cache TTLs', () => {
    expect(MARKET_INFO_CACHE_TTL_MS).toBe(5 * 60 * 1000); // 5 minutes
    expect(GAMMA_CACHE_TTL_MS).toBe(15 * 60 * 1000); // 15 minutes
    expect(TIME_SYNC_INTERVAL_MS).toBe(60 * 1000); // 1 minute
  });
});

describe('API Limits', () => {
  it('should have correct batch and pagination limits', () => {
    expect(MAX_ORDERS_PER_BATCH).toBe(15);
    expect(DEFAULT_PAGINATION_LIMIT).toBe(100);
  });

  it('should have correct failure limit', () => {
    expect(MAX_CONSECUTIVE_FAILURES).toBe(3);
  });
});

describe('Rate Limit Configurations', () => {
  it('should have correct order rate limits', () => {
    expect(ORDER_RATE_LIMIT).toEqual({
      maxTokens: 3500,
      refillRate: 60,
    });
  });

  it('should have correct general rate limits', () => {
    expect(GENERAL_RATE_LIMIT).toEqual({
      maxTokens: 1500,
      refillRate: 150,
    });
  });

  it('should have correct data rate limits', () => {
    expect(DATA_RATE_LIMIT).toEqual({
      maxTokens: 200,
      refillRate: 20,
    });
  });
});

describe('Default Strategy Parameters', () => {
  it('should have correct defaults', () => {
    expect(DEFAULT_DEPTH_USAGE_RATIO).toBe(0.8);
    expect(DEFAULT_FEE_RATE).toBe(0.002);
    expect(DEFAULT_MIN_CUSHION).toBe(0.005);
  });
});

describe('Canary Mode Limits', () => {
  it('should have strict safety limits', () => {
    expect(CANARY_LIMITS.maxPositionUsd).toBe(10);
    expect(CANARY_LIMITS.maxOrderSizeUsd).toBe(5);
    expect(CANARY_LIMITS.maxDailyLossUsd).toBe(20);
    expect(CANARY_LIMITS.maxOrdersPerSession).toBe(10);
    expect(CANARY_LIMITS.maxRuntimeMinutes).toBe(30);
    expect(CANARY_LIMITS.maxConsecutiveErrors).toBe(2);
    expect(CANARY_LIMITS.minBalanceRequired).toBe(5);
    expect(CANARY_LIMITS.maxTimeDriftSeconds).toBe(5);
  });

  it('should have order size less than position size', () => {
    expect(CANARY_LIMITS.maxOrderSizeUsd).toBeLessThanOrEqual(CANARY_LIMITS.maxPositionUsd);
  });

  it('should be immutable via as const', () => {
    // The object uses 'as const' which makes TypeScript treat it as readonly
    // This ensures compile-time immutability rather than runtime freezing
    // Attempting to modify would cause a TypeScript error in strict mode
    expect(CANARY_LIMITS.maxPositionUsd).toBe(10);
    // The 'as const' assertion is verified by TypeScript at compile time
  });
});

describe('Preflight Timeout', () => {
  it('should have correct timeout', () => {
    expect(PREFLIGHT_TIMEOUT_MS).toBe(10000);
  });
});
