/**
 * Unit Tests for config.ts
 *
 * Tests configuration loading and validation.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

describe('Config Module', () => {
  // Store original env
  const originalEnv = { ...process.env };

  beforeEach(() => {
    // Reset modules to get fresh config
    vi.resetModules();
    // Reset env
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('getConfig', () => {
    it('should load default configuration', async () => {
      const { getConfig } = await import('../../src/config.js');
      const config = getConfig();

      expect(config).toHaveProperty('poly');
      expect(config).toHaveProperty('database');
      expect(config).toHaveProperty('strategy');
      expect(config).toHaveProperty('risk');
      expect(config).toHaveProperty('logging');
      expect(config).toHaveProperty('mode');
    });

    it('should cache configuration', async () => {
      const { getConfig } = await import('../../src/config.js');

      const first = getConfig();
      const second = getConfig();

      expect(first).toBe(second);
    });

    it('should load poly credentials from env', async () => {
      process.env.POLY_ADDRESS = '0xabcdef1234567890123456789012345678901234';
      process.env.POLY_API_KEY = 'my-api-key';
      process.env.POLY_SECRET = 'my-secret';
      process.env.POLY_PASSPHRASE = 'my-passphrase';

      const { getConfig } = await import('../../src/config.js');
      const config = getConfig();

      expect(config.poly.address).toBe('0xabcdef1234567890123456789012345678901234');
      expect(config.poly.apiKey).toBe('my-api-key');
      expect(config.poly.secret).toBe('my-secret');
      expect(config.poly.passphrase).toBe('my-passphrase');
    });

    it('should load strategy config from env', async () => {
      process.env.STRATEGY_CUSHION_MIN = '0.01';
      process.env.STRATEGY_MAX_POSITION = '500';
      process.env.STRATEGY_FEE_RATE = '0.03';

      const { getConfig } = await import('../../src/config.js');
      const config = getConfig();

      expect(config.strategy.cushionMin).toBe(0.01);
      expect(config.strategy.maxPosition).toBe(500);
      expect(config.strategy.feeRate).toBe(0.03);
    });

    it('should load risk config from env', async () => {
      process.env.RISK_MAX_DAILY_LOSS = '100';
      process.env.RISK_MAX_ORDER_RATE = '5';

      const { getConfig } = await import('../../src/config.js');
      const config = getConfig();

      expect(config.risk.maxDailyLoss).toBe(100);
      expect(config.risk.maxOrderRate).toBe(5);
    });

    it('should default mode to paper', async () => {
      delete process.env.MODE;

      const { getConfig } = await import('../../src/config.js');
      const config = getConfig();

      expect(config.mode).toBe('paper');
    });
  });

  describe('Mode helpers', () => {
    it('should detect live mode', async () => {
      process.env.MODE = 'live';

      const { getConfig, isLiveMode, isPaperMode, isDryRunMode, isCanaryMode } = await import('../../src/config.js');
      const config = getConfig();

      expect(isLiveMode(config)).toBe(true);
      expect(isPaperMode(config)).toBe(false);
      expect(isDryRunMode(config)).toBe(false);
      expect(isCanaryMode(config)).toBe(false);
    });

    it('should detect paper mode', async () => {
      process.env.MODE = 'paper';

      const { getConfig, isLiveMode, isPaperMode, isDryRunMode, isCanaryMode } = await import('../../src/config.js');
      const config = getConfig();

      expect(isLiveMode(config)).toBe(false);
      expect(isPaperMode(config)).toBe(true);
      expect(isDryRunMode(config)).toBe(false);
      expect(isCanaryMode(config)).toBe(false);
    });

    it('should detect dry-run mode', async () => {
      process.env.MODE = 'dry-run';

      const { getConfig, isLiveMode, isPaperMode, isDryRunMode, isCanaryMode } = await import('../../src/config.js');
      const config = getConfig();

      expect(isLiveMode(config)).toBe(false);
      expect(isPaperMode(config)).toBe(false);
      expect(isDryRunMode(config)).toBe(true);
      expect(isCanaryMode(config)).toBe(false);
    });

    it('should detect canary mode', async () => {
      process.env.MODE = 'canary';

      const { getConfig, isLiveMode, isPaperMode, isDryRunMode, isCanaryMode } = await import('../../src/config.js');
      const config = getConfig();

      expect(isLiveMode(config)).toBe(false);
      expect(isPaperMode(config)).toBe(false);
      expect(isDryRunMode(config)).toBe(false);
      expect(isCanaryMode(config)).toBe(true);
    });
  });

  describe('hasCredentials', () => {
    it('should return true when all credentials are present', async () => {
      process.env.POLY_ADDRESS = '0x1234567890123456789012345678901234567890';
      process.env.POLY_API_KEY = 'api-key';
      process.env.POLY_SECRET = 'secret';
      process.env.POLY_PASSPHRASE = 'passphrase';

      const { getConfig, hasCredentials } = await import('../../src/config.js');
      const config = getConfig();

      expect(hasCredentials(config)).toBe(true);
    });

    it('should return false for invalid address format', async () => {
      process.env.POLY_ADDRESS = 'invalid-address';
      process.env.POLY_API_KEY = 'api-key';
      process.env.POLY_SECRET = 'secret';
      process.env.POLY_PASSPHRASE = 'passphrase';

      const { getConfig, hasCredentials } = await import('../../src/config.js');
      const config = getConfig();

      expect(hasCredentials(config)).toBe(false);
    });

    it('should return false when API key is missing', async () => {
      process.env.POLY_ADDRESS = '0x1234567890123456789012345678901234567890';
      process.env.POLY_API_KEY = '';
      process.env.POLY_SECRET = 'secret';
      process.env.POLY_PASSPHRASE = 'passphrase';

      const { getConfig, hasCredentials } = await import('../../src/config.js');
      const config = getConfig();

      expect(hasCredentials(config)).toBe(false);
    });
  });

  describe('requireCredentials', () => {
    it('should not throw when credentials are present', async () => {
      process.env.POLY_ADDRESS = '0x1234567890123456789012345678901234567890';
      process.env.POLY_API_KEY = 'api-key';
      process.env.POLY_SECRET = 'secret';
      process.env.POLY_PASSPHRASE = 'passphrase';

      const { getConfig, requireCredentials } = await import('../../src/config.js');
      const config = getConfig();

      expect(() => requireCredentials(config)).not.toThrow();
    });

    it('should throw when credentials are missing', async () => {
      process.env.POLY_ADDRESS = '';
      process.env.POLY_API_KEY = '';
      process.env.POLY_SECRET = '';
      process.env.POLY_PASSPHRASE = '';

      const { getConfig, requireCredentials } = await import('../../src/config.js');
      const config = getConfig();

      expect(() => requireCredentials(config)).toThrow('Missing Polymarket credentials');
    });
  });

  describe('validateConfig', () => {
    it('should return valid for correct config', async () => {
      const { validateConfig } = await import('../../src/config.js');
      const result = validateConfig();

      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should return errors for invalid cushionMin', async () => {
      process.env.STRATEGY_CUSHION_MIN = '0.5'; // Too high (max 0.1)

      const { validateConfig } = await import('../../src/config.js');
      const result = validateConfig();

      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    });
  });

  describe('Private Key Handling', () => {
    it('should not store private key in config object', async () => {
      process.env.POLY_PRIVATE_KEY = 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';

      const { getConfig } = await import('../../src/config.js');
      const config = getConfig();

      // Private key should NOT be in the config object
      expect(config.poly).not.toHaveProperty('privateKey');
    });

    it('should load private key on demand via getPrivateKey', async () => {
      process.env.POLY_PRIVATE_KEY = 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';

      const { getPrivateKey } = await import('../../src/config.js');
      const key = getPrivateKey();

      expect(key).toBe('0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890');
    });

    it('should accept 0x prefix in private key', async () => {
      process.env.POLY_PRIVATE_KEY = '0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';

      const { getPrivateKey } = await import('../../src/config.js');
      const key = getPrivateKey();

      expect(key).toBe('0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890');
    });

    it('should throw ConfigError for missing private key', async () => {
      delete process.env.POLY_PRIVATE_KEY;

      const { getPrivateKey } = await import('../../src/config.js');

      expect(() => getPrivateKey()).toThrow('Private key not configured');
    });

    it('should throw ConfigError for invalid private key format', async () => {
      process.env.POLY_PRIVATE_KEY = 'invalid-key';

      const { getPrivateKey } = await import('../../src/config.js');

      expect(() => getPrivateKey()).toThrow('Invalid private key format');
    });

    it('should detect private key presence without loading', async () => {
      process.env.POLY_PRIVATE_KEY = 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';

      const { hasPrivateKey } = await import('../../src/config.js');

      expect(hasPrivateKey()).toBe(true);
    });

    it('should detect missing private key', async () => {
      delete process.env.POLY_PRIVATE_KEY;

      const { hasPrivateKey } = await import('../../src/config.js');

      expect(hasPrivateKey()).toBe(false);
    });
  });
});

describe('API URLs', () => {
  it('should export correct API URLs', async () => {
    const { CLOB_REST_URL, CLOB_WS_URL, GAMMA_API_URL } = await import('../../src/config.js');

    expect(CLOB_REST_URL).toBe('https://clob.polymarket.com');
    expect(CLOB_WS_URL).toBe('wss://ws-subscriptions-clob.polymarket.com/ws');
    expect(GAMMA_API_URL).toBe('https://gamma-api.polymarket.com');
  });
});
