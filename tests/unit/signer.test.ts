/**
 * Unit Tests for signer.ts
 *
 * Tests the Signer interface and EoaSigner implementation.
 */

import { describe, it, expect } from 'vitest';
import { ethers } from 'ethers';
import { EoaSigner, type Signer, type TypedDataDomain, type TypedDataField } from '../../src/clients/signer.js';

// Test private key (deterministic for reproducible tests)
const TEST_PRIVATE_KEY = '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef';

describe('EoaSigner', () => {
  describe('constructor', () => {
    it('should create signer from private key', () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      expect(signer).toBeDefined();
    });

    it('should accept private key without 0x prefix', () => {
      const keyWithoutPrefix = TEST_PRIVATE_KEY.slice(2);
      const signer = new EoaSigner(keyWithoutPrefix);
      expect(signer).toBeDefined();
    });

    it('should throw on invalid private key', () => {
      expect(() => new EoaSigner('invalid-key')).toThrow();
    });

    it('should throw on empty private key', () => {
      expect(() => new EoaSigner('')).toThrow();
    });
  });

  describe('getAddress', () => {
    it('should return valid Ethereum address', () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      const address = signer.getAddress();

      expect(address).toMatch(/^0x[a-fA-F0-9]{40}$/);
    });

    it('should return checksummed address', () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      const address = signer.getAddress();

      // Checksummed addresses have mixed case
      expect(address).toBe(ethers.getAddress(address));
    });

    it('should match ethers.Wallet address', () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      const wallet = new ethers.Wallet(TEST_PRIVATE_KEY);

      expect(signer.getAddress()).toBe(wallet.address);
    });

    it('should return consistent address on multiple calls', () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);

      const address1 = signer.getAddress();
      const address2 = signer.getAddress();

      expect(address1).toBe(address2);
    });
  });

  describe('signMessage', () => {
    it('should sign a simple message', async () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      const message = 'Hello, World!';

      const signature = await signer.signMessage(message);

      expect(signature).toMatch(/^0x[a-fA-F0-9]{130}$/);
    });

    it('should produce consistent signatures for same message', async () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      const message = 'Test message';

      const sig1 = await signer.signMessage(message);
      const sig2 = await signer.signMessage(message);

      expect(sig1).toBe(sig2);
    });

    it('should produce different signatures for different messages', async () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);

      const sig1 = await signer.signMessage('Message 1');
      const sig2 = await signer.signMessage('Message 2');

      expect(sig1).not.toBe(sig2);
    });

    it('should produce verifiable signature', async () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      const message = 'Verifiable message';

      const signature = await signer.signMessage(message);
      const recoveredAddress = ethers.verifyMessage(message, signature);

      expect(recoveredAddress).toBe(signer.getAddress());
    });

    it('should handle empty message', async () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      const signature = await signer.signMessage('');

      expect(signature).toMatch(/^0x[a-fA-F0-9]{130}$/);
    });

    it('should handle unicode message', async () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      const message = 'Hello \u{1F600} World';

      const signature = await signer.signMessage(message);
      expect(signature).toMatch(/^0x[a-fA-F0-9]{130}$/);
    });

    it('should handle long message', async () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      const message = 'A'.repeat(10000);

      const signature = await signer.signMessage(message);
      expect(signature).toMatch(/^0x[a-fA-F0-9]{130}$/);
    });
  });

  describe('signTypedData', () => {
    // EIP-712 test domain
    const testDomain: TypedDataDomain = {
      name: 'Test Domain',
      version: '1',
      chainId: 137,
      verifyingContract: '0x1234567890123456789012345678901234567890',
    };

    // Simple EIP-712 type
    const testTypes: Record<string, TypedDataField[]> = {
      Message: [
        { name: 'content', type: 'string' },
        { name: 'value', type: 'uint256' },
      ],
    };

    it('should sign typed data', async () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      const value = { content: 'Hello', value: 123n };

      const signature = await signer.signTypedData(testDomain, testTypes, value);

      expect(signature).toMatch(/^0x[a-fA-F0-9]{130}$/);
    });

    it('should produce consistent signatures for same data', async () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      const value = { content: 'Test', value: 456n };

      const sig1 = await signer.signTypedData(testDomain, testTypes, value);
      const sig2 = await signer.signTypedData(testDomain, testTypes, value);

      expect(sig1).toBe(sig2);
    });

    it('should produce different signatures for different values', async () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);

      const sig1 = await signer.signTypedData(testDomain, testTypes, { content: 'A', value: 1n });
      const sig2 = await signer.signTypedData(testDomain, testTypes, { content: 'B', value: 2n });

      expect(sig1).not.toBe(sig2);
    });

    it('should produce different signatures for different domains', async () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      const value = { content: 'Test', value: 100n };

      const domain1 = { ...testDomain, chainId: 1 };
      const domain2 = { ...testDomain, chainId: 137 };

      const sig1 = await signer.signTypedData(domain1, testTypes, value);
      const sig2 = await signer.signTypedData(domain2, testTypes, value);

      expect(sig1).not.toBe(sig2);
    });

    it('should handle complex nested types', async () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);

      const complexTypes: Record<string, TypedDataField[]> = {
        Order: [
          { name: 'maker', type: 'address' },
          { name: 'amount', type: 'uint256' },
          { name: 'details', type: 'Details' },
        ],
        Details: [
          { name: 'tokenId', type: 'uint256' },
          { name: 'expiration', type: 'uint256' },
        ],
      };

      const value = {
        maker: '0x1234567890123456789012345678901234567890',
        amount: 1000n,
        details: {
          tokenId: 42n,
          expiration: 1700000000n,
        },
      };

      const signature = await signer.signTypedData(testDomain, complexTypes, value);
      expect(signature).toMatch(/^0x[a-fA-F0-9]{130}$/);
    });

    it('should produce verifiable EIP-712 signature', async () => {
      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      const wallet = new ethers.Wallet(TEST_PRIVATE_KEY);
      const value = { content: 'Verify me', value: 999n };

      const signature = await signer.signTypedData(testDomain, testTypes, value);

      // Verify using ethers
      const recoveredAddress = ethers.verifyTypedData(testDomain, testTypes, value, signature);

      expect(recoveredAddress).toBe(signer.getAddress());
    });
  });

  describe('Signer interface compliance', () => {
    it('should implement Signer interface', () => {
      const signer: Signer = new EoaSigner(TEST_PRIVATE_KEY);

      // Type check - these should compile
      expect(typeof signer.getAddress).toBe('function');
      expect(typeof signer.signMessage).toBe('function');
      expect(typeof signer.signTypedData).toBe('function');
    });

    it('should be usable as Signer type', async () => {
      const createOrderWithSigner = async (signer: Signer): Promise<string> => {
        const address = signer.getAddress();
        const signature = await signer.signMessage('test');
        return `${address}:${signature.slice(0, 10)}`;
      };

      const signer = new EoaSigner(TEST_PRIVATE_KEY);
      const result = await createOrderWithSigner(signer);

      expect(result).toContain(signer.getAddress());
    });
  });

  describe('different private keys', () => {
    it('should produce different addresses for different keys', () => {
      const key1 = '0x1111111111111111111111111111111111111111111111111111111111111111';
      const key2 = '0x2222222222222222222222222222222222222222222222222222222222222222';

      const signer1 = new EoaSigner(key1);
      const signer2 = new EoaSigner(key2);

      expect(signer1.getAddress()).not.toBe(signer2.getAddress());
    });

    it('should produce different signatures for different keys', async () => {
      const key1 = '0x1111111111111111111111111111111111111111111111111111111111111111';
      const key2 = '0x2222222222222222222222222222222222222222222222222222222222222222';
      const message = 'Same message';

      const signer1 = new EoaSigner(key1);
      const signer2 = new EoaSigner(key2);

      const sig1 = await signer1.signMessage(message);
      const sig2 = await signer2.signMessage(message);

      expect(sig1).not.toBe(sig2);
    });
  });
});
