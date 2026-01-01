/**
 * Order Builder for Polymarket CLOB
 *
 * Implements EIP-712 typed data signing for order placement.
 * Based on the official @polymarket/order-utils implementation.
 */

import { ethers } from 'ethers';
import { getPrivateKey } from '../config.js';
import { createChildLogger } from '../logger.js';
import { calculateOrderAmounts, createSingleton } from '../utils.js';
import type { OrderSide, TickSize, SignedOrderData } from './types.js';

const logger = createChildLogger({ module: 'order-builder' });

// Chain IDs
export const POLYGON_CHAIN_ID = 137;
export const AMOY_CHAIN_ID = 80002; // Polygon testnet

// Contract addresses on Polygon mainnet
export const CTF_EXCHANGE_ADDRESS = '0x4bFb41d5B3570DeFd03C39a9A4D8dE6Bd8B8982E';
export const NEG_RISK_CTF_EXCHANGE_ADDRESS = '0xC5d563A36AE78145C45a50134d48A1215220f80a';
export const NEG_RISK_ADAPTER_ADDRESS = '0xd91E80cF2E7be2e162c6513ceD06f1dD0dA35296';
export const USDC_ADDRESS = '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174';
export const CONDITIONAL_TOKENS_ADDRESS = '0x4D97DCd97eC945f40cF65F87097ACe5EA0476045';

// EIP-712 Domain
const EIP712_DOMAIN = {
  name: 'Polymarket CTF Exchange',
  version: '1',
  chainId: POLYGON_CHAIN_ID,
};

// EIP-712 Types for Order
const ORDER_TYPES = {
  Order: [
    { name: 'salt', type: 'uint256' },
    { name: 'maker', type: 'address' },
    { name: 'signer', type: 'address' },
    { name: 'taker', type: 'address' },
    { name: 'tokenId', type: 'uint256' },
    { name: 'makerAmount', type: 'uint256' },
    { name: 'takerAmount', type: 'uint256' },
    { name: 'expiration', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'feeRateBps', type: 'uint256' },
    { name: 'side', type: 'uint8' },
    { name: 'signatureType', type: 'uint8' },
  ],
};

// Order sides (matching contract enum)
export enum OrderSideEnum {
  BUY = 0,
  SELL = 1,
}

// Signature types
export enum SignatureType {
  EOA = 0, // Standard externally owned account
  POLY_PROXY = 1, // Polymarket proxy wallet
  POLY_GNOSIS_SAFE = 2, // Gnosis Safe
}

export interface OrderData {
  salt: string;
  maker: string;
  signer: string;
  taker: string;
  tokenId: string;
  makerAmount: string;
  takerAmount: string;
  expiration: string;
  nonce: string;
  feeRateBps: string;
  side: OrderSideEnum;
  signatureType: SignatureType;
}

export interface CreateOrderParams {
  tokenId: string;
  price: number;
  size: number;
  side: OrderSide;
  feeRateBps?: number;
  nonce?: string;
  expiration?: number; // Unix timestamp, defaults to 1 year from now
  tickSize: TickSize;
  negRisk?: boolean;
}

/**
 * Generate a random salt for order uniqueness
 * Uses cryptographically secure random bytes
 */
function generateSalt(): string {
  const bytes = ethers.randomBytes(32);
  return ethers.toBigInt(bytes).toString();
}

/**
 * Generate a cryptographically secure nonce
 * Uses random bytes instead of timestamp for unpredictability
 */
function generateNonce(): string {
  // Use 8 bytes (64 bits) for nonce - sufficient uniqueness while staying within safe integer range
  const bytes = ethers.randomBytes(8);
  return ethers.toBigInt(bytes).toString();
}

// Note: Rounding configuration and amount calculation moved to utils.ts

/**
 * Get the exchange address based on neg_risk status
 */
function getExchangeAddress(negRisk: boolean): string {
  return negRisk ? NEG_RISK_CTF_EXCHANGE_ADDRESS : CTF_EXCHANGE_ADDRESS;
}

/**
 * OrderBuilder class for creating and signing orders
 */
export class OrderBuilder {
  private readonly wallet: ethers.Wallet;
  private readonly chainId: number;
  private readonly signatureType: SignatureType;
  private readonly funderAddress?: string;

  constructor(
    privateKey: string,
    chainId: number = POLYGON_CHAIN_ID,
    signatureType: SignatureType = SignatureType.EOA,
    funderAddress?: string
  ) {
    this.wallet = new ethers.Wallet(privateKey);
    this.chainId = chainId;
    this.signatureType = signatureType;
    this.funderAddress = funderAddress;
  }

  /**
   * Get the signer's Ethereum address
   * This is the address that signs orders
   * @returns The wallet's Ethereum address (0x...)
   */
  getAddress(): string {
    return this.wallet.address;
  }

  /**
   * Get the maker address for orders
   * If a funder address is configured (for proxy wallets), returns that.
   * Otherwise, returns the signer's address.
   * @returns The maker Ethereum address (0x...)
   */
  getMakerAddress(): string {
    return this.funderAddress ?? this.wallet.address;
  }

  /**
   * Create and sign an order
   * Returns SignedOrderData in the format required by the CLOB API
   */
  async createOrder(params: CreateOrderParams): Promise<SignedOrderData> {
    const {
      tokenId,
      price,
      size,
      side,
      feeRateBps = 0,
      nonce = generateNonce(),
      expiration = Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60, // 1 year
      tickSize,
      negRisk = false,
    } = params;

    // Calculate amounts using consolidated utility
    const { makerAmount, takerAmount } = calculateOrderAmounts(price, size, side, tickSize);

    // Build order data
    const orderData: OrderData = {
      salt: generateSalt(),
      maker: this.getMakerAddress(),
      signer: this.wallet.address,
      taker: ethers.ZeroAddress, // Anyone can fill
      tokenId,
      makerAmount,
      takerAmount,
      expiration: expiration.toString(),
      nonce,
      feeRateBps: feeRateBps.toString(),
      side: side === 'BUY' ? OrderSideEnum.BUY : OrderSideEnum.SELL,
      signatureType: this.signatureType,
    };

    // Sign the order using EIP-712
    const signature = await this.signOrder(orderData, negRisk);

    logger.debug(
      {
        tokenId,
        side,
        price,
        size,
        makerAmount,
        takerAmount,
      },
      'Order created and signed'
    );

    // Return in SignedOrderData format for the CLOB API
    return {
      salt: orderData.salt,
      maker: orderData.maker,
      signer: orderData.signer,
      taker: orderData.taker,
      tokenId: orderData.tokenId,
      makerAmount: orderData.makerAmount,
      takerAmount: orderData.takerAmount,
      expiration: orderData.expiration,
      nonce: orderData.nonce,
      feeRateBps: orderData.feeRateBps,
      side: orderData.side,
      signatureType: orderData.signatureType,
      signature,
    };
  }

  /**
   * Sign order data using EIP-712
   */
  private async signOrder(orderData: OrderData, negRisk: boolean): Promise<string> {
    const domain = {
      ...EIP712_DOMAIN,
      chainId: this.chainId,
      verifyingContract: getExchangeAddress(negRisk),
    };

    // Convert order data to proper types for signing
    const typedData = {
      salt: BigInt(orderData.salt),
      maker: orderData.maker,
      signer: orderData.signer,
      taker: orderData.taker,
      tokenId: BigInt(orderData.tokenId),
      makerAmount: BigInt(orderData.makerAmount),
      takerAmount: BigInt(orderData.takerAmount),
      expiration: BigInt(orderData.expiration),
      nonce: BigInt(orderData.nonce),
      feeRateBps: BigInt(orderData.feeRateBps),
      side: orderData.side,
      signatureType: orderData.signatureType,
    };

    const signature = await this.wallet.signTypedData(domain, ORDER_TYPES, typedData);

    return signature;
  }

  /**
   * Create multiple orders (for batch submission)
   */
  async createOrders(paramsArray: CreateOrderParams[]): Promise<SignedOrderData[]> {
    return Promise.all(paramsArray.map(params => this.createOrder(params)));
  }
}

// Singleton using createSingleton pattern
const orderBuilderSingleton = createSingleton(
  () => {
    // Load private key on-demand (throws CredentialError if not configured)
    const privateKey = getPrivateKey();
    return new OrderBuilder(privateKey, POLYGON_CHAIN_ID, SignatureType.EOA);
  }
);

/**
 * Get or create the order builder singleton
 * Private key is loaded on-demand from environment for security
 */
export const getOrderBuilder = orderBuilderSingleton.get;

/**
 * Reset the order builder singleton (for testing or key rotation)
 */
export const resetOrderBuilder = orderBuilderSingleton.reset;
