/**
 * Unit Tests for Heartbeat Manager
 *
 * Tests heartbeat scheduling, failure handling, and status reporting.
 * Note: These tests focus on the HeartbeatManager's internal state management
 * since the external CLOB REST client call is mocked at the module level.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { HeartbeatManager, resetHeartbeatManager } from '../../src/core/heartbeat.js';

describe('Heartbeat Manager', () => {
  let heartbeatManager: HeartbeatManager;

  beforeEach(() => {
    // Use fake timers for deterministic testing
    vi.useFakeTimers();

    // Reset singleton and create new instance
    resetHeartbeatManager();
    heartbeatManager = new HeartbeatManager();
  });

  afterEach(() => {
    heartbeatManager.stop();
    vi.useRealTimers();
    vi.clearAllMocks();
    resetHeartbeatManager();
  });

  describe('Basic Operations', () => {
    it('should start and stop correctly', () => {
      expect(heartbeatManager.isActive()).toBe(false);

      heartbeatManager.start();
      expect(heartbeatManager.isActive()).toBe(true);

      heartbeatManager.stop();
      expect(heartbeatManager.isActive()).toBe(false);
    });

    it('should not start twice', () => {
      heartbeatManager.start();
      const firstStatus = heartbeatManager.getStatus();

      heartbeatManager.start(); // Should be a no-op
      const secondStatus = heartbeatManager.getStatus();

      expect(heartbeatManager.isActive()).toBe(true);
      expect(firstStatus.running).toBe(true);
      expect(secondStatus.running).toBe(true);
    });

    it('should be safe to stop when not running', () => {
      expect(() => heartbeatManager.stop()).not.toThrow();
      expect(heartbeatManager.isActive()).toBe(false);
    });

    it('should be safe to stop multiple times', () => {
      heartbeatManager.start();
      heartbeatManager.stop();
      expect(() => heartbeatManager.stop()).not.toThrow();
      expect(heartbeatManager.isActive()).toBe(false);
    });
  });

  describe('Status Reporting', () => {
    it('should return correct initial status', () => {
      const status = heartbeatManager.getStatus();

      expect(status.running).toBe(false);
      expect(status.lastHeartbeat).toBeNull();
      expect(status.consecutiveFailures).toBe(0);
    });

    it('should return null for time since last heartbeat when not started', () => {
      expect(heartbeatManager.getTimeSinceLastHeartbeat()).toBeNull();
    });

    it('should track running state in status', () => {
      heartbeatManager.start();

      const status = heartbeatManager.getStatus();
      expect(status.running).toBe(true);
    });

    it('should reset last heartbeat time on stop', () => {
      heartbeatManager.start();
      heartbeatManager.stop();

      expect(heartbeatManager.getTimeSinceLastHeartbeat()).toBeNull();
    });
  });

  describe('Callback Handling', () => {
    it('should accept onStop callback', () => {
      const onStop = vi.fn();

      expect(() => heartbeatManager.start(onStop)).not.toThrow();
      expect(heartbeatManager.isActive()).toBe(true);
    });
  });
});
