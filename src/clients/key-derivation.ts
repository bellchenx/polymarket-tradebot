/**
 * API Key Derivation for Polymarket
 *
 * Derives L2 API credentials from a wallet private key.
 * This matches the official py-clob-client/clob-client implementation.
 */

import { ethers } from 'ethers';
import { createChildLogger } from '../logger.js';
import { CLOB_REST_URL } from '../config.js';
import { CredentialError, sanitizeErrorMessage } from '../errors.js';
import type { L2Credentials } from './types.js';

const logger = createChildLogger({ module: 'key-derivation' });

// Message to sign for deriving API key
const DERIVE_API_KEY_MESSAGE = 'I want to derive my Polymarket API key';

// Nonce for creating new API keys
const CREATE_API_KEY_NONCE = 0;

interface DeriveApiKeyResponse {
  apiKey: string;
  secret: string;
  passphrase: string;
}

interface CreateApiKeyResponse {
  apiKey: string;
  secret: string;
  passphrase: string;
}

/**
 * Sign a message for API key derivation
 */
async function signMessage(wallet: ethers.Wallet, message: string): Promise<string> {
  return wallet.signMessage(message);
}

/**
 * Build L1 authentication headers for key derivation endpoints
 */
function buildL1Headers(
  timestamp: string,
  signature: string,
  address: string,
  nonce?: number
): Record<string, string> {
  const headers: Record<string, string> = {
    'POLY_ADDRESS': address,
    'POLY_SIGNATURE': signature,
    'POLY_TIMESTAMP': timestamp,
    'POLY_NONCE': (nonce ?? 0).toString(),
  };
  return headers;
}

/**
 * Create new API credentials by signing a nonce
 *
 * This creates fresh credentials associated with your wallet.
 * Use this if you don't have existing credentials.
 */
export async function createApiKey(
  privateKey: string,
  nonce: number = CREATE_API_KEY_NONCE
): Promise<L2Credentials> {
  const wallet = new ethers.Wallet(privateKey);
  const address = wallet.address;
  const timestamp = Math.floor(Date.now() / 1000).toString();

  // Sign the nonce for new key creation
  const messageToSign = `${timestamp}${nonce}`;
  const signature = await signMessage(wallet, messageToSign);

  logger.info({ address }, 'Creating new API key');

  const response = await fetch(`${CLOB_REST_URL}/auth/api-key`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildL1Headers(timestamp, signature, address, nonce),
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new CredentialError(
      `Failed to create API key: ${response.status} ${sanitizeErrorMessage(errorText)}`
    );
  }

  const data = await response.json() as CreateApiKeyResponse;

  logger.info({ address }, 'API key created successfully');

  return {
    apiKey: data.apiKey,
    secret: data.secret,
    passphrase: data.passphrase,
  };
}

/**
 * Derive API credentials from a wallet private key
 *
 * This retrieves existing credentials associated with your wallet.
 * Use this if you've already created credentials before.
 */
export async function deriveApiKey(privateKey: string): Promise<L2Credentials> {
  const wallet = new ethers.Wallet(privateKey);
  const address = wallet.address;
  const timestamp = Math.floor(Date.now() / 1000).toString();

  // Sign the derive message
  const signature = await signMessage(wallet, DERIVE_API_KEY_MESSAGE);

  logger.info({ address }, 'Deriving API key');

  const response = await fetch(`${CLOB_REST_URL}/auth/derive-api-key`, {
    method: 'GET',
    headers: {
      ...buildL1Headers(timestamp, signature, address),
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new CredentialError(
      `Failed to derive API key: ${response.status} ${sanitizeErrorMessage(errorText)}`
    );
  }

  const data = await response.json() as DeriveApiKeyResponse;

  logger.info({ address }, 'API key derived successfully');

  return {
    apiKey: data.apiKey,
    secret: data.secret,
    passphrase: data.passphrase,
  };
}

/**
 * Create or derive API credentials
 *
 * Attempts to create new credentials first, then falls back to deriving existing ones.
 */
export async function createOrDeriveApiKey(privateKey: string): Promise<L2Credentials> {
  try {
    // Try to create new key first
    return await createApiKey(privateKey);
  } catch (createError) {
    logger.info('Create API key failed, trying to derive existing key');

    try {
      // Fall back to deriving existing key
      return await deriveApiKey(privateKey);
    } catch (deriveError) {
      // Sanitize error messages to avoid leaking sensitive data
      const createMsg = sanitizeErrorMessage(
        createError instanceof Error ? createError.message : String(createError)
      );
      const deriveMsg = sanitizeErrorMessage(
        deriveError instanceof Error ? deriveError.message : String(deriveError)
      );

      logger.error(
        { createError: createMsg, deriveError: deriveMsg },
        'Failed to create or derive API key'
      );

      throw new CredentialError(
        `Failed to obtain API credentials. Create: ${createMsg}, Derive: ${deriveMsg}`
      );
    }
  }
}

/**
 * Get all API keys associated with an address
 */
export async function getApiKeys(privateKey: string): Promise<Array<{ apiKey: string; createdAt: string }>> {
  const wallet = new ethers.Wallet(privateKey);
  const address = wallet.address;
  const timestamp = Math.floor(Date.now() / 1000).toString();

  const signature = await signMessage(wallet, timestamp);

  const response = await fetch(`${CLOB_REST_URL}/auth/api-keys`, {
    method: 'GET',
    headers: {
      ...buildL1Headers(timestamp, signature, address),
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new CredentialError(
      `Failed to get API keys: ${response.status} ${sanitizeErrorMessage(errorText)}`
    );
  }

  return response.json() as Promise<Array<{ apiKey: string; createdAt: string }>>;
}

/**
 * Delete an API key
 */
export async function deleteApiKey(privateKey: string, apiKeyToDelete: string): Promise<void> {
  const wallet = new ethers.Wallet(privateKey);
  const address = wallet.address;
  const timestamp = Math.floor(Date.now() / 1000).toString();

  const signature = await signMessage(wallet, timestamp);

  const response = await fetch(`${CLOB_REST_URL}/auth/api-key`, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      ...buildL1Headers(timestamp, signature, address),
    },
    body: JSON.stringify({ apiKey: apiKeyToDelete }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new CredentialError(
      `Failed to delete API key: ${response.status} ${sanitizeErrorMessage(errorText)}`
    );
  }

  logger.info({ apiKey: apiKeyToDelete.slice(0, 8) + '...' }, 'API key deleted');
}

/**
 * Get the wallet address from a private key
 */
export function getAddressFromPrivateKey(privateKey: string): string {
  const wallet = new ethers.Wallet(privateKey);
  return wallet.address;
}

// =============================================================================
// Signer-based API Key Functions (for Turnkey support)
// =============================================================================

import type { Signer } from './signer.js';

/**
 * Create new API credentials using a Signer
 */
export async function createApiKeyWithSigner(
  signer: Signer,
  nonce: number = CREATE_API_KEY_NONCE
): Promise<L2Credentials> {
  const address = signer.getAddress();
  const timestamp = Math.floor(Date.now() / 1000).toString();

  // Sign the nonce for new key creation
  const messageToSign = `${timestamp}${nonce}`;
  const signature = await signer.signMessage(messageToSign);

  logger.info({ address }, 'Creating new API key via signer');

  const response = await fetch(`${CLOB_REST_URL}/auth/api-key`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildL1Headers(timestamp, signature, address, nonce),
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new CredentialError(
      `Failed to create API key: ${response.status} ${sanitizeErrorMessage(errorText)}`
    );
  }

  const data = await response.json() as CreateApiKeyResponse;

  logger.info({ address }, 'API key created successfully via signer');

  return {
    apiKey: data.apiKey,
    secret: data.secret,
    passphrase: data.passphrase,
  };
}

/**
 * Derive API credentials using a Signer
 */
export async function deriveApiKeyWithSigner(signer: Signer): Promise<L2Credentials> {
  const address = signer.getAddress();
  const timestamp = Math.floor(Date.now() / 1000).toString();

  // Sign the derive message
  const signature = await signer.signMessage(DERIVE_API_KEY_MESSAGE);

  logger.info({ address }, 'Deriving API key via signer');

  const response = await fetch(`${CLOB_REST_URL}/auth/derive-api-key`, {
    method: 'GET',
    headers: {
      ...buildL1Headers(timestamp, signature, address),
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new CredentialError(
      `Failed to derive API key: ${response.status} ${sanitizeErrorMessage(errorText)}`
    );
  }

  const data = await response.json() as DeriveApiKeyResponse;

  logger.info({ address }, 'API key derived successfully via signer');

  return {
    apiKey: data.apiKey,
    secret: data.secret,
    passphrase: data.passphrase,
  };
}

/**
 * Create or derive API credentials using a Signer
 *
 * Attempts to create new credentials first, then falls back to deriving existing ones.
 */
export async function createOrDeriveApiKeyWithSigner(signer: Signer): Promise<L2Credentials> {
  try {
    // Try to create new key first
    return await createApiKeyWithSigner(signer);
  } catch (createError) {
    logger.info('Create API key failed, trying to derive existing key');

    try {
      // Fall back to deriving existing key
      return await deriveApiKeyWithSigner(signer);
    } catch (deriveError) {
      // Sanitize error messages to avoid leaking sensitive data
      const createMsg = sanitizeErrorMessage(
        createError instanceof Error ? createError.message : String(createError)
      );
      const deriveMsg = sanitizeErrorMessage(
        deriveError instanceof Error ? deriveError.message : String(deriveError)
      );

      logger.error(
        { createError: createMsg, deriveError: deriveMsg },
        'Failed to create or derive API key via signer'
      );

      throw new CredentialError(
        `Failed to obtain API credentials. Create: ${createMsg}, Derive: ${deriveMsg}`
      );
    }
  }
}
