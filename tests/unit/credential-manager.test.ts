/**
 * Unit Tests for credential-manager.ts
 *
 * Tests credential derivation, caching, and manager functions.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock the config module
vi.mock('../../src/config.js', () => ({
  getPrivateKey: vi.fn(),
  hasPrivateKey: vi.fn(),
  hasTurnkeyConfig: vi.fn(),
  getTurnkeyConfig: vi.fn(),
}));

// Mock the key-derivation module
vi.mock('../../src/clients/key-derivation.js', () => ({
  createOrDeriveApiKey: vi.fn(),
  createOrDeriveApiKeyWithSigner: vi.fn(),
  getAddressFromPrivateKey: vi.fn(),
}));

// Mock the turnkey-signer module
vi.mock('../../src/clients/turnkey-signer.js', () => ({
  TurnkeySigner: {
    create: vi.fn(),
  },
}));

// Mock the logger
vi.mock('../../src/logger.js', () => ({
  createChildLogger: vi.fn(() => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  })),
}));

import {
  getCredentials,
  canDeriveCredentials,
  hasCredentialsCached,
  clearCredentialsCache,
  initializeCredentials,
  getCredentialsWithSigner,
} from '../../src/clients/credential-manager.js';
import { getPrivateKey, hasPrivateKey, hasTurnkeyConfig } from '../../src/config.js';
import {
  createOrDeriveApiKey,
  createOrDeriveApiKeyWithSigner,
  getAddressFromPrivateKey,
} from '../../src/clients/key-derivation.js';
import { TurnkeySigner } from '../../src/clients/turnkey-signer.js';
import type { Signer } from '../../src/clients/signer.js';

const TEST_PRIVATE_KEY = '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef';
const TEST_ADDRESS = '0x1234567890123456789012345678901234567890';
const TEST_CREDENTIALS = {
  apiKey: 'test-api-key',
  secret: 'test-secret',
  passphrase: 'test-passphrase',
};

describe('credential-manager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearCredentialsCache();
  });

  afterEach(() => {
    clearCredentialsCache();
  });

  describe('getCredentials', () => {
    describe('with private key', () => {
      beforeEach(() => {
        vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
        vi.mocked(hasPrivateKey).mockReturnValue(true);
        vi.mocked(getPrivateKey).mockReturnValue(TEST_PRIVATE_KEY);
        vi.mocked(getAddressFromPrivateKey).mockReturnValue(TEST_ADDRESS);
        vi.mocked(createOrDeriveApiKey).mockResolvedValue(TEST_CREDENTIALS);
      });

      it('should derive credentials from private key', async () => {
        const creds = await getCredentials();

        expect(creds.address).toBe(TEST_ADDRESS);
        expect(creds.apiKey).toBe(TEST_CREDENTIALS.apiKey);
        expect(creds.secret).toBe(TEST_CREDENTIALS.secret);
        expect(creds.passphrase).toBe(TEST_CREDENTIALS.passphrase);
      });

      it('should call createOrDeriveApiKey with private key', async () => {
        await getCredentials();

        expect(createOrDeriveApiKey).toHaveBeenCalledWith(TEST_PRIVATE_KEY);
      });

      it('should cache credentials after first call', async () => {
        await getCredentials();
        await getCredentials();

        // Should only derive once
        expect(createOrDeriveApiKey).toHaveBeenCalledTimes(1);
      });

      it('should return cached credentials on subsequent calls', async () => {
        const creds1 = await getCredentials();
        const creds2 = await getCredentials();

        expect(creds1).toEqual(creds2);
      });
    });

    describe('with Turnkey', () => {
      const mockTurnkeySigner = {
        getAddress: vi.fn().mockReturnValue(TEST_ADDRESS),
        signMessage: vi.fn(),
        signTypedData: vi.fn(),
      };

      beforeEach(() => {
        vi.mocked(hasTurnkeyConfig).mockReturnValue(true);
        vi.mocked(hasPrivateKey).mockReturnValue(false);
        vi.mocked(TurnkeySigner.create).mockResolvedValue(mockTurnkeySigner as unknown as InstanceType<typeof TurnkeySigner>);
        vi.mocked(createOrDeriveApiKeyWithSigner).mockResolvedValue(TEST_CREDENTIALS);
      });

      it('should prefer Turnkey when configured', async () => {
        vi.mocked(hasPrivateKey).mockReturnValue(true); // Both available

        await getCredentials();

        expect(TurnkeySigner.create).toHaveBeenCalled();
        expect(createOrDeriveApiKey).not.toHaveBeenCalled();
      });

      it('should derive credentials via Turnkey signer', async () => {
        const creds = await getCredentials();

        expect(creds.address).toBe(TEST_ADDRESS);
        expect(createOrDeriveApiKeyWithSigner).toHaveBeenCalledWith(mockTurnkeySigner);
      });

      it('should cache Turnkey-derived credentials', async () => {
        await getCredentials();
        await getCredentials();

        expect(TurnkeySigner.create).toHaveBeenCalledTimes(1);
      });
    });

    describe('with no signing method', () => {
      beforeEach(() => {
        vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
        vi.mocked(hasPrivateKey).mockReturnValue(false);
      });

      it('should throw error when no signing method configured', async () => {
        await expect(getCredentials()).rejects.toThrow(
          'No signing method configured'
        );
      });
    });

    describe('concurrent calls', () => {
      beforeEach(() => {
        vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
        vi.mocked(hasPrivateKey).mockReturnValue(true);
        vi.mocked(getPrivateKey).mockReturnValue(TEST_PRIVATE_KEY);
        vi.mocked(getAddressFromPrivateKey).mockReturnValue(TEST_ADDRESS);

        // Simulate slow derivation
        vi.mocked(createOrDeriveApiKey).mockImplementation(
          () => new Promise(resolve => setTimeout(() => resolve(TEST_CREDENTIALS), 50))
        );
      });

      it('should handle concurrent calls without duplicate derivation', async () => {
        // Start multiple concurrent calls
        const promises = [
          getCredentials(),
          getCredentials(),
          getCredentials(),
        ];

        const results = await Promise.all(promises);

        // Should only derive once despite concurrent calls
        expect(createOrDeriveApiKey).toHaveBeenCalledTimes(1);

        // All results should be the same
        expect(results[0]).toEqual(results[1]);
        expect(results[1]).toEqual(results[2]);
      });
    });

    describe('error handling', () => {
      beforeEach(() => {
        vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
        vi.mocked(hasPrivateKey).mockReturnValue(true);
        vi.mocked(getPrivateKey).mockReturnValue(TEST_PRIVATE_KEY);
        vi.mocked(getAddressFromPrivateKey).mockReturnValue(TEST_ADDRESS);
      });

      it('should propagate derivation errors', async () => {
        vi.mocked(createOrDeriveApiKey).mockRejectedValue(new Error('Derivation failed'));

        await expect(getCredentials()).rejects.toThrow('Derivation failed');
      });

      it('should allow retry after error', async () => {
        vi.mocked(createOrDeriveApiKey)
          .mockRejectedValueOnce(new Error('First attempt failed'))
          .mockResolvedValueOnce(TEST_CREDENTIALS);

        // First call fails
        await expect(getCredentials()).rejects.toThrow('First attempt failed');

        // Second call succeeds
        const creds = await getCredentials();
        expect(creds.apiKey).toBe(TEST_CREDENTIALS.apiKey);
      });
    });
  });

  describe('canDeriveCredentials', () => {
    it('should return true when credentials are cached', async () => {
      vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
      vi.mocked(hasPrivateKey).mockReturnValue(true);
      vi.mocked(getPrivateKey).mockReturnValue(TEST_PRIVATE_KEY);
      vi.mocked(getAddressFromPrivateKey).mockReturnValue(TEST_ADDRESS);
      vi.mocked(createOrDeriveApiKey).mockResolvedValue(TEST_CREDENTIALS);

      await getCredentials();

      expect(canDeriveCredentials()).toBe(true);
    });

    it('should return true when Turnkey is configured', () => {
      vi.mocked(hasTurnkeyConfig).mockReturnValue(true);
      vi.mocked(hasPrivateKey).mockReturnValue(false);

      expect(canDeriveCredentials()).toBe(true);
    });

    it('should return true when private key is available', () => {
      vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
      vi.mocked(hasPrivateKey).mockReturnValue(true);

      expect(canDeriveCredentials()).toBe(true);
    });

    it('should return false when nothing is configured', () => {
      vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
      vi.mocked(hasPrivateKey).mockReturnValue(false);

      expect(canDeriveCredentials()).toBe(false);
    });
  });

  describe('hasCredentialsCached', () => {
    it('should return false initially', () => {
      expect(hasCredentialsCached()).toBe(false);
    });

    it('should return true after getCredentials', async () => {
      vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
      vi.mocked(hasPrivateKey).mockReturnValue(true);
      vi.mocked(getPrivateKey).mockReturnValue(TEST_PRIVATE_KEY);
      vi.mocked(getAddressFromPrivateKey).mockReturnValue(TEST_ADDRESS);
      vi.mocked(createOrDeriveApiKey).mockResolvedValue(TEST_CREDENTIALS);

      await getCredentials();

      expect(hasCredentialsCached()).toBe(true);
    });

    it('should return false after clearCredentialsCache', async () => {
      vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
      vi.mocked(hasPrivateKey).mockReturnValue(true);
      vi.mocked(getPrivateKey).mockReturnValue(TEST_PRIVATE_KEY);
      vi.mocked(getAddressFromPrivateKey).mockReturnValue(TEST_ADDRESS);
      vi.mocked(createOrDeriveApiKey).mockResolvedValue(TEST_CREDENTIALS);

      await getCredentials();
      clearCredentialsCache();

      expect(hasCredentialsCached()).toBe(false);
    });
  });

  describe('clearCredentialsCache', () => {
    it('should clear cached credentials', async () => {
      vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
      vi.mocked(hasPrivateKey).mockReturnValue(true);
      vi.mocked(getPrivateKey).mockReturnValue(TEST_PRIVATE_KEY);
      vi.mocked(getAddressFromPrivateKey).mockReturnValue(TEST_ADDRESS);
      vi.mocked(createOrDeriveApiKey).mockResolvedValue(TEST_CREDENTIALS);

      await getCredentials();
      expect(hasCredentialsCached()).toBe(true);

      clearCredentialsCache();
      expect(hasCredentialsCached()).toBe(false);
    });

    it('should trigger re-derivation on next getCredentials call', async () => {
      vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
      vi.mocked(hasPrivateKey).mockReturnValue(true);
      vi.mocked(getPrivateKey).mockReturnValue(TEST_PRIVATE_KEY);
      vi.mocked(getAddressFromPrivateKey).mockReturnValue(TEST_ADDRESS);
      vi.mocked(createOrDeriveApiKey).mockResolvedValue(TEST_CREDENTIALS);

      await getCredentials();
      clearCredentialsCache();
      await getCredentials();

      expect(createOrDeriveApiKey).toHaveBeenCalledTimes(2);
    });
  });

  describe('initializeCredentials', () => {
    it('should pre-derive credentials', async () => {
      vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
      vi.mocked(hasPrivateKey).mockReturnValue(true);
      vi.mocked(getPrivateKey).mockReturnValue(TEST_PRIVATE_KEY);
      vi.mocked(getAddressFromPrivateKey).mockReturnValue(TEST_ADDRESS);
      vi.mocked(createOrDeriveApiKey).mockResolvedValue(TEST_CREDENTIALS);

      await initializeCredentials();

      expect(hasCredentialsCached()).toBe(true);
    });

    it('should not throw when no signing method configured', async () => {
      vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
      vi.mocked(hasPrivateKey).mockReturnValue(false);

      await expect(initializeCredentials()).resolves.toBeUndefined();
    });

    it('should propagate derivation errors', async () => {
      vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
      vi.mocked(hasPrivateKey).mockReturnValue(true);
      vi.mocked(getPrivateKey).mockReturnValue(TEST_PRIVATE_KEY);
      vi.mocked(getAddressFromPrivateKey).mockReturnValue(TEST_ADDRESS);
      vi.mocked(createOrDeriveApiKey).mockRejectedValue(new Error('Init failed'));

      await expect(initializeCredentials()).rejects.toThrow('Init failed');
    });
  });

  describe('getCredentialsWithSigner', () => {
    const mockSigner: Signer = {
      getAddress: vi.fn().mockReturnValue(TEST_ADDRESS),
      signMessage: vi.fn(),
      signTypedData: vi.fn(),
    };

    beforeEach(() => {
      vi.mocked(createOrDeriveApiKeyWithSigner).mockResolvedValue(TEST_CREDENTIALS);
    });

    it('should derive credentials with custom signer', async () => {
      const creds = await getCredentialsWithSigner(mockSigner);

      expect(creds.address).toBe(TEST_ADDRESS);
      expect(creds.apiKey).toBe(TEST_CREDENTIALS.apiKey);
      expect(createOrDeriveApiKeyWithSigner).toHaveBeenCalledWith(mockSigner);
    });

    it('should get address from signer', async () => {
      await getCredentialsWithSigner(mockSigner);

      expect(mockSigner.getAddress).toHaveBeenCalled();
    });

    it('should not use cache (independent of cached credentials)', async () => {
      // Pre-cache some credentials
      vi.mocked(hasTurnkeyConfig).mockReturnValue(false);
      vi.mocked(hasPrivateKey).mockReturnValue(true);
      vi.mocked(getPrivateKey).mockReturnValue(TEST_PRIVATE_KEY);
      vi.mocked(getAddressFromPrivateKey).mockReturnValue(TEST_ADDRESS);
      vi.mocked(createOrDeriveApiKey).mockResolvedValue(TEST_CREDENTIALS);
      await getCredentials();

      // Custom signer should still derive fresh
      const customCreds = {
        apiKey: 'custom-key',
        secret: 'custom-secret',
        passphrase: 'custom-pass',
      };
      vi.mocked(createOrDeriveApiKeyWithSigner).mockResolvedValue(customCreds);

      const creds = await getCredentialsWithSigner(mockSigner);

      expect(creds.apiKey).toBe('custom-key');
    });
  });
});
