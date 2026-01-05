import { z } from 'zod';
import { readFileSync, existsSync } from 'fs';
import { config as dotenvConfig } from 'dotenv';
import { ConfigError } from './errors.js';

dotenvConfig();

const envSchema = z.object({
  // Polymarket L2 Credentials (optional - can be derived from Turnkey)
  poly: z.object({
    address: z.string().default(''),
    apiKey: z.string().default(''),
    secret: z.string().default(''),
    passphrase: z.string().default(''),
  }),

  // Turnkey Configuration (secure remote signing)
  turnkey: z.object({
    apiPublicKey: z.string().default(''),
    apiPrivateKey: z.string().default(''),
    organizationId: z.string().default(''),
    walletAddress: z.string().default(''),
  }),

  // Database
  database: z.object({
    path: z.string().default('./data/tradebot.db'),
  }),

  // Strategy Configuration
  strategy: z.object({
    enabled: z.boolean().default(true),
    cushionMin: z.number().min(0).max(0.1).default(0.005),
    maxPosition: z.number().positive().default(1000),
    markets: z.array(z.string()).default(['crypto']),
    feeRate: z.number().min(0).max(0.1).default(0.02), // 2% default fee
    minOrderSize: z.number().positive().default(5), // $5 minimum
    tickSize: z.number().positive().default(0.01), // $0.01 tick
    // Depth usage: what percentage of available depth to take (0.8 = 80%)
    depthUsageRatio: z.number().min(0.1).max(1.0).default(0.8),
    // Maximum shares per trade
    maxSharesPerTrade: z.number().positive().default(1000),
    // Maximum markets to track (for performance)
    maxMarketsToTrack: z.number().positive().default(50),
    // Market filtering: 'all' = no filter, 'new' = recently created, 'ending' = ending soon, 'both' = new OR ending
    marketFilterMode: z.enum(['all', 'new', 'ending', 'both']).default('all'),
    // Markets created within X minutes (for 'new' or 'both' filter mode)
    marketNewWithinMins: z.number().positive().default(10080), // 7 days
    // Markets ending within X minutes (for 'ending' or 'both' filter mode)
    marketEndingSoonMins: z.number().positive().default(10080), // 7 days
  }),

  // Risk Limits
  risk: z.object({
    maxDailyLoss: z.number().positive().default(200),
    maxOrderRate: z.number().positive().default(10),
    maxConsecutiveLosses: z.number().positive().default(5),
  }),

  // Logging
  logging: z.object({
    level: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
    file: z.string().optional(),
  }),

  // Mode
  // - live: Real orders with full limits
  // - paper: Simulated fills, real market data
  // - dry-run: Validate orders but don't send
  // - canary: Real orders with strict safety limits (for testing)
  mode: z.enum(['live', 'paper', 'dry-run', 'canary']).default('paper'),
});

export type Config = z.infer<typeof envSchema>;

function parseEnv(): Config {
  const raw = {
    poly: {
      address: process.env.POLY_ADDRESS ?? '',
      apiKey: process.env.POLY_API_KEY ?? '',
      secret: process.env.POLY_SECRET ?? '',
      passphrase: process.env.POLY_PASSPHRASE ?? '',
    },
    turnkey: {
      apiPublicKey: process.env.TURNKEY_API_PUBLIC_KEY ?? '',
      apiPrivateKey: process.env.TURNKEY_API_PRIVATE_KEY ?? '',
      organizationId: process.env.TURNKEY_ORGANIZATION_ID ?? '',
      walletAddress: process.env.TURNKEY_WALLET_ADDRESS ?? '',
    },
    database: {
      path: process.env.DATABASE_PATH ?? './data/tradebot.db',
    },
    strategy: {
      enabled: process.env.STRATEGY_ENABLED !== 'false',
      cushionMin: parseFloat(process.env.STRATEGY_CUSHION_MIN ?? '0.005'),
      maxPosition: parseFloat(process.env.STRATEGY_MAX_POSITION ?? '1000'),
      markets: (process.env.STRATEGY_MARKETS ?? 'crypto').split(',').map(s => s.trim()),
      feeRate: parseFloat(process.env.STRATEGY_FEE_RATE ?? '0.02'),
      minOrderSize: parseFloat(process.env.STRATEGY_MIN_ORDER_SIZE ?? '5'),
      tickSize: parseFloat(process.env.STRATEGY_TICK_SIZE ?? '0.01'),
      depthUsageRatio: parseFloat(process.env.STRATEGY_DEPTH_USAGE_RATIO ?? '0.8'),
      maxSharesPerTrade: parseFloat(process.env.STRATEGY_MAX_SHARES_PER_TRADE ?? '1000'),
      maxMarketsToTrack: parseInt(process.env.STRATEGY_MAX_MARKETS ?? '50', 10),
      marketFilterMode: (process.env.STRATEGY_MARKET_FILTER ?? 'all') as Config['strategy']['marketFilterMode'],
      marketNewWithinMins: parseInt(process.env.STRATEGY_MARKET_NEW_WITHIN_MINS ?? '10080', 10), // 7 days
      marketEndingSoonMins: parseInt(process.env.STRATEGY_MARKET_ENDING_SOON_MINS ?? '10080', 10), // 7 days
    },
    risk: {
      maxDailyLoss: parseFloat(process.env.RISK_MAX_DAILY_LOSS ?? '200'),
      maxOrderRate: parseFloat(process.env.RISK_MAX_ORDER_RATE ?? '10'),
      maxConsecutiveLosses: parseInt(process.env.RISK_MAX_CONSECUTIVE_LOSSES ?? '5', 10),
    },
    logging: {
      level: (process.env.LOG_LEVEL ?? 'info') as Config['logging']['level'],
      file: process.env.LOG_FILE || undefined,
    },
    mode: (process.env.MODE ?? 'paper') as Config['mode'],
  };

  return envSchema.parse(raw);
}

let cachedConfig: Config | null = null;

export function getConfig(): Config {
  if (!cachedConfig) {
    cachedConfig = parseEnv();
  }
  return cachedConfig;
}

/**
 * Reset the config cache (for testing)
 */
export function resetConfig(): void {
  cachedConfig = null;
}

export function validateConfig(): { valid: boolean; errors: string[] } {
  try {
    parseEnv();
    return { valid: true, errors: [] };
  } catch (error) {
    if (error instanceof z.ZodError) {
      return {
        valid: false,
        errors: error.issues.map((e: z.ZodIssue) => `${e.path.join('.')}: ${e.message}`),
      };
    }
    throw error;
  }
}

export function isLiveMode(config: Config): boolean {
  return config.mode === 'live';
}

export function isPaperMode(config: Config): boolean {
  return config.mode === 'paper';
}

export function isDryRunMode(config: Config): boolean {
  return config.mode === 'dry-run';
}

export function isCanaryMode(config: Config): boolean {
  return config.mode === 'canary';
}

export function hasCredentials(config: Config): boolean {
  return !!(
    config.poly.address &&
    config.poly.address.startsWith('0x') &&
    config.poly.address.length === 42 &&
    config.poly.apiKey &&
    config.poly.secret &&
    config.poly.passphrase
  );
}

export function requireCredentials(config: Config): void {
  if (!hasCredentials(config)) {
    throw new Error(
      'Missing Polymarket credentials. Set POLY_ADDRESS, POLY_API_KEY, POLY_SECRET, and POLY_PASSPHRASE in .env'
    );
  }
}

// API URLs
export const CLOB_REST_URL = 'https://clob.polymarket.com';
export const CLOB_WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws';
export const GAMMA_API_URL = 'https://gamma-api.polymarket.com';

// =============================================================================
// Secure Private Key Handling
// =============================================================================

/**
 * Get private key on-demand for signing operations.
 * The key is loaded directly from environment and NOT stored in the config object.
 * This minimizes the time the key exists in memory.
 *
 * @throws ConfigError if private key is not configured
 */
export function getPrivateKey(): string {
  const privateKey = process.env.POLY_PRIVATE_KEY;

  if (!privateKey) {
    throw new ConfigError('Private key not configured. Set POLY_PRIVATE_KEY in .env');
  }

  // Validate format (should be 64 hex chars, optionally with 0x prefix)
  const cleanKey = privateKey.startsWith('0x') ? privateKey.slice(2) : privateKey;
  if (!/^[a-fA-F0-9]{64}$/.test(cleanKey)) {
    throw new ConfigError('Invalid private key format. Expected 64 hex characters.');
  }

  // Return with 0x prefix for ethers.js
  return privateKey.startsWith('0x') ? privateKey : `0x${privateKey}`;
}

/**
 * Check if private key is configured (without loading it)
 */
export function hasPrivateKey(): boolean {
  const privateKey = process.env.POLY_PRIVATE_KEY;
  if (!privateKey) return false;

  const cleanKey = privateKey.startsWith('0x') ? privateKey.slice(2) : privateKey;
  return /^[a-fA-F0-9]{64}$/.test(cleanKey);
}

// =============================================================================
// Turnkey Configuration
// =============================================================================

/**
 * Check if Turnkey is configured
 */
export function hasTurnkeyConfig(): boolean {
  const config = getConfig();
  const hasPrivateKey = !!(
    config.turnkey.apiPrivateKey ||
    process.env.TURNKEY_API_PRIVATE_KEY_FILE
  );
  return !!(
    config.turnkey.apiPublicKey &&
    hasPrivateKey &&
    config.turnkey.organizationId &&
    config.turnkey.walletAddress
  );
}

/**
 * Read the Turnkey API private key from file or environment.
 * Supports TURNKEY_API_PRIVATE_KEY_FILE for secure file-based key storage.
 *
 * @returns The private key string
 * @throws ConfigError if no key is configured or file cannot be read
 */
function readTurnkeyPrivateKey(): string {
  // Priority 1: Read from file path
  const keyFilePath = process.env.TURNKEY_API_PRIVATE_KEY_FILE;
  if (keyFilePath) {
    if (!existsSync(keyFilePath)) {
      throw new ConfigError(`Turnkey private key file not found: ${keyFilePath}`);
    }
    try {
      const keyContent = readFileSync(keyFilePath, 'utf-8').trim();
      if (!keyContent) {
        throw new ConfigError(`Turnkey private key file is empty: ${keyFilePath}`);
      }
      return keyContent;
    } catch (error) {
      if (error instanceof ConfigError) throw error;
      throw new ConfigError(`Failed to read Turnkey private key file: ${keyFilePath}`);
    }
  }

  // Priority 2: Use direct environment variable
  const directKey = process.env.TURNKEY_API_PRIVATE_KEY;
  if (directKey) {
    return directKey;
  }

  throw new ConfigError(
    'Turnkey private key not configured. Set TURNKEY_API_PRIVATE_KEY_FILE (recommended) or TURNKEY_API_PRIVATE_KEY in .env'
  );
}

/**
 * Get Turnkey configuration
 * @throws ConfigError if Turnkey is not configured
 */
export function getTurnkeyConfig(): {
  apiPublicKey: string;
  apiPrivateKey: string;
  organizationId: string;
  walletAddress: string;
} {
  const config = getConfig();

  if (!hasTurnkeyConfig()) {
    throw new ConfigError(
      'Turnkey not configured. Set TURNKEY_API_PUBLIC_KEY, TURNKEY_API_PRIVATE_KEY (or _FILE), TURNKEY_ORGANIZATION_ID, and TURNKEY_WALLET_ADDRESS in .env'
    );
  }

  return {
    apiPublicKey: config.turnkey.apiPublicKey,
    apiPrivateKey: readTurnkeyPrivateKey(),
    organizationId: config.turnkey.organizationId,
    walletAddress: config.turnkey.walletAddress,
  };
}
