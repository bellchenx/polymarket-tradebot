/**
 * Pre-flight Check System
 *
 * Performs safety checks before executing live orders.
 * Required for canary mode, optional but recommended for live mode.
 */

import { createChildLogger } from '../logger.js';
import { getClobRestClient } from '../clients/clob-rest.js';
import { getConfig, hasCredentials, hasPrivateKey } from '../config.js';
import { CANARY_LIMITS, PREFLIGHT_TIMEOUT_MS } from '../constants.js';
import { getOpenOrders, getDailyPnl } from '../db/queries.js';
import { getTodayDateString } from '../utils.js';

const logger = createChildLogger({ module: 'preflight' });

export interface PreflightIssue {
  code: string;
  message: string;
  severity: 'error' | 'warning';
  value?: unknown;
  limit?: unknown;
}

export interface PreflightResult {
  passed: boolean;
  timestamp: number;
  durationMs: number;
  issues: PreflightIssue[];
  checks: {
    credentials: boolean;
    serverConnectivity: boolean;
    timeSynchronization: boolean;
    balanceSufficient: boolean;
    noStuckOrders: boolean;
    dailyLossLimit: boolean;
  };
  metadata: {
    serverTime?: number;
    localTime: number;
    timeDrift?: number;
    balance?: string;
    openOrderCount?: number;
    dailyPnl?: number;
  };
}

/**
 * Run all pre-flight checks before live trading
 *
 * @param requireAllPassing - If true, any failed check will fail the preflight
 * @returns PreflightResult with detailed check status
 */
export async function runPreflightChecks(
  requireAllPassing: boolean = true
): Promise<PreflightResult> {
  const startTime = Date.now();
  const issues: PreflightIssue[] = [];
  const config = getConfig();

  const result: PreflightResult = {
    passed: false,
    timestamp: startTime,
    durationMs: 0,
    issues: [],
    checks: {
      credentials: false,
      serverConnectivity: false,
      timeSynchronization: false,
      balanceSufficient: false,
      noStuckOrders: false,
      dailyLossLimit: false,
    },
    metadata: {
      localTime: Math.floor(startTime / 1000),
    },
  };

  logger.info('Starting pre-flight checks...');

  // Check 1: Credentials
  try {
    if (!hasCredentials(config)) {
      issues.push({
        code: 'MISSING_CREDENTIALS',
        message: 'API credentials not configured',
        severity: 'error',
      });
    } else if (!hasPrivateKey()) {
      issues.push({
        code: 'MISSING_PRIVATE_KEY',
        message: 'Private key not configured for order signing',
        severity: 'error',
      });
    } else {
      result.checks.credentials = true;
    }
  } catch (error) {
    issues.push({
      code: 'CREDENTIAL_CHECK_FAILED',
      message: error instanceof Error ? error.message : 'Unknown error',
      severity: 'error',
    });
  }

  // Check 2: Server Connectivity & Time Sync
  try {
    const client = getClobRestClient();
    const serverTime = await Promise.race([
      client.getServerTime(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Timeout')), PREFLIGHT_TIMEOUT_MS)
      ),
    ]);

    result.metadata.serverTime = serverTime;
    result.checks.serverConnectivity = true;

    // Check time drift
    const localTime = Math.floor(Date.now() / 1000);
    const drift = Math.abs(serverTime - localTime);
    result.metadata.timeDrift = drift;

    if (drift > CANARY_LIMITS.maxTimeDriftSeconds) {
      issues.push({
        code: 'TIME_DRIFT_EXCEEDED',
        message: `Time drift ${drift}s exceeds limit ${CANARY_LIMITS.maxTimeDriftSeconds}s`,
        severity: 'error',
        value: drift,
        limit: CANARY_LIMITS.maxTimeDriftSeconds,
      });
    } else {
      result.checks.timeSynchronization = true;
    }
  } catch (error) {
    issues.push({
      code: 'SERVER_UNREACHABLE',
      message: error instanceof Error ? error.message : 'Failed to connect to server',
      severity: 'error',
    });
  }

  // Check 3: Balance (only if we can connect)
  if (result.checks.serverConnectivity && result.checks.credentials) {
    try {
      const client = getClobRestClient();
      const balanceInfo = await client.getUsdcBalance();
      const balance = parseFloat(balanceInfo.balance) / 1e6; // Convert from USDC units
      result.metadata.balance = balance.toFixed(2);

      if (balance < CANARY_LIMITS.minBalanceRequired) {
        issues.push({
          code: 'INSUFFICIENT_BALANCE',
          message: `Balance $${balance.toFixed(2)} below minimum $${CANARY_LIMITS.minBalanceRequired}`,
          severity: 'error',
          value: balance,
          limit: CANARY_LIMITS.minBalanceRequired,
        });
      } else {
        result.checks.balanceSufficient = true;
      }
    } catch (error) {
      issues.push({
        code: 'BALANCE_CHECK_FAILED',
        message: error instanceof Error ? error.message : 'Failed to check balance',
        severity: 'warning',
      });
    }
  }

  // Check 4: No stuck orders
  try {
    const openOrders = getOpenOrders(false); // Check live orders
    result.metadata.openOrderCount = openOrders.length;

    if (openOrders.length > 0) {
      issues.push({
        code: 'EXISTING_OPEN_ORDERS',
        message: `${openOrders.length} existing open order(s) found`,
        severity: 'warning',
        value: openOrders.length,
      });
    } else {
      result.checks.noStuckOrders = true;
    }
  } catch (error) {
    issues.push({
      code: 'ORDER_CHECK_FAILED',
      message: error instanceof Error ? error.message : 'Failed to check open orders',
      severity: 'warning',
    });
  }

  // Check 5: Daily loss limit
  try {
    const today = getTodayDateString();
    const dailyPnl = getDailyPnl(today);
    const realizedPnl = dailyPnl?.realized_pnl ?? 0;
    result.metadata.dailyPnl = realizedPnl;

    if (realizedPnl < -CANARY_LIMITS.maxDailyLossUsd) {
      issues.push({
        code: 'DAILY_LOSS_EXCEEDED',
        message: `Daily loss $${Math.abs(realizedPnl).toFixed(2)} exceeds limit $${CANARY_LIMITS.maxDailyLossUsd}`,
        severity: 'error',
        value: realizedPnl,
        limit: -CANARY_LIMITS.maxDailyLossUsd,
      });
    } else {
      result.checks.dailyLossLimit = true;
    }
  } catch (error) {
    // If we can't check PnL, allow but warn
    issues.push({
      code: 'PNL_CHECK_FAILED',
      message: error instanceof Error ? error.message : 'Failed to check daily PnL',
      severity: 'warning',
    });
    result.checks.dailyLossLimit = true; // Don't block on this
  }

  // Calculate final result
  result.issues = issues;
  result.durationMs = Date.now() - startTime;

  const errorCount = issues.filter(i => i.severity === 'error').length;
  const warningCount = issues.filter(i => i.severity === 'warning').length;

  if (requireAllPassing) {
    result.passed = errorCount === 0;
  } else {
    // Only critical checks must pass
    result.passed =
      result.checks.credentials &&
      result.checks.serverConnectivity &&
      result.checks.timeSynchronization;
  }

  // Log summary
  if (result.passed) {
    logger.info(
      {
        durationMs: result.durationMs,
        warnings: warningCount,
        balance: result.metadata.balance,
        timeDrift: result.metadata.timeDrift,
      },
      'Pre-flight checks PASSED'
    );
  } else {
    logger.error(
      {
        durationMs: result.durationMs,
        errors: errorCount,
        warnings: warningCount,
        issues: issues.map(i => i.code),
      },
      'Pre-flight checks FAILED'
    );
  }

  return result;
}

/**
 * Format preflight result for display
 */
export function formatPreflightResult(result: PreflightResult): string {
  const lines: string[] = [];

  lines.push('');
  lines.push('═══════════════════════════════════════════════════════════');
  lines.push(result.passed ? '  PRE-FLIGHT CHECKS: PASSED' : '  PRE-FLIGHT CHECKS: FAILED');
  lines.push('═══════════════════════════════════════════════════════════');
  lines.push('');

  // Check status
  const checkStatus = (passed: boolean) => (passed ? '[✓]' : '[✗]');

  lines.push('  Checks:');
  lines.push(`    ${checkStatus(result.checks.credentials)} Credentials configured`);
  lines.push(`    ${checkStatus(result.checks.serverConnectivity)} Server connectivity`);
  lines.push(`    ${checkStatus(result.checks.timeSynchronization)} Time synchronization`);
  lines.push(`    ${checkStatus(result.checks.balanceSufficient)} Balance sufficient`);
  lines.push(`    ${checkStatus(result.checks.noStuckOrders)} No stuck orders`);
  lines.push(`    ${checkStatus(result.checks.dailyLossLimit)} Daily loss limit OK`);
  lines.push('');

  // Metadata
  lines.push('  Status:');
  if (result.metadata.balance) {
    lines.push(`    Balance: $${result.metadata.balance}`);
  }
  if (result.metadata.timeDrift !== undefined) {
    lines.push(`    Time drift: ${result.metadata.timeDrift}s`);
  }
  if (result.metadata.openOrderCount !== undefined) {
    lines.push(`    Open orders: ${result.metadata.openOrderCount}`);
  }
  if (result.metadata.dailyPnl !== undefined) {
    const pnlSign = result.metadata.dailyPnl >= 0 ? '+' : '';
    lines.push(`    Daily PnL: ${pnlSign}$${result.metadata.dailyPnl.toFixed(2)}`);
  }
  lines.push(`    Duration: ${result.durationMs}ms`);
  lines.push('');

  // Issues
  if (result.issues.length > 0) {
    lines.push('  Issues:');
    for (const issue of result.issues) {
      const icon = issue.severity === 'error' ? '[ERROR]' : '[WARN]';
      lines.push(`    ${icon} ${issue.message}`);
    }
    lines.push('');
  }

  lines.push('═══════════════════════════════════════════════════════════');
  lines.push('');

  return lines.join('\n');
}

/**
 * Quick check if preflight has been run recently
 */
let lastPreflightResult: PreflightResult | null = null;
let lastPreflightTime: number = 0;

const PREFLIGHT_VALIDITY_MS = 5 * 60 * 1000; // 5 minutes

export function getLastPreflightResult(): PreflightResult | null {
  if (lastPreflightResult && Date.now() - lastPreflightTime < PREFLIGHT_VALIDITY_MS) {
    return lastPreflightResult;
  }
  return null;
}

export async function ensurePreflightPassed(): Promise<PreflightResult> {
  const cached = getLastPreflightResult();
  if (cached?.passed) {
    return cached;
  }

  const result = await runPreflightChecks(true);
  lastPreflightResult = result;
  lastPreflightTime = Date.now();

  return result;
}

/**
 * Reset preflight cache (for testing or after config changes)
 */
export function resetPreflightCache(): void {
  lastPreflightResult = null;
  lastPreflightTime = 0;
}
