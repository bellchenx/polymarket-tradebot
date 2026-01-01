/**
 * Unit Tests for auth.ts
 *
 * Tests HMAC authentication and credential handling.
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import crypto from 'crypto';

// Mock the config module before importing auth
vi.mock('../../src/config.js', () => ({
  getConfig: vi.fn(() => ({
    poly: {
      address: '0x1234567890123456789012345678901234567890',
      apiKey: 'test-api-key',
      secret: 'test-secret',
      passphrase: 'test-passphrase',
    },
  })),
}));

import { generateL2Headers, getWSAuthCredentials, hasL2Credentials } from '../../src/clients/auth.js';
import { getConfig } from '../../src/config.js';
import { AuthError } from '../../src/errors.js';

describe('generateL2Headers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should generate correct headers structure', () => {
    const headers = generateL2Headers('GET', '/markets');

    expect(headers).toHaveProperty('POLY-ADDRESS');
    expect(headers).toHaveProperty('POLY-SIGNATURE');
    expect(headers).toHaveProperty('POLY-TIMESTAMP');
    expect(headers).toHaveProperty('POLY-API-KEY');
    expect(headers).toHaveProperty('POLY-PASSPHRASE');
  });

  it('should use provided timestamp', () => {
    const timestamp = '1234567890';
    const headers = generateL2Headers('GET', '/markets', undefined, timestamp);

    expect(headers['POLY-TIMESTAMP']).toBe(timestamp);
  });

  it('should generate URL-safe base64 signature', () => {
    const headers = generateL2Headers('GET', '/markets');
    const signature = headers['POLY-SIGNATURE'];

    // URL-safe base64 should not contain + or /
    expect(signature).not.toMatch(/\+/);
    expect(signature).not.toMatch(/\//);
  });

  it('should produce consistent signatures for same input', () => {
    const timestamp = '1234567890';

    const headers1 = generateL2Headers('GET', '/markets', undefined, timestamp);
    const headers2 = generateL2Headers('GET', '/markets', undefined, timestamp);

    expect(headers1['POLY-SIGNATURE']).toBe(headers2['POLY-SIGNATURE']);
  });

  it('should include body in signature when provided', () => {
    const timestamp = '1234567890';
    const body = '{"key": "value"}';

    const withBody = generateL2Headers('POST', '/orders', body, timestamp);
    const withoutBody = generateL2Headers('POST', '/orders', undefined, timestamp);

    expect(withBody['POLY-SIGNATURE']).not.toBe(withoutBody['POLY-SIGNATURE']);
  });

  it('should produce different signatures for different methods', () => {
    const timestamp = '1234567890';

    const getHeaders = generateL2Headers('GET', '/orders', undefined, timestamp);
    const postHeaders = generateL2Headers('POST', '/orders', undefined, timestamp);

    expect(getHeaders['POLY-SIGNATURE']).not.toBe(postHeaders['POLY-SIGNATURE']);
  });

  it('should produce different signatures for different paths', () => {
    const timestamp = '1234567890';

    const headers1 = generateL2Headers('GET', '/markets', undefined, timestamp);
    const headers2 = generateL2Headers('GET', '/orders', undefined, timestamp);

    expect(headers1['POLY-SIGNATURE']).not.toBe(headers2['POLY-SIGNATURE']);
  });

  it('should throw AuthError when secret is missing', () => {
    vi.mocked(getConfig).mockReturnValue({
      poly: {
        address: '0x1234567890123456789012345678901234567890',
        apiKey: 'test-api-key',
        secret: '',
        passphrase: 'test-passphrase',
      },
    } as ReturnType<typeof getConfig>);

    expect(() => generateL2Headers('GET', '/markets')).toThrow(AuthError);

    // Reset to default mock for subsequent tests
    vi.mocked(getConfig).mockReturnValue({
      poly: {
        address: '0x1234567890123456789012345678901234567890',
        apiKey: 'test-api-key',
        secret: 'test-secret',
        passphrase: 'test-passphrase',
      },
    } as ReturnType<typeof getConfig>);
  });

  it('should throw AuthError when API key is missing', () => {
    vi.mocked(getConfig).mockReturnValueOnce({
      poly: {
        address: '0x1234567890123456789012345678901234567890',
        apiKey: '',
        secret: 'test-secret',
        passphrase: 'test-passphrase',
      },
    } as ReturnType<typeof getConfig>);

    expect(() => generateL2Headers('GET', '/markets')).toThrow(AuthError);
  });

  it('should throw AuthError when address is missing', () => {
    vi.mocked(getConfig).mockReturnValueOnce({
      poly: {
        address: '',
        apiKey: 'test-api-key',
        secret: 'test-secret',
        passphrase: 'test-passphrase',
      },
    } as ReturnType<typeof getConfig>);

    expect(() => generateL2Headers('GET', '/markets')).toThrow(AuthError);
  });

  it('should uppercase method in signature', () => {
    const timestamp = '1234567890';

    // The implementation should normalize method to uppercase
    const lowerHeaders = generateL2Headers('get', '/markets', undefined, timestamp);
    const upperHeaders = generateL2Headers('GET', '/markets', undefined, timestamp);

    expect(lowerHeaders['POLY-SIGNATURE']).toBe(upperHeaders['POLY-SIGNATURE']);
  });
});

describe('HMAC Signature Verification', () => {
  it('should match expected HMAC-SHA256 signature format', () => {
    const secret = 'test-secret';
    const timestamp = '1234567890';
    const method = 'GET';
    const path = '/markets';
    const message = timestamp + method + path;

    // Calculate expected signature
    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(message)
      .digest('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');

    // Get actual signature from function
    vi.mocked(getConfig).mockReturnValueOnce({
      poly: {
        address: '0x1234567890123456789012345678901234567890',
        apiKey: 'test-api-key',
        secret: secret,
        passphrase: 'test-passphrase',
      },
    } as ReturnType<typeof getConfig>);

    const headers = generateL2Headers(method, path, undefined, timestamp);

    expect(headers['POLY-SIGNATURE']).toBe(expectedSignature);
  });

  it('should include body in signature calculation', () => {
    const secret = 'test-secret';
    const timestamp = '1234567890';
    const method = 'POST';
    const path = '/orders';
    const body = '{"tokenId": "123"}';
    const message = timestamp + method + path + body;

    // Calculate expected signature
    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(message)
      .digest('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');

    vi.mocked(getConfig).mockReturnValueOnce({
      poly: {
        address: '0x1234567890123456789012345678901234567890',
        apiKey: 'test-api-key',
        secret: secret,
        passphrase: 'test-passphrase',
      },
    } as ReturnType<typeof getConfig>);

    const headers = generateL2Headers(method, path, body, timestamp);

    expect(headers['POLY-SIGNATURE']).toBe(expectedSignature);
  });
});

describe('getWSAuthCredentials', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return credentials for WebSocket auth', () => {
    const credentials = getWSAuthCredentials();

    expect(credentials).toHaveProperty('apiKey');
    expect(credentials).toHaveProperty('secret');
    expect(credentials).toHaveProperty('passphrase');
  });

  it('should throw AuthError when API key is missing', () => {
    vi.mocked(getConfig).mockReturnValueOnce({
      poly: {
        address: '0x1234567890123456789012345678901234567890',
        apiKey: '',
        secret: 'test-secret',
        passphrase: 'test-passphrase',
      },
    } as ReturnType<typeof getConfig>);

    expect(() => getWSAuthCredentials()).toThrow(AuthError);
  });

  it('should throw AuthError when secret is missing', () => {
    vi.mocked(getConfig).mockReturnValueOnce({
      poly: {
        address: '0x1234567890123456789012345678901234567890',
        apiKey: 'test-api-key',
        secret: '',
        passphrase: 'test-passphrase',
      },
    } as ReturnType<typeof getConfig>);

    expect(() => getWSAuthCredentials()).toThrow(AuthError);
  });

  it('should throw AuthError when passphrase is missing', () => {
    vi.mocked(getConfig).mockReturnValueOnce({
      poly: {
        address: '0x1234567890123456789012345678901234567890',
        apiKey: 'test-api-key',
        secret: 'test-secret',
        passphrase: '',
      },
    } as ReturnType<typeof getConfig>);

    expect(() => getWSAuthCredentials()).toThrow(AuthError);
  });
});

describe('hasL2Credentials', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return true when all credentials are present', () => {
    expect(hasL2Credentials()).toBe(true);
  });

  it('should return false when address is missing', () => {
    vi.mocked(getConfig).mockReturnValueOnce({
      poly: {
        address: '',
        apiKey: 'test-api-key',
        secret: 'test-secret',
        passphrase: 'test-passphrase',
      },
    } as ReturnType<typeof getConfig>);

    expect(hasL2Credentials()).toBe(false);
  });

  it('should return false when API key is missing', () => {
    vi.mocked(getConfig).mockReturnValueOnce({
      poly: {
        address: '0x1234567890123456789012345678901234567890',
        apiKey: '',
        secret: 'test-secret',
        passphrase: 'test-passphrase',
      },
    } as ReturnType<typeof getConfig>);

    expect(hasL2Credentials()).toBe(false);
  });

  it('should return false when secret is missing', () => {
    vi.mocked(getConfig).mockReturnValueOnce({
      poly: {
        address: '0x1234567890123456789012345678901234567890',
        apiKey: 'test-api-key',
        secret: '',
        passphrase: 'test-passphrase',
      },
    } as ReturnType<typeof getConfig>);

    expect(hasL2Credentials()).toBe(false);
  });

  it('should return false when passphrase is missing', () => {
    vi.mocked(getConfig).mockReturnValueOnce({
      poly: {
        address: '0x1234567890123456789012345678901234567890',
        apiKey: 'test-api-key',
        secret: 'test-secret',
        passphrase: '',
      },
    } as ReturnType<typeof getConfig>);

    expect(hasL2Credentials()).toBe(false);
  });
});
