import crypto from 'crypto';
import { getConfig } from '../config.js';
import { AuthError } from '../errors.js';
import type { L2Credentials, L2Headers } from './types.js';

/**
 * Convert standard base64 to URL-safe base64
 * Replaces + with - and / with _ per official Polymarket implementation
 */
function toUrlSafeBase64(base64: string): string {
  return base64.replace(/\+/g, '-').replace(/\//g, '_');
}

/**
 * Generate L2 authentication headers for CLOB API requests
 *
 * The CLOB API uses HMAC-SHA256 for request signing:
 * - POLY_SIGNATURE = HMAC-SHA256(secret, timestamp + method + path + body)
 * - Signature uses URL-safe base64 encoding per official spec
 */
export function generateL2Headers(
  method: string,
  path: string,
  body?: string,
  timestamp?: string
): L2Headers {
  const config = getConfig();

  // Validate credentials are present
  if (!config.poly.secret) {
    throw new AuthError('API secret not configured. Set POLY_SECRET in .env');
  }
  if (!config.poly.apiKey) {
    throw new AuthError('API key not configured. Set POLY_API_KEY in .env');
  }
  if (!config.poly.address) {
    throw new AuthError('Wallet address not configured. Set POLY_ADDRESS in .env');
  }

  const ts = timestamp ?? Math.floor(Date.now() / 1000).toString();

  // Build the message to sign
  // Format: timestamp + method + path + body
  const message = ts + method.toUpperCase() + path + (body ?? '');

  // Create HMAC-SHA256 signature with URL-safe base64 encoding
  const signature = crypto
    .createHmac('sha256', config.poly.secret)
    .update(message)
    .digest('base64');

  // Convert to URL-safe base64 per official implementation
  const urlSafeSignature = toUrlSafeBase64(signature);

  return {
    'POLY-ADDRESS': config.poly.address,
    'POLY-SIGNATURE': urlSafeSignature,
    'POLY-TIMESTAMP': ts,
    'POLY-API-KEY': config.poly.apiKey,
    'POLY-PASSPHRASE': config.poly.passphrase,
  };
}

/**
 * Get credentials for WebSocket authentication
 * @throws {AuthError} if credentials are not configured
 */
export function getWSAuthCredentials(): L2Credentials {
  const config = getConfig();

  // Validate credentials are present
  if (!config.poly.apiKey) {
    throw new AuthError('API key not configured for WebSocket auth. Set POLY_API_KEY in .env');
  }
  if (!config.poly.secret) {
    throw new AuthError('API secret not configured for WebSocket auth. Set POLY_SECRET in .env');
  }
  if (!config.poly.passphrase) {
    throw new AuthError('Passphrase not configured for WebSocket auth. Set POLY_PASSPHRASE in .env');
  }

  return {
    apiKey: config.poly.apiKey,
    secret: config.poly.secret,
    passphrase: config.poly.passphrase,
  };
}

/**
 * Verify that L2 credentials are configured
 */
export function hasL2Credentials(): boolean {
  const config = getConfig();
  return !!(
    config.poly.address &&
    config.poly.apiKey &&
    config.poly.secret &&
    config.poly.passphrase
  );
}
