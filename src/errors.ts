/**
 * Custom error types for the Polymarket Trade Bot
 *
 * Provides categorized errors for better error handling and logging.
 */

/**
 * Base error class for all bot errors
 */
export class BotError extends Error {
  readonly code: string;
  readonly isRetryable: boolean;
  readonly context?: Record<string, unknown>;

  constructor(
    message: string,
    code: string,
    isRetryable: boolean = false,
    context?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'BotError';
    this.code = code;
    this.isRetryable = isRetryable;
    this.context = context;
    Error.captureStackTrace(this, this.constructor);
  }

  /**
   * Create a sanitized version safe for logging (no sensitive data)
   */
  toSafeObject(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      isRetryable: this.isRetryable,
      context: this.context,
    };
  }
}

/**
 * Authentication and authorization errors
 */
export class AuthError extends BotError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, 'AUTH_ERROR', false, context);
    this.name = 'AuthError';
  }
}

/**
 * API credential errors
 */
export class CredentialError extends BotError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, 'CREDENTIAL_ERROR', false, context);
    this.name = 'CredentialError';
  }
}

/**
 * Rate limit exceeded errors
 */
export class RateLimitError extends BotError {
  readonly retryAfterMs: number;

  constructor(
    message: string,
    retryAfterMs: number = 1000,
    context?: Record<string, unknown>
  ) {
    super(message, 'RATE_LIMIT', true, context);
    this.name = 'RateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * Order validation errors
 */
export class ValidationError extends BotError {
  readonly errors: string[];

  constructor(message: string, errors: string[] = [], context?: Record<string, unknown>) {
    super(message, 'VALIDATION_ERROR', false, context);
    this.name = 'ValidationError';
    this.errors = errors;
  }
}

/**
 * Order execution errors
 */
export class ExecutionError extends BotError {
  readonly orderId?: string;

  constructor(
    message: string,
    orderId?: string,
    isRetryable: boolean = false,
    context?: Record<string, unknown>
  ) {
    super(message, 'EXECUTION_ERROR', isRetryable, context);
    this.name = 'ExecutionError';
    this.orderId = orderId;
  }
}

/**
 * Network/API communication errors
 */
export class NetworkError extends BotError {
  readonly statusCode?: number;
  readonly endpoint?: string;

  constructor(
    message: string,
    statusCode?: number,
    endpoint?: string,
    isRetryable: boolean = true,
    context?: Record<string, unknown>
  ) {
    super(message, 'NETWORK_ERROR', isRetryable, context);
    this.name = 'NetworkError';
    this.statusCode = statusCode;
    this.endpoint = endpoint;
  }
}

/**
 * WebSocket connection errors
 */
export class WebSocketError extends BotError {
  readonly wsState?: string;

  constructor(
    message: string,
    wsState?: string,
    isRetryable: boolean = true,
    context?: Record<string, unknown>
  ) {
    super(message, 'WEBSOCKET_ERROR', isRetryable, context);
    this.name = 'WebSocketError';
    this.wsState = wsState;
  }
}

/**
 * Configuration errors
 */
export class ConfigError extends BotError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, 'CONFIG_ERROR', false, context);
    this.name = 'ConfigError';
  }
}

/**
 * Database errors
 */
export class DatabaseError extends BotError {
  constructor(
    message: string,
    isRetryable: boolean = false,
    context?: Record<string, unknown>
  ) {
    super(message, 'DATABASE_ERROR', isRetryable, context);
    this.name = 'DatabaseError';
  }
}

/**
 * Insufficient liquidity errors
 */
export class LiquidityError extends BotError {
  readonly available: number;
  readonly requested: number;

  constructor(
    message: string,
    available: number,
    requested: number,
    context?: Record<string, unknown>
  ) {
    super(message, 'LIQUIDITY_ERROR', false, context);
    this.name = 'LiquidityError';
    this.available = available;
    this.requested = requested;
  }
}

/**
 * Position limit errors
 */
export class PositionLimitError extends BotError {
  readonly current: number;
  readonly max: number;

  constructor(
    message: string,
    current: number,
    max: number,
    context?: Record<string, unknown>
  ) {
    super(message, 'POSITION_LIMIT_ERROR', false, context);
    this.name = 'PositionLimitError';
    this.current = current;
    this.max = max;
  }
}

/**
 * Circuit breaker errors (trading halted)
 */
export class CircuitBreakerError extends BotError {
  readonly reason: string;

  constructor(message: string, reason: string, context?: Record<string, unknown>) {
    super(message, 'CIRCUIT_BREAKER', false, context);
    this.name = 'CircuitBreakerError';
    this.reason = reason;
  }
}

/**
 * Sanitize an error for safe logging (removes sensitive data)
 */
export function sanitizeError(error: unknown): Record<string, unknown> {
  if (error instanceof BotError) {
    return error.toSafeObject();
  }

  if (error instanceof Error) {
    return {
      name: error.name,
      message: sanitizeErrorMessage(error.message),
    };
  }

  return { message: String(error) };
}

/**
 * Remove potentially sensitive data from error messages
 */
export function sanitizeErrorMessage(message: string): string {
  // Remove potential API keys (32+ hex chars or base64)
  let sanitized = message.replace(/[a-fA-F0-9]{32,}/g, '[REDACTED]');
  sanitized = sanitized.replace(/[A-Za-z0-9+/]{40,}={0,2}/g, '[REDACTED]');

  // Remove potential private keys (64 hex chars with 0x prefix)
  sanitized = sanitized.replace(/0x[a-fA-F0-9]{64}/g, '[REDACTED_KEY]');

  // Remove potential addresses but keep first/last 4 chars
  sanitized = sanitized.replace(
    /0x([a-fA-F0-9]{4})[a-fA-F0-9]{32}([a-fA-F0-9]{4})/g,
    '0x$1...$2'
  );

  return sanitized;
}

/**
 * Type guard to check if error is retryable
 */
export function isRetryableError(error: unknown): boolean {
  if (error instanceof BotError) {
    return error.isRetryable;
  }

  // Network errors are generally retryable
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    return (
      msg.includes('timeout') ||
      msg.includes('econnreset') ||
      msg.includes('econnrefused') ||
      msg.includes('network') ||
      msg.includes('socket')
    );
  }

  return false;
}

/**
 * Wrap unknown errors into BotError
 */
export function wrapError(error: unknown, defaultMessage: string = 'Unknown error'): BotError {
  if (error instanceof BotError) {
    return error;
  }

  if (error instanceof Error) {
    return new BotError(
      sanitizeErrorMessage(error.message),
      'UNKNOWN_ERROR',
      isRetryableError(error)
    );
  }

  return new BotError(defaultMessage, 'UNKNOWN_ERROR', false);
}
