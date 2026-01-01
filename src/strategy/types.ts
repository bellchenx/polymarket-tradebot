import type { ExecutionOrder } from '../core/execution.js';

export interface Signal {
  type: 'BUY' | 'SELL' | 'HOLD';
  marketId: string;
  orders: ExecutionOrder[];
  timestamp: number;
  metadata: Record<string, unknown>;
}

export interface StrategyConfig {
  enabled: boolean;
  [key: string]: unknown;
}

export interface Strategy {
  readonly name: string;
  readonly description: string;

  /**
   * Initialize the strategy
   */
  initialize(): Promise<void>;

  /**
   * Check if strategy should be active
   */
  isActive(): boolean;

  /**
   * Enable the strategy
   */
  enable(): void;

  /**
   * Disable the strategy
   */
  disable(): void;

  /**
   * Evaluate market state and generate signals
   */
  evaluate(): Signal | null;

  /**
   * Get strategy statistics
   */
  getStats(): object;
}
