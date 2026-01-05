// Polymarket CLOB API Types
import { z } from 'zod';

// =============================================================================
// Order Book Types
// =============================================================================

export interface OrderBookLevel {
  price: string;
  size: string;
}

// Single canonical type for order book (removed duplicate BookResponse)
export interface OrderBook {
  market: string;
  asset_id: string;
  hash: string;
  timestamp: string;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
}

// Alias for backwards compatibility
export type BookResponse = OrderBook;

// Market metadata (from book endpoint)
export interface MarketInfo {
  condition_id: string;
  token_id: string; // Same as asset_id
  tick_size: TickSize;
  min_order_size: string;
  neg_risk: boolean;
  fee_rate_bps?: number; // Fee rate in basis points (fetched separately, requires auth)
}

// =============================================================================
// Order Types
// =============================================================================

export type OrderSide = 'BUY' | 'SELL';
export type OrderType = 'GTC' | 'FAK' | 'FOK' | 'GTD';
export type OrderStatus = 'pending' | 'open' | 'partial' | 'filled' | 'cancelled' | 'rejected';

// Tick size type per official docs
export type TickSize = '0.1' | '0.01' | '0.001' | '0.0001';

export interface OrderRequest {
  tokenID: string;
  price: string;
  size: string;
  side: OrderSide;
  type?: OrderType;
  feeRateBps?: string;
  nonce?: string;
  expiration?: string;
}

/**
 * Signed order data structure for EIP-712 signed orders
 * This is the format required by the CLOB API for order placement
 */
export interface SignedOrderData {
  salt: string;
  maker: string;
  signer: string;
  taker: string;
  tokenId: string;
  makerAmount: string;
  takerAmount: string;
  expiration: string;
  nonce: string;
  feeRateBps: string;
  side: number; // 0 = BUY, 1 = SELL
  signatureType: number; // 0 = EOA, 1 = POLY_PROXY, 2 = POLY_GNOSIS_SAFE
  signature: string;
}

/**
 * Request format for posting a signed order to the CLOB API
 */
export interface SignedOrderRequest {
  order: SignedOrderData;
  orderType: OrderType;
  owner?: string; // Optional owner address for proxy wallets
}

export interface SignedOrder extends OrderRequest {
  signature: string;
}

export interface OrderResponse {
  id: string;
  status: string;
  order: {
    tokenId: string;
    makerAmount: string;
    takerAmount: string;
    side: OrderSide;
    feeRateBps: string;
    nonce: string;
    expiration: string;
    signature: string;
  };
  owner: string;
  createdAt: string;
}

export interface TradeNotification {
  id: string;
  orderId: string;
  market: string;
  side: OrderSide;
  price: string;
  size: string;
  fee: string;
  timestamp: string;
}

// Notification types (for polling-based fill tracking)
export type NotificationType = 'trade' | 'order_placed' | 'order_cancelled' | 'order_expired';

export interface Notification {
  id: string;
  type: NotificationType;
  timestamp: string;
  payload: {
    order_id?: string;
    trade_id?: string;
    market?: string;
    asset_id?: string;
    side?: OrderSide;
    price?: string;
    size?: string;
    fee?: string;
  };
}

// Balance and allowance types
export type AssetType = 'COLLATERAL' | 'CONDITIONAL';
export type SignatureType = 0 | 1 | 2; // EOA, POLY_PROXY, POLY_GNOSIS_SAFE

export interface BalanceAllowance {
  balance: string;
  allowance: string;
}

export interface UpdateBalanceAllowanceParams {
  asset_type: AssetType;
  token_id?: string; // Required for CONDITIONAL
  signature_type?: SignatureType;
}

// =============================================================================
// WebSocket Types with Zod Validation
// =============================================================================

export interface WSSubscribeMessage {
  type: 'subscribe';
  channel: 'market' | 'user';
  assets_ids?: string[];
  markets?: string[]; // condition IDs for user channel
  auth?: {
    apiKey: string;
    secret: string;
    passphrase: string;
  };
  // Feature flags for optional events
  custom_feature_enabled?: boolean;
}

// Dynamic subscribe/unsubscribe message
export interface WSDynamicSubscribeMessage {
  assets_ids?: string[];
  markets?: string[];
  operation: 'subscribe' | 'unsubscribe';
  custom_feature_enabled?: boolean;
}

// Zod schemas for WebSocket message validation
// Based on: https://github.com/nevuamarkets/poly-websockets/blob/main/src/types/PolymarketWebSocket.ts
const OrderBookLevelSchema = z.object({
  price: z.string(),
  size: z.string(),
});

// Book snapshot message - sent on subscription and after trades
export const WSBookMessageSchema = z.object({
  event_type: z.literal('book'),
  asset_id: z.string(),
  market: z.string(),
  timestamp: z.string(),
  hash: z.string(),
  bids: z.array(OrderBookLevelSchema),
  asks: z.array(OrderBookLevelSchema),
});

// Price change (delta) message - sent when orders are placed/cancelled
export const WSPriceChangeMessageSchema = z.object({
  event_type: z.literal('price_change'),
  market: z.string(),
  timestamp: z.string(),
  price_changes: z.array(z.object({
    asset_id: z.string(),
    price: z.string(),
    side: z.enum(['BUY', 'SELL']),
    size: z.string(),
    hash: z.string(),
    best_bid: z.string(),
    best_ask: z.string(),
  })),
});

export const WSLastTradePriceMessageSchema = z.object({
  event_type: z.literal('last_trade_price'),
  asset_id: z.string(),
  market: z.string(),
  price: z.string(),
  side: z.enum(['BUY', 'SELL']),
  size: z.string(),
  fee_rate_bps: z.string(),
  timestamp: z.string(),
});

export const WSTickSizeChangeMessageSchema = z.object({
  event_type: z.literal('tick_size_change'),
  asset_id: z.string(),
  market: z.string(),
  old_tick_size: z.string(),
  new_tick_size: z.string(),
  timestamp: z.string(),
});

export const WSBestBidAskMessageSchema = z.object({
  event_type: z.literal('best_bid_ask'),
  asset_id: z.string(),
  market: z.string(),
  best_bid: z.string(),
  best_ask: z.string(),
  timestamp: z.string(),
});

// Event message object within new_market event
const WSEventMessageSchema = z.object({
  id: z.string(),
  ticker: z.string(),
  slug: z.string(),
  title: z.string(),
  description: z.string(),
});

// new_market event - actual Polymarket format
// Note: 'market' field contains the condition_id, 'assets_ids' contains token IDs
export const WSNewMarketMessageSchema = z.object({
  event_type: z.literal('new_market'),
  id: z.string(), // Market ID (numeric string)
  question: z.string(), // Market question
  market: z.string(), // Condition ID (hex string)
  slug: z.string(), // Market slug for URL
  description: z.string(), // Market description
  assets_ids: z.array(z.string()), // Token IDs [YES, NO]
  outcomes: z.array(z.string()), // Outcome names ["Yes", "No"]
  event_message: WSEventMessageSchema.optional(), // Parent event info
  timestamp: z.string(), // Unix timestamp in milliseconds
});

// market_resolved event - actual Polymarket format
// Note: 'market' field contains the condition_id
export const WSMarketResolvedMessageSchema = z.object({
  event_type: z.literal('market_resolved'),
  id: z.string(), // Market ID (numeric string)
  question: z.string(), // Market question
  market: z.string(), // Condition ID (hex string)
  slug: z.string(), // Market slug for URL
  description: z.string(), // Market description
  assets_ids: z.array(z.string()), // Token IDs
  outcomes: z.array(z.string()), // Outcome names
  winning_asset_id: z.string(), // Token ID of winning outcome
  winning_outcome: z.string(), // Name of winning outcome (e.g., "Yes" or "No")
  event_message: WSEventMessageSchema.optional(), // Parent event info
  timestamp: z.string(), // Unix timestamp in milliseconds
});

export const WSOrderMessageSchema = z.object({
  event_type: z.enum(['order_placed', 'order_filled', 'order_cancelled']),
  order_id: z.string(),
  market: z.string(),
  side: z.enum(['BUY', 'SELL']),
  price: z.string(),
  size: z.string(),
  filled_size: z.string().optional(),
  timestamp: z.string(),
});

export const WSConnectedMessageSchema = z.object({
  event_type: z.literal('connected'),
});

export const WSErrorMessageSchema = z.object({
  event_type: z.literal('error'),
  message: z.string(),
});

// Union schema for all message types
export const WSMessageSchema = z.discriminatedUnion('event_type', [
  WSBookMessageSchema,
  WSPriceChangeMessageSchema,
  WSLastTradePriceMessageSchema,
  WSTickSizeChangeMessageSchema,
  WSBestBidAskMessageSchema,
  WSNewMarketMessageSchema,
  WSMarketResolvedMessageSchema,
  WSOrderMessageSchema,
  WSConnectedMessageSchema,
  WSErrorMessageSchema,
]);

// Inferred TypeScript types from Zod schemas
export type WSBookMessage = z.infer<typeof WSBookMessageSchema>;
export type WSPriceChangeMessage = z.infer<typeof WSPriceChangeMessageSchema>;
export type WSLastTradePriceMessage = z.infer<typeof WSLastTradePriceMessageSchema>;
export type WSTickSizeChangeMessage = z.infer<typeof WSTickSizeChangeMessageSchema>;
export type WSBestBidAskMessage = z.infer<typeof WSBestBidAskMessageSchema>;
export type WSNewMarketMessage = z.infer<typeof WSNewMarketMessageSchema>;
export type WSMarketResolvedMessage = z.infer<typeof WSMarketResolvedMessageSchema>;
export type WSOrderMessage = z.infer<typeof WSOrderMessageSchema>;
export type WSMessage = z.infer<typeof WSMessageSchema>;

/**
 * Validate and parse a WebSocket message
 * Returns null if validation fails
 */
export function parseWSMessage(data: unknown): WSMessage | null {
  const result = WSMessageSchema.safeParse(data);
  if (result.success) {
    return result.data;
  }
  return null;
}

/**
 * Result type for parseWSMessageWithError
 */
export type ParseResult =
  | { success: true; data: WSMessage }
  | { success: false; error: string; eventType?: string };

/**
 * Validate and parse a WebSocket message with detailed error info
 * Returns the parsed message or a detailed error description
 */
export function parseWSMessageWithError(data: unknown): ParseResult {
  const result = WSMessageSchema.safeParse(data);
  if (result.success) {
    return { success: true, data: result.data };
  }

  // Extract event_type if present for better error context
  const eventType = typeof data === 'object' && data !== null && 'event_type' in data
    ? String((data as Record<string, unknown>).event_type)
    : undefined;

  // Format Zod errors into readable string
  const errorMessages = result.error.issues.map(issue => {
    const path = issue.path.join('.');
    return path ? `${path}: ${issue.message}` : issue.message;
  });

  return {
    success: false,
    error: errorMessages.join('; '),
    eventType,
  };
}

/**
 * Validate a WebSocket message and throw on failure
 * @param data - The raw message data to validate
 * @returns The validated and typed WebSocket message
 * @throws {z.ZodError} If validation fails
 */
export function validateWSMessage(data: unknown): WSMessage {
  return WSMessageSchema.parse(data);
}

// =============================================================================
// Gamma API Types
// =============================================================================

// Raw API response from Gamma (before transformation)
export interface GammaMarketRaw {
  id: string;
  question: string;
  slug: string;
  conditionId: string;
  outcomes: string; // JSON string like '["Yes", "No"]'
  outcomePrices: string; // JSON string like '["0.5", "0.5"]'
  clobTokenIds: string; // JSON string like '["token1", "token2"]'
  volume: string;
  liquidity: string;
  startDate?: string;  // ISO timestamp when market started accepting orders
  endDate: string;     // ISO timestamp for market resolution
  createdAt?: string;  // ISO timestamp when market was created
  active: boolean;
  closed: boolean;
  tags?: string[];
  neg_risk?: boolean;
}

// Transformed market with tokens array (for internal use)
export interface GammaMarket {
  id: string;
  question: string;
  slug: string;
  conditionId: string;
  outcomes: string[];
  outcomePrices: string[];
  volume: string;
  liquidity: string;
  startDate?: string;  // ISO timestamp when market started accepting orders
  endDate: string;     // ISO timestamp for market resolution
  createdAt?: string;  // ISO timestamp when market was created
  active: boolean;
  closed: boolean;
  tokens: Array<{
    token_id: string;
    outcome: string;
    price: string;
  }>;
  tags: string[];
  neg_risk: boolean;
}

export interface GammaMarketsResponse {
  data: GammaMarket[];
  nextCursor?: string;
}

// Gamma Event (parent of markets)
export interface GammaEvent {
  id: string;
  title: string;
  slug: string;
  description: string;
  startDate: string;
  endDate: string;
  markets: GammaMarket[];
  active: boolean;
  closed: boolean;
  archived: boolean;
  liquidity: string;
  volume: string;
  tags: string[];
  series?: {
    id: string;
    title: string;
  };
}

export interface GammaEventsResponse {
  data: GammaEvent[];
  nextCursor?: string;
}

// =============================================================================
// Tags API Types
// =============================================================================

export interface GammaTag {
  id: number;
  label: string;
  slug: string;
  forceShow?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

// =============================================================================
// L2 Auth Types
// =============================================================================

export interface L2Credentials {
  apiKey: string;
  secret: string;
  passphrase: string;
}

export interface L2Headers {
  'POLY-ADDRESS': string;
  'POLY-SIGNATURE': string;
  'POLY-TIMESTAMP': string;
  'POLY-API-KEY': string;
  'POLY-PASSPHRASE': string;
}

// =============================================================================
// Rate Limiter Types
// =============================================================================

export interface RateLimitConfig {
  maxTokens: number;
  refillRate: number; // tokens per second
}

// =============================================================================
// In-memory Order Book Representation
// =============================================================================

export interface LocalOrderBook {
  assetId: string;
  marketId: string;
  hash: string;
  timestamp: number;
  bids: Map<string, number>; // price -> size
  asks: Map<string, number>; // price -> size
  bestBid: { price: number; size: number } | null;
  bestAsk: { price: number; size: number } | null;
}

// =============================================================================
// RFQ (Request for Quote) Types - for large trades
// =============================================================================

export type RfqState = 'PENDING' | 'QUOTED' | 'ACCEPTED' | 'EXPIRED' | 'CANCELLED';
export type RfqQuoteState = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';

export interface CreateRfqRequestParams {
  token_id: string;
  side: OrderSide;
  size: string; // Amount in tokens
}

export interface RfqRequest {
  id: string;
  market: string;
  token_id: string;
  side: OrderSide;
  size: string;
  state: RfqState;
  created_at: string;
  expires_at: string;
  quotes_count: number;
}

export interface RfqQuoteParams {
  request_id: string;
  price: string;
}

export interface RfqQuote {
  id: string;
  request_id: string;
  maker: string;
  price: string;
  size: string;
  state: RfqQuoteState;
  created_at: string;
  expires_at: string;
}

export interface RfqBestQuote {
  quote: RfqQuote | null;
  request: RfqRequest;
}

export interface RfqConfig {
  min_size: string;
  max_size: string;
  quote_duration_seconds: number;
  request_duration_seconds: number;
}
