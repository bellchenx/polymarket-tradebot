/**
 * Unit Tests for turnkey-signer.ts
 *
 * Tests TurnkeySigner implementation with mocked Turnkey SDK.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the Turnkey SDK - use vi.hoisted for top-level mocks
const { mockTurnkeyConstructorSpy } = vi.hoisted(() => {
  return {
    mockTurnkeyConstructorSpy: vi.fn(),
  };
});

vi.mock('@turnkey/sdk-server', () => {
  class MockTurnkey {
    constructor(config: unknown) {
      mockTurnkeyConstructorSpy(config);
    }
    apiClient() {
      return {};
    }
  }
  return { Turnkey: MockTurnkey };
});

// Mock createAccount from @turnkey/viem
vi.mock('@turnkey/viem', () => ({
  createAccount: vi.fn(),
}));

// Mock config
vi.mock('../../src/config.js', () => ({
  getTurnkeyConfig: vi.fn(),
  hasTurnkeyConfig: vi.fn(),
}));

// Mock logger
vi.mock('../../src/logger.js', () => ({
  createChildLogger: vi.fn(() => ({
    info: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  })),
}));

import { TurnkeySigner } from '../../src/clients/turnkey-signer.js';
import { createAccount } from '@turnkey/viem';
import { getTurnkeyConfig } from '../../src/config.js';
import type { Signer } from '../../src/clients/signer.js';

const TEST_ADDRESS = '0x1234567890123456789012345678901234567890';
const TEST_SIGNATURE = '0x' + 'ab'.repeat(65);

const TEST_CONFIG = {
  apiPublicKey: 'test-public-key',
  apiPrivateKey: 'test-private-key',
  organizationId: 'test-org-id',
  walletAddress: TEST_ADDRESS,
};

describe('TurnkeySigner', () => {
  let mockAccount: {
    signTypedData: ReturnType<typeof vi.fn>;
    signMessage: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockTurnkeyConstructorSpy.mockClear();

    // Setup mock account
    mockAccount = {
      signTypedData: vi.fn().mockResolvedValue(TEST_SIGNATURE),
      signMessage: vi.fn().mockResolvedValue(TEST_SIGNATURE),
    };

    vi.mocked(getTurnkeyConfig).mockReturnValue(TEST_CONFIG);
    vi.mocked(createAccount).mockResolvedValue(mockAccount as unknown as Awaited<ReturnType<typeof createAccount>>);
  });

  describe('create', () => {
    it('should create TurnkeySigner instance', async () => {
      const signer = await TurnkeySigner.create();

      expect(signer).toBeInstanceOf(TurnkeySigner);
    });

    it('should initialize Turnkey client with config', async () => {
      await TurnkeySigner.create();

      expect(mockTurnkeyConstructorSpy).toHaveBeenCalledWith({
        apiBaseUrl: 'https://api.turnkey.com',
        apiPrivateKey: TEST_CONFIG.apiPrivateKey,
        apiPublicKey: TEST_CONFIG.apiPublicKey,
        defaultOrganizationId: TEST_CONFIG.organizationId,
      });
    });

    it('should create account with correct parameters', async () => {
      await TurnkeySigner.create();

      expect(createAccount).toHaveBeenCalledWith({
        client: expect.anything(),
        organizationId: TEST_CONFIG.organizationId,
        signWith: TEST_CONFIG.walletAddress,
      });
    });

    it('should throw when Turnkey config is missing', async () => {
      vi.mocked(getTurnkeyConfig).mockImplementation(() => {
        throw new Error('Turnkey not configured');
      });

      await expect(TurnkeySigner.create()).rejects.toThrow('Turnkey not configured');
    });

    it('should throw when createAccount fails', async () => {
      vi.mocked(createAccount).mockRejectedValue(new Error('Account creation failed'));

      await expect(TurnkeySigner.create()).rejects.toThrow('Account creation failed');
    });
  });

  describe('getAddress', () => {
    it('should return wallet address from config', async () => {
      const signer = await TurnkeySigner.create();

      expect(signer.getAddress()).toBe(TEST_ADDRESS);
    });

    it('should return consistent address', async () => {
      const signer = await TurnkeySigner.create();

      expect(signer.getAddress()).toBe(signer.getAddress());
    });
  });

  describe('signMessage', () => {
    it('should sign message via Turnkey account', async () => {
      const signer = await TurnkeySigner.create();
      const message = 'Hello, Turnkey!';

      const signature = await signer.signMessage(message);

      expect(mockAccount.signMessage).toHaveBeenCalledWith({ message });
      expect(signature).toBe(TEST_SIGNATURE);
    });

    it('should handle empty message', async () => {
      const signer = await TurnkeySigner.create();

      const signature = await signer.signMessage('');

      expect(mockAccount.signMessage).toHaveBeenCalledWith({ message: '' });
      expect(signature).toBe(TEST_SIGNATURE);
    });

    it('should propagate signing errors', async () => {
      mockAccount.signMessage.mockRejectedValue(new Error('Signing failed'));

      const signer = await TurnkeySigner.create();

      await expect(signer.signMessage('test')).rejects.toThrow('Signing failed');
    });
  });

  describe('signTypedData', () => {
    const testDomain = {
      name: 'Test App',
      version: '1',
      chainId: 137,
      verifyingContract: '0xabcdef1234567890abcdef1234567890abcdef12',
    };

    const testTypes = {
      Order: [
        { name: 'maker', type: 'address' },
        { name: 'amount', type: 'uint256' },
      ],
    };

    const testValue = {
      maker: TEST_ADDRESS,
      amount: 1000n,
    };

    it('should sign typed data via Turnkey account', async () => {
      const signer = await TurnkeySigner.create();

      const signature = await signer.signTypedData(testDomain, testTypes, testValue);

      expect(mockAccount.signTypedData).toHaveBeenCalled();
      expect(signature).toBe(TEST_SIGNATURE);
    });

    it('should convert domain to viem format', async () => {
      const signer = await TurnkeySigner.create();

      await signer.signTypedData(testDomain, testTypes, testValue);

      expect(mockAccount.signTypedData).toHaveBeenCalledWith(
        expect.objectContaining({
          domain: expect.objectContaining({
            name: testDomain.name,
            version: testDomain.version,
            chainId: BigInt(testDomain.chainId),
            verifyingContract: testDomain.verifyingContract,
          }),
        })
      );
    });

    it('should determine primary type from types', async () => {
      const signer = await TurnkeySigner.create();

      await signer.signTypedData(testDomain, testTypes, testValue);

      expect(mockAccount.signTypedData).toHaveBeenCalledWith(
        expect.objectContaining({
          primaryType: 'Order',
        })
      );
    });

    it('should handle types with EIP712Domain', async () => {
      const signer = await TurnkeySigner.create();

      const typesWithDomain = {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
        ],
        Order: [
          { name: 'maker', type: 'address' },
        ],
      };

      await signer.signTypedData(testDomain, typesWithDomain, testValue);

      expect(mockAccount.signTypedData).toHaveBeenCalledWith(
        expect.objectContaining({
          primaryType: 'Order', // Should skip EIP712Domain
        })
      );
    });

    it('should handle optional domain fields', async () => {
      const signer = await TurnkeySigner.create();

      const minimalDomain = {
        name: 'Minimal',
      };

      await signer.signTypedData(minimalDomain, testTypes, testValue);

      expect(mockAccount.signTypedData).toHaveBeenCalledWith(
        expect.objectContaining({
          domain: expect.objectContaining({
            name: 'Minimal',
            chainId: undefined,
          }),
        })
      );
    });

    it('should handle domain with salt', async () => {
      const signer = await TurnkeySigner.create();

      const domainWithSalt = {
        ...testDomain,
        salt: '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
      };

      await signer.signTypedData(domainWithSalt, testTypes, testValue);

      expect(mockAccount.signTypedData).toHaveBeenCalledWith(
        expect.objectContaining({
          domain: expect.objectContaining({
            salt: domainWithSalt.salt,
          }),
        })
      );
    });

    it('should propagate signing errors', async () => {
      mockAccount.signTypedData.mockRejectedValue(new Error('EIP-712 signing failed'));

      const signer = await TurnkeySigner.create();

      await expect(signer.signTypedData(testDomain, testTypes, testValue)).rejects.toThrow(
        'EIP-712 signing failed'
      );
    });
  });

  describe('Signer interface compliance', () => {
    it('should implement Signer interface', async () => {
      const signer: Signer = await TurnkeySigner.create();

      expect(typeof signer.getAddress).toBe('function');
      expect(typeof signer.signMessage).toBe('function');
      expect(typeof signer.signTypedData).toBe('function');
    });

    it('should be usable interchangeably with EoaSigner', async () => {
      const useSigner = async (signer: Signer): Promise<{ address: string; sig: string }> => {
        const address = signer.getAddress();
        const sig = await signer.signMessage('test');
        return { address, sig };
      };

      const turnkeySigner = await TurnkeySigner.create();
      const result = await useSigner(turnkeySigner);

      expect(result.address).toBe(TEST_ADDRESS);
      expect(result.sig).toBe(TEST_SIGNATURE);
    });
  });

  describe('multiple signers', () => {
    it('should allow creating multiple independent signers', async () => {
      const config1 = { ...TEST_CONFIG, walletAddress: '0x1111111111111111111111111111111111111111' };
      const config2 = { ...TEST_CONFIG, walletAddress: '0x2222222222222222222222222222222222222222' };

      vi.mocked(getTurnkeyConfig).mockReturnValueOnce(config1);
      const signer1 = await TurnkeySigner.create();

      vi.mocked(getTurnkeyConfig).mockReturnValueOnce(config2);
      const signer2 = await TurnkeySigner.create();

      expect(signer1.getAddress()).toBe(config1.walletAddress);
      expect(signer2.getAddress()).toBe(config2.walletAddress);
    });
  });
});
