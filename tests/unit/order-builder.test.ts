/**
 * Unit Tests for order-builder.ts
 *
 * Tests EIP-712 order creation and signing.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ethers } from 'ethers';
import { EoaSigner } from '../../src/clients/signer.js';

describe('Order Builder Constants', () => {
  it('should export correct chain IDs', async () => {
    const { POLYGON_CHAIN_ID, AMOY_CHAIN_ID } = await import(
      '../../src/clients/order-builder.js'
    );

    expect(POLYGON_CHAIN_ID).toBe(137);
    expect(AMOY_CHAIN_ID).toBe(80002);
  });

  it('should export correct contract addresses', async () => {
    const {
      CTF_EXCHANGE_ADDRESS,
      NEG_RISK_CTF_EXCHANGE_ADDRESS,
      NEG_RISK_ADAPTER_ADDRESS,
      USDC_ADDRESS,
      CONDITIONAL_TOKENS_ADDRESS,
    } = await import('../../src/clients/order-builder.js');

    // Verify addresses are valid Ethereum addresses
    expect(CTF_EXCHANGE_ADDRESS).toMatch(/^0x[a-fA-F0-9]{40}$/);
    expect(NEG_RISK_CTF_EXCHANGE_ADDRESS).toMatch(/^0x[a-fA-F0-9]{40}$/);
    expect(NEG_RISK_ADAPTER_ADDRESS).toMatch(/^0x[a-fA-F0-9]{40}$/);
    expect(USDC_ADDRESS).toMatch(/^0x[a-fA-F0-9]{40}$/);
    expect(CONDITIONAL_TOKENS_ADDRESS).toMatch(/^0x[a-fA-F0-9]{40}$/);
  });
});

describe('OrderSideEnum', () => {
  it('should have correct values', async () => {
    const { OrderSideEnum } = await import('../../src/clients/order-builder.js');

    expect(OrderSideEnum.BUY).toBe(0);
    expect(OrderSideEnum.SELL).toBe(1);
  });
});

describe('SignatureType', () => {
  it('should have correct values', async () => {
    const { SignatureType } = await import('../../src/clients/order-builder.js');

    expect(SignatureType.EOA).toBe(0);
    expect(SignatureType.POLY_PROXY).toBe(1);
    expect(SignatureType.POLY_GNOSIS_SAFE).toBe(2);
  });
});

describe('OrderBuilder', () => {
  // Use a deterministic private key for testing
  const TEST_PRIVATE_KEY =
    '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef';

  // Create a test signer
  const createTestSigner = () => new EoaSigner(TEST_PRIVATE_KEY);

  it('should create instance with signer', async () => {
    const { OrderBuilder, POLYGON_CHAIN_ID, SignatureType } = await import(
      '../../src/clients/order-builder.js'
    );

    const builder = new OrderBuilder(
      createTestSigner(),
      POLYGON_CHAIN_ID,
      SignatureType.EOA
    );

    expect(builder.getAddress()).toMatch(/^0x[a-fA-F0-9]{40}$/);
  });

  it('should derive correct address from signer', async () => {
    const { OrderBuilder } = await import('../../src/clients/order-builder.js');

    const builder = new OrderBuilder(createTestSigner());
    const wallet = new ethers.Wallet(TEST_PRIVATE_KEY);

    expect(builder.getAddress()).toBe(wallet.address);
  });

  it('should use maker address as signer when no funder', async () => {
    const { OrderBuilder } = await import('../../src/clients/order-builder.js');

    const builder = new OrderBuilder(createTestSigner());

    expect(builder.getMakerAddress()).toBe(builder.getAddress());
  });

  it('should use funder address as maker when provided', async () => {
    const { OrderBuilder, SignatureType, POLYGON_CHAIN_ID } = await import(
      '../../src/clients/order-builder.js'
    );

    const funderAddress = '0xabcdef1234567890abcdef1234567890abcdef12';
    const builder = new OrderBuilder(
      createTestSigner(),
      POLYGON_CHAIN_ID,
      SignatureType.EOA,
      funderAddress
    );

    expect(builder.getMakerAddress()).toBe(funderAddress);
    expect(builder.getAddress()).not.toBe(funderAddress);
  });

  describe('createOrder', () => {
    it('should create a valid order', async () => {
      const { OrderBuilder, OrderSideEnum, SignatureType } = await import(
        '../../src/clients/order-builder.js'
      );

      const builder = new OrderBuilder(createTestSigner());

      const order = await builder.createOrder({
        tokenId: '12345678901234567890',
        price: 0.5,
        size: 100,
        side: 'BUY',
        tickSize: '0.01',
        negRisk: false,
        feeRateBps: 0,
      });

      expect(order).toHaveProperty('salt');
      expect(order).toHaveProperty('maker');
      expect(order).toHaveProperty('signer');
      expect(order).toHaveProperty('taker');
      expect(order).toHaveProperty('tokenId');
      expect(order).toHaveProperty('makerAmount');
      expect(order).toHaveProperty('takerAmount');
      expect(order).toHaveProperty('expiration');
      expect(order).toHaveProperty('nonce');
      expect(order).toHaveProperty('feeRateBps');
      expect(order).toHaveProperty('side');
      expect(order).toHaveProperty('signatureType');
      expect(order).toHaveProperty('signature');
    });

    it('should set correct side for BUY orders', async () => {
      const { OrderBuilder, OrderSideEnum } = await import(
        '../../src/clients/order-builder.js'
      );

      const builder = new OrderBuilder(createTestSigner());

      const order = await builder.createOrder({
        tokenId: '123',
        price: 0.5,
        size: 100,
        side: 'BUY',
        tickSize: '0.01',
      });

      expect(order.side).toBe(OrderSideEnum.BUY);
    });

    it('should set correct side for SELL orders', async () => {
      const { OrderBuilder, OrderSideEnum } = await import(
        '../../src/clients/order-builder.js'
      );

      const builder = new OrderBuilder(createTestSigner());

      const order = await builder.createOrder({
        tokenId: '123',
        price: 0.5,
        size: 100,
        side: 'SELL',
        tickSize: '0.01',
      });

      expect(order.side).toBe(OrderSideEnum.SELL);
    });

    it('should set taker to zero address', async () => {
      const { OrderBuilder } = await import('../../src/clients/order-builder.js');

      const builder = new OrderBuilder(createTestSigner());

      const order = await builder.createOrder({
        tokenId: '123',
        price: 0.5,
        size: 100,
        side: 'BUY',
        tickSize: '0.01',
      });

      expect(order.taker).toBe(ethers.ZeroAddress);
    });

    it('should use default expiration of 1 year', async () => {
      const { OrderBuilder } = await import('../../src/clients/order-builder.js');

      const builder = new OrderBuilder(createTestSigner());
      const before = Math.floor(Date.now() / 1000);

      const order = await builder.createOrder({
        tokenId: '123',
        price: 0.5,
        size: 100,
        side: 'BUY',
        tickSize: '0.01',
      });

      const expiration = parseInt(order.expiration);
      const oneYear = 365 * 24 * 60 * 60;

      // Expiration should be roughly 1 year from now
      expect(expiration).toBeGreaterThanOrEqual(before + oneYear - 10);
      expect(expiration).toBeLessThanOrEqual(before + oneYear + 10);
    });

    it('should use custom expiration when provided', async () => {
      const { OrderBuilder } = await import('../../src/clients/order-builder.js');

      const builder = new OrderBuilder(createTestSigner());
      const customExpiration = 1700000000;

      const order = await builder.createOrder({
        tokenId: '123',
        price: 0.5,
        size: 100,
        side: 'BUY',
        tickSize: '0.01',
        expiration: customExpiration,
      });

      expect(order.expiration).toBe(customExpiration.toString());
    });

    it('should calculate amounts correctly for BUY', async () => {
      const { OrderBuilder } = await import('../../src/clients/order-builder.js');

      const builder = new OrderBuilder(createTestSigner());

      const order = await builder.createOrder({
        tokenId: '123',
        price: 0.5,
        size: 100,
        side: 'BUY',
        tickSize: '0.01',
      });

      // BUY: takerAmount = size (tokens to receive)
      // makerAmount = price * size (USDC to pay)
      const takerAmount = BigInt(order.takerAmount);
      const makerAmount = BigInt(order.makerAmount);

      // Both should be scaled by 10^6
      expect(takerAmount).toBe(BigInt(100 * 1e6)); // 100 tokens
      expect(makerAmount).toBe(BigInt(50 * 1e6)); // 0.5 * 100 = 50 USDC
    });

    it('should calculate amounts correctly for SELL', async () => {
      const { OrderBuilder } = await import('../../src/clients/order-builder.js');

      const builder = new OrderBuilder(createTestSigner());

      const order = await builder.createOrder({
        tokenId: '123',
        price: 0.5,
        size: 100,
        side: 'SELL',
        tickSize: '0.01',
      });

      // SELL: makerAmount = size (tokens to give)
      // takerAmount = price * size (USDC to receive)
      const makerAmount = BigInt(order.makerAmount);
      const takerAmount = BigInt(order.takerAmount);

      expect(makerAmount).toBe(BigInt(100 * 1e6)); // 100 tokens
      expect(takerAmount).toBe(BigInt(50 * 1e6)); // 0.5 * 100 = 50 USDC
    });

    it('should generate unique salts', async () => {
      const { OrderBuilder } = await import('../../src/clients/order-builder.js');

      const builder = new OrderBuilder(createTestSigner());

      const order1 = await builder.createOrder({
        tokenId: '123',
        price: 0.5,
        size: 100,
        side: 'BUY',
        tickSize: '0.01',
      });

      const order2 = await builder.createOrder({
        tokenId: '123',
        price: 0.5,
        size: 100,
        side: 'BUY',
        tickSize: '0.01',
      });

      expect(order1.salt).not.toBe(order2.salt);
    });

    it('should generate valid EIP-712 signature', async () => {
      const { OrderBuilder } = await import('../../src/clients/order-builder.js');

      const builder = new OrderBuilder(createTestSigner());

      const order = await builder.createOrder({
        tokenId: '123',
        price: 0.5,
        size: 100,
        side: 'BUY',
        tickSize: '0.01',
      });

      // Signature should be 65 bytes (130 hex chars + 0x)
      expect(order.signature).toMatch(/^0x[a-fA-F0-9]{130}$/);
    });
  });

  describe('createOrders (batch)', () => {
    it('should create multiple orders', async () => {
      const { OrderBuilder } = await import('../../src/clients/order-builder.js');

      const builder = new OrderBuilder(createTestSigner());

      const orders = await builder.createOrders([
        { tokenId: '123', price: 0.5, size: 100, side: 'BUY', tickSize: '0.01' },
        { tokenId: '456', price: 0.6, size: 50, side: 'SELL', tickSize: '0.01' },
      ]);

      expect(orders).toHaveLength(2);
      expect(orders[0].tokenId).toBe('123');
      expect(orders[1].tokenId).toBe('456');
    });

    it('should handle empty array', async () => {
      const { OrderBuilder } = await import('../../src/clients/order-builder.js');

      const builder = new OrderBuilder(createTestSigner());
      const orders = await builder.createOrders([]);

      expect(orders).toHaveLength(0);
    });
  });
});

describe('Singleton behavior', () => {
  it('should create OrderBuilder with valid signer', async () => {
    const { OrderBuilder } = await import('../../src/clients/order-builder.js');

    // Test that OrderBuilder can be instantiated with a valid signer
    const TEST_KEY = '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef';
    const signer = new EoaSigner(TEST_KEY);
    const builder = new OrderBuilder(signer);

    expect(builder.getAddress()).toMatch(/^0x[a-fA-F0-9]{40}$/);
  });
});
