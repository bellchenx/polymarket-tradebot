/**
 * Health Check Module
 *
 * Monitors the health of critical system components:
 * - WebSocket connections (market and user channels)
 * - Database accessibility
 * - Trading activity (last trade time)
 * - Memory usage
 */

import type pino from 'pino';
import { createChildLogger } from '../logger.js';
import { getDatabase } from '../db/index.js';
import { getClobWSClient } from '../clients/clob-ws.js';
import { getBotState } from '../db/queries.js';

// Lazy-initialized logger
let healthLogger: pino.Logger | null = null;

function getHealthLogger(): pino.Logger {
  if (!healthLogger) {
    healthLogger = createChildLogger({ module: 'health' });
  }
  return healthLogger;
}

export type HealthStatus = 'healthy' | 'degraded' | 'unhealthy';

export interface ComponentHealth {
  status: HealthStatus;
  message: string;
  details?: Record<string, unknown>;
}

export interface HealthCheckResult {
  status: HealthStatus;
  timestamp: number;
  uptime: number;
  components: {
    database: ComponentHealth;
    websocket: ComponentHealth;
    trading: ComponentHealth;
    memory: ComponentHealth;
  };
}

// Track when the health check module was first loaded (approximate bot start time)
const startTime = Date.now();

/**
 * Check database health by running a simple query
 */
export function checkDatabaseHealth(): ComponentHealth {
  try {
    const db = getDatabase();

    // Run a simple query to verify database is accessible
    const result = db.prepare('SELECT 1 as check_value').get() as { check_value: number } | undefined;

    if (result?.check_value === 1) {
      // Check WAL mode is enabled
      const walMode = db.pragma('journal_mode') as Array<{ journal_mode: string }>;
      const isWal = walMode[0]?.journal_mode === 'wal';

      return {
        status: 'healthy',
        message: 'Database is accessible',
        details: {
          walMode: isWal,
        },
      };
    }

    return {
      status: 'unhealthy',
      message: 'Database query returned unexpected result',
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    getHealthLogger().error({ error: errorMessage }, 'Database health check failed');

    return {
      status: 'unhealthy',
      message: `Database error: ${errorMessage}`,
    };
  }
}

/**
 * Check WebSocket connection health
 */
export function checkWebSocketHealth(): ComponentHealth {
  try {
    const wsClient = getClobWSClient();
    const status = wsClient.getStatus();
    const subscribedAssets = wsClient.getSubscribedAssets();

    const isMarketConnected = status.market === 'connected';

    if (isMarketConnected) {
      return {
        status: 'healthy',
        message: 'WebSocket connected',
        details: {
          marketChannel: status.market,
          userChannel: status.user,
          subscribedAssets: subscribedAssets.length,
        },
      };
    }

    if (status.market === 'reconnecting') {
      return {
        status: 'degraded',
        message: 'WebSocket reconnecting',
        details: {
          marketChannel: status.market,
          userChannel: status.user,
        },
      };
    }

    return {
      status: 'unhealthy',
      message: 'WebSocket disconnected',
      details: {
        marketChannel: status.market,
        userChannel: status.user,
      },
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);

    // If the client hasn't been initialized yet, it's not necessarily unhealthy
    if (errorMessage.includes('not initialized')) {
      return {
        status: 'degraded',
        message: 'WebSocket client not initialized',
      };
    }

    return {
      status: 'unhealthy',
      message: `WebSocket error: ${errorMessage}`,
    };
  }
}

/**
 * Check trading activity health
 */
export function checkTradingHealth(): ComponentHealth {
  try {
    const running = getBotState('running');
    const halted = getBotState('halted');
    const startedAt = getBotState('started_at');
    const lastTradeAt = getBotState('last_trade_at');

    if (halted === 'true') {
      return {
        status: 'unhealthy',
        message: 'Bot is halted',
        details: {
          halted: true,
          running: false,
        },
      };
    }

    if (running !== 'true') {
      return {
        status: 'degraded',
        message: 'Bot is not running',
        details: {
          halted: false,
          running: false,
        },
      };
    }

    // Check if we've had recent trading activity
    const details: Record<string, unknown> = {
      running: true,
      halted: false,
      startedAt,
    };

    if (lastTradeAt) {
      const lastTradeTime = new Date(lastTradeAt).getTime();
      const timeSinceLastTrade = Date.now() - lastTradeTime;
      details.lastTradeAt = lastTradeAt;
      details.timeSinceLastTradeMs = timeSinceLastTrade;

      // If no trade in the last hour, consider it degraded (but not unhealthy)
      // This is informational - no trades doesn't mean the bot is broken
      if (timeSinceLastTrade > 60 * 60 * 1000) {
        return {
          status: 'healthy', // Still healthy, just no opportunities
          message: 'Bot running, no recent trades',
          details,
        };
      }
    }

    return {
      status: 'healthy',
      message: 'Bot is running',
      details,
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);

    return {
      status: 'unhealthy',
      message: `Trading status error: ${errorMessage}`,
    };
  }
}

/**
 * Check memory usage health
 */
export function checkMemoryHealth(): ComponentHealth {
  const memUsage = process.memoryUsage();
  const heapUsedMB = memUsage.heapUsed / 1024 / 1024;
  const heapTotalMB = memUsage.heapTotal / 1024 / 1024;
  const rssMB = memUsage.rss / 1024 / 1024;
  const heapUsagePercent = (memUsage.heapUsed / memUsage.heapTotal) * 100;

  const details = {
    heapUsedMB: Math.round(heapUsedMB * 100) / 100,
    heapTotalMB: Math.round(heapTotalMB * 100) / 100,
    rssMB: Math.round(rssMB * 100) / 100,
    heapUsagePercent: Math.round(heapUsagePercent * 100) / 100,
  };

  // Memory thresholds
  if (heapUsagePercent > 90) {
    return {
      status: 'unhealthy',
      message: 'Memory usage critical (>90%)',
      details,
    };
  }

  if (heapUsagePercent > 75) {
    return {
      status: 'degraded',
      message: 'Memory usage high (>75%)',
      details,
    };
  }

  return {
    status: 'healthy',
    message: 'Memory usage normal',
    details,
  };
}

/**
 * Run all health checks and return aggregated result
 */
export function runHealthCheck(): HealthCheckResult {
  const database = checkDatabaseHealth();
  const websocket = checkWebSocketHealth();
  const trading = checkTradingHealth();
  const memory = checkMemoryHealth();

  // Determine overall status (worst of all components)
  const statuses = [database.status, websocket.status, trading.status, memory.status];

  let overallStatus: HealthStatus = 'healthy';
  if (statuses.includes('unhealthy')) {
    overallStatus = 'unhealthy';
  } else if (statuses.includes('degraded')) {
    overallStatus = 'degraded';
  }

  const result: HealthCheckResult = {
    status: overallStatus,
    timestamp: Date.now(),
    uptime: Date.now() - startTime,
    components: {
      database,
      websocket,
      trading,
      memory,
    },
  };

  // Log if not healthy
  if (overallStatus !== 'healthy') {
    getHealthLogger().warn({ result }, 'Health check detected issues');
  }

  return result;
}

/**
 * Format health check result for display
 */
export function formatHealthCheck(result: HealthCheckResult): string {
  const statusIcon = {
    healthy: '✅',
    degraded: '⚠️',
    unhealthy: '❌',
  };

  const uptimeSeconds = Math.floor(result.uptime / 1000);
  const uptimeMinutes = Math.floor(uptimeSeconds / 60);
  const uptimeHours = Math.floor(uptimeMinutes / 60);

  let uptimeStr: string;
  if (uptimeHours > 0) {
    uptimeStr = `${uptimeHours}h ${uptimeMinutes % 60}m`;
  } else if (uptimeMinutes > 0) {
    uptimeStr = `${uptimeMinutes}m ${uptimeSeconds % 60}s`;
  } else {
    uptimeStr = `${uptimeSeconds}s`;
  }

  const lines = [
    '═'.repeat(50),
    `${statusIcon[result.status]} Overall Status: ${result.status.toUpperCase()}`,
    `Uptime: ${uptimeStr}`,
    '═'.repeat(50),
    '',
  ];

  // Add each component
  for (const [name, health] of Object.entries(result.components)) {
    lines.push(`${statusIcon[health.status]} ${name.charAt(0).toUpperCase() + name.slice(1)}`);
    lines.push(`   ${health.message}`);

    if (health.details) {
      for (const [key, value] of Object.entries(health.details)) {
        lines.push(`   ${key}: ${JSON.stringify(value)}`);
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}
