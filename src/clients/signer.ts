/**
 * Signer Interface for Polymarket Order Signing
 *
 * This interface abstracts the signing mechanism, allowing different
 * implementations:
 * - EoaSigner: Local private key signing (legacy)
 * - TurnkeySigner: Remote signing via Turnkey (recommended)
 *
 * All implementations must support EIP-712 typed data signing.
 */

import { ethers } from 'ethers';

/**
 * EIP-712 Domain for typed data signing
 */
export interface TypedDataDomain {
  name?: string;
  version?: string;
  chainId?: number;
  verifyingContract?: string;
  salt?: string;
}

/**
 * EIP-712 Type definition
 */
export interface TypedDataField {
  name: string;
  type: string;
}

/**
 * Signer interface for EIP-712 typed data signing
 */
export interface Signer {
  /**
   * Sign EIP-712 typed data
   *
   * @param domain - EIP-712 domain (name, version, chainId, verifyingContract)
   * @param types - Type definitions for the structured data
   * @param value - The actual data to sign
   * @returns The signature as a hex string (0x prefixed)
   */
  signTypedData(
    domain: TypedDataDomain,
    types: Record<string, TypedDataField[]>,
    value: Record<string, unknown>
  ): Promise<string>;

  /**
   * Get the signer's Ethereum address
   *
   * @returns The Ethereum address (0x prefixed, checksummed)
   */
  getAddress(): string;

  /**
   * Sign a message (used for API credential derivation)
   *
   * @param message - The message to sign
   * @returns The signature as a hex string
   */
  signMessage(message: string): Promise<string>;
}

/**
 * EOA Signer - Local private key signing
 *
 * This wraps ethers.Wallet for backward compatibility.
 * Use TurnkeySigner instead for production.
 */
export class EoaSigner implements Signer {
  private readonly wallet: ethers.Wallet;

  constructor(privateKey: string) {
    this.wallet = new ethers.Wallet(privateKey);
  }

  async signTypedData(
    domain: TypedDataDomain,
    types: Record<string, TypedDataField[]>,
    value: Record<string, unknown>
  ): Promise<string> {
    return this.wallet.signTypedData(domain, types, value);
  }

  getAddress(): string {
    return this.wallet.address;
  }

  async signMessage(message: string): Promise<string> {
    return this.wallet.signMessage(message);
  }
}
