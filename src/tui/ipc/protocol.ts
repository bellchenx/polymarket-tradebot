/**
 * IPC Protocol for daemon/client communication
 *
 * Uses Unix sockets for local communication between:
 * - Daemon (bot process running in background)
 * - Client (TUI attached to daemon)
 */

import type { Order, Position, Alert, KRISnapshotRow, DailyPnlRow } from '../../db/queries.js';

// Socket path for Unix domain socket
export const IPC_SOCKET_PATH = '/tmp/stquant-polymarket.sock';

// =============================================================================
// State Types
// =============================================================================

export interface CircuitBreakerState {
  name: string;
  tripped: boolean;
  reason: string | null;
  current: number;
  limit: number;
  resetAt: number | null;
}

export interface PositionState extends Omit<Position, 'paper'> {
  unrealized_pnl: number;
  current_price: number;
}

export interface OrderBookLevel {
  price: number;
  size: number;
}

export interface OrderBookState {
  marketId: string;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  timestamp: number;
}

export interface MetricsSnapshot {
  histograms: Record<string, {
    count: number;
    min: number;
    max: number;
    avg: number;
    p50: number;
    p95: number;
    p99: number;
  }>;
  counters: Record<string, number>;
  gauges: Record<string, number>;
  timestamp: number;
}

export interface RuntimeConfig {
  // Strategy parameters
  'strategy.cushionMin': number;
  'strategy.maxPosition': number;
  'strategy.depthUsageRatio': number;
  'strategy.maxSharesPerTrade': number;
  // Risk limits
  'risk.maxDailyLoss': number;
  'risk.maxOrderRate': number;
  'risk.maxConsecutiveLosses': number;
  // TUI settings
  'tui.refreshInterval': number;
}

export interface AppState {
  // Connection info
  mode: 'unified' | 'daemon' | 'client';
  connected: boolean;

  // Bot state
  running: boolean;
  halted: boolean;
  paper: boolean;
  dryRun: boolean;
  startedAt: number | null;

  // Positions & Orders
  positions: PositionState[];
  openOrders: Order[];

  // Daily stats
  dailyPnl: DailyPnlRow | null;

  // Risk
  circuitBreakers: CircuitBreakerState[];
  alerts: Alert[];

  // Tracked markets
  trackedMarkets: string[];
}

// =============================================================================
// Request Types (Client -> Daemon)
// =============================================================================

export type IPCRequest =
  | { type: 'PING' }
  | { type: 'GET_STATE' }
  | { type: 'GET_METRICS' }
  | { type: 'GET_CONFIG' }
  | { type: 'GET_ORDERBOOK'; marketId: string }
  | { type: 'GET_KRI_HISTORY'; limit?: number }
  | { type: 'HALT'; reason?: string }
  | { type: 'RESUME' }
  | { type: 'UPDATE_CONFIG'; key: keyof RuntimeConfig; value: string }
  | { type: 'ADD_MARKET'; tag: string }
  | { type: 'REMOVE_MARKET'; marketId: string }
  | { type: 'CLOSE_POSITION'; marketId: string; outcome: 'YES' | 'NO' }
  | { type: 'ACKNOWLEDGE_ALERT'; alertId: number }
  | { type: 'SUBSCRIBE'; channel: IPCChannel }
  | { type: 'UNSUBSCRIBE'; channel: IPCChannel };

export type IPCChannel = 'state' | 'metrics' | 'alerts' | 'orderbook';

// =============================================================================
// Response Types (Daemon -> Client)
// =============================================================================

export type IPCResponse =
  | { type: 'PONG'; timestamp: number }
  | { type: 'STATE'; state: AppState }
  | { type: 'METRICS'; metrics: MetricsSnapshot }
  | { type: 'CONFIG'; config: Partial<RuntimeConfig> }
  | { type: 'ORDERBOOK'; orderbook: OrderBookState }
  | { type: 'KRI_HISTORY'; snapshots: KRISnapshotRow[] }
  | { type: 'OK'; message?: string }
  | { type: 'ERROR'; code: string; message: string };

// =============================================================================
// Notification Types (Daemon -> Client, Push)
// =============================================================================

export interface MarketTick {
  asset_id: string;
  market_slug?: string;
  price: number;
  change?: number;  // Price change from previous
  side?: 'bid' | 'ask';
  size?: number;
  timestamp: number;
}

export type IPCNotification =
  | { type: 'STATE_UPDATE'; state: Partial<AppState> }
  | { type: 'ALERT'; alert: Alert }
  | { type: 'ORDER_UPDATE'; order: Order }
  | { type: 'POSITION_UPDATE'; position: PositionState }
  | { type: 'ORDERBOOK_UPDATE'; orderbook: OrderBookState }
  | { type: 'CIRCUIT_BREAKER'; breaker: CircuitBreakerState }
  | { type: 'METRICS_UPDATE'; metrics: MetricsSnapshot }
  | { type: 'MARKET_TICK'; tick: MarketTick }
  | { type: 'SHUTDOWN'; reason: string };

// =============================================================================
// Wire Protocol
// =============================================================================

export interface IPCMessage {
  id?: number; // Request ID for request/response correlation
  payload: IPCRequest | IPCResponse | IPCNotification;
}

/**
 * Serialize a message for transmission
 */
export function serialize(message: IPCMessage): string {
  return JSON.stringify(message) + '\n';
}

/**
 * Parse incoming data and extract complete messages
 * Returns [parsedMessages, remainingBuffer]
 */
export function parseMessages(buffer: string): [IPCMessage[], string] {
  const messages: IPCMessage[] = [];
  const lines = buffer.split('\n');

  // Last element is either empty (complete) or partial (incomplete)
  const remaining = lines.pop() ?? '';

  for (const line of lines) {
    if (line.trim()) {
      try {
        messages.push(JSON.parse(line) as IPCMessage);
      } catch {
        // Skip malformed messages
        console.error('Failed to parse IPC message:', line);
      }
    }
  }

  return [messages, remaining];
}

/**
 * Check if a payload is a request
 */
export function isRequest(payload: unknown): payload is IPCRequest {
  return typeof payload === 'object' && payload !== null && 'type' in payload &&
    ['PING', 'GET_STATE', 'GET_METRICS', 'GET_CONFIG', 'GET_ORDERBOOK', 'GET_KRI_HISTORY',
     'HALT', 'RESUME', 'UPDATE_CONFIG', 'ADD_MARKET', 'REMOVE_MARKET', 'CLOSE_POSITION',
     'ACKNOWLEDGE_ALERT', 'SUBSCRIBE', 'UNSUBSCRIBE'].includes((payload as { type: string }).type);
}

/**
 * Check if a payload is a notification
 */
export function isNotification(payload: unknown): payload is IPCNotification {
  return typeof payload === 'object' && payload !== null && 'type' in payload &&
    ['STATE_UPDATE', 'ALERT', 'ORDER_UPDATE', 'POSITION_UPDATE', 'ORDERBOOK_UPDATE',
     'CIRCUIT_BREAKER', 'METRICS_UPDATE', 'MARKET_TICK', 'SHUTDOWN'].includes((payload as { type: string }).type);
}
