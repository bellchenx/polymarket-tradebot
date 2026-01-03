/**
 * Turnkey Signer for Polymarket
 *
 * Implements the Signer interface using Turnkey's secure remote signing.
 * Private keys are stored in AWS Nitro Enclaves and never exposed.
 *
 * @see https://docs.turnkey.com
 */

import { Turnkey } from '@turnkey/sdk-server';
import { createAccount } from '@turnkey/viem';
import type { LocalAccount } from 'viem';
import { getTurnkeyConfig } from '../config.js';
import { createChildLogger } from '../logger.js';
import type { Signer, TypedDataDomain, TypedDataField } from './signer.js';

const logger = createChildLogger({ module: 'turnkey-signer' });

/**
 * Turnkey Signer - Remote signing via Turnkey's secure enclaves
 *
 * This signer sends signing requests to Turnkey's API, where the actual
 * signing happens inside secure AWS Nitro Enclaves. The private key
 * never leaves the enclave.
 */
export class TurnkeySigner implements Signer {
  private readonly account: LocalAccount;
  private readonly walletAddress: string;

  private constructor(account: LocalAccount, walletAddress: string) {
    this.account = account;
    this.walletAddress = walletAddress;
  }

  /**
   * Create a new TurnkeySigner from configuration
   *
   * @returns A configured TurnkeySigner instance
   * @throws Error if Turnkey is not configured
   */
  static async create(): Promise<TurnkeySigner> {
    const config = getTurnkeyConfig();

    logger.info(
      { walletAddress: config.walletAddress, organizationId: config.organizationId },
      'Initializing Turnkey signer'
    );

    // Initialize Turnkey client
    const turnkey = new Turnkey({
      apiBaseUrl: 'https://api.turnkey.com',
      apiPrivateKey: config.apiPrivateKey,
      apiPublicKey: config.apiPublicKey,
      defaultOrganizationId: config.organizationId,
    });

    // Create a viem account that signs via Turnkey
    const account = await createAccount({
      client: turnkey.apiClient(),
      organizationId: config.organizationId,
      signWith: config.walletAddress,
    });

    logger.info({ walletAddress: config.walletAddress }, 'Turnkey signer initialized');

    return new TurnkeySigner(account, config.walletAddress);
  }

  /**
   * Sign EIP-712 typed data via Turnkey
   */
  async signTypedData(
    domain: TypedDataDomain,
    types: Record<string, TypedDataField[]>,
    value: Record<string, unknown>
  ): Promise<string> {
    logger.debug({ domain: domain.name }, 'Signing typed data via Turnkey');

    // Determine the primary type (first type that's not EIP712Domain)
    const primaryType = Object.keys(types).find(t => t !== 'EIP712Domain') ?? 'Order';

    const signature = await this.account.signTypedData({
      domain: {
        name: domain.name,
        version: domain.version,
        chainId: domain.chainId ? BigInt(domain.chainId) : undefined,
        verifyingContract: domain.verifyingContract as `0x${string}` | undefined,
        salt: domain.salt as `0x${string}` | undefined,
      },
      types,
      primaryType,
      message: value,
    });

    logger.debug('Typed data signed successfully via Turnkey');

    return signature;
  }

  /**
   * Get the signer's Ethereum address
   */
  getAddress(): string {
    return this.walletAddress;
  }

  /**
   * Sign a message via Turnkey
   */
  async signMessage(message: string): Promise<string> {
    logger.debug('Signing message via Turnkey');

    const signature = await this.account.signMessage({
      message,
    });

    logger.debug('Message signed successfully via Turnkey');

    return signature;
  }
}
