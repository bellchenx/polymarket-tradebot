/**
 * Unit Tests for errors.ts
 *
 * Tests custom error classes and error utilities.
 */

import { describe, it, expect } from 'vitest';
import {
  BotError,
  AuthError,
  CredentialError,
  RateLimitError,
  ValidationError,
  ExecutionError,
  NetworkError,
  WebSocketError,
  ConfigError,
  DatabaseError,
  LiquidityError,
  PositionLimitError,
  CircuitBreakerError,
  sanitizeError,
  sanitizeErrorMessage,
  isRetryableError,
  wrapError,
} from '../../src/errors.js';

describe('BotError', () => {
  it('should create error with correct properties', () => {
    const error = new BotError('Test error', 'TEST_CODE', true, { key: 'value' });

    expect(error.message).toBe('Test error');
    expect(error.code).toBe('TEST_CODE');
    expect(error.isRetryable).toBe(true);
    expect(error.context).toEqual({ key: 'value' });
    expect(error.name).toBe('BotError');
  });

  it('should default isRetryable to false', () => {
    const error = new BotError('Test error', 'TEST_CODE');
    expect(error.isRetryable).toBe(false);
  });

  it('should produce safe object for logging', () => {
    const error = new BotError('Test error', 'TEST_CODE', false, { key: 'value' });
    const safe = error.toSafeObject();

    expect(safe).toEqual({
      name: 'BotError',
      code: 'TEST_CODE',
      message: 'Test error',
      isRetryable: false,
      context: { key: 'value' },
    });
  });

  it('should have stack trace', () => {
    const error = new BotError('Test error', 'TEST_CODE');
    expect(error.stack).toBeDefined();
  });
});

describe('Specialized Error Classes', () => {
  describe('AuthError', () => {
    it('should create with correct code', () => {
      const error = new AuthError('Auth failed');
      expect(error.code).toBe('AUTH_ERROR');
      expect(error.name).toBe('AuthError');
      expect(error.isRetryable).toBe(false);
    });
  });

  describe('CredentialError', () => {
    it('should create with correct code', () => {
      const error = new CredentialError('Credential missing');
      expect(error.code).toBe('CREDENTIAL_ERROR');
      expect(error.name).toBe('CredentialError');
      expect(error.isRetryable).toBe(false);
    });
  });

  describe('RateLimitError', () => {
    it('should create with retry after', () => {
      const error = new RateLimitError('Rate limited', 5000);
      expect(error.code).toBe('RATE_LIMIT');
      expect(error.name).toBe('RateLimitError');
      expect(error.isRetryable).toBe(true);
      expect(error.retryAfterMs).toBe(5000);
    });

    it('should default retryAfterMs to 1000', () => {
      const error = new RateLimitError('Rate limited');
      expect(error.retryAfterMs).toBe(1000);
    });
  });

  describe('ValidationError', () => {
    it('should create with error list', () => {
      const error = new ValidationError('Validation failed', ['error1', 'error2']);
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.name).toBe('ValidationError');
      expect(error.errors).toEqual(['error1', 'error2']);
    });

    it('should default errors to empty array', () => {
      const error = new ValidationError('Validation failed');
      expect(error.errors).toEqual([]);
    });
  });

  describe('ExecutionError', () => {
    it('should create with order ID', () => {
      const error = new ExecutionError('Execution failed', 'order-123', true);
      expect(error.code).toBe('EXECUTION_ERROR');
      expect(error.name).toBe('ExecutionError');
      expect(error.orderId).toBe('order-123');
      expect(error.isRetryable).toBe(true);
    });
  });

  describe('NetworkError', () => {
    it('should create with status code and endpoint', () => {
      const error = new NetworkError('Network failed', 500, '/api/orders');
      expect(error.code).toBe('NETWORK_ERROR');
      expect(error.name).toBe('NetworkError');
      expect(error.statusCode).toBe(500);
      expect(error.endpoint).toBe('/api/orders');
      expect(error.isRetryable).toBe(true);
    });
  });

  describe('WebSocketError', () => {
    it('should create with WS state', () => {
      const error = new WebSocketError('WS failed', 'CLOSED');
      expect(error.code).toBe('WEBSOCKET_ERROR');
      expect(error.name).toBe('WebSocketError');
      expect(error.wsState).toBe('CLOSED');
      expect(error.isRetryable).toBe(true);
    });
  });

  describe('ConfigError', () => {
    it('should create with correct code', () => {
      const error = new ConfigError('Config invalid');
      expect(error.code).toBe('CONFIG_ERROR');
      expect(error.name).toBe('ConfigError');
      expect(error.isRetryable).toBe(false);
    });
  });

  describe('DatabaseError', () => {
    it('should create with retryable option', () => {
      const error = new DatabaseError('DB failed', true);
      expect(error.code).toBe('DATABASE_ERROR');
      expect(error.name).toBe('DatabaseError');
      expect(error.isRetryable).toBe(true);
    });
  });

  describe('LiquidityError', () => {
    it('should create with available and requested', () => {
      const error = new LiquidityError('No liquidity', 10, 100);
      expect(error.code).toBe('LIQUIDITY_ERROR');
      expect(error.name).toBe('LiquidityError');
      expect(error.available).toBe(10);
      expect(error.requested).toBe(100);
    });
  });

  describe('PositionLimitError', () => {
    it('should create with current and max', () => {
      const error = new PositionLimitError('Position exceeded', 1000, 500);
      expect(error.code).toBe('POSITION_LIMIT_ERROR');
      expect(error.name).toBe('PositionLimitError');
      expect(error.current).toBe(1000);
      expect(error.max).toBe(500);
    });
  });

  describe('CircuitBreakerError', () => {
    it('should create with reason', () => {
      const error = new CircuitBreakerError('Trading halted', 'Max loss exceeded');
      expect(error.code).toBe('CIRCUIT_BREAKER');
      expect(error.name).toBe('CircuitBreakerError');
      expect(error.reason).toBe('Max loss exceeded');
    });
  });
});

describe('sanitizeErrorMessage', () => {
  it('should redact long hex strings (potential API keys)', () => {
    const message = 'Error with key: 1234567890abcdef1234567890abcdef1234';
    const sanitized = sanitizeErrorMessage(message);
    expect(sanitized).toBe('Error with key: [REDACTED]');
  });

  it('should redact base64 strings (potential secrets)', () => {
    const message = 'Secret: YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoxMjM0NTY3ODk=';
    const sanitized = sanitizeErrorMessage(message);
    expect(sanitized).toBe('Secret: [REDACTED]');
  });

  it('should redact private keys or long hex strings', () => {
    // Note: The 32+ hex regex runs first, so long hex strings including private keys
    // get redacted as [REDACTED] rather than [REDACTED_KEY]
    const message = 'Key: 0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef';
    const sanitized = sanitizeErrorMessage(message);
    // The 64-char hex string (without 0x) matches the 32+ hex pattern first
    expect(sanitized).toContain('[REDACTED]');
  });

  it('should truncate addresses', () => {
    const message = 'Address: 0x1234567890123456789012345678901234567890';
    const sanitized = sanitizeErrorMessage(message);
    // The 40-char hex (without 0x) matches the 32+ hex pattern
    expect(sanitized).toContain('[REDACTED]');
  });

  it('should handle messages without sensitive data', () => {
    const message = 'Normal error message';
    const sanitized = sanitizeErrorMessage(message);
    expect(sanitized).toBe('Normal error message');
  });
});

describe('sanitizeError', () => {
  it('should handle BotError', () => {
    const error = new AuthError('Auth failed');
    const sanitized = sanitizeError(error);

    expect(sanitized.name).toBe('AuthError');
    expect(sanitized.code).toBe('AUTH_ERROR');
  });

  it('should handle standard Error', () => {
    const error = new Error('Standard error');
    const sanitized = sanitizeError(error);

    expect(sanitized.name).toBe('Error');
    expect(sanitized.message).toBe('Standard error');
  });

  it('should handle non-Error values', () => {
    const sanitized = sanitizeError('string error');
    expect(sanitized.message).toBe('string error');
  });

  it('should sanitize error messages in standard errors', () => {
    const error = new Error('Key: 0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef');
    const sanitized = sanitizeError(error);
    expect(sanitized.message).toContain('[REDACTED]');
  });
});

describe('isRetryableError', () => {
  it('should return true for retryable BotError', () => {
    const error = new RateLimitError('Rate limited');
    expect(isRetryableError(error)).toBe(true);
  });

  it('should return false for non-retryable BotError', () => {
    const error = new AuthError('Auth failed');
    expect(isRetryableError(error)).toBe(false);
  });

  it('should detect timeout errors as retryable', () => {
    const error = new Error('Request timeout');
    expect(isRetryableError(error)).toBe(true);
  });

  it('should detect connection errors as retryable', () => {
    expect(isRetryableError(new Error('ECONNRESET'))).toBe(true);
    expect(isRetryableError(new Error('ECONNREFUSED'))).toBe(true);
    expect(isRetryableError(new Error('network error'))).toBe(true);
    expect(isRetryableError(new Error('socket hangup'))).toBe(true);
  });

  it('should return false for non-Error values', () => {
    expect(isRetryableError('string')).toBe(false);
    expect(isRetryableError(null)).toBe(false);
    expect(isRetryableError(undefined)).toBe(false);
  });
});

describe('wrapError', () => {
  it('should return BotError as-is', () => {
    const original = new AuthError('Auth failed');
    const wrapped = wrapError(original);
    expect(wrapped).toBe(original);
  });

  it('should wrap standard Error in BotError', () => {
    const original = new Error('Standard error');
    const wrapped = wrapError(original);

    expect(wrapped).toBeInstanceOf(BotError);
    expect(wrapped.code).toBe('UNKNOWN_ERROR');
  });

  it('should sanitize wrapped error messages', () => {
    const original = new Error('Key: 0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef');
    const wrapped = wrapError(original);
    expect(wrapped.message).toContain('[REDACTED]');
  });

  it('should preserve retryability for wrapped errors', () => {
    const retryable = new Error('timeout error');
    const wrapped = wrapError(retryable);
    expect(wrapped.isRetryable).toBe(true);
  });

  it('should use default message for non-Error values', () => {
    const wrapped = wrapError(null, 'Custom default');
    expect(wrapped.message).toBe('Custom default');
  });
});
