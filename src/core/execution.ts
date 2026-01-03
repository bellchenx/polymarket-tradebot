import { v4 as uuidv4 } from 'uuid';
import { createChildLogger } from '../logger.js';
import { createSingleton, PRICE_EPSILON, roundToTickSize } from '../utils.js';
import { getConfig, isPaperMode, isDryRunMode, isCanaryMode, hasCredentials } from '../config.js';
import { getClobRestClient } from '../clients/clob-rest.js';
import { getOrderBuilder } from '../clients/order-builder.js';
import {
  insertOrder,
  updateOrderStatus,
  getOpenOrders,
  getOrder,
} from '../db/queries.js';
import { getPositionManager } from './position.js';
import { getOrderBookManager } from './book.js';
import { getHeartbeatManager } from './heartbeat.js';
import { ensurePreflightPassed, formatPreflightResult } from './preflight.js';
import { CANARY_LIMITS } from '../constants.js';
import { getCircuitBreakerManager } from '../risk/circuit-breakers.js';
import type { OrderSide, OrderType, TickSize, MarketInfo } from '../clients/types.js';

// Track pending orders to prevent duplicates
const pendingOrdersByMarket: Map<string, Set<string>> = new Map();

// Canary mode session tracking
export interface CanarySession {
  startTime: number;
  orderCount: number;
  consecutiveErrors: number;
  totalNotional: number;
  halted: boolean;
  haltReason?: string;
}

let canarySession: CanarySession | null = null;

export interface ExecutionOrder {
  marketId: string;
  tokenId: string;
  outcome: 'YES' | 'NO';
  side: OrderSide;
  price: number;
  size: number;
  orderType?: OrderType;
  strategy?: string;
}

export interface ExecutionResult {
  orderId: string;
  success: boolean;
  polymarketOrderId?: string;
  error?: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export class ExecutionEngine {
  private readonly logger;
  private readonly paper: boolean;
  private readonly dryRun: boolean;
  private readonly canary: boolean;

  constructor() {
    const config = getConfig();
    this.logger = createChildLogger({ module: 'execution' });
    this.paper = isPaperMode(config);
    this.dryRun = isDryRunMode(config);
    this.canary = isCanaryMode(config);

    if (this.paper) {
      this.logger.info('Execution engine running in PAPER mode');
    } else if (this.dryRun) {
      this.logger.info('Execution engine running in DRY-RUN mode');
    } else if (this.canary) {
      this.logger.warn(
        { limits: CANARY_LIMITS },
        'Execution engine running in CANARY mode (real orders with strict safety limits)'
      );
      // Initialize canary session
      canarySession = {
        startTime: Date.now(),
        orderCount: 0,
        consecutiveErrors: 0,
        totalNotional: 0,
        halted: false,
      };
    } else {
      this.logger.info('Execution engine running in LIVE mode');
    }
  }

  /**
   * Check canary mode limits and halt if exceeded
   * @returns Error message if halted, null if OK
   */
  private checkCanaryLimits(orderNotional: number): string | null {
    if (!this.canary || !canarySession) return null;

    // Check if already halted
    if (canarySession.halted) {
      return `Canary mode halted: ${canarySession.haltReason}`;
    }

    // Check runtime limit
    const runtimeMinutes = (Date.now() - canarySession.startTime) / 1000 / 60;
    if (runtimeMinutes >= CANARY_LIMITS.maxRuntimeMinutes) {
      this.haltCanarySession(`Runtime exceeded ${CANARY_LIMITS.maxRuntimeMinutes} minutes`);
      return canarySession.haltReason!;
    }

    // Check order count limit
    if (canarySession.orderCount >= CANARY_LIMITS.maxOrdersPerSession) {
      this.haltCanarySession(`Order limit reached (${CANARY_LIMITS.maxOrdersPerSession})`);
      return canarySession.haltReason!;
    }

    // Check consecutive errors
    if (canarySession.consecutiveErrors >= CANARY_LIMITS.maxConsecutiveErrors) {
      this.haltCanarySession(`Too many consecutive errors (${CANARY_LIMITS.maxConsecutiveErrors})`);
      return canarySession.haltReason!;
    }

    // Check order size limit
    if (orderNotional > CANARY_LIMITS.maxOrderSizeUsd) {
      return `Order size $${orderNotional.toFixed(2)} exceeds canary limit $${CANARY_LIMITS.maxOrderSizeUsd}`;
    }

    // Check position limit
    if (canarySession.totalNotional + orderNotional > CANARY_LIMITS.maxPositionUsd) {
      return `Total position would exceed canary limit $${CANARY_LIMITS.maxPositionUsd}`;
    }

    return null;
  }

  /**
   * Halt canary session
   */
  private haltCanarySession(reason: string): void {
    if (canarySession) {
      canarySession.halted = true;
      canarySession.haltReason = reason;
      this.logger.error({ reason, session: canarySession }, 'CANARY MODE HALTED');
    }
  }

  /**
   * Record canary order result
   */
  private recordCanaryResult(success: boolean, notional: number): void {
    if (!this.canary || !canarySession) return;

    canarySession.orderCount++;
    if (success) {
      canarySession.consecutiveErrors = 0;
      canarySession.totalNotional += notional;
    } else {
      canarySession.consecutiveErrors++;
    }

    this.logger.debug(
      {
        orderCount: canarySession.orderCount,
        consecutiveErrors: canarySession.consecutiveErrors,
        totalNotional: canarySession.totalNotional,
      },
      'Canary session updated'
    );
  }

  /**
   * Get canary session status
   */
  getCanaryStatus(): CanarySession | null {
    return canarySession ? { ...canarySession } : null;
  }

  /**
   * Get market info for a token (uses cache in ClobRestClient)
   */
  async getMarketInfo(tokenId: string): Promise<MarketInfo> {
    const client = getClobRestClient();
    return client.getMarketInfo(tokenId);
  }

  /**
   * Clear the market info cache
   */
  clearMarketInfoCache(): void {
    const client = getClobRestClient();
    client.clearMarketInfoCache();
  }

  /**
   * Validate an order before placement
   * Uses dynamic market info for tick size and min order size
   */
  validateOrder(order: ExecutionOrder, marketInfo?: MarketInfo): ValidationResult {
    const errors: string[] = [];
    const config = getConfig();

    // Price validation
    if (isNaN(order.price) || order.price <= 0 || order.price >= 1) {
      errors.push(`Invalid price: ${order.price} (must be a number between 0 and 1)`);
    }

    // Size validation
    if (isNaN(order.size) || order.size <= 0) {
      errors.push(`Invalid size: ${order.size} (must be a positive number)`);
    }

    // Use dynamic tick size from market info if available, otherwise fallback to config
    const tickSize = marketInfo?.tick_size ?? config.strategy.tickSize.toString();
    const tickSizeNum = parseFloat(tickSize);
    const multiplier = Math.round(1 / tickSizeNum);
    const priceInTicks = Math.round(order.price * multiplier);
    if (Math.abs(order.price - priceInTicks / multiplier) > PRICE_EPSILON) {
      errors.push(`Price ${order.price} doesn't conform to tick size ${tickSize}`);
    }

    // Use dynamic min order size from market info if available
    const minOrderSize = marketInfo?.min_order_size
      ? parseFloat(marketInfo.min_order_size)
      : config.strategy.minOrderSize;
    if (order.size < minOrderSize) {
      errors.push(`Size ${order.size} below minimum ${minOrderSize}`);
    }

    // Position limit check
    const positionManager = getPositionManager(this.paper);
    const currentNotional = positionManager.getMarketNotional(order.marketId);
    const orderNotional = order.price * order.size;
    const maxPosition = config.strategy.maxPosition;

    if (currentNotional + orderNotional > maxPosition) {
      errors.push(
        `Order would exceed max position: current=${currentNotional.toFixed(2)}, order=${orderNotional.toFixed(2)}, max=${maxPosition}`
      );
    }

    // Depth check - use cumulative depth up to our price level
    const bookManager = getOrderBookManager();
    const availableDepth = bookManager.getCumulativeDepth(
      order.tokenId,
      order.price,
      order.side === 'BUY' ? 'ask' : 'bid'
    );

    if (availableDepth < order.size) {
      errors.push(
        `Insufficient depth: available=${availableDepth.toFixed(2)}, requested=${order.size.toFixed(2)}`
      );
    }

    // Check for duplicate pending orders
    const pendingOrders = pendingOrdersByMarket.get(order.marketId);
    if (pendingOrders && pendingOrders.size > 0) {
      errors.push(`Market ${order.marketId} has pending orders - waiting for completion`);
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }

  /**
   * Execute a single order
   * Uses EIP-712 signed orders with dynamic market info
   */
  async executeOrder(order: ExecutionOrder): Promise<ExecutionResult> {
    const orderId = uuidv4();
    const orderNotional = order.price * order.size;

    // Check circuit breakers first
    const circuitBreakerManager = getCircuitBreakerManager(this.paper);
    const riskCheck = circuitBreakerManager.checkRisk();
    if (!riskCheck.allowed) {
      this.logger.warn(
        { orderId, reason: riskCheck.reason, circuitBreaker: riskCheck.circuitBreaker },
        'Order blocked by circuit breaker'
      );
      return {
        orderId,
        success: false,
        error: riskCheck.reason,
      };
    }

    // Canary mode: require preflight checks
    if (this.canary) {
      const preflight = await ensurePreflightPassed();
      if (!preflight.passed) {
        this.logger.error('Canary mode requires passing preflight checks');
        console.log(formatPreflightResult(preflight));
        return {
          orderId,
          success: false,
          error: 'Preflight checks failed - see logs for details',
        };
      }

      // Check canary limits
      const canaryError = this.checkCanaryLimits(orderNotional);
      if (canaryError) {
        this.logger.warn({ orderId, error: canaryError }, 'Canary limit exceeded');
        return {
          orderId,
          success: false,
          error: canaryError,
        };
      }
    }

    // Fetch market info for dynamic validation and order creation
    let marketInfo: MarketInfo | undefined;
    try {
      marketInfo = await this.getMarketInfo(order.tokenId);
    } catch (error) {
      this.logger.warn({ tokenId: order.tokenId, error }, 'Failed to fetch market info, using defaults');
    }

    // Validate with market info
    const validation = this.validateOrder(order, marketInfo);
    if (!validation.valid) {
      this.logger.warn({ orderId, errors: validation.errors }, 'Order validation failed');

      // Still record rejected order
      insertOrder({
        id: orderId,
        market_id: order.marketId,
        polymarket_order_id: null,
        side: order.side,
        outcome: order.outcome,
        price: order.price,
        size: order.size,
        filled_size: 0,
        order_type: order.orderType ?? 'FAK',
        status: 'rejected',
        strategy: order.strategy ?? null,
        hash: null,
        paper: this.paper ? 1 : 0,
      });

      return {
        orderId,
        success: false,
        error: validation.errors.join('; '),
      };
    }

    // Insert order as pending
    insertOrder({
      id: orderId,
      market_id: order.marketId,
      polymarket_order_id: null,
      side: order.side,
      outcome: order.outcome,
      price: order.price,
      size: order.size,
      filled_size: 0,
      order_type: order.orderType ?? 'FAK',
      status: 'pending',
      strategy: order.strategy ?? null,
      hash: null,
      paper: this.paper ? 1 : 0,
    });

    this.logger.info(
      { orderId, tokenId: order.tokenId, side: order.side, price: order.price, size: order.size },
      'Executing order'
    );

    // Paper mode: simulate fill with realistic pricing and fees
    if (this.paper) {
      return this.simulatePaperFill(orderId, order, marketInfo);
    }

    // Dry-run mode: validate but don't send
    if (this.dryRun) {
      this.logger.info({ orderId }, 'Dry-run mode: order not sent');
      updateOrderStatus(orderId, 'cancelled');
      return {
        orderId,
        success: true,
        error: 'Dry-run mode: order validated but not sent',
      };
    }

    // Live mode: create signed order and send to exchange
    try {
      const config = getConfig();

      // Check if we have credentials for signing (Turnkey or private key)
      if (!hasCredentials(config)) {
        throw new Error('Credentials not configured for order signing. Configure Turnkey or set POLY_PRIVATE_KEY in .env');
      }

      const client = getClobRestClient();
      const orderBuilder = await getOrderBuilder();

      // Get tick size from market info or use default
      const tickSize = (marketInfo?.tick_size ?? '0.01') as TickSize;

      // Round price to tick size
      const roundedPrice = roundToTickSize(order.price, tickSize);

      // Create signed order
      const signedOrder = await orderBuilder.createOrder({
        tokenId: order.tokenId,
        price: roundedPrice,
        size: order.size,
        side: order.side,
        tickSize,
        negRisk: marketInfo?.neg_risk ?? false,
        feeRateBps: marketInfo?.fee_rate_bps ?? 0,
      });

      // Post the signed order
      const response = await client.postSignedOrder(signedOrder, order.orderType ?? 'FAK');

      updateOrderStatus(orderId, 'open', response.id);

      // Start heartbeat when we have open orders (required by CLOB)
      const heartbeat = getHeartbeatManager();
      if (!heartbeat.isActive()) {
        heartbeat.start((reason) => {
          this.logger.error({ reason }, 'Heartbeat stopped - orders may be cancelled');
        });
      }

      this.logger.info(
        { orderId, polymarketOrderId: response.id },
        'Order placed on exchange'
      );

      // Track canary result
      this.recordCanaryResult(true, orderNotional);

      return {
        orderId,
        success: true,
        polymarketOrderId: response.id,
      };
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      this.logger.error({ orderId, error: errorMsg }, 'Order placement failed');

      updateOrderStatus(orderId, 'rejected');

      // Track canary failure
      this.recordCanaryResult(false, 0);

      return {
        orderId,
        success: false,
        error: errorMsg,
      };
    }
  }

  /**
   * Execute multiple orders atomically (for arbitrage)
   * Uses batch API with signed orders in live mode
   */
  async executeOrders(orders: ExecutionOrder[]): Promise<ExecutionResult[]> {
    if (orders.length === 0) return [];

    // Check circuit breakers first
    const circuitBreakerManager = getCircuitBreakerManager(this.paper);
    const riskCheck = circuitBreakerManager.checkRisk();
    if (!riskCheck.allowed) {
      this.logger.warn(
        { reason: riskCheck.reason, circuitBreaker: riskCheck.circuitBreaker, orderCount: orders.length },
        'Batch orders blocked by circuit breaker'
      );
      return orders.map(() => ({
        orderId: uuidv4(),
        success: false,
        error: riskCheck.reason,
      }));
    }

    // Track pending orders to prevent duplicates
    const marketId = orders[0].marketId;
    if (!pendingOrdersByMarket.has(marketId)) {
      pendingOrdersByMarket.set(marketId, new Set());
    }
    const pendingSet = pendingOrdersByMarket.get(marketId)!;

    // Fetch market info for all unique tokens in parallel
    const uniqueTokenIds = [...new Set(orders.map(o => o.tokenId))];
    const marketInfoMap = new Map<string, MarketInfo>();

    const marketInfoResults = await Promise.allSettled(
      uniqueTokenIds.map(tokenId => this.getMarketInfo(tokenId))
    );

    for (let i = 0; i < uniqueTokenIds.length; i++) {
      const result = marketInfoResults[i];
      if (result.status === 'fulfilled') {
        marketInfoMap.set(uniqueTokenIds[i], result.value);
      } else {
        this.logger.warn(
          { tokenId: uniqueTokenIds[i], error: result.reason },
          'Failed to fetch market info for batch'
        );
      }
    }

    // Validate all orders first
    const orderIds: string[] = [];
    for (const order of orders) {
      const marketInfo = marketInfoMap.get(order.tokenId);
      const validation = this.validateOrder(order, marketInfo);
      if (!validation.valid) {
        this.logger.warn({ errors: validation.errors }, 'Batch validation failed');
        return orders.map(() => ({
          orderId: uuidv4(),
          success: false,
          error: validation.errors.join('; '),
        }));
      }
      const orderId = uuidv4();
      orderIds.push(orderId);
      pendingSet.add(orderId);
    }

    try {
      // Paper mode: simulate all fills atomically
      if (this.paper) {
        const results: ExecutionResult[] = [];
        for (let i = 0; i < orders.length; i++) {
          const order = orders[i];
          const orderId = orderIds[i];

          insertOrder({
            id: orderId,
            market_id: order.marketId,
            polymarket_order_id: null,
            side: order.side,
            outcome: order.outcome,
            price: order.price,
            size: order.size,
            filled_size: 0,
            order_type: order.orderType ?? 'FAK',
            status: 'pending',
            strategy: order.strategy ?? null,
            hash: null,
            paper: 1,
          });

          const marketInfo = marketInfoMap.get(order.tokenId);
          const result = this.simulatePaperFill(orderId, order, marketInfo);
          results.push(result);
        }
        return results;
      }

      // Dry-run mode: validate but don't send
      if (this.dryRun) {
        return orders.map((order, i) => {
          const orderId = orderIds[i];
          insertOrder({
            id: orderId,
            market_id: order.marketId,
            polymarket_order_id: null,
            side: order.side,
            outcome: order.outcome,
            price: order.price,
            size: order.size,
            filled_size: 0,
            order_type: order.orderType ?? 'FAK',
            status: 'cancelled',
            strategy: order.strategy ?? null,
            hash: null,
            paper: 0,
          });
          return {
            orderId,
            success: true,
            error: 'Dry-run mode: order validated but not sent',
          };
        });
      }

      // Live mode: create signed orders and use batch API
      const config = getConfig();

      // Check if we have credentials for signing (Turnkey or private key)
      if (!hasCredentials(config)) {
        throw new Error('Credentials not configured for order signing. Configure Turnkey or set POLY_PRIVATE_KEY in .env');
      }

      const client = getClobRestClient();
      const orderBuilder = await getOrderBuilder();

      // Create signed orders for batch
      const signedOrdersWithType: Array<{ order: Awaited<ReturnType<typeof orderBuilder.createOrder>>; orderType: OrderType }> = [];

      for (const order of orders) {
        const marketInfo = marketInfoMap.get(order.tokenId);
        const tickSize = (marketInfo?.tick_size ?? '0.01') as TickSize;
        const roundedPrice = roundToTickSize(order.price, tickSize);

        const signedOrder = await orderBuilder.createOrder({
          tokenId: order.tokenId,
          price: roundedPrice,
          size: order.size,
          side: order.side,
          tickSize,
          negRisk: marketInfo?.neg_risk ?? false,
          feeRateBps: marketInfo?.fee_rate_bps ?? 0,
        });

        signedOrdersWithType.push({
          order: signedOrder,
          orderType: order.orderType ?? 'FAK',
        });
      }

      // Insert orders as pending first
      for (let i = 0; i < orders.length; i++) {
        insertOrder({
          id: orderIds[i],
          market_id: orders[i].marketId,
          polymarket_order_id: null,
          side: orders[i].side,
          outcome: orders[i].outcome,
          price: orders[i].price,
          size: orders[i].size,
          filled_size: 0,
          order_type: orders[i].orderType ?? 'FAK',
          status: 'pending',
          strategy: orders[i].strategy ?? null,
          hash: null,
          paper: 0,
        });
      }

      this.logger.info(
        { count: orders.length, marketId },
        'Sending signed batch order to exchange'
      );

      // Send batch order (atomic)
      const responses = await client.postSignedOrders(signedOrdersWithType);

      // Start heartbeat when we have open orders (required by CLOB)
      const heartbeat = getHeartbeatManager();
      if (!heartbeat.isActive()) {
        heartbeat.start((reason) => {
          this.logger.error({ reason }, 'Heartbeat stopped - orders may be cancelled');
        });
      }

      // Update order statuses
      const results: ExecutionResult[] = [];
      for (let i = 0; i < orders.length; i++) {
        const orderId = orderIds[i];
        const response = responses[i];

        if (response) {
          updateOrderStatus(orderId, 'open', response.id);
          results.push({
            orderId,
            success: true,
            polymarketOrderId: response.id,
          });
          this.logger.info(
            { orderId, polymarketOrderId: response.id },
            'Order placed on exchange'
          );
        } else {
          updateOrderStatus(orderId, 'rejected');
          results.push({
            orderId,
            success: false,
            error: 'No response from exchange',
          });
        }
      }

      return results;
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      this.logger.error({ error: errorMsg }, 'Batch order placement failed');

      // Mark all orders as rejected
      for (const orderId of orderIds) {
        try {
          updateOrderStatus(orderId, 'rejected');
        } catch {
          // Ignore if order wasn't inserted yet
        }
      }

      return orders.map((_, i) => ({
        orderId: orderIds[i],
        success: false,
        error: errorMsg,
      }));
    } finally {
      // Clear pending orders
      for (const orderId of orderIds) {
        pendingSet.delete(orderId);
      }
      if (pendingSet.size === 0) {
        pendingOrdersByMarket.delete(marketId);
      }
    }
  }

  /**
   * Simulate paper trade fill using the real order book
   *
   * This walks the actual order book to determine:
   * - Actual fill price (volume-weighted average from walking the book)
   * - Actual fill size (limited by available liquidity)
   * - Real market fees
   *
   * The only difference from live trading is that no order is actually placed.
   */
  private simulatePaperFill(
    orderId: string,
    order: ExecutionOrder,
    marketInfo?: MarketInfo
  ): ExecutionResult {
    const config = getConfig();
    const positionManager = getPositionManager(true);
    const bookManager = getOrderBookManager();

    // Simulate the fill by walking the real order book
    const simulation = bookManager.simulateFill(
      order.tokenId,
      order.size,
      order.side,
      order.price // Use order price as limit price
    );

    // If no fill possible (no liquidity), reject the order
    if (!simulation.success || simulation.filledSize === 0) {
      this.logger.warn(
        {
          orderId,
          tokenId: order.tokenId,
          side: order.side,
          requestedSize: order.size,
        },
        'Paper order rejected: no liquidity available'
      );

      updateOrderStatus(orderId, 'rejected', `paper_${orderId}`);

      return {
        orderId,
        success: false,
        error: 'No liquidity available at limit price',
      };
    }

    const fillPrice = simulation.avgFillPrice;
    const fillSize = simulation.filledSize;

    // Calculate real fees using market fee rate
    const feeRateBps = marketInfo?.fee_rate_bps ?? Math.round(config.strategy.feeRate * 10000);
    const feeRate = feeRateBps / 10000;
    const fee = fillPrice * fillSize * feeRate;

    // Determine final status based on actual fill
    const status = simulation.fullFill ? 'filled' : 'partial';

    updateOrderStatus(orderId, status, `paper_${orderId}`);

    positionManager.recordFill(orderId, fillPrice, fillSize, fee);

    this.logger.info(
      {
        orderId,
        targetPrice: order.price,
        avgFillPrice: fillPrice,
        requestedSize: order.size,
        filledSize: fillSize,
        fullFill: simulation.fullFill,
        levelsConsumed: simulation.fills.length,
        fee,
        feeRateBps,
        status,
      },
      'Paper trade filled using real book'
    );

    // Log individual fills for debugging
    if (simulation.fills.length > 1) {
      this.logger.debug(
        { orderId, fills: simulation.fills },
        'Paper fill walked multiple price levels'
      );
    }

    return {
      orderId,
      success: true,
      polymarketOrderId: `paper_${orderId}`,
    };
  }

  /**
   * Cancel an order
   */
  async cancelOrder(orderId: string): Promise<boolean> {
    if (this.paper || this.dryRun) {
      updateOrderStatus(orderId, 'cancelled');
      return true;
    }

    try {
      // Get the order to find the polymarket_order_id
      const order = getOrder(orderId);
      if (!order) {
        this.logger.error({ orderId }, 'Order not found for cancellation');
        return false;
      }

      if (!order.polymarket_order_id) {
        this.logger.warn({ orderId }, 'Order has no polymarket_order_id - marking as cancelled locally');
        updateOrderStatus(orderId, 'cancelled');
        return true;
      }

      const client = getClobRestClient();
      await client.cancelOrder(order.polymarket_order_id);
      updateOrderStatus(orderId, 'cancelled');
      return true;
    } catch (error) {
      this.logger.error({ orderId, error }, 'Failed to cancel order');
      return false;
    }
  }

  /**
   * Cancel all open orders
   */
  async cancelAllOrders(): Promise<number> {
    const openOrders = getOpenOrders(this.paper);

    if (this.paper || this.dryRun) {
      for (const order of openOrders) {
        updateOrderStatus(order.id, 'cancelled');
      }
      return openOrders.length;
    }

    try {
      const client = getClobRestClient();
      const result = await client.cancelAllOrders();

      // Also update local state
      for (const order of openOrders) {
        updateOrderStatus(order.id, 'cancelled');
      }

      // Stop heartbeat when no more open orders
      const remainingOrders = getOpenOrders(this.paper);
      if (remainingOrders.length === 0) {
        const heartbeat = getHeartbeatManager();
        heartbeat.stop();
        this.logger.info('Heartbeat stopped - no open orders');
      }

      return result.cancelled;
    } catch (error) {
      this.logger.error({ error }, 'Failed to cancel all orders');
      return 0;
    }
  }

  /**
   * Get execution mode
   */
  getMode(): 'live' | 'paper' | 'dry-run' | 'canary' {
    if (this.paper) return 'paper';
    if (this.dryRun) return 'dry-run';
    if (this.canary) return 'canary';
    return 'live';
  }
}

// Singleton using createSingleton pattern
const executionEngineSingleton = createSingleton(
  () => new ExecutionEngine(),
  (engine) => {
    engine.clearMarketInfoCache();
    pendingOrdersByMarket.clear();
    canarySession = null;
  }
);

export const getExecutionEngine = executionEngineSingleton.get;

/**
 * Reset the execution engine singleton (for config changes or testing)
 */
export const resetExecutionEngine = executionEngineSingleton.reset;
