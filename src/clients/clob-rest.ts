import { CLOB_REST_URL } from '../config.js';
import { createChildLogger } from '../logger.js';
import { sanitizeErrorMessage, ValidationError } from '../errors.js';
import { generateL2HeadersAsync } from './auth.js';
import {
  getMinOrderSize,
  createSingleton,
  calculateBackoffDelay,
  type RetryConfig,
  DEFAULT_RETRY_CONFIG,
  isValidTokenId,
} from '../utils.js';
import {
  ORDER_RATE_LIMIT,
  GENERAL_RATE_LIMIT,
  DATA_RATE_LIMIT,
  MARKET_INFO_CACHE_TTL_MS,
  TIME_SYNC_INTERVAL_MS,
  MAX_ORDERS_PER_BATCH,
} from '../constants.js';
import type {
  BookResponse,
  OrderRequest,
  OrderResponse,
  RateLimitConfig,
  MarketInfo,
  TradeNotification,
  SignedOrderRequest,
  SignedOrderData,
  OrderType,
  TickSize,
  CreateRfqRequestParams,
  RfqRequest,
  RfqQuoteParams,
  RfqQuote,
  RfqBestQuote,
  RfqConfig,
  Notification,
  BalanceAllowance,
  AssetType,
  SignatureType as ApiSignatureType,
} from './types.js';

// Token bucket rate limiter
class RateLimiter {
  private tokens: number;
  private lastRefill: number;
  private readonly maxTokens: number;
  private readonly refillRate: number;

  constructor(config: RateLimitConfig) {
    this.maxTokens = config.maxTokens;
    this.refillRate = config.refillRate;
    this.tokens = config.maxTokens;
    this.lastRefill = Date.now();
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.maxTokens, this.tokens + elapsed * this.refillRate);
    this.lastRefill = now;
  }

  async acquire(cost: number = 1): Promise<void> {
    this.refill();

    if (this.tokens >= cost) {
      this.tokens -= cost;
      return;
    }

    // Calculate wait time
    const deficit = cost - this.tokens;
    const waitTime = (deficit / this.refillRate) * 1000;

    await new Promise(resolve => setTimeout(resolve, waitTime));
    this.refill();
    this.tokens -= cost;
  }

  getAvailableTokens(): number {
    this.refill();
    return this.tokens;
  }
}

// Client options
interface ClobClientOptions {
  baseUrl?: string;
  retryConfig?: RetryConfig;
  useServerTime?: boolean; // Use server time for auth signatures
  geoBlockToken?: string; // Token for geo-restricted access (required for some regions)
}

// Rate limits imported from constants.ts

export class ClobRestClient {
  private readonly baseUrl: string;
  private readonly logger;
  private readonly orderLimiter: RateLimiter;
  private readonly generalLimiter: RateLimiter;
  private readonly dataLimiter: RateLimiter;
  private readonly retryConfig: RetryConfig;
  private readonly useServerTime: boolean;
  private readonly geoBlockToken?: string;
  // Cache for market info to avoid repeated lookups
  private readonly marketInfoCache: Map<string, { info: MarketInfo; timestamp: number }> = new Map();
  // Server time offset (server time - local time in seconds)
  private serverTimeOffset: number = 0;
  private lastTimeSync: number = 0;

  constructor(options: ClobClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? CLOB_REST_URL;
    this.logger = createChildLogger({ module: 'clob-rest' });
    this.orderLimiter = new RateLimiter(ORDER_RATE_LIMIT);
    this.generalLimiter = new RateLimiter(GENERAL_RATE_LIMIT);
    this.dataLimiter = new RateLimiter(DATA_RATE_LIMIT);
    this.retryConfig = options.retryConfig ?? DEFAULT_RETRY_CONFIG;
    this.useServerTime = options.useServerTime ?? false;
    this.geoBlockToken = options.geoBlockToken;
  }

  private async fetch<T>(
    path: string,
    options: RequestInit = {},
    useAuth: boolean = false,
    useOrderLimiter: boolean = false
  ): Promise<T> {
    // Apply rate limiting
    const limiter = useOrderLimiter ? this.orderLimiter : this.generalLimiter;
    await limiter.acquire();

    // Build URL with optional geo_block_token
    let url = `${this.baseUrl}${path}`;
    if (this.geoBlockToken) {
      const separator = path.includes('?') ? '&' : '?';
      url += `${separator}geo_block_token=${encodeURIComponent(this.geoBlockToken)}`;
    }

    const method = options.method ?? 'GET';
    const body = options.body as string | undefined;

    // Add auth headers if needed
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string> ?? {}),
    };

    if (useAuth) {
      // Sync server time if enabled (non-blocking after first sync)
      if (this.useServerTime) {
        await this.syncServerTime();
      }
      const timestamp = this.getAuthTimestamp();
      const authHeaders = await generateL2HeadersAsync(method, path, body, timestamp);
      Object.assign(headers, authHeaders);
    }

    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= this.retryConfig.maxRetries; attempt++) {
      try {
        const startTime = Date.now();
        const response = await fetch(url, {
          ...options,
          headers,
        });

        const elapsed = Date.now() - startTime;

        if (!response.ok) {
          const errorText = await response.text();
          // Sanitize error text to remove sensitive data before logging
          const sanitizedError = sanitizeErrorMessage(errorText);
          this.logger.warn(
            { status: response.status, path, elapsed, error: sanitizedError },
            'API request failed'
          );

          // Don't retry on 4xx errors (except 429)
          if (response.status >= 400 && response.status < 500 && response.status !== 429) {
            throw new Error(`API error ${response.status}: ${sanitizedError}`);
          }

          // Retry on 429 (rate limit) or 5xx
          if (response.status === 429 || response.status >= 500) {
            throw new Error(`Retryable error ${response.status}: ${sanitizedError}`);
          }
        }

        const data = await response.json() as T;

        this.logger.debug(
          { path, method, elapsed, status: response.status },
          'API request completed'
        );

        return data;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));

        // Don't retry on non-retryable errors (4xx except 429)
        // These errors start with "API error" instead of "Retryable error"
        if (lastError.message.startsWith('API error')) {
          throw lastError;
        }

        if (attempt < this.retryConfig.maxRetries) {
          const delay = calculateBackoffDelay(attempt, this.retryConfig);
          this.logger.warn(
            { attempt: attempt + 1, delay, error: lastError.message },
            'Retrying request'
          );
          await new Promise(resolve => setTimeout(resolve, delay));
        }
      }
    }

    throw lastError ?? new Error('Unknown error');
  }

  private assertValidTokenId(tokenId: string, label: string = 'tokenId'): void {
    if (!isValidTokenId(tokenId)) {
      const display = tokenId.length > 24 ? `${tokenId.slice(0, 24)}…` : tokenId;
      throw new ValidationError(`Invalid ${label}: ${display}`, [`${label} must be a numeric token ID`]);
    }
  }

  private assertValidTokenIds(tokenIds: string[], label: string = 'tokenIds'): void {
    const invalid = tokenIds.filter(id => !isValidTokenId(id));
    if (invalid.length > 0) {
      const display = invalid
        .slice(0, 3)
        .map(id => (id.length > 24 ? `${id.slice(0, 24)}…` : id))
        .join(', ');
      throw new ValidationError(`Invalid ${label}: ${display}`, [`${label} must be numeric token IDs`]);
    }
  }

  // Public API methods

  /**
   * Get server time (Unix timestamp in seconds)
   * Used for syncing local time with server for auth signatures
   */
  async getServerTime(): Promise<number> {
    const response = await this.fetch<{ timestamp: string }>('/time', {}, false, false);
    return parseInt(response.timestamp, 10);
  }

  /**
   * Sync local time with server time
   * Updates the internal offset used for auth signatures
   */
  async syncServerTime(): Promise<void> {
    const now = Date.now();
    if (now - this.lastTimeSync < TIME_SYNC_INTERVAL_MS) {
      return; // Skip if recently synced
    }

    // Set lastTimeSync immediately to prevent race condition with concurrent requests
    this.lastTimeSync = now;

    try {
      const serverTime = await this.getServerTime();
      const localTime = Math.floor(Date.now() / 1000);
      this.serverTimeOffset = serverTime - localTime;
      this.logger.debug({ offset: this.serverTimeOffset }, 'Server time synced');
    } catch (error) {
      // Reset lastTimeSync on failure to allow retry
      this.lastTimeSync = 0;
      this.logger.warn({ error }, 'Failed to sync server time, using local time');
    }
  }

  /**
   * Get the current timestamp for auth (server-adjusted if enabled)
   */
  private getAuthTimestamp(): string {
    if (this.useServerTime) {
      return (Math.floor(Date.now() / 1000) + this.serverTimeOffset).toString();
    }
    return Math.floor(Date.now() / 1000).toString();
  }

  /**
   * Get order book for a token
   */
  async getBook(tokenId: string): Promise<BookResponse> {
    this.assertValidTokenId(tokenId);
    const params = new URLSearchParams({ token_id: tokenId });
    return this.fetch<BookResponse>(`/book?${params.toString()}`);
  }

  /**
   * Get tick size for a token
   */
  async getTickSize(tokenId: string): Promise<string> {
    this.assertValidTokenId(tokenId);
    const params = new URLSearchParams({ token_id: tokenId });
    const response = await this.fetch<{ tick_size: string }>(`/tick-size?${params.toString()}`);
    return response.tick_size;
  }

  /**
   * Get neg_risk status for a token
   */
  async getNegRisk(tokenId: string): Promise<boolean> {
    this.assertValidTokenId(tokenId);
    const params = new URLSearchParams({ token_id: tokenId });
    const response = await this.fetch<{ neg_risk: boolean }>(`/neg-risk?${params.toString()}`);
    return response.neg_risk;
  }

  /**
   * Get fee rate in basis points for a token
   */
  async getFeeRateBps(tokenId: string): Promise<number> {
    this.assertValidTokenId(tokenId);
    const params = new URLSearchParams({ token_id: tokenId });
    const response = await this.fetch<{ fee_rate_bps: string }>(`/fee-rate?${params.toString()}`, {}, true);
    return parseInt(response.fee_rate_bps, 10);
  }

  /**
   * Get market info (tick_size, min_order_size, neg_risk, fee_rate) with caching
   */
  async getMarketInfo(tokenId: string, forceRefresh: boolean = false, includeFeeRate: boolean = true): Promise<MarketInfo> {
    // Check cache first
    const cached = this.marketInfoCache.get(tokenId);
    if (!forceRefresh && cached && Date.now() - cached.timestamp < MARKET_INFO_CACHE_TTL_MS) {
      return cached.info;
    }

    // Fetch all info in parallel
    const [tickSize, negRisk, book] = await Promise.all([
      this.getTickSize(tokenId),
      this.getNegRisk(tokenId),
      this.getBook(tokenId),
    ]);

    const info: MarketInfo = {
      condition_id: book.market,
      token_id: book.asset_id,
      tick_size: tickSize as TickSize,
      min_order_size: getMinOrderSize(tickSize as TickSize),
      neg_risk: negRisk,
    };

    // Optionally fetch fee rate (requires auth)
    if (includeFeeRate) {
      try {
        info.fee_rate_bps = await this.getFeeRateBps(tokenId);
      } catch (error) {
        this.logger.warn({ tokenId, error }, 'Failed to fetch fee rate, using default');
        info.fee_rate_bps = 0; // Default to 0 if we can't fetch
      }
    }

    // Cache the result
    this.marketInfoCache.set(tokenId, { info, timestamp: Date.now() });

    return info;
  }

  /**
   * Clear market info cache
   */
  clearMarketInfoCache(): void {
    this.marketInfoCache.clear();
  }

  /**
   * Get user's open orders
   */
  async getOpenOrders(marketId?: string): Promise<OrderResponse[]> {
    const params = new URLSearchParams({ open: 'true' });
    if (marketId) {
      params.append('market', marketId);
    }
    return this.fetch<OrderResponse[]>(`/orders?${params.toString()}`, { method: 'GET' }, true);
  }

  /**
   * Place a single order
   */
  async createOrder(order: OrderRequest): Promise<OrderResponse> {
    return this.fetch<OrderResponse>(
      '/order',
      {
        method: 'POST',
        body: JSON.stringify(order),
      },
      true,
      true
    );
  }

  /**
   * Place multiple orders (batch, up to 15)
   */
  async createOrders(orders: OrderRequest[]): Promise<OrderResponse[]> {
    if (orders.length > MAX_ORDERS_PER_BATCH) {
      throw new Error(`Maximum ${MAX_ORDERS_PER_BATCH} orders per batch`);
    }
    return this.fetch<OrderResponse[]>(
      '/orders',
      {
        method: 'POST',
        body: JSON.stringify(orders),
      },
      true,
      true
    );
  }

  /**
   * Cancel an order by order ID
   * Uses DELETE /order with order_id in the body per official docs
   */
  async cancelOrder(orderId: string): Promise<{ success: boolean }> {
    return this.fetch<{ success: boolean }>(
      '/order',
      {
        method: 'DELETE',
        body: JSON.stringify({ order_id: orderId }),
      },
      true,
      true
    );
  }

  /**
   * Cancel all open orders
   */
  async cancelAllOrders(): Promise<{ cancelled: number }> {
    return this.fetch<{ cancelled: number }>(
      '/orders',
      { method: 'DELETE' },
      true,
      true
    );
  }

  /**
   * Cancel all orders for specific markets
   * Useful for quick market exit
   */
  async cancelMarketOrders(marketIds: string[]): Promise<{ cancelled: number }> {
    return this.fetch<{ cancelled: number }>(
      '/cancel-market-orders',
      {
        method: 'DELETE',
        body: JSON.stringify({ market_ids: marketIds }),
      },
      true,
      true
    );
  }

  /**
   * Get available rate limit tokens
   */
  getRateLimitStatus(): { order: number; general: number; data: number } {
    return {
      order: this.orderLimiter.getAvailableTokens(),
      general: this.generalLimiter.getAvailableTokens(),
      data: this.dataLimiter.getAvailableTokens(),
    };
  }

  /**
   * Get midpoint price for a token
   */
  async getMidpoint(tokenId: string): Promise<string> {
    this.assertValidTokenId(tokenId);
    const params = new URLSearchParams({ token_id: tokenId });
    const response = await this.fetch<{ mid: string }>(`/midpoint?${params.toString()}`);
    return response.mid;
  }

  /**
   * Get spread for a token
   */
  async getSpread(tokenId: string): Promise<{ bid: string; ask: string; spread: string }> {
    this.assertValidTokenId(tokenId);
    const params = new URLSearchParams({ token_id: tokenId });
    return this.fetch<{ bid: string; ask: string; spread: string }>(`/spread?${params.toString()}`);
  }

  /**
   * Get multiple spreads in batch
   */
  async getSpreads(tokenIds: string[]): Promise<Array<{ token_id: string; bid: string; ask: string; spread: string }>> {
    this.assertValidTokenIds(tokenIds, 'token_ids');
    const params = new URLSearchParams();
    tokenIds.forEach(id => params.append('token_ids', id));
    return this.fetch<Array<{ token_id: string; bid: string; ask: string; spread: string }>>(`/spreads?${params.toString()}`);
  }

  /**
   * Get last trade price for a token
   */
  async getLastTradePrice(tokenId: string): Promise<string> {
    this.assertValidTokenId(tokenId);
    const params = new URLSearchParams({ token_id: tokenId });
    const response = await this.fetch<{ price: string }>(`/last-trade-price?${params.toString()}`);
    return response.price;
  }

  /**
   * Get last trade prices for multiple tokens in batch
   */
  async getLastTradePrices(tokenIds: string[]): Promise<Array<{ token_id: string; price: string }>> {
    this.assertValidTokenIds(tokenIds, 'token_ids');
    const params = new URLSearchParams();
    tokenIds.forEach(id => params.append('token_ids', id));
    return this.fetch<Array<{ token_id: string; price: string }>>(`/last-trades-prices?${params.toString()}`);
  }

  /**
   * Get order books for multiple tokens in batch
   * Per official docs: POST /books with array of {token_id} objects
   */
  async getOrderBooks(tokenIds: string[]): Promise<BookResponse[]> {
    this.assertValidTokenIds(tokenIds, 'token_ids');
    // Use POST with array of objects per Python client reference
    const body = tokenIds.map(token_id => ({ token_id }));
    return this.fetch<BookResponse[]>('/books', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  /**
   * Get midpoint prices for multiple tokens in batch
   */
  async getMidpoints(tokenIds: string[]): Promise<Array<{ token_id: string; mid: string }>> {
    this.assertValidTokenIds(tokenIds, 'token_ids');
    const params = new URLSearchParams();
    tokenIds.forEach(id => params.append('token_ids', id));
    return this.fetch<Array<{ token_id: string; mid: string }>>(`/midpoints?${params.toString()}`);
  }

  /**
   * Get price for a side (BUY or SELL) for a token
   */
  async getPrice(tokenId: string, side: 'BUY' | 'SELL'): Promise<string> {
    this.assertValidTokenId(tokenId);
    const params = new URLSearchParams({ token_id: tokenId, side });
    const response = await this.fetch<{ price: string }>(`/price?${params.toString()}`);
    return response.price;
  }

  /**
   * Get prices for multiple tokens and sides in batch
   */
  async getPrices(requests: Array<{ token_id: string; side: 'BUY' | 'SELL' }>): Promise<Array<{ token_id: string; side: string; price: string }>> {
    const tokenIds = requests.map(request => request.token_id);
    this.assertValidTokenIds(tokenIds, 'token_ids');
    const params = new URLSearchParams();
    requests.forEach(request => {
      params.append('token_ids', request.token_id);
      params.append('sides', request.side);
    });
    return this.fetch<Array<{ token_id: string; side: string; price: string }>>(`/prices?${params.toString()}`);
  }

  /**
   * Get price history for a token
   * Useful for strategy development and backtesting
   *
   * @param tokenId - The token ID to get history for
   * @param startTs - Unix timestamp for start of range (optional)
   * @param endTs - Unix timestamp for end of range (optional)
   * @param interval - Time interval: '1m', '5m', '1h', '4h', '1d' (optional, default '1h')
   * @param fidelity - Data fidelity level (optional)
   */
  async getPricesHistory(options: {
    tokenId: string;
    startTs?: number;
    endTs?: number;
    interval?: '1m' | '5m' | '1h' | '4h' | '1d';
    fidelity?: number;
  }): Promise<{
    history: Array<{
      t: number; // timestamp
      p: string; // price
    }>;
  }> {
    this.assertValidTokenId(options.tokenId);
    const params = new URLSearchParams();
    params.append('token_id', options.tokenId);
    if (options.startTs) params.append('start_ts', options.startTs.toString());
    if (options.endTs) params.append('end_ts', options.endTs.toString());
    if (options.interval) params.append('interval', options.interval);
    if (options.fidelity) params.append('fidelity', options.fidelity.toString());

    return this.fetch<{ history: Array<{ t: number; p: string }> }>(
      `/prices-history?${params.toString()}`
    );
  }

  /**
   * Get user's trade history
   */
  async getTrades(options: {
    market?: string;
    limit?: number;
    cursor?: string;
  } = {}): Promise<{ trades: TradeNotification[]; next_cursor?: string }> {
    let path = '/data/trades';
    const params = new URLSearchParams();
    if (options.market) params.append('market', options.market);
    if (options.limit) params.append('limit', options.limit.toString());
    if (options.cursor) params.append('cursor', options.cursor);

    const queryString = params.toString();
    if (queryString) path += `?${queryString}`;

    return this.fetch<{ trades: TradeNotification[]; next_cursor?: string }>(
      path,
      { method: 'GET' },
      true
    );
  }

  /**
   * Post a signed order to the exchange
   * This uses EIP-712 signed order data
   */
  async postSignedOrder(signedOrder: SignedOrderData, orderType: OrderType = 'GTC'): Promise<OrderResponse> {
    const request: SignedOrderRequest = {
      order: signedOrder,
      orderType,
    };

    return this.fetch<OrderResponse>(
      '/order',
      {
        method: 'POST',
        body: JSON.stringify(request),
      },
      true,
      true
    );
  }

  /**
   * Post multiple signed orders (batch, up to 15)
   * This uses EIP-712 signed order data
   */
  async postSignedOrders(signedOrders: Array<{ order: SignedOrderData; orderType: OrderType }>): Promise<OrderResponse[]> {
    if (signedOrders.length > MAX_ORDERS_PER_BATCH) {
      throw new Error(`Maximum ${MAX_ORDERS_PER_BATCH} orders per batch`);
    }

    const requests: SignedOrderRequest[] = signedOrders.map(({ order, orderType }) => ({
      order,
      orderType,
    }));

    return this.fetch<OrderResponse[]>(
      '/orders',
      {
        method: 'POST',
        body: JSON.stringify(requests),
      },
      true,
      true
    );
  }

  /**
   * Send heartbeat to keep connection alive
   * Important: Failure to send heartbeats may result in order cancellation
   */
  async postHeartbeat(): Promise<void> {
    await this.fetch<void>(
      '/heartbeat',
      { method: 'POST' },
      true,
      false
    );
    this.logger.debug('Heartbeat sent');
  }

  // ============================================
  // RFQ (Request for Quote) Methods
  // Used for large trades that exceed normal orderbook liquidity
  // ============================================

  /**
   * Get RFQ configuration (min/max size, durations)
   */
  async getRfqConfig(): Promise<RfqConfig> {
    return this.fetch<RfqConfig>('/rfq/config', { method: 'GET' }, true);
  }

  /**
   * Create a new RFQ request
   * Use this to request quotes for large trades
   */
  async createRfqRequest(params: CreateRfqRequestParams): Promise<RfqRequest> {
    return this.fetch<RfqRequest>(
      '/rfq/request',
      {
        method: 'POST',
        body: JSON.stringify(params),
      },
      true,
      true
    );
  }

  /**
   * Get user's RFQ requests
   */
  async getRfqRequests(options: {
    state?: string;
    limit?: number;
    cursor?: string;
  } = {}): Promise<{ data: RfqRequest[]; next_cursor?: string }> {
    const params = new URLSearchParams();
    if (options.state) params.append('state', options.state);
    if (options.limit) params.append('limit', options.limit.toString());
    if (options.cursor) params.append('cursor', options.cursor);

    const query = params.toString();
    return this.fetch<{ data: RfqRequest[]; next_cursor?: string }>(
      `/rfq/data/requests${query ? `?${query}` : ''}`,
      { method: 'GET' },
      true
    );
  }

  /**
   * Submit a quote for an RFQ request (market makers only)
   */
  async submitRfqQuote(params: RfqQuoteParams): Promise<RfqQuote> {
    return this.fetch<RfqQuote>(
      '/rfq/quote',
      {
        method: 'POST',
        body: JSON.stringify(params),
      },
      true,
      true
    );
  }

  /**
   * Get quotes for an RFQ request
   */
  async getRfqQuotes(requestId: string): Promise<{ data: RfqQuote[] }> {
    const params = new URLSearchParams({ request_id: requestId });
    return this.fetch<{ data: RfqQuote[] }>(
      `/rfq/data/quotes?${params.toString()}`,
      { method: 'GET' },
      true
    );
  }

  /**
   * Get best quote for an RFQ request
   */
  async getRfqBestQuote(requestId: string): Promise<RfqBestQuote> {
    const params = new URLSearchParams({ request_id: requestId });
    return this.fetch<RfqBestQuote>(
      `/rfq/data/best-quote?${params.toString()}`,
      { method: 'GET' },
      true
    );
  }

  /**
   * Accept a quote on an RFQ request (executes the trade)
   */
  async acceptRfqQuote(quoteId: string): Promise<{ success: boolean; trade_id?: string }> {
    return this.fetch<{ success: boolean; trade_id?: string }>(
      '/rfq/request/accept',
      {
        method: 'POST',
        body: JSON.stringify({ quote_id: quoteId }),
      },
      true,
      true
    );
  }

  /**
   * Approve a quote submission (market makers only)
   */
  async approveRfqQuote(quoteId: string): Promise<RfqQuote> {
    return this.fetch<RfqQuote>(
      '/rfq/quote/approve',
      {
        method: 'POST',
        body: JSON.stringify({ quote_id: quoteId }),
      },
      true,
      true
    );
  }

  /**
   * Check if an order is actively being scored for rewards
   */
  async isOrderScoring(orderId: string): Promise<boolean> {
    const params = new URLSearchParams({ order_id: orderId });
    const response = await this.fetch<{ scoring: boolean }>(
      `/order-scoring?${params.toString()}`,
      { method: 'GET' },
      true
    );
    return response.scoring;
  }

  /**
   * Check if multiple orders are actively being scored (batch)
   */
  async areOrdersScoring(orderIds: string[]): Promise<Array<{ order_id: string; scoring: boolean }>> {
    const params = new URLSearchParams();
    orderIds.forEach(id => params.append('order_ids', id));
    return this.fetch<Array<{ order_id: string; scoring: boolean }>>(
      `/orders-scoring?${params.toString()}`,
      { method: 'GET' },
      true
    );
  }

  // ============================================
  // Notifications Methods
  // For polling-based fill tracking (alternative to WebSocket)
  // ============================================

  /**
   * Get pending notifications
   * Useful for tracking fills when WebSocket is unavailable
   */
  async getNotifications(options: {
    limit?: number;
    cursor?: string;
  } = {}): Promise<{ notifications: Notification[]; next_cursor?: string }> {
    const params = new URLSearchParams();
    if (options.limit) params.append('limit', options.limit.toString());
    if (options.cursor) params.append('cursor', options.cursor);

    const query = params.toString();
    return this.fetch<{ notifications: Notification[]; next_cursor?: string }>(
      `/notifications${query ? `?${query}` : ''}`,
      { method: 'GET' },
      true
    );
  }

  /**
   * Acknowledge/drop notifications by IDs
   * Should be called after processing notifications
   */
  async dropNotifications(notificationIds: string[]): Promise<{ dropped: number }> {
    const params = new URLSearchParams({ ids: notificationIds.join(',') });
    return this.fetch<{ dropped: number }>(
      `/notifications?${params.toString()}`,
      { method: 'DELETE' },
      true
    );
  }

  // ============================================
  // Balance and Allowance Methods
  // ============================================

  /**
   * Get balance and allowance for an asset
   *
   * @param assetType - 'COLLATERAL' for USDC or 'CONDITIONAL' for outcome tokens
   * @param tokenId - Required for CONDITIONAL, the token ID
   * @param signatureType - Optional signature type (0=EOA, 1=POLY_PROXY, 2=POLY_GNOSIS_SAFE)
   */
  async getBalanceAllowance(
    assetType: AssetType,
    tokenId?: string,
    signatureType?: ApiSignatureType
  ): Promise<BalanceAllowance> {
    const params = new URLSearchParams();
    params.append('asset_type', assetType);
    if (tokenId) {
      this.assertValidTokenId(tokenId);
      params.append('token_id', tokenId);
    }
    if (signatureType !== undefined) params.append('signature_type', signatureType.toString());

    return this.fetch<BalanceAllowance>(
      `/balance-allowance?${params.toString()}`,
      { method: 'GET' },
      true
    );
  }

  /**
   * Update allowance for an asset (approve spending)
   * This initiates an on-chain approval transaction
   */
  async updateBalanceAllowance(
    assetType: AssetType,
    tokenId?: string,
    signatureType?: ApiSignatureType
  ): Promise<{ success: boolean; tx_hash?: string }> {
    const params = new URLSearchParams();
    params.append('asset_type', assetType);
    if (tokenId) {
      this.assertValidTokenId(tokenId);
      params.append('token_id', tokenId);
    }
    if (signatureType !== undefined) params.append('signature_type', signatureType.toString());

    return this.fetch<{ success: boolean; tx_hash?: string }>(
      `/balance-allowance?${params.toString()}`,
      { method: 'POST' },
      true
    );
  }

  /**
   * Get USDC balance and allowance (convenience method)
   */
  async getUsdcBalance(): Promise<BalanceAllowance> {
    return this.getBalanceAllowance('COLLATERAL');
  }

  /**
   * Get conditional token balance and allowance
   */
  async getTokenBalance(tokenId: string): Promise<BalanceAllowance> {
    return this.getBalanceAllowance('CONDITIONAL', tokenId);
  }

}

// Singleton using createSingleton pattern
const clobRestClientSingleton = createSingleton(
  () => new ClobRestClient(),
  (client) => client.clearMarketInfoCache()
);

export const getClobRestClient = clobRestClientSingleton.get;

/**
 * Reset the CLOB REST client singleton (for config changes or testing)
 */
export const resetClobRestClient = clobRestClientSingleton.reset;
