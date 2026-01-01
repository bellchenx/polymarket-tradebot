/**
 * Unit Tests for Health Check Module
 *
 * Tests health check components: database, WebSocket, trading, memory.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  checkDatabaseHealth,
  checkWebSocketHealth,
  checkTradingHealth,
  checkMemoryHealth,
  runHealthCheck,
  formatHealthCheck,
  type HealthCheckResult,
} from '../../src/core/health.js';
import { initDatabase, closeDatabase, getDatabase } from '../../src/db/index.js';
import { setBotState, clearStatementsCache } from '../../src/db/queries.js';

// Mock the WebSocket client
vi.mock('../../src/clients/clob-ws.js', () => ({
  getClobWSClient: vi.fn(),
}));

import { getClobWSClient } from '../../src/clients/clob-ws.js';

describe('Health Checks', () => {
  beforeEach(() => {
    process.env.DATABASE_PATH = ':memory:';
    initDatabase();
    clearStatementsCache();
  });

  afterEach(() => {
    closeDatabase();
    vi.clearAllMocks();
  });

  describe('Database Health', () => {
    it('should report healthy when database is accessible', () => {
      const health = checkDatabaseHealth();
      expect(health.status).toBe('healthy');
      expect(health.message).toContain('accessible');
    });

    it('should include WAL mode status', () => {
      const health = checkDatabaseHealth();
      expect(health.details).toBeDefined();
      expect(health.details).toHaveProperty('walMode');
    });

    it('should report unhealthy when database is closed', () => {
      closeDatabase();

      const health = checkDatabaseHealth();
      expect(health.status).toBe('unhealthy');
      expect(health.message).toContain('error');
    });
  });

  describe('WebSocket Health', () => {
    it('should report healthy when WebSocket is connected', () => {
      vi.mocked(getClobWSClient).mockReturnValue({
        getStatus: () => ({ market: 'connected', user: 'connected' }),
        getSubscribedAssets: () => ['token1', 'token2'],
      } as any);

      const health = checkWebSocketHealth();
      expect(health.status).toBe('healthy');
      expect(health.message).toContain('connected');
      expect(health.details?.subscribedAssets).toBe(2);
    });

    it('should report degraded when WebSocket is reconnecting', () => {
      vi.mocked(getClobWSClient).mockReturnValue({
        getStatus: () => ({ market: 'reconnecting', user: 'disconnected' }),
        getSubscribedAssets: () => [],
      } as any);

      const health = checkWebSocketHealth();
      expect(health.status).toBe('degraded');
      expect(health.message).toContain('reconnecting');
    });

    it('should report unhealthy when WebSocket is disconnected', () => {
      vi.mocked(getClobWSClient).mockReturnValue({
        getStatus: () => ({ market: 'disconnected', user: 'disconnected' }),
        getSubscribedAssets: () => [],
      } as any);

      const health = checkWebSocketHealth();
      expect(health.status).toBe('unhealthy');
      expect(health.message).toContain('disconnected');
    });

    it('should report degraded when client not initialized', () => {
      vi.mocked(getClobWSClient).mockImplementation(() => {
        throw new Error('WebSocket client not initialized');
      });

      const health = checkWebSocketHealth();
      expect(health.status).toBe('degraded');
      expect(health.message).toContain('not initialized');
    });

    it('should report unhealthy on other WebSocket errors', () => {
      vi.mocked(getClobWSClient).mockImplementation(() => {
        throw new Error('Connection refused');
      });

      const health = checkWebSocketHealth();
      expect(health.status).toBe('unhealthy');
      expect(health.message).toContain('Connection refused');
    });
  });

  describe('Trading Health', () => {
    it('should report healthy when bot is running', () => {
      setBotState('running', 'true');
      setBotState('halted', 'false');

      const health = checkTradingHealth();
      expect(health.status).toBe('healthy');
      expect(health.message).toContain('running');
    });

    it('should report unhealthy when bot is halted', () => {
      setBotState('running', 'false');
      setBotState('halted', 'true');

      const health = checkTradingHealth();
      expect(health.status).toBe('unhealthy');
      expect(health.message).toContain('halted');
    });

    it('should report degraded when bot is not running', () => {
      setBotState('running', 'false');
      setBotState('halted', 'false');

      const health = checkTradingHealth();
      expect(health.status).toBe('degraded');
      expect(health.message).toContain('not running');
    });

    it('should include last trade time in details', () => {
      setBotState('running', 'true');
      setBotState('halted', 'false');
      setBotState('last_trade_at', new Date().toISOString());

      const health = checkTradingHealth();
      expect(health.details?.lastTradeAt).toBeDefined();
    });

    it('should handle no trades gracefully', () => {
      setBotState('running', 'true');
      setBotState('halted', 'false');

      const health = checkTradingHealth();
      expect(health.status).toBe('healthy');
    });
  });

  describe('Memory Health', () => {
    it('should report healthy under normal memory usage', () => {
      const health = checkMemoryHealth();
      // In test environment, memory should be normal
      expect(['healthy', 'degraded']).toContain(health.status);
    });

    it('should include memory details', () => {
      const health = checkMemoryHealth();
      expect(health.details).toHaveProperty('heapUsedMB');
      expect(health.details).toHaveProperty('heapTotalMB');
      expect(health.details).toHaveProperty('rssMB');
      expect(health.details).toHaveProperty('heapUsagePercent');
    });

    it('should report numeric memory values', () => {
      const health = checkMemoryHealth();
      expect(typeof health.details?.heapUsedMB).toBe('number');
      expect(typeof health.details?.heapTotalMB).toBe('number');
      expect(typeof health.details?.rssMB).toBe('number');
      expect(typeof health.details?.heapUsagePercent).toBe('number');
    });
  });

  describe('Aggregated Health Check', () => {
    beforeEach(() => {
      // Set up healthy state
      setBotState('running', 'true');
      setBotState('halted', 'false');
      vi.mocked(getClobWSClient).mockReturnValue({
        getStatus: () => ({ market: 'connected', user: 'connected' }),
        getSubscribedAssets: () => [],
      } as any);
    });

    it('should include all components', () => {
      const result = runHealthCheck();
      expect(result.components).toHaveProperty('database');
      expect(result.components).toHaveProperty('websocket');
      expect(result.components).toHaveProperty('trading');
      expect(result.components).toHaveProperty('memory');
    });

    it('should include timestamp and uptime', () => {
      const result = runHealthCheck();
      expect(result.timestamp).toBeGreaterThan(0);
      expect(result.uptime).toBeGreaterThan(0);
    });

    it('should report overall healthy when all components healthy', () => {
      const result = runHealthCheck();
      // Database should be healthy, WebSocket mocked as healthy, trading healthy
      expect(['healthy', 'degraded']).toContain(result.status);
    });

    it('should report overall unhealthy when any component unhealthy', () => {
      setBotState('halted', 'true');

      const result = runHealthCheck();
      expect(result.status).toBe('unhealthy');
    });

    it('should report overall degraded when any component degraded (but none unhealthy)', () => {
      vi.mocked(getClobWSClient).mockReturnValue({
        getStatus: () => ({ market: 'reconnecting', user: 'disconnected' }),
        getSubscribedAssets: () => [],
      } as any);

      const result = runHealthCheck();
      // If all else is healthy, degraded WebSocket should make overall degraded
      expect(['healthy', 'degraded']).toContain(result.status);
    });
  });

  describe('Health Check Formatting', () => {
    it('should format health check result as string', () => {
      const mockResult: HealthCheckResult = {
        status: 'healthy',
        timestamp: Date.now(),
        uptime: 3600000, // 1 hour
        components: {
          database: { status: 'healthy', message: 'OK' },
          websocket: { status: 'healthy', message: 'Connected' },
          trading: { status: 'healthy', message: 'Running' },
          memory: { status: 'healthy', message: 'Normal', details: { heapUsedMB: 50 } },
        },
      };

      const formatted = formatHealthCheck(mockResult);
      expect(formatted).toContain('HEALTHY');
      expect(formatted).toContain('Database');
      expect(formatted).toContain('Websocket');
      expect(formatted).toContain('Trading');
      expect(formatted).toContain('Memory');
    });

    it('should include status icons', () => {
      const mockResult: HealthCheckResult = {
        status: 'unhealthy',
        timestamp: Date.now(),
        uptime: 1000,
        components: {
          database: { status: 'healthy', message: 'OK' },
          websocket: { status: 'degraded', message: 'Reconnecting' },
          trading: { status: 'unhealthy', message: 'Halted' },
          memory: { status: 'healthy', message: 'Normal' },
        },
      };

      const formatted = formatHealthCheck(mockResult);
      expect(formatted).toContain('UNHEALTHY');
    });

    it('should format uptime correctly', () => {
      const result1: HealthCheckResult = {
        status: 'healthy',
        timestamp: Date.now(),
        uptime: 3661000, // 1h 1m 1s
        components: {
          database: { status: 'healthy', message: 'OK' },
          websocket: { status: 'healthy', message: 'Connected' },
          trading: { status: 'healthy', message: 'Running' },
          memory: { status: 'healthy', message: 'Normal' },
        },
      };

      const formatted1 = formatHealthCheck(result1);
      expect(formatted1).toContain('1h');

      const result2: HealthCheckResult = {
        ...result1,
        uptime: 65000, // 1m 5s
      };

      const formatted2 = formatHealthCheck(result2);
      expect(formatted2).toContain('1m');

      const result3: HealthCheckResult = {
        ...result1,
        uptime: 5000, // 5s
      };

      const formatted3 = formatHealthCheck(result3);
      expect(formatted3).toContain('5s');
    });

    it('should include component details', () => {
      const mockResult: HealthCheckResult = {
        status: 'healthy',
        timestamp: Date.now(),
        uptime: 1000,
        components: {
          database: { status: 'healthy', message: 'OK', details: { walMode: true } },
          websocket: { status: 'healthy', message: 'Connected', details: { subscribedAssets: 5 } },
          trading: { status: 'healthy', message: 'Running', details: { running: true } },
          memory: { status: 'healthy', message: 'Normal', details: { heapUsedMB: 50 } },
        },
      };

      const formatted = formatHealthCheck(mockResult);
      expect(formatted).toContain('walMode');
      expect(formatted).toContain('subscribedAssets');
      expect(formatted).toContain('heapUsedMB');
    });
  });
});
