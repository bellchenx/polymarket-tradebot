/**
 * Heartbeat Manager for Polymarket CLOB
 *
 * Per official docs: "if heartbeats are started and one isn't sent within 10s,
 * all orders will be cancelled"
 *
 * This module provides automatic heartbeat management when orders are open.
 */

import { createChildLogger } from '../logger.js';
import { getClobRestClient } from '../clients/clob-rest.js';
import { createSingleton } from '../utils.js';
import { HEARTBEAT_INTERVAL_MS, MAX_CONSECUTIVE_FAILURES } from '../constants.js';

const logger = createChildLogger({ module: 'heartbeat' });

export class HeartbeatManager {
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private isRunning = false;
  private consecutiveFailures = 0;
  private lastHeartbeatTime: number | null = null;
  private onStopCallback?: (reason: string) => void;

  /**
   * Start sending heartbeats
   * Should be called when orders are placed or user channel is subscribed
   */
  start(onStop?: (reason: string) => void): void {
    if (this.isRunning) {
      logger.debug('Heartbeat already running');
      return;
    }

    this.onStopCallback = onStop;
    this.consecutiveFailures = 0;
    this.isRunning = true;

    logger.info('Starting heartbeat scheduler');

    // Send initial heartbeat immediately
    this.sendHeartbeat();

    // Schedule recurring heartbeats
    this.intervalId = setInterval(() => {
      this.sendHeartbeat();
    }, HEARTBEAT_INTERVAL_MS);
  }

  /**
   * Stop sending heartbeats
   * Should be called when all orders are closed/cancelled
   */
  stop(): void {
    if (!this.isRunning) {
      return;
    }

    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }

    this.isRunning = false;
    this.lastHeartbeatTime = null;
    logger.info('Heartbeat scheduler stopped');
  }

  /**
   * Check if heartbeat is currently running
   */
  isActive(): boolean {
    return this.isRunning;
  }

  /**
   * Get time since last successful heartbeat (ms)
   */
  getTimeSinceLastHeartbeat(): number | null {
    if (!this.lastHeartbeatTime) return null;
    return Date.now() - this.lastHeartbeatTime;
  }

  /**
   * Get heartbeat status
   */
  getStatus(): {
    running: boolean;
    lastHeartbeat: number | null;
    consecutiveFailures: number;
  } {
    return {
      running: this.isRunning,
      lastHeartbeat: this.lastHeartbeatTime,
      consecutiveFailures: this.consecutiveFailures,
    };
  }

  /**
   * Send a single heartbeat
   */
  private async sendHeartbeat(): Promise<void> {
    try {
      const client = getClobRestClient();
      await client.postHeartbeat();

      this.lastHeartbeatTime = Date.now();
      this.consecutiveFailures = 0;

      logger.debug('Heartbeat sent successfully');
    } catch (error) {
      this.consecutiveFailures++;
      const errorMsg = error instanceof Error ? error.message : String(error);

      logger.warn(
        { error: errorMsg, failures: this.consecutiveFailures },
        'Heartbeat failed'
      );

      // Stop after too many consecutive failures
      if (this.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        const reason = `Heartbeat stopped after ${MAX_CONSECUTIVE_FAILURES} consecutive failures: ${errorMsg}`;
        logger.error(reason);
        this.stop();
        this.onStopCallback?.(reason);
      }
    }
  }
}

// Singleton using createSingleton pattern
const heartbeatManagerSingleton = createSingleton(
  () => new HeartbeatManager(),
  (manager) => manager.stop()
);

/**
 * Get or create the heartbeat manager singleton
 */
export const getHeartbeatManager = heartbeatManagerSingleton.get;

/**
 * Reset the heartbeat manager singleton (for testing)
 */
export const resetHeartbeatManager = heartbeatManagerSingleton.reset;
