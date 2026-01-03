/**
 * Credential Manager for Polymarket L2 API
 *
 * Automatically derives and caches L2 credentials using a Signer.
 * Supports both Turnkey (recommended) and local private key.
 */

import { createChildLogger } from '../logger.js';
import {
  getPrivateKey,
  hasPrivateKey,
  hasTurnkeyConfig,
} from '../config.js';
import {
  createOrDeriveApiKey,
  getAddressFromPrivateKey,
  createOrDeriveApiKeyWithSigner,
} from './key-derivation.js';
import type { L2Credentials } from './types.js';
import type { Signer } from './signer.js';

const logger = createChildLogger({ module: 'credential-manager' });

interface CachedCredentials extends L2Credentials {
  address: string;
}

let cachedCredentials: CachedCredentials | null = null;
let derivationPromise: Promise<CachedCredentials> | null = null;

/**
 * Get L2 credentials, deriving them if necessary.
 * Credentials are cached after first derivation.
 *
 * Prefers Turnkey if configured, falls back to local private key.
 *
 * @throws Error if no signing method is configured or derivation fails
 */
export async function getCredentials(): Promise<CachedCredentials> {
  // Return cached credentials if available
  if (cachedCredentials) {
    return cachedCredentials;
  }

  // If derivation is already in progress, wait for it
  if (derivationPromise) {
    return derivationPromise;
  }

  // Start new derivation
  derivationPromise = deriveCredentials();

  try {
    cachedCredentials = await derivationPromise;
    return cachedCredentials;
  } finally {
    derivationPromise = null;
  }
}

/**
 * Derive credentials using the best available method
 */
async function deriveCredentials(): Promise<CachedCredentials> {
  // Prefer Turnkey if configured
  if (hasTurnkeyConfig()) {
    return deriveWithTurnkey();
  }

  // Fall back to local private key
  if (hasPrivateKey()) {
    return deriveWithPrivateKey();
  }

  throw new Error(
    'No signing method configured. Set either Turnkey credentials (TURNKEY_*) or POLY_PRIVATE_KEY in .env'
  );
}

/**
 * Derive credentials using Turnkey
 */
async function deriveWithTurnkey(): Promise<CachedCredentials> {
  // Dynamic import to avoid loading Turnkey deps if not needed
  const { TurnkeySigner } = await import('./turnkey-signer.js');

  logger.info('Deriving L2 API credentials via Turnkey...');

  const signer = await TurnkeySigner.create();
  const address = signer.getAddress();

  const credentials = await createOrDeriveApiKeyWithSigner(signer);

  logger.info({ address }, 'L2 API credentials derived successfully via Turnkey');

  return {
    address,
    ...credentials,
  };
}

/**
 * Derive credentials using local private key
 */
async function deriveWithPrivateKey(): Promise<CachedCredentials> {
  const privateKey = getPrivateKey();
  const address = getAddressFromPrivateKey(privateKey);

  logger.info({ address }, 'Deriving L2 API credentials via local key...');

  const credentials = await createOrDeriveApiKey(privateKey);

  logger.info({ address }, 'L2 API credentials derived successfully');

  return {
    address,
    ...credentials,
  };
}

/**
 * Check if credentials are available (either cached or can be derived)
 */
export function canDeriveCredentials(): boolean {
  return cachedCredentials !== null || hasTurnkeyConfig() || hasPrivateKey();
}

/**
 * Check if credentials are already cached
 */
export function hasCredentialsCached(): boolean {
  return cachedCredentials !== null;
}

/**
 * Clear cached credentials (for testing or re-derivation)
 */
export function clearCredentialsCache(): void {
  cachedCredentials = null;
  derivationPromise = null;
}

/**
 * Pre-derive credentials during startup.
 * Call this early in app initialization to derive credentials upfront.
 */
export async function initializeCredentials(): Promise<void> {
  if (!hasTurnkeyConfig() && !hasPrivateKey()) {
    logger.warn('No signing method configured - credentials will not be auto-derived');
    return;
  }

  try {
    await getCredentials();
  } catch (error) {
    logger.error({ error }, 'Failed to initialize credentials');
    throw error;
  }
}

/**
 * Get credentials using a specific signer (for advanced use)
 */
export async function getCredentialsWithSigner(signer: Signer): Promise<CachedCredentials> {
  const address = signer.getAddress();

  logger.info({ address }, 'Deriving L2 API credentials with custom signer...');

  const credentials = await createOrDeriveApiKeyWithSigner(signer);

  logger.info({ address }, 'L2 API credentials derived successfully');

  return {
    address,
    ...credentials,
  };
}
