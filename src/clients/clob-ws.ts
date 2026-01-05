import WebSocket from 'ws';
import { EventEmitter } from 'events';
import { CLOB_WS_URL } from '../config.js';
import { createChildLogger } from '../logger.js';
import { getWSAuthCredentialsAsync } from './auth.js';
import { WebSocketError } from '../errors.js';
import { createSingleton } from '../utils.js';
import { metrics, METRIC_NAMES } from '../perf/index.js';
import {
  WS_HEARTBEAT_INTERVAL_MS,
  RECONNECT_BASE_DELAY_MS,
  RECONNECT_MAX_DELAY_MS,
} from '../constants.js';
import {
  parseWSMessageWithError,
  type WSMessage,
  type WSOrderMessage,
  type WSSubscribeMessage,
  type WSDynamicSubscribeMessage,
} from './types.js';

// Connection states
type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

interface WSClientOptions {
  marketUrl?: string;
  userUrl?: string;
  reconnectDelay?: number;
  maxReconnectDelay?: number;
  heartbeatInterval?: number;
}

const DEFAULT_OPTIONS: Required<WSClientOptions> = {
  marketUrl: `${CLOB_WS_URL}/market`,
  userUrl: `${CLOB_WS_URL}/user`,
  reconnectDelay: RECONNECT_BASE_DELAY_MS,
  maxReconnectDelay: RECONNECT_MAX_DELAY_MS,
  heartbeatInterval: WS_HEARTBEAT_INTERVAL_MS,
};

// Thresholds for error alerts (emit event when crossed)
const ERROR_THRESHOLDS = [10, 50, 100, 500, 1000];

// Max number of invalid message samples to store for debugging
const MAX_INVALID_SAMPLES = 5;

export class ClobWSClient extends EventEmitter {
  private marketWs: WebSocket | null = null;
  private userWs: WebSocket | null = null;
  private marketState: ConnectionState = 'disconnected';
  private userState: ConnectionState = 'disconnected';
  private subscribedAssets: Set<string> = new Set();
  private marketReconnectAttempts = 0;
  private userReconnectAttempts = 0;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private readonly options: Required<WSClientOptions>;
  private readonly logger;
  private invalidCount = 0;
  private lastThresholdAlerted = 0;
  private invalidSamples: string[] = [];

  constructor(options: WSClientOptions = {}) {
    super();
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.logger = createChildLogger({ module: 'clob-ws' });
  }

  // Market channel methods

  async connectMarket(): Promise<void> {
    if (this.marketState === 'connected' || this.marketState === 'connecting') {
      return;
    }

    this.marketState = 'connecting';
    this.logger.info('Connecting to market WebSocket...');

    return new Promise((resolve, reject) => {
      this.marketWs = new WebSocket(this.options.marketUrl);

      this.marketWs.on('open', () => {
        this.marketState = 'connected';
        this.marketReconnectAttempts = 0;
        this.logger.info('Market WebSocket connected');
        this.startHeartbeat();
        this.emit('market:connected');
        resolve();
      });

      this.marketWs.on('message', (data: WebSocket.Data) => {
        this.handleMarketMessage(data);
      });

      this.marketWs.on('close', (code, reason) => {
        this.logger.warn({ code, reason: reason.toString() }, 'Market WebSocket closed');
        this.marketState = 'disconnected';
        this.stopHeartbeat();
        this.emit('market:disconnected', { code, reason: reason.toString() });
        this.scheduleMarketReconnect();
      });

      this.marketWs.on('error', (error) => {
        this.logger.error({ error: error.message }, 'Market WebSocket error');
        this.emit('market:error', error);
        if (this.marketState === 'connecting') {
          reject(error);
        }
      });
    });
  }

  private handleMarketMessage(data: WebSocket.Data): void {
    const start = process.hrtime.bigint();
    metrics.inc(METRIC_NAMES.WS_MESSAGES_RECEIVED);

    try {
      // Measure JSON parsing + Zod validation together
      // This captures the full deserialization cost which is what matters for latency
      const parseStart = process.hrtime.bigint();
      const rawData = JSON.parse(data.toString());

      // Handle batch messages (arrays of updates)
      // Polymarket sometimes sends multiple updates in a single WebSocket message
      if (Array.isArray(rawData)) {
        metrics.histogram(METRIC_NAMES.WS_MESSAGE_PARSE).recordDuration(parseStart);
        this.logger.debug({ count: rawData.length }, 'Received batch message');
        for (const item of rawData) {
          // Process each item in the batch individually
          this.processMarketItem(item);
        }
        metrics.histogram(METRIC_NAMES.WS_MESSAGE_HANDLE).recordDuration(start);
        return;
      }

      // Handle market metadata updates (new market announcements)
      // These have fields like: id, question, market, slug, description (no event_type)
      // Check for numeric ID string and question to identify market metadata
      const isMarketMetadata = (
        typeof rawData.id === 'string' &&
        typeof rawData.question === 'string' &&
        typeof rawData.market === 'string' &&
        typeof rawData.slug === 'string' &&
        !rawData.event_type
      );
      if (isMarketMetadata) {
        metrics.histogram(METRIC_NAMES.WS_MESSAGE_PARSE).recordDuration(parseStart);
        metrics.inc(METRIC_NAMES.WS_MARKET_UPDATES);
        this.logger.debug(
          { marketId: rawData.id, slug: rawData.slug },
          'Received market metadata update'
        );
        this.emit('market_update', rawData);
        metrics.histogram(METRIC_NAMES.WS_MESSAGE_HANDLE).recordDuration(start);
        return;
      }

      // Handle control messages that use 'type' instead of 'event_type'
      // These are subscription acknowledgments like {"type": "connected"} or {"type": "subscribed"}
      if (rawData.type && !rawData.event_type) {
        metrics.histogram(METRIC_NAMES.WS_MESSAGE_PARSE).recordDuration(parseStart);
        if (rawData.type === 'connected' || rawData.type === 'subscribed') {
          this.logger.debug({ type: rawData.type }, 'Received market channel control message');
          this.emit('market:ack');
        } else if (rawData.type === 'error') {
          this.logger.error({ error: rawData }, 'Market channel error');
          this.emit('market:error', rawData);
        } else {
          // Unknown control message type - log but don't count as invalid
          this.logger.debug({ type: rawData.type, data: rawData }, 'Unknown control message type');
        }
        // Record handle time for control messages
        metrics.histogram(METRIC_NAMES.WS_MESSAGE_HANDLE).recordDuration(start);
        return;
      }

      // Validate message using Zod schema (included in parse timing)
      const parseResult = parseWSMessageWithError(rawData);
      metrics.histogram(METRIC_NAMES.WS_MESSAGE_PARSE).recordDuration(parseStart);

      if (!parseResult.success) {
        metrics.inc(METRIC_NAMES.WS_MESSAGES_INVALID);
        this.invalidCount++;

        // Store sample for debugging (keep only the last MAX_INVALID_SAMPLES)
        const sample = data.toString().slice(0, 500); // Increased to 500 chars for better debugging
        if (this.invalidSamples.length >= MAX_INVALID_SAMPLES) {
          this.invalidSamples.shift();
        }
        this.invalidSamples.push(sample);

        // Log detailed validation error at info level (always visible)
        // This is critical for debugging schema mismatches
        this.logger.info(
          {
            eventType: parseResult.eventType,
            error: parseResult.error,
            sample: sample.slice(0, 200),
          },
          'WebSocket message validation failed'
        );

        // Emit validation_error event for each failure (TUI can listen to this)
        this.emit('validation_error', {
          eventType: parseResult.eventType,
          error: parseResult.error,
          sample: sample.slice(0, 200),
        });

        // Check if we crossed a threshold for alerts
        const nextThreshold = ERROR_THRESHOLDS.find(t => t > this.lastThresholdAlerted && this.invalidCount >= t);
        if (nextThreshold) {
          this.lastThresholdAlerted = nextThreshold;
          this.logger.error(
            { count: this.invalidCount, threshold: nextThreshold },
            'WebSocket validation error threshold crossed'
          );
          this.emit('error_threshold', {
            count: this.invalidCount,
            threshold: nextThreshold,
            sample,
          });
        }
        return;
      }

      const message = parseResult.data;

      switch (message.event_type) {
        case 'book':
          metrics.inc(METRIC_NAMES.WS_BOOK_MESSAGE);
          this.emit('book', message);
          break;
        case 'price_change':
          metrics.inc(METRIC_NAMES.WS_PRICE_CHANGE_MESSAGE);
          this.emit('price_change', message);
          break;
        case 'last_trade_price':
          this.emit('last_trade_price', message);
          break;
        case 'tick_size_change':
          // Important: tick size changes when price crosses 0.04 or 0.96
          this.logger.info({ asset_id: message.asset_id }, 'Tick size changed');
          this.emit('tick_size_change', message);
          break;
        case 'best_bid_ask':
          // Feature-flagged: best bid/ask updates
          this.emit('best_bid_ask', message);
          break;
        case 'new_market':
          // Feature-flagged: new market available
          this.logger.info({ market: message.market }, 'New market available');
          this.emit('new_market', message);
          break;
        case 'market_resolved':
          // Feature-flagged: market has been resolved
          this.logger.info({ market: message.market }, 'Market resolved');
          this.emit('market_resolved', message);
          break;
        case 'connected':
          this.logger.debug('Received connected message');
          break;
        case 'error':
          this.logger.error({ message: message.message }, 'WebSocket error message received');
          this.emit('market:error', new WebSocketError(message.message, this.marketState));
          break;
      }

      // Record total message handling time
      metrics.histogram(METRIC_NAMES.WS_MESSAGE_HANDLE).recordDuration(start);
    } catch (error) {
      this.logger.error(
        { error: error instanceof Error ? error.message : String(error), data: data.toString().slice(0, 200) },
        'Failed to parse market message'
      );
    }
  }

  /**
   * Process a single market item (used for both individual messages and batch items)
   */
  private processMarketItem(item: unknown): void {
    // Check for market metadata updates (have id, question, market, slug but no event_type)
    const rawItem = item as Record<string, unknown>;
    const isMarketMetadata = (
      typeof rawItem.id === 'string' &&
      typeof rawItem.question === 'string' &&
      typeof rawItem.market === 'string' &&
      typeof rawItem.slug === 'string' &&
      !rawItem.event_type
    );
    if (isMarketMetadata) {
      metrics.inc(METRIC_NAMES.WS_MARKET_UPDATES);
      this.logger.debug(
        { marketId: rawItem.id, slug: rawItem.slug },
        'Batch: received market metadata update'
      );
      this.emit('market_update', rawItem);
      return;
    }

    // Validate message using Zod schema
    const parseResult = parseWSMessageWithError(item);

    if (!parseResult.success) {
      // Log validation errors at info level for debugging
      const sample = JSON.stringify(item).slice(0, 200);
      this.logger.info(
        {
          eventType: parseResult.eventType,
          error: parseResult.error,
          sample,
        },
        'Batch item validation failed'
      );
      // Emit validation_error event for TUI visibility
      this.emit('validation_error', {
        eventType: parseResult.eventType,
        error: parseResult.error,
        sample,
        isBatch: true,
      });
      return;
    }

    const message = parseResult.data;

    switch (message.event_type) {
      case 'book':
        metrics.inc(METRIC_NAMES.WS_BOOK_MESSAGE);
        this.emit('book', message);
        break;
      case 'price_change':
        metrics.inc(METRIC_NAMES.WS_PRICE_CHANGE_MESSAGE);
        this.emit('price_change', message);
        break;
      case 'last_trade_price':
        this.emit('last_trade_price', message);
        break;
      case 'tick_size_change':
        this.emit('tick_size_change', message);
        break;
      case 'best_bid_ask':
        this.emit('best_bid_ask', message);
        break;
      case 'new_market':
        this.emit('new_market', message);
        break;
      case 'market_resolved':
        this.emit('market_resolved', message);
        break;
      case 'connected':
      case 'error':
        // Already handled at top level, skip in batch
        break;
    }
  }

  async subscribeMarkets(assetIds: string[], enableFeatures: boolean = true): Promise<void> {
    if (this.marketState !== 'connected' || !this.marketWs) {
      throw new Error('Market WebSocket not connected');
    }

    const message: WSSubscribeMessage = {
      type: 'subscribe',
      channel: 'market',
      assets_ids: assetIds,
      custom_feature_enabled: enableFeatures, // Enable feature-flagged events
    };

    this.marketWs.send(JSON.stringify(message));
    assetIds.forEach(id => this.subscribedAssets.add(id));
    this.logger.info({ count: assetIds.length, features: enableFeatures }, 'Subscribed to markets');
  }

  /**
   * Dynamically subscribe to additional markets after initial connection
   */
  async addMarketSubscriptions(assetIds: string[], enableFeatures: boolean = true): Promise<void> {
    if (this.marketState !== 'connected' || !this.marketWs) {
      throw new Error('Market WebSocket not connected');
    }

    const message: WSDynamicSubscribeMessage = {
      assets_ids: assetIds,
      operation: 'subscribe',
      custom_feature_enabled: enableFeatures,
    };

    this.marketWs.send(JSON.stringify(message));
    assetIds.forEach(id => this.subscribedAssets.add(id));
    this.logger.info({ count: assetIds.length }, 'Added market subscriptions');
  }

  /**
   * Unsubscribe from markets
   */
  async unsubscribeMarkets(assetIds: string[]): Promise<void> {
    if (this.marketState !== 'connected' || !this.marketWs) {
      throw new Error('Market WebSocket not connected');
    }

    const message: WSDynamicSubscribeMessage = {
      assets_ids: assetIds,
      operation: 'unsubscribe',
    };

    this.marketWs.send(JSON.stringify(message));
    assetIds.forEach(id => this.subscribedAssets.delete(id));
    this.logger.info({ count: assetIds.length }, 'Unsubscribed from markets');
  }

  private scheduleMarketReconnect(): void {
    if (this.marketState === 'reconnecting') return;

    this.marketState = 'reconnecting';
    const delay = Math.min(
      this.options.reconnectDelay * Math.pow(2, this.marketReconnectAttempts),
      this.options.maxReconnectDelay
    );
    this.marketReconnectAttempts++;

    this.logger.info({ delay, attempt: this.marketReconnectAttempts }, 'Scheduling market reconnect');

    setTimeout(async () => {
      try {
        await this.connectMarket();
        // Resubscribe to previous assets
        if (this.subscribedAssets.size > 0) {
          await this.subscribeMarkets(Array.from(this.subscribedAssets));
        }
      } catch (error) {
        this.logger.error({ error }, 'Market reconnect failed');
        this.scheduleMarketReconnect();
      }
    }, delay);
  }

  // User channel methods

  async connectUser(): Promise<void> {
    if (this.userState === 'connected' || this.userState === 'connecting') {
      return;
    }

    this.userState = 'connecting';
    this.logger.info('Connecting to user WebSocket...');

    // Derive credentials (auto-derives from POLY_PRIVATE_KEY if needed)
    const credentials = await getWSAuthCredentialsAsync();

    return new Promise((resolve, reject) => {
      this.userWs = new WebSocket(this.options.userUrl);

      this.userWs.on('open', () => {
        // Send auth message
        const authMessage: WSSubscribeMessage = {
          type: 'subscribe',
          channel: 'user',
          auth: credentials,
        };
        this.userWs!.send(JSON.stringify(authMessage));
      });

      this.userWs.on('message', (data: WebSocket.Data) => {
        const message = JSON.parse(data.toString());

        if (message.type === 'connected') {
          this.userState = 'connected';
          this.userReconnectAttempts = 0;
          this.logger.info('User WebSocket connected and authenticated');
          this.emit('user:connected');
          resolve();
          return;
        }

        this.handleUserMessage(message);
      });

      this.userWs.on('close', (code, reason) => {
        this.logger.warn({ code, reason: reason.toString() }, 'User WebSocket closed');
        this.userState = 'disconnected';
        this.emit('user:disconnected', { code, reason: reason.toString() });
        this.scheduleUserReconnect();
      });

      this.userWs.on('error', (error) => {
        this.logger.error({ error: error.message }, 'User WebSocket error');
        this.emit('user:error', error);
        if (this.userState === 'connecting') {
          reject(error);
        }
      });
    });
  }

  private handleUserMessage(message: WSMessage): void {
    switch (message.event_type) {
      case 'order_placed':
      case 'order_filled':
      case 'order_cancelled':
        this.emit('order', message as WSOrderMessage);
        this.emit(message.event_type, message as WSOrderMessage);
        break;
      case 'error':
        this.logger.error({ message: (message as { message: string }).message }, 'User channel error');
        this.emit('user:error', new Error((message as { message: string }).message));
        break;
      default:
        this.logger.debug({ event_type: message.event_type }, 'Unknown user message type');
    }
  }

  private scheduleUserReconnect(): void {
    if (this.userState === 'reconnecting') return;

    this.userState = 'reconnecting';
    const delay = Math.min(
      this.options.reconnectDelay * Math.pow(2, this.userReconnectAttempts),
      this.options.maxReconnectDelay
    );
    this.userReconnectAttempts++;

    this.logger.info({ delay, attempt: this.userReconnectAttempts }, 'Scheduling user reconnect');

    setTimeout(async () => {
      try {
        await this.connectUser();
      } catch (error) {
        this.logger.error({ error }, 'User reconnect failed');
        this.scheduleUserReconnect();
      }
    }, delay);
  }

  // Heartbeat

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.marketWs && this.marketState === 'connected') {
        this.marketWs.ping();
      }
      if (this.userWs && this.userState === 'connected') {
        this.userWs.ping();
      }
    }, this.options.heartbeatInterval);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  // Connection management

  async connect(): Promise<void> {
    await this.connectMarket();
  }

  async connectAll(): Promise<void> {
    await Promise.all([
      this.connectMarket(),
      this.connectUser(),
    ]);
  }

  disconnect(): void {
    this.stopHeartbeat();

    if (this.marketWs) {
      this.marketWs.close();
      this.marketWs = null;
    }
    this.marketState = 'disconnected';

    if (this.userWs) {
      this.userWs.close();
      this.userWs = null;
    }
    this.userState = 'disconnected';

    this.subscribedAssets.clear();
    this.logger.info('WebSocket connections closed');
  }

  /**
   * Get the current connection status for both market and user channels
   * @returns Object with market and user connection states
   */
  getStatus(): { market: ConnectionState; user: ConnectionState } {
    return {
      market: this.marketState,
      user: this.userState,
    };
  }

  /**
   * Get the list of currently subscribed asset IDs
   * @returns Array of subscribed asset IDs
   */
  getSubscribedAssets(): string[] {
    return Array.from(this.subscribedAssets);
  }

  /**
   * Get samples of recent invalid messages for debugging
   * @returns Array of message samples (up to MAX_INVALID_SAMPLES)
   */
  getInvalidSamples(): string[] {
    return [...this.invalidSamples];
  }
}

// Singleton using createSingleton pattern
const clobWSClientSingleton = createSingleton(
  () => new ClobWSClient(),
  (client) => {
    client.disconnect();
    client.removeAllListeners();
  }
);

export const getClobWSClient = clobWSClientSingleton.get;

/**
 * Reset the WebSocket client singleton (for config changes or testing)
 */
export const resetClobWSClient = clobWSClientSingleton.reset;
