/**
 * Unit Tests for utils.ts
 *
 * Tests pure utility functions for correctness.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  createSingleton,
  roundDown,
  roundUp,
  roundToDecimals,
  roundToTickSize,
  formatPrice,
  validateTickSize,
  getMinOrderSize,
  getDecimalsForTickSize,
  calculateOrderAmounts,
  toTokenUnits,
  fromTokenUnits,
  calculateBackoffDelay,
  withRetry,
  getTodayDateString,
  getUnixTimestamp,
  isValidAddress,
  isValidTokenId,
  deepClone,
  omit,
  ROUNDING_CONFIG,
  PRICE_EPSILON,
  TOKEN_DECIMALS,
  TOKEN_SCALE,
  DEFAULT_RETRY_CONFIG,
} from '../../src/utils.js';
import { ValidationError } from '../../src/errors.js';

describe('createSingleton', () => {
  it('should create instance on first get()', () => {
    let factoryCalls = 0;
    const singleton = createSingleton(() => {
      factoryCalls++;
      return { value: 42 };
    });

    expect(singleton.isInitialized()).toBe(false);
    const instance = singleton.get();
    expect(instance.value).toBe(42);
    expect(factoryCalls).toBe(1);
    expect(singleton.isInitialized()).toBe(true);
  });

  it('should return same instance on subsequent get() calls', () => {
    const singleton = createSingleton(() => ({ id: Math.random() }));

    const first = singleton.get();
    const second = singleton.get();

    expect(first).toBe(second);
    expect(first.id).toBe(second.id);
  });

  it('should reset instance and call cleanup', () => {
    let cleanupCalled = false;
    const singleton = createSingleton(
      () => ({ value: 'test' }),
      () => {
        cleanupCalled = true;
      }
    );

    const first = singleton.get();
    expect(singleton.isInitialized()).toBe(true);

    singleton.reset();

    expect(cleanupCalled).toBe(true);
    expect(singleton.isInitialized()).toBe(false);
  });

  it('should create new instance after reset', () => {
    let counter = 0;
    const singleton = createSingleton(() => ({ id: ++counter }));

    const first = singleton.get();
    expect(first.id).toBe(1);

    singleton.reset();

    const second = singleton.get();
    expect(second.id).toBe(2);
  });
});

describe('Rounding Functions', () => {
  describe('roundDown', () => {
    it('should round down to specified decimals', () => {
      expect(roundDown(1.999, 2)).toBe(1.99);
      expect(roundDown(1.001, 2)).toBe(1.0);
      expect(roundDown(1.999, 0)).toBe(1);
      expect(roundDown(0.12345, 4)).toBe(0.1234);
    });

    it('should handle edge cases', () => {
      expect(roundDown(0, 2)).toBe(0);
      expect(roundDown(1, 2)).toBe(1);
    });

    it('should throw on invalid values', () => {
      expect(() => roundDown(NaN, 2)).toThrow(ValidationError);
      expect(() => roundDown(Infinity, 2)).toThrow(ValidationError);
      expect(() => roundDown(-Infinity, 2)).toThrow(ValidationError);
    });
  });

  describe('roundUp', () => {
    it('should round up to specified decimals', () => {
      expect(roundUp(1.001, 2)).toBe(1.01);
      expect(roundUp(1.999, 2)).toBe(2.0);
      expect(roundUp(1.001, 0)).toBe(2);
      expect(roundUp(0.12341, 4)).toBe(0.1235);
    });

    it('should handle edge cases', () => {
      expect(roundUp(0, 2)).toBe(0);
      expect(roundUp(1, 2)).toBe(1);
    });

    it('should throw on invalid values', () => {
      expect(() => roundUp(NaN, 2)).toThrow(ValidationError);
      expect(() => roundUp(Infinity, 2)).toThrow(ValidationError);
    });
  });

  describe('roundToDecimals', () => {
    it('should round to specified decimals', () => {
      expect(roundToDecimals(1.555, 2)).toBe(1.56);
      expect(roundToDecimals(1.554, 2)).toBe(1.55);
      expect(roundToDecimals(1.5, 0)).toBe(2);
    });

    it('should throw on invalid values', () => {
      expect(() => roundToDecimals(NaN, 2)).toThrow(ValidationError);
    });
  });

  describe('roundToTickSize', () => {
    it('should round to correct decimals for each tick size', () => {
      expect(roundToTickSize(0.555, '0.1')).toBe(0.6);
      expect(roundToTickSize(0.555, '0.01')).toBe(0.56);
      expect(roundToTickSize(0.5555, '0.001')).toBe(0.556);
      expect(roundToTickSize(0.55555, '0.0001')).toBe(0.5556);
    });
  });

  describe('formatPrice', () => {
    it('should format price with correct decimal places', () => {
      expect(formatPrice(0.5, '0.1')).toBe('0.5');
      expect(formatPrice(0.55, '0.01')).toBe('0.55');
      expect(formatPrice(0.555, '0.001')).toBe('0.555');
      expect(formatPrice(0.5555, '0.0001')).toBe('0.5555');
    });
  });

  describe('validateTickSize', () => {
    it('should validate prices conforming to tick size', () => {
      expect(validateTickSize(0.5, '0.1')).toBe(true);
      expect(validateTickSize(0.55, '0.01')).toBe(true);
      expect(validateTickSize(0.555, '0.001')).toBe(true);
    });

    it('should reject prices not conforming to tick size', () => {
      expect(validateTickSize(0.55, '0.1')).toBe(false);
      expect(validateTickSize(0.555, '0.01')).toBe(false);
    });
  });
});

describe('Configuration Lookups', () => {
  describe('getMinOrderSize', () => {
    it('should return correct min order sizes', () => {
      expect(getMinOrderSize('0.1')).toBe('10');
      expect(getMinOrderSize('0.01')).toBe('5');
      expect(getMinOrderSize('0.001')).toBe('1');
      expect(getMinOrderSize('0.0001')).toBe('0.5');
    });
  });

  describe('getDecimalsForTickSize', () => {
    it('should return correct decimal places', () => {
      expect(getDecimalsForTickSize('0.1')).toBe(1);
      expect(getDecimalsForTickSize('0.01')).toBe(2);
      expect(getDecimalsForTickSize('0.001')).toBe(3);
      expect(getDecimalsForTickSize('0.0001')).toBe(4);
    });
  });

  describe('ROUNDING_CONFIG', () => {
    it('should have correct structure for all tick sizes', () => {
      const tickSizes = ['0.1', '0.01', '0.001', '0.0001'] as const;

      for (const tickSize of tickSizes) {
        const config = ROUNDING_CONFIG[tickSize];
        expect(config).toHaveProperty('price');
        expect(config).toHaveProperty('size');
        expect(config).toHaveProperty('amount');
        expect(typeof config.price).toBe('number');
        expect(typeof config.size).toBe('number');
        expect(typeof config.amount).toBe('number');
      }
    });
  });
});

describe('Financial Calculations', () => {
  describe('toTokenUnits', () => {
    it('should convert amounts to token units (6 decimals)', () => {
      expect(toTokenUnits(1)).toBe(BigInt(1_000_000));
      expect(toTokenUnits(0.5)).toBe(BigInt(500_000));
      expect(toTokenUnits(100)).toBe(BigInt(100_000_000));
      expect(toTokenUnits(0.000001)).toBe(BigInt(1));
    });

    it('should handle zero', () => {
      expect(toTokenUnits(0)).toBe(BigInt(0));
    });

    it('should throw on invalid values', () => {
      expect(() => toTokenUnits(NaN)).toThrow(ValidationError);
      expect(() => toTokenUnits(-1)).toThrow(ValidationError);
    });
  });

  describe('fromTokenUnits', () => {
    it('should convert token units to amounts', () => {
      expect(fromTokenUnits(BigInt(1_000_000))).toBe(1);
      expect(fromTokenUnits(BigInt(500_000))).toBe(0.5);
      expect(fromTokenUnits(BigInt(100_000_000))).toBe(100);
    });
  });

  describe('calculateOrderAmounts', () => {
    it('should calculate BUY order amounts correctly', () => {
      const result = calculateOrderAmounts(0.5, 100, 'BUY', '0.01');

      // BUY: takerAmount = size (rounded down), makerAmount = price * size (rounded up)
      expect(result.takerAmount).toBe('100000000'); // 100 * 10^6
      expect(result.makerAmount).toBe('50000000'); // 0.5 * 100 * 10^6
    });

    it('should calculate SELL order amounts correctly', () => {
      const result = calculateOrderAmounts(0.5, 100, 'SELL', '0.01');

      // SELL: makerAmount = size (rounded down), takerAmount = price * size (rounded down)
      expect(result.makerAmount).toBe('100000000'); // 100 * 10^6
      expect(result.takerAmount).toBe('50000000'); // 0.5 * 100 * 10^6
    });

    it('should handle different tick sizes', () => {
      const result = calculateOrderAmounts(0.555, 50, 'BUY', '0.001');

      expect(result.takerAmount).toBe('50000000'); // 50 * 10^6
      // 0.555 * 50 = 27.75, rounded up for BUY
      expect(Number(result.makerAmount)).toBeGreaterThanOrEqual(27750000);
    });

    it('should use directional rounding for BUY (favor exchange)', () => {
      // For BUY: size rounds DOWN, amount rounds UP
      // Price 0.501 rounds to 0.50 with 2 decimal places (tick size 0.01)
      // Size 10.999 rounds DOWN to 10.99
      // Amount 0.50 * 10.99 = 5.495, rounds UP to 5.50 (4 decimals for 0.01 tick)
      const result = calculateOrderAmounts(0.501, 10.999, 'BUY', '0.01');

      const takerAmount = Number(result.takerAmount);
      const makerAmount = Number(result.makerAmount);

      // Size rounded down to 10.99 * 10^6
      expect(takerAmount).toBe(10990000);
      // Price 0.50 * size 10.99 = 5.495, rounded up
      expect(makerAmount).toBeGreaterThanOrEqual(5490000);
      expect(makerAmount).toBeLessThanOrEqual(5500000);
    });

    it('should use directional rounding for SELL (favor exchange)', () => {
      // For SELL: size rounds DOWN, amount rounds DOWN
      // Price 0.501 rounds to 0.50 with 2 decimal places
      // Size 10.999 rounds DOWN to 10.99
      // Amount 0.50 * 10.99 = 5.495, rounds DOWN for SELL
      const result = calculateOrderAmounts(0.501, 10.999, 'SELL', '0.01');

      const makerAmount = Number(result.makerAmount);
      const takerAmount = Number(result.takerAmount);

      // Size rounded down to 10.99 * 10^6
      expect(makerAmount).toBe(10990000);
      // Price 0.50 * size 10.99 = 5.495, rounded down
      expect(takerAmount).toBeLessThanOrEqual(5500000);
      expect(takerAmount).toBeGreaterThanOrEqual(5490000);
    });
  });
});

describe('Retry Utilities', () => {
  describe('calculateBackoffDelay', () => {
    it('should calculate exponential backoff', () => {
      const config = DEFAULT_RETRY_CONFIG;

      expect(calculateBackoffDelay(0, config)).toBe(1000); // 1s
      expect(calculateBackoffDelay(1, config)).toBe(2000); // 2s
      expect(calculateBackoffDelay(2, config)).toBe(4000); // 4s
      expect(calculateBackoffDelay(3, config)).toBe(8000); // 8s
    });

    it('should cap at maxDelay', () => {
      const config = { ...DEFAULT_RETRY_CONFIG, maxDelay: 5000 };

      expect(calculateBackoffDelay(10, config)).toBe(5000);
    });

    it('should use default config if not provided', () => {
      expect(calculateBackoffDelay(0)).toBe(1000);
    });
  });

  describe('withRetry', () => {
    it('should return immediately on success', async () => {
      let calls = 0;
      const result = await withRetry(async () => {
        calls++;
        return 'success';
      });

      expect(result).toBe('success');
      expect(calls).toBe(1);
    });

    it('should retry on failure', async () => {
      let calls = 0;
      const result = await withRetry(
        async () => {
          calls++;
          if (calls < 3) throw new Error('fail');
          return 'success';
        },
        { maxRetries: 3, baseDelay: 10, maxDelay: 100 }
      );

      expect(result).toBe('success');
      expect(calls).toBe(3);
    });

    it('should throw after max retries', async () => {
      let calls = 0;
      await expect(
        withRetry(
          async () => {
            calls++;
            throw new Error('always fail');
          },
          { maxRetries: 2, baseDelay: 10, maxDelay: 100 }
        )
      ).rejects.toThrow('always fail');

      expect(calls).toBe(3); // Initial + 2 retries
    });

    it('should respect shouldRetry callback', async () => {
      let calls = 0;
      await expect(
        withRetry(
          async () => {
            calls++;
            throw new Error('non-retryable');
          },
          { maxRetries: 3, baseDelay: 10, maxDelay: 100 },
          (error) => {
            // Don't retry if error contains 'non-retryable'
            return !(error instanceof Error && error.message.includes('non-retryable'));
          }
        )
      ).rejects.toThrow('non-retryable');

      expect(calls).toBe(1); // No retries
    });
  });
});

describe('Date Utilities', () => {
  describe('getTodayDateString', () => {
    it('should return date in YYYY-MM-DD format', () => {
      const result = getTodayDateString();
      expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('should match current date', () => {
      const result = getTodayDateString();
      const expected = new Date().toISOString().split('T')[0];
      expect(result).toBe(expected);
    });
  });

  describe('getUnixTimestamp', () => {
    it('should return current Unix timestamp in seconds', () => {
      const before = Math.floor(Date.now() / 1000);
      const result = getUnixTimestamp();
      const after = Math.floor(Date.now() / 1000);

      expect(result).toBeGreaterThanOrEqual(before);
      expect(result).toBeLessThanOrEqual(after);
    });
  });
});

describe('Validation Utilities', () => {
  describe('isValidAddress', () => {
    it('should validate correct Ethereum addresses', () => {
      expect(isValidAddress('0x1234567890123456789012345678901234567890')).toBe(true);
      expect(isValidAddress('0xABCDEF1234567890123456789012345678901234')).toBe(true);
      expect(isValidAddress('0xabcdef1234567890123456789012345678901234')).toBe(true);
    });

    it('should reject invalid addresses', () => {
      expect(isValidAddress('0x123')).toBe(false); // Too short
      expect(isValidAddress('1234567890123456789012345678901234567890')).toBe(false); // No 0x prefix
      expect(isValidAddress('0x123456789012345678901234567890123456789G')).toBe(false); // Invalid char
      expect(isValidAddress('')).toBe(false);
    });
  });

  describe('isValidTokenId', () => {
    it('should validate correct token IDs', () => {
      expect(isValidTokenId('12345678901234567890')).toBe(true);
      expect(isValidTokenId('1')).toBe(true);
      expect(isValidTokenId('999999999999999999999999999999')).toBe(true);
    });

    it('should reject invalid token IDs', () => {
      expect(isValidTokenId('')).toBe(false);
      expect(isValidTokenId('abc')).toBe(false);
      expect(isValidTokenId('123abc')).toBe(false);
      expect(isValidTokenId('-123')).toBe(false);
    });
  });
});

describe('Object Utilities', () => {
  describe('deepClone', () => {
    it('should create a deep copy', () => {
      const original = { a: 1, b: { c: 2, d: [3, 4] } };
      const cloned = deepClone(original);

      expect(cloned).toEqual(original);
      expect(cloned).not.toBe(original);
      expect(cloned.b).not.toBe(original.b);
      expect(cloned.b.d).not.toBe(original.b.d);
    });

    it('should handle arrays', () => {
      const original = [1, { a: 2 }, [3, 4]];
      const cloned = deepClone(original);

      expect(cloned).toEqual(original);
      expect(cloned).not.toBe(original);
    });
  });

  describe('omit', () => {
    it('should omit specified keys', () => {
      const original = { a: 1, b: 2, c: 3 };
      const result = omit(original, ['b']);

      expect(result).toEqual({ a: 1, c: 3 });
    });

    it('should omit multiple keys', () => {
      const original = { a: 1, b: 2, c: 3, d: 4 };
      const result = omit(original, ['b', 'd']);

      expect(result).toEqual({ a: 1, c: 3 });
    });

    it('should not modify original object', () => {
      const original = { a: 1, b: 2 };
      omit(original, ['b']);

      expect(original).toEqual({ a: 1, b: 2 });
    });
  });
});

describe('Constants', () => {
  it('should have correct PRICE_EPSILON', () => {
    expect(PRICE_EPSILON).toBe(0.00001);
  });

  it('should have correct TOKEN_DECIMALS', () => {
    expect(TOKEN_DECIMALS).toBe(6);
  });

  it('should have correct TOKEN_SCALE', () => {
    expect(TOKEN_SCALE).toBe(1_000_000);
  });
});
