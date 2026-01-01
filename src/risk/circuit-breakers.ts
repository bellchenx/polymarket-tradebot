/**
 * Circuit Breakers
 *
 * Safety controls that halt trading when risk limits are exceeded.
 */

import { EventEmitter } from 'events';
import { createChildLogger } from '../logger.js';
import { getConfig, isPaperMode } from '../config.js';
import { getPositionManager } from '../core/position.js';
import { getTodayDateString } from '../utils.js';
import {
  getDailyPnl,
  upsertDailyPnl,
  setBotState,
  getBotState,
  insertAlert,
  insertEvent,
} from '../db/queries.js';
import type {
  CircuitBreaker,
  CircuitBreakerConfig,
  CircuitBreakerType,
  RiskCheck,
  TradeResult,
} from './types.js';
import { DEFAULT_CIRCUIT_BREAKER_CONFIG } from './types.js';

const logger = createChildLogger({ module: 'circuit-breakers' });

// =============================================================================
// Circuit Breaker Manager
// =============================================================================

export class CircuitBreakerManager extends EventEmitter {
  private readonly config: CircuitBreakerConfig;
  private readonly paper: boolean;
  private breakers: Map<CircuitBreakerType, CircuitBreaker>;
  private consecutiveLosses: number = 0;
  private lastTradeDate: string = '';

  constructor(config?: Partial<CircuitBreakerConfig>, paper?: boolean) {
    super();
    const globalConfig = getConfig();
    this.paper = paper ?? isPaperMode(globalConfig);

    this.config = {
      maxDailyLoss: config?.maxDailyLoss ?? globalConfig.risk.maxDailyLoss,
      maxConsecutiveLosses:
        config?.maxConsecutiveLosses ?? globalConfig.risk.maxConsecutiveLosses,
      cooldownMinutes: config?.cooldownMinutes ?? DEFAULT_CIRCUIT_BREAKER_CONFIG.cooldownMinutes,
    };

    this.breakers = new Map();
    this.initializeBreakers();
    this.loadState();

    logger.info(
      {
        maxDailyLoss: this.config.maxDailyLoss,
        maxConsecutiveLosses: this.config.maxConsecutiveLosses,
        paper: this.paper,
      },
      'Circuit breaker manager initialized'
    );
  }

  private initializeBreakers(): void {
    // Daily loss breaker
    this.breakers.set('daily_loss', {
      type: 'daily_loss',
      state: 'active',
      limit: this.config.maxDailyLoss,
      current: 0,
    });

    // Consecutive losses breaker
    this.breakers.set('consecutive_losses', {
      type: 'consecutive_losses',
      state: 'active',
      limit: this.config.maxConsecutiveLosses,
      current: 0,
    });
  }

  /**
   * Load circuit breaker state from database
   */
  private loadState(): void {
    // Load consecutive losses from today
    const today = getTodayDateString();
    const consecutiveLossesStr = getBotState(`consecutive_losses_${this.paper ? 'paper' : 'live'}`);
    const lastTradeDateStr = getBotState(`last_trade_date_${this.paper ? 'paper' : 'live'}`);

    if (consecutiveLossesStr && lastTradeDateStr === today) {
      this.consecutiveLosses = parseInt(consecutiveLossesStr, 10) || 0;
      const breaker = this.breakers.get('consecutive_losses');
      if (breaker) {
        breaker.current = this.consecutiveLosses;
      }
    }

    this.lastTradeDate = lastTradeDateStr ?? today;

    // Load daily PnL
    const dailyPnl = getDailyPnl(today);
    if (dailyPnl) {
      const breaker = this.breakers.get('daily_loss');
      if (breaker) {
        // Loss is negative, so we track absolute value
        const totalLoss = Math.abs(Math.min(0, dailyPnl.realized_pnl + dailyPnl.unrealized_pnl));
        breaker.current = totalLoss;
      }
    }

    // Check if any breakers are already tripped
    this.checkTrippedState();

    logger.debug(
      {
        consecutiveLosses: this.consecutiveLosses,
        dailyLoss: this.breakers.get('daily_loss')?.current,
      },
      'Circuit breaker state loaded'
    );
  }

  /**
   * Check if any breakers should be in tripped state
   */
  private checkTrippedState(): void {
    for (const [type, breaker] of this.breakers) {
      if (breaker.state === 'active' && breaker.current >= breaker.limit) {
        this.tripBreaker(type, `Limit exceeded: ${breaker.current} >= ${breaker.limit}`);
      }
    }
  }

  /**
   * Save circuit breaker state to database
   */
  private saveState(): void {
    const today = getTodayDateString();
    const prefix = this.paper ? 'paper' : 'live';

    setBotState(`consecutive_losses_${prefix}`, this.consecutiveLosses.toString());
    setBotState(`last_trade_date_${prefix}`, today);
  }

  /**
   * Record a trade result and update circuit breakers
   */
  recordTradeResult(result: TradeResult): void {
    const today = getTodayDateString();

    // Reset consecutive losses on new day
    if (this.lastTradeDate !== today) {
      this.consecutiveLosses = 0;
      this.lastTradeDate = today;

      // Reset daily loss breaker
      const dailyLossBreaker = this.breakers.get('daily_loss');
      if (dailyLossBreaker) {
        dailyLossBreaker.current = 0;
        dailyLossBreaker.state = 'active';
      }
    }

    // Update consecutive losses
    if (result.pnl < 0) {
      this.consecutiveLosses++;
      logger.debug(
        { consecutiveLosses: this.consecutiveLosses, pnl: result.pnl },
        'Consecutive loss recorded'
      );
    } else {
      this.consecutiveLosses = 0;
    }

    // Update breaker state
    const consecutiveBreaker = this.breakers.get('consecutive_losses');
    if (consecutiveBreaker) {
      consecutiveBreaker.current = this.consecutiveLosses;

      if (consecutiveBreaker.current >= consecutiveBreaker.limit) {
        this.tripBreaker(
          'consecutive_losses',
          `${this.consecutiveLosses} consecutive losing trades`
        );
      }
    }

    // Update daily PnL
    this.updateDailyPnl();

    // Save state
    this.saveState();

    // Log event
    insertEvent({
      event_type: 'trade_result',
      entity_type: 'order',
      entity_id: result.orderId,
      payload: JSON.stringify({
        marketId: result.marketId,
        outcome: result.outcome,
        pnl: result.pnl,
        consecutiveLosses: this.consecutiveLosses,
      }),
    });
  }

  /**
   * Update daily PnL from current positions
   */
  updateDailyPnl(): void {
    const today = getTodayDateString();
    const positionManager = getPositionManager(this.paper);
    const summary = positionManager.getSummary();

    const dailyPnl = getDailyPnl(today, this.paper);
    const realizedPnl = summary.totalRealizedPnl;
    const unrealizedPnl = summary.totalUnrealizedPnl;
    const totalPnl = realizedPnl + unrealizedPnl;

    // Get existing win/loss counts or default to 0
    const winCount = dailyPnl?.win_count ?? 0;
    const lossCount = dailyPnl?.loss_count ?? 0;

    // Update database
    upsertDailyPnl(
      today,
      realizedPnl,
      unrealizedPnl,
      summary.totalPositions,
      winCount,
      lossCount,
      this.paper
    );

    // Update daily loss breaker
    const breaker = this.breakers.get('daily_loss');
    if (breaker) {
      // Track loss as positive number
      const loss = Math.abs(Math.min(0, totalPnl));
      breaker.current = loss;

      if (loss >= breaker.limit && breaker.state === 'active') {
        this.tripBreaker('daily_loss', `Daily loss of $${loss.toFixed(2)} exceeds limit`);
      }
    }

    logger.debug(
      { realizedPnl, unrealizedPnl, totalPnl, dailyLoss: breaker?.current },
      'Daily PnL updated'
    );
  }

  /**
   * Trip a circuit breaker
   */
  private tripBreaker(type: CircuitBreakerType, reason: string): void {
    const breaker = this.breakers.get(type);
    if (!breaker || breaker.state === 'tripped') {
      return;
    }

    breaker.state = 'tripped';
    breaker.trippedAt = Date.now();
    breaker.cooldownUntil = Date.now() + this.config.cooldownMinutes * 60 * 1000;
    breaker.reason = reason;

    logger.error(
      {
        type,
        reason,
        current: breaker.current,
        limit: breaker.limit,
        cooldownUntil: new Date(breaker.cooldownUntil).toISOString(),
      },
      'CIRCUIT BREAKER TRIPPED'
    );

    // Create alert
    insertAlert({
      severity: 'critical',
      code: `circuit_breaker_${type}`,
      title: `Circuit Breaker Tripped: ${type}`,
      body: reason,
      context: JSON.stringify({
        current: breaker.current,
        limit: breaker.limit,
        paper: this.paper,
      }),
      strategy: null,
    });

    // Log event
    insertEvent({
      event_type: 'circuit_breaker_tripped',
      entity_type: 'risk',
      entity_id: type,
      payload: JSON.stringify({
        reason,
        current: breaker.current,
        limit: breaker.limit,
        cooldownUntil: breaker.cooldownUntil,
      }),
    });

    // Emit event
    this.emit('tripped', { type, reason, breaker });
  }

  /**
   * Reset a circuit breaker (manual override or after cooldown)
   */
  resetBreaker(type: CircuitBreakerType, force: boolean = false): boolean {
    const breaker = this.breakers.get(type);
    if (!breaker) {
      return false;
    }

    // Check if cooldown has passed (unless force reset)
    if (!force && breaker.cooldownUntil && Date.now() < breaker.cooldownUntil) {
      logger.warn(
        { type, cooldownRemaining: breaker.cooldownUntil - Date.now() },
        'Circuit breaker still in cooldown'
      );
      return false;
    }

    const wasTripped = breaker.state === 'tripped';
    breaker.state = 'active';
    breaker.trippedAt = undefined;
    breaker.cooldownUntil = undefined;
    breaker.reason = undefined;

    // Reset consecutive losses on manual reset
    if (type === 'consecutive_losses') {
      this.consecutiveLosses = 0;
      breaker.current = 0;
      this.saveState();
    }

    if (wasTripped) {
      logger.info({ type, force }, 'Circuit breaker reset');

      insertEvent({
        event_type: 'circuit_breaker_reset',
        entity_type: 'risk',
        entity_id: type,
        payload: JSON.stringify({ force }),
      });

      this.emit('reset', { type, force });
    }

    return true;
  }

  /**
   * Check if trading is allowed by all circuit breakers
   */
  checkRisk(): RiskCheck {
    // Check all breakers
    for (const [type, breaker] of this.breakers) {
      if (breaker.state === 'tripped') {
        return {
          allowed: false,
          reason: breaker.reason ?? `Circuit breaker ${type} is tripped`,
          circuitBreaker: type,
        };
      }
    }

    return { allowed: true };
  }

  /**
   * Check if a specific trade would exceed daily loss limit
   */
  checkTradeRisk(potentialLoss: number): RiskCheck {
    const breaker = this.breakers.get('daily_loss');
    if (!breaker) {
      return { allowed: true };
    }

    const projectedLoss = breaker.current + Math.abs(potentialLoss);
    if (projectedLoss >= breaker.limit) {
      return {
        allowed: false,
        reason: `Trade would exceed daily loss limit: $${projectedLoss.toFixed(2)} >= $${breaker.limit}`,
        circuitBreaker: 'daily_loss',
      };
    }

    return { allowed: true };
  }

  /**
   * Get current state of all circuit breakers
   */
  getStatus(): CircuitBreaker[] {
    return Array.from(this.breakers.values());
  }

  /**
   * Get a specific circuit breaker
   */
  getBreaker(type: CircuitBreakerType): CircuitBreaker | undefined {
    return this.breakers.get(type);
  }

  /**
   * Check if any circuit breaker is tripped
   */
  isTripped(): boolean {
    for (const breaker of this.breakers.values()) {
      if (breaker.state === 'tripped') {
        return true;
      }
    }
    return false;
  }

  /**
   * Format status for display
   */
  formatStatus(): string {
    const lines = ['=== Circuit Breakers ===', ''];

    for (const breaker of this.breakers.values()) {
      const statusIcon = breaker.state === 'active' ? '✅' : '🛑';
      lines.push(`${statusIcon} ${breaker.type}`);
      lines.push(`   State: ${breaker.state}`);
      lines.push(`   Current: ${breaker.current.toFixed(2)} / ${breaker.limit}`);

      if (breaker.state === 'tripped') {
        lines.push(`   Reason: ${breaker.reason}`);
        if (breaker.cooldownUntil) {
          const remaining = Math.max(0, breaker.cooldownUntil - Date.now());
          lines.push(`   Cooldown: ${Math.ceil(remaining / 60000)} min remaining`);
        }
      }
      lines.push('');
    }

    return lines.join('\n');
  }
}

// =============================================================================
// Singleton Instance
// =============================================================================

let paperManager: CircuitBreakerManager | null = null;
let liveManager: CircuitBreakerManager | null = null;

export function getCircuitBreakerManager(paper?: boolean): CircuitBreakerManager {
  const config = getConfig();
  const isPaper = paper ?? isPaperMode(config);

  if (isPaper) {
    if (!paperManager) {
      paperManager = new CircuitBreakerManager(undefined, true);
    }
    return paperManager;
  } else {
    if (!liveManager) {
      liveManager = new CircuitBreakerManager(undefined, false);
    }
    return liveManager;
  }
}

/**
 * Reset circuit breaker managers (for testing)
 */
export function resetCircuitBreakerManagers(): void {
  paperManager = null;
  liveManager = null;
}
