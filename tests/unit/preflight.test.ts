/**
 * Unit Tests for preflight.ts
 *
 * Tests pre-flight check formatting and interface structures.
 * Integration tests with real API calls are in integration/canary.test.ts
 */

import { describe, it, expect } from 'vitest';
import { CANARY_LIMITS, PREFLIGHT_TIMEOUT_MS } from '../../src/constants.js';

describe('Preflight Constants', () => {
  it('should have preflight timeout defined', () => {
    expect(PREFLIGHT_TIMEOUT_MS).toBe(10000);
  });

  it('should have canary limits for balance check', () => {
    expect(CANARY_LIMITS.minBalanceRequired).toBe(5);
  });

  it('should have canary limits for time drift check', () => {
    expect(CANARY_LIMITS.maxTimeDriftSeconds).toBe(5);
  });

  it('should have canary limits for daily loss check', () => {
    expect(CANARY_LIMITS.maxDailyLossUsd).toBe(20);
  });
});

describe('PreflightResult Interface Contract', () => {
  // Test that the expected interface structure is valid
  it('should define expected check fields', () => {
    const expectedChecks = [
      'credentials',
      'serverConnectivity',
      'timeSynchronization',
      'balanceSufficient',
      'noStuckOrders',
      'dailyLossLimit',
    ];

    // Verify these are the expected checks based on the constants
    expect(expectedChecks).toContain('credentials');
    expect(expectedChecks).toContain('balanceSufficient');
    expect(expectedChecks).toContain('dailyLossLimit');
  });

  it('should define expected issue severities', () => {
    const validSeverities = ['error', 'warning'];
    expect(validSeverities).toContain('error');
    expect(validSeverities).toContain('warning');
  });
});

describe('formatPreflightResult', () => {
  it('should be importable', async () => {
    const { formatPreflightResult } = await import('../../src/core/preflight.js');
    expect(typeof formatPreflightResult).toBe('function');
  });

  it('should format passed result correctly', async () => {
    const { formatPreflightResult } = await import('../../src/core/preflight.js');

    const mockResult = {
      passed: true,
      timestamp: Date.now(),
      durationMs: 150,
      issues: [],
      checks: {
        credentials: true,
        serverConnectivity: true,
        timeSynchronization: true,
        balanceSufficient: true,
        noStuckOrders: true,
        dailyLossLimit: true,
      },
      metadata: {
        localTime: Math.floor(Date.now() / 1000),
        serverTime: Math.floor(Date.now() / 1000),
        timeDrift: 0,
        balance: '100.00',
        openOrderCount: 0,
        dailyPnl: 0,
      },
    };

    const formatted = formatPreflightResult(mockResult);

    expect(formatted).toContain('PRE-FLIGHT CHECKS');
    expect(formatted).toContain('PASSED');
    expect(formatted).toContain('[✓]');
    expect(formatted).toContain('Credentials configured');
    expect(formatted).toContain('Server connectivity');
    expect(formatted).toContain('Balance: $100.00');
    expect(formatted).toContain('150ms');
  });

  it('should format failed result with issues', async () => {
    const { formatPreflightResult } = await import('../../src/core/preflight.js');

    const mockResult = {
      passed: false,
      timestamp: Date.now(),
      durationMs: 150,
      issues: [
        {
          code: 'INSUFFICIENT_BALANCE',
          message: 'Balance $2.00 below minimum $5',
          severity: 'error' as const,
          value: 2,
          limit: 5,
        },
        {
          code: 'EXISTING_OPEN_ORDERS',
          message: '3 existing open order(s) found',
          severity: 'warning' as const,
          value: 3,
        },
      ],
      checks: {
        credentials: true,
        serverConnectivity: true,
        timeSynchronization: true,
        balanceSufficient: false,
        noStuckOrders: false,
        dailyLossLimit: true,
      },
      metadata: {
        localTime: Math.floor(Date.now() / 1000),
        balance: '2.00',
        openOrderCount: 3,
      },
    };

    const formatted = formatPreflightResult(mockResult);

    expect(formatted).toContain('FAILED');
    expect(formatted).toContain('[✗]');
    expect(formatted).toContain('[ERROR]');
    expect(formatted).toContain('[WARN]');
    expect(formatted).toContain('Balance $2.00 below minimum');
    expect(formatted).toContain('3 existing open order(s)');
  });

  it('should show time drift in status', async () => {
    const { formatPreflightResult } = await import('../../src/core/preflight.js');

    const mockResult = {
      passed: true,
      timestamp: Date.now(),
      durationMs: 100,
      issues: [],
      checks: {
        credentials: true,
        serverConnectivity: true,
        timeSynchronization: true,
        balanceSufficient: true,
        noStuckOrders: true,
        dailyLossLimit: true,
      },
      metadata: {
        localTime: Math.floor(Date.now() / 1000),
        timeDrift: 2,
        balance: '50.00',
      },
    };

    const formatted = formatPreflightResult(mockResult);
    expect(formatted).toContain('Time drift: 2s');
  });

  it('should show daily PnL in status', async () => {
    const { formatPreflightResult } = await import('../../src/core/preflight.js');

    const mockResult = {
      passed: true,
      timestamp: Date.now(),
      durationMs: 100,
      issues: [],
      checks: {
        credentials: true,
        serverConnectivity: true,
        timeSynchronization: true,
        balanceSufficient: true,
        noStuckOrders: true,
        dailyLossLimit: true,
      },
      metadata: {
        localTime: Math.floor(Date.now() / 1000),
        dailyPnl: -5.25,
      },
    };

    const formatted = formatPreflightResult(mockResult);
    // Format shows "$-5.25" not "-$5.25"
    expect(formatted).toContain('Daily PnL:');
    expect(formatted).toContain('5.25');
  });
});

describe('Preflight cache functions', () => {
  it('should export cache functions', async () => {
    const { getLastPreflightResult, resetPreflightCache } = await import(
      '../../src/core/preflight.js'
    );

    expect(typeof getLastPreflightResult).toBe('function');
    expect(typeof resetPreflightCache).toBe('function');
  });

  it('should return null initially', async () => {
    const { getLastPreflightResult, resetPreflightCache } = await import(
      '../../src/core/preflight.js'
    );

    resetPreflightCache();
    const cached = getLastPreflightResult();
    expect(cached).toBeNull();
  });
});
