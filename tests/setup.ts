/**
 * Test Setup File
 *
 * This file runs before all tests and sets up the test environment.
 */

import { beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';

// Set test environment variables BEFORE importing any modules
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'fatal'; // Suppress most logs during tests

// Mock environment variables for tests that need credentials
// These are fake values and should never be used in production
process.env.POLY_ADDRESS = '0x1234567890123456789012345678901234567890';
process.env.POLY_API_KEY = 'test-api-key';
process.env.POLY_SECRET = 'test-secret-key-for-testing-only';
process.env.POLY_PASSPHRASE = 'test-passphrase';
process.env.DATABASE_PATH = ':memory:'; // Use in-memory database for tests
process.env.MODE = 'paper'; // Default to paper mode

// Initialize the logger for tests
import { initLogger } from '../src/logger.js';
initLogger();

// Global test utilities
beforeAll(() => {
  // Suppress console output during tests
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterAll(() => {
  vi.restoreAllMocks();
});

// Reset mocks between tests
afterEach(() => {
  vi.clearAllMocks();
});

// Export test utilities
export function createMockOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'test-order-id',
    market_id: 'test-market-id',
    polymarket_order_id: null,
    side: 'BUY' as const,
    outcome: 'YES' as const,
    price: 0.5,
    size: 10,
    filled_size: 0,
    order_type: 'FAK' as const,
    status: 'pending' as const,
    strategy: null,
    hash: null,
    paper: 1,
    created_at: Date.now(),
    updated_at: Date.now(),
    ...overrides,
  };
}

export function createMockMarketInfo(overrides: Record<string, unknown> = {}) {
  return {
    condition_id: 'test-condition-id',
    token_id: '12345678901234567890',
    min_order_size: '5',
    tick_size: '0.01',
    neg_risk: false,
    fee_rate_bps: 0,
    ...overrides,
  };
}

export function createMockBookSnapshot(assetId: string, overrides: Record<string, unknown> = {}) {
  return {
    asset_id: assetId,
    market: 'test-market-id',
    hash: 'test-hash',
    timestamp: new Date().toISOString(),
    bids: [
      { price: '0.45', size: '100' },
      { price: '0.44', size: '200' },
      { price: '0.43', size: '150' },
    ],
    asks: [
      { price: '0.50', size: '100' },
      { price: '0.51', size: '200' },
      { price: '0.52', size: '150' },
    ],
    ...overrides,
  };
}
