import { getDatabase, transaction, setDatabaseCloseCallback } from './index.js';
import { getTodayDateString } from '../utils.js';
import type Database from 'better-sqlite3';

// Re-export getTodayDateString for backwards compatibility
export { getTodayDateString };

// Re-export transaction helper
export { transaction };

/**
 * Clear the prepared statements cache (call when database is closed/reopened)
 */
export function clearStatementsCache(): void {
  stmts = {};
}

// Register callback to clear cache when database is closed
setDatabaseCloseCallback(clearStatementsCache);

// =============================================================================
// Generic Query Helpers
// =============================================================================

/**
 * Execute a query and return a single result with type safety
 */
function queryOne<T>(stmt: Database.Statement, ...args: unknown[]): T | undefined {
  return stmt.get(...args) as T | undefined;
}

/**
 * Execute a query and return all results with type safety
 */
function queryAll<T>(stmt: Database.Statement, ...args: unknown[]): T[] {
  return stmt.all(...args) as T[];
}

/**
 * Execute a mutation and return the run result
 */
function execute(stmt: Database.Statement, params: unknown): Database.RunResult {
  return stmt.run(params);
}

// Types
export interface Market {
  id: string;
  condition_id: string;
  token_id_yes: string;
  token_id_no: string;
  slug: string | null;
  question: string | null;
  end_date: number | null;
  tags: string | null;
  neg_risk: number;
  tick_size: number | null;
  min_order_size: number | null;
  active: number;
  updated_at: number;
}

export interface Order {
  id: string;
  market_id: string;
  polymarket_order_id: string | null;
  side: 'BUY' | 'SELL';
  outcome: 'YES' | 'NO';
  price: number;
  size: number;
  filled_size: number;
  order_type: 'GTC' | 'FAK' | 'FOK' | 'GTD';
  status: 'pending' | 'open' | 'partial' | 'filled' | 'cancelled' | 'rejected';
  strategy: string | null;
  hash: string | null;
  paper: number;
  created_at: number;
  updated_at: number;
}

export interface Fill {
  id: number;
  order_id: string;
  price: number;
  size: number;
  fee: number;
  timestamp: number;
}

export interface Position {
  id: number;
  market_id: string;
  outcome: 'YES' | 'NO';
  size: number;
  avg_entry_price: number;
  realized_pnl: number;
  paper: number;
  updated_at: number;
}

export interface Alert {
  id: number;
  severity: 'info' | 'warning' | 'critical';
  code: string;
  title: string;
  body: string | null;
  context: string | null;
  strategy: string | null;
  acknowledged: number;
  created_at: number;
}

export interface BotEvent {
  id: number;
  event_type: string;
  entity_type: string | null;
  entity_id: string | null;
  payload: string | null;
  created_at: number;
}

// KRI Snapshot type
export interface KRISnapshotRow {
  id: number;
  timestamp: number;
  fill_rate: number;
  partial_fill_rate: number;
  spread_availability: number;
  avg_slippage: number;
  sharpe_ratio_7d: number;
  depth_ratio: number;
  paper: number;
}

// Runtime config type
export interface RuntimeConfigRow {
  key: string;
  value: string;
  description: string | null;
  updated_at: number;
}

// Tracked market type
export interface TrackedMarketRow {
  id: number;
  market_id: string;
  condition_id: string;
  token_id_yes: string;
  token_id_no: string;
  slug: string | null;
  start_date: number | null;  // Unix timestamp when market started accepting orders
  end_date: number | null;  // Unix timestamp when market ends (for priority sorting)
  last_opportunity_at: number | null;  // Unix timestamp of last detected opportunity
  has_liquidity: number;  // 1 if both YES and NO tokens have bids and asks
  added_at: number;
  active: number;
}

// Prepared statements cache
let stmts: {
  insertMarket?: Database.Statement;
  getMarket?: Database.Statement;
  getActiveMarkets?: Database.Statement;
  updateMarket?: Database.Statement;
  insertOrder?: Database.Statement;
  getOrder?: Database.Statement;
  getOpenOrders?: Database.Statement;
  updateOrderStatus?: Database.Statement;
  updateOrderFill?: Database.Statement;
  insertFill?: Database.Statement;
  getFillsByOrder?: Database.Statement;
  upsertPosition?: Database.Statement;
  getPosition?: Database.Statement;
  getAllPositions?: Database.Statement;
  insertAlert?: Database.Statement;
  getUnacknowledgedAlerts?: Database.Statement;
  acknowledgeAlert?: Database.Statement;
  acknowledgeAlertsByCode?: Database.Statement;
  insertEvent?: Database.Statement;
  getRecentEvents?: Database.Statement;
  getBotState?: Database.Statement;
  setBotState?: Database.Statement;
  getDailyPnl?: Database.Statement;
  upsertDailyPnl?: Database.Statement;
  insertKRISnapshot?: Database.Statement;
  getRecentKRISnapshots?: Database.Statement;
  // Runtime config
  getRuntimeConfig?: Database.Statement;
  getAllRuntimeConfig?: Database.Statement;
  setRuntimeConfig?: Database.Statement;
  deleteRuntimeConfig?: Database.Statement;
  // Tracked markets
  getTrackedMarket?: Database.Statement;
  getActiveTrackedMarkets?: Database.Statement;
  getAllTrackedMarkets?: Database.Statement;
  addTrackedMarket?: Database.Statement;
  updateTrackedMarketEndDate?: Database.Statement;
  recordMarketOpportunity?: Database.Statement;
  removeTrackedMarket?: Database.Statement;
  setTrackedMarketActive?: Database.Statement;
  getLowestPriorityMarket?: Database.Statement;
  updateMarketLiquidity?: Database.Statement;
} = {};

function getStmts() {
  if (Object.keys(stmts).length > 0) {
    return stmts;
  }

  const db = getDatabase();

  stmts = {
    // Markets
    insertMarket: db.prepare(`
      INSERT INTO markets (id, condition_id, token_id_yes, token_id_no, slug, question, end_date, tags, neg_risk, tick_size, min_order_size, active)
      VALUES (@id, @condition_id, @token_id_yes, @token_id_no, @slug, @question, @end_date, @tags, @neg_risk, @tick_size, @min_order_size, @active)
      ON CONFLICT(id) DO UPDATE SET
        condition_id = @condition_id,
        token_id_yes = @token_id_yes,
        token_id_no = @token_id_no,
        slug = @slug,
        question = @question,
        end_date = @end_date,
        tags = @tags,
        neg_risk = @neg_risk,
        tick_size = @tick_size,
        min_order_size = @min_order_size,
        active = @active,
        updated_at = unixepoch()
    `),
    getMarket: db.prepare('SELECT * FROM markets WHERE id = ?'),
    getActiveMarkets: db.prepare('SELECT * FROM markets WHERE active = 1'),
    updateMarket: db.prepare('UPDATE markets SET active = @active, updated_at = unixepoch() WHERE id = @id'),

    // Orders
    insertOrder: db.prepare(`
      INSERT INTO orders (id, market_id, polymarket_order_id, side, outcome, price, size, filled_size, order_type, status, strategy, hash, paper)
      VALUES (@id, @market_id, @polymarket_order_id, @side, @outcome, @price, @size, @filled_size, @order_type, @status, @strategy, @hash, @paper)
    `),
    getOrder: db.prepare('SELECT * FROM orders WHERE id = ?'),
    getOpenOrders: db.prepare(`SELECT * FROM orders WHERE status IN ('pending', 'open', 'partial') AND paper = ?`),
    updateOrderStatus: db.prepare('UPDATE orders SET status = @status, polymarket_order_id = @polymarket_order_id, updated_at = unixepoch() WHERE id = @id'),
    updateOrderFill: db.prepare('UPDATE orders SET filled_size = @filled_size, status = @status, updated_at = unixepoch() WHERE id = @id'),

    // Fills
    insertFill: db.prepare('INSERT INTO fills (order_id, price, size, fee) VALUES (@order_id, @price, @size, @fee)'),
    getFillsByOrder: db.prepare('SELECT * FROM fills WHERE order_id = ? ORDER BY timestamp'),

    // Positions
    upsertPosition: db.prepare(`
      INSERT INTO positions (market_id, outcome, size, avg_entry_price, realized_pnl, paper)
      VALUES (@market_id, @outcome, @size, @avg_entry_price, @realized_pnl, @paper)
      ON CONFLICT(market_id, outcome, paper) DO UPDATE SET
        size = @size,
        avg_entry_price = @avg_entry_price,
        realized_pnl = @realized_pnl,
        updated_at = unixepoch()
    `),
    getPosition: db.prepare('SELECT * FROM positions WHERE market_id = ? AND outcome = ? AND paper = ?'),
    getAllPositions: db.prepare('SELECT * FROM positions WHERE paper = ?'),

    // Alerts
    insertAlert: db.prepare(`
      INSERT INTO alerts (severity, code, title, body, context, strategy)
      VALUES (@severity, @code, @title, @body, @context, @strategy)
    `),
    getUnacknowledgedAlerts: db.prepare('SELECT * FROM alerts WHERE acknowledged = 0 ORDER BY created_at DESC LIMIT ?'),
    acknowledgeAlert: db.prepare('UPDATE alerts SET acknowledged = 1 WHERE id = ?'),
    acknowledgeAlertsByCode: db.prepare('UPDATE alerts SET acknowledged = 1 WHERE code = ? AND acknowledged = 0'),

    // Events
    insertEvent: db.prepare('INSERT INTO events (event_type, entity_type, entity_id, payload) VALUES (@event_type, @entity_type, @entity_id, @payload)'),
    getRecentEvents: db.prepare('SELECT * FROM events ORDER BY created_at DESC LIMIT ?'),

    // Bot State
    getBotState: db.prepare('SELECT value FROM bot_state WHERE key = ?'),
    setBotState: db.prepare(`
      INSERT INTO bot_state (key, value) VALUES (@key, @value)
      ON CONFLICT(key) DO UPDATE SET value = @value, updated_at = unixepoch()
    `),

    // Daily PnL
    getDailyPnl: db.prepare('SELECT * FROM daily_pnl WHERE date = ? AND paper = ?'),
    upsertDailyPnl: db.prepare(`
      INSERT INTO daily_pnl (date, realized_pnl, unrealized_pnl, trades_count, win_count, loss_count, paper)
      VALUES (@date, @realized_pnl, @unrealized_pnl, @trades_count, @win_count, @loss_count, @paper)
      ON CONFLICT(date, paper) DO UPDATE SET
        realized_pnl = @realized_pnl,
        unrealized_pnl = @unrealized_pnl,
        trades_count = @trades_count,
        win_count = @win_count,
        loss_count = @loss_count,
        updated_at = unixepoch()
    `),

    // KRI Snapshots
    insertKRISnapshot: db.prepare(`
      INSERT INTO kri_snapshots (timestamp, fill_rate, partial_fill_rate, spread_availability, avg_slippage, sharpe_ratio_7d, depth_ratio, paper)
      VALUES (@timestamp, @fill_rate, @partial_fill_rate, @spread_availability, @avg_slippage, @sharpe_ratio_7d, @depth_ratio, @paper)
    `),
    getRecentKRISnapshots: db.prepare('SELECT * FROM kri_snapshots WHERE paper = ? ORDER BY timestamp DESC LIMIT ?'),

    // Runtime Config
    getRuntimeConfig: db.prepare('SELECT * FROM runtime_config WHERE key = ?'),
    getAllRuntimeConfig: db.prepare('SELECT * FROM runtime_config ORDER BY key'),
    setRuntimeConfig: db.prepare(`
      INSERT INTO runtime_config (key, value, description)
      VALUES (@key, @value, @description)
      ON CONFLICT(key) DO UPDATE SET value = @value, description = @description, updated_at = unixepoch()
    `),
    deleteRuntimeConfig: db.prepare('DELETE FROM runtime_config WHERE key = ?'),

    // Tracked Markets
    getTrackedMarket: db.prepare('SELECT * FROM tracked_markets WHERE market_id = ?'),
    getActiveTrackedMarkets: db.prepare('SELECT * FROM tracked_markets WHERE active = 1 ORDER BY added_at'),
    getAllTrackedMarkets: db.prepare('SELECT * FROM tracked_markets ORDER BY added_at'),
    addTrackedMarket: db.prepare(`
      INSERT INTO tracked_markets (market_id, condition_id, token_id_yes, token_id_no, slug, start_date, end_date)
      VALUES (@market_id, @condition_id, @token_id_yes, @token_id_no, @slug, @start_date, @end_date)
      ON CONFLICT(market_id) DO UPDATE SET
        active = 1,
        start_date = COALESCE(@start_date, start_date),
        end_date = COALESCE(@end_date, end_date)
    `),
    updateTrackedMarketEndDate: db.prepare('UPDATE tracked_markets SET end_date = @end_date WHERE market_id = @market_id'),
    recordMarketOpportunity: db.prepare('UPDATE tracked_markets SET last_opportunity_at = unixepoch() WHERE market_id = ?'),
    removeTrackedMarket: db.prepare('UPDATE tracked_markets SET active = 0 WHERE market_id = ?'),
    setTrackedMarketActive: db.prepare('UPDATE tracked_markets SET active = @active WHERE market_id = @market_id'),
    // Get lowest priority market for replacement:
    // Priority (highest to lowest):
    //   1. Had opportunity in last 30 days - HIGHEST priority, never replace
    //   2. New market that ends soon
    //   3. Market ending soon
    //   4. New market
    //   5. Everything else - lowest priority, can be replaced
    // Thresholds are configurable via @newMarketSecs and @endingSoonSecs
    // This query returns the LOWEST priority market (best candidate for replacement)
    getLowestPriorityMarket: db.prepare(`
      SELECT * FROM tracked_markets
      WHERE active = 1
      ORDER BY
        CASE
          -- Priority 1: Had opportunity in last 30 days (highest - score 4)
          WHEN last_opportunity_at IS NOT NULL
               AND (unixepoch() - last_opportunity_at) <= 2592000
          THEN 4

          -- Priority 2: New AND ending soon (score 3)
          WHEN (unixepoch() - added_at) <= @newMarketSecs
               AND end_date IS NOT NULL
               AND (end_date - unixepoch()) <= @endingSoonSecs
               AND (end_date - unixepoch()) > 0
          THEN 3

          -- Priority 3: Ending soon (score 2)
          WHEN end_date IS NOT NULL
               AND (end_date - unixepoch()) <= @endingSoonSecs
               AND (end_date - unixepoch()) > 0
          THEN 2

          -- Priority 4: New market (score 1)
          WHEN (unixepoch() - added_at) <= @newMarketSecs
          THEN 1

          -- Priority 5: Everything else (lowest - score 0)
          ELSE 0
        END ASC,

        -- Within same priority tier, prefer replacing markets WITHOUT liquidity first
        has_liquidity ASC,

        -- Then prefer replacing markets with far-off/no end dates
        CASE WHEN end_date IS NULL THEN 0 ELSE end_date END DESC,

        -- Then older markets first
        added_at ASC
      LIMIT 1
    `),

    // Update liquidity status for a market
    updateMarketLiquidity: db.prepare('UPDATE tracked_markets SET has_liquidity = @has_liquidity WHERE market_id = @market_id'),
  };

  return stmts;
}

// =============================================================================
// Market Queries
// =============================================================================

export function insertMarket(market: Omit<Market, 'updated_at'>): void {
  execute(getStmts().insertMarket!, market);
}

export function getMarket(id: string): Market | undefined {
  return queryOne<Market>(getStmts().getMarket!, id);
}

export function getActiveMarkets(): Market[] {
  return queryAll<Market>(getStmts().getActiveMarkets!);
}

export function updateMarketActive(id: string, active: boolean): void {
  execute(getStmts().updateMarket!, { id, active: active ? 1 : 0 });
}

// =============================================================================
// Order Queries
// =============================================================================

export function insertOrder(order: Omit<Order, 'created_at' | 'updated_at'>): void {
  execute(getStmts().insertOrder!, order);
}

export function getOrder(id: string): Order | undefined {
  return queryOne<Order>(getStmts().getOrder!, id);
}

export function getOpenOrders(paper: boolean = false): Order[] {
  return queryAll<Order>(getStmts().getOpenOrders!, paper ? 1 : 0);
}

export function updateOrderStatus(id: string, status: Order['status'], polymarketOrderId?: string): void {
  execute(getStmts().updateOrderStatus!, { id, status, polymarket_order_id: polymarketOrderId ?? null });
}

export function updateOrderFill(id: string, filledSize: number, status: Order['status']): void {
  execute(getStmts().updateOrderFill!, { id, filled_size: filledSize, status });
}

// =============================================================================
// Fill Queries
// =============================================================================

export function insertFill(fill: Omit<Fill, 'id' | 'timestamp'>): void {
  execute(getStmts().insertFill!, fill);
}

export function getFillsByOrder(orderId: string): Fill[] {
  return queryAll<Fill>(getStmts().getFillsByOrder!, orderId);
}

// =============================================================================
// Position Queries
// =============================================================================

export function upsertPosition(position: Omit<Position, 'id' | 'updated_at'>): void {
  execute(getStmts().upsertPosition!, position);
}

export function getPosition(marketId: string, outcome: 'YES' | 'NO', paper: boolean = false): Position | undefined {
  return queryOne<Position>(getStmts().getPosition!, marketId, outcome, paper ? 1 : 0);
}

export function getAllPositions(paper: boolean = false): Position[] {
  return queryAll<Position>(getStmts().getAllPositions!, paper ? 1 : 0);
}

// =============================================================================
// Alert Queries
// =============================================================================

export function insertAlert(alert: Omit<Alert, 'id' | 'acknowledged' | 'created_at'>): number {
  const result = execute(getStmts().insertAlert!, alert);
  return result.lastInsertRowid as number;
}

export function getUnacknowledgedAlerts(limit: number = 100): Alert[] {
  return queryAll<Alert>(getStmts().getUnacknowledgedAlerts!, limit);
}

export function acknowledgeAlert(id: number): void {
  execute(getStmts().acknowledgeAlert!, id);
}

export function acknowledgeAlertsByCode(code: string): number {
  const result = execute(getStmts().acknowledgeAlertsByCode!, code);
  return result.changes;
}

// =============================================================================
// Event Queries
// =============================================================================

export function insertEvent(event: Omit<BotEvent, 'id' | 'created_at'>): number {
  const result = execute(getStmts().insertEvent!, event);
  return result.lastInsertRowid as number;
}

export function getRecentEvents(limit: number = 100): BotEvent[] {
  return queryAll<BotEvent>(getStmts().getRecentEvents!, limit);
}

// =============================================================================
// Bot State Queries
// =============================================================================

export function getBotState(key: string): string | undefined {
  const result = queryOne<{ value: string }>(getStmts().getBotState!, key);
  return result?.value;
}

export function setBotState(key: string, value: string): void {
  execute(getStmts().setBotState!, { key, value });
}

// =============================================================================
// Daily PnL Queries
// =============================================================================

export interface DailyPnlRow {
  date: string;
  realized_pnl: number;
  unrealized_pnl: number;
  trades_count: number;
  win_count: number;
  loss_count: number;
  paper: number;
}

export function getDailyPnl(date: string, paper: boolean = false): DailyPnlRow | undefined {
  return queryOne<DailyPnlRow>(getStmts().getDailyPnl!, date, paper ? 1 : 0);
}

export function upsertDailyPnl(
  date: string,
  realizedPnl: number,
  unrealizedPnl: number,
  tradesCount: number,
  winCount: number = 0,
  lossCount: number = 0,
  paper: boolean = false
): void {
  execute(getStmts().upsertDailyPnl!, {
    date,
    realized_pnl: realizedPnl,
    unrealized_pnl: unrealizedPnl,
    trades_count: tradesCount,
    win_count: winCount,
    loss_count: lossCount,
    paper: paper ? 1 : 0,
  });
}

// =============================================================================
// KRI Snapshot Queries
// =============================================================================

export function insertKRISnapshot(snapshot: {
  timestamp: number;
  fillRate: number;
  partialFillRate: number;
  spreadAvailability: number;
  avgSlippage: number;
  sharpeRatio7d: number;
  depthRatio: number;
  paper?: boolean;
}): number {
  const result = execute(getStmts().insertKRISnapshot!, {
    timestamp: snapshot.timestamp,
    fill_rate: snapshot.fillRate,
    partial_fill_rate: snapshot.partialFillRate,
    spread_availability: snapshot.spreadAvailability,
    avg_slippage: snapshot.avgSlippage,
    sharpe_ratio_7d: snapshot.sharpeRatio7d,
    depth_ratio: snapshot.depthRatio,
    paper: snapshot.paper ? 1 : 0,
  });
  return result.lastInsertRowid as number;
}

export function getRecentKRISnapshots(limit: number = 100, paper: boolean = false): KRISnapshotRow[] {
  return queryAll<KRISnapshotRow>(getStmts().getRecentKRISnapshots!, paper ? 1 : 0, limit);
}

// =============================================================================
// Runtime Config Queries
// =============================================================================

export function getRuntimeConfig(key: string): string | undefined {
  const row = queryOne<RuntimeConfigRow>(getStmts().getRuntimeConfig!, key);
  return row?.value;
}

export function getRuntimeConfigRow(key: string): RuntimeConfigRow | undefined {
  return queryOne<RuntimeConfigRow>(getStmts().getRuntimeConfig!, key);
}

export function getAllRuntimeConfig(): RuntimeConfigRow[] {
  return queryAll<RuntimeConfigRow>(getStmts().getAllRuntimeConfig!);
}

export function setRuntimeConfig(key: string, value: string, description?: string): void {
  execute(getStmts().setRuntimeConfig!, {
    key,
    value,
    description: description ?? null,
  });
}

export function deleteRuntimeConfig(key: string): void {
  getStmts().deleteRuntimeConfig!.run(key);
}

// =============================================================================
// Tracked Markets Queries
// =============================================================================

export function getTrackedMarket(marketId: string): TrackedMarketRow | undefined {
  return queryOne<TrackedMarketRow>(getStmts().getTrackedMarket!, marketId);
}

export function getActiveTrackedMarkets(): TrackedMarketRow[] {
  return queryAll<TrackedMarketRow>(getStmts().getActiveTrackedMarkets!);
}

export function getAllTrackedMarkets(): TrackedMarketRow[] {
  return queryAll<TrackedMarketRow>(getStmts().getAllTrackedMarkets!);
}

export function addTrackedMarket(market: {
  market_id: string;
  condition_id: string;
  token_id_yes: string;
  token_id_no: string;
  slug?: string;
  start_date?: number;  // Unix timestamp when market started
  end_date?: number;  // Unix timestamp when market ends
}): void {
  execute(getStmts().addTrackedMarket!, {
    market_id: market.market_id,
    condition_id: market.condition_id,
    token_id_yes: market.token_id_yes,
    token_id_no: market.token_id_no,
    slug: market.slug ?? null,
    start_date: market.start_date ?? null,
    end_date: market.end_date ?? null,
  });
}

export function updateTrackedMarketEndDate(marketId: string, endDate: number | null): void {
  execute(getStmts().updateTrackedMarketEndDate!, {
    market_id: marketId,
    end_date: endDate,
  });
}

/**
 * Record that an opportunity was detected for a market.
 * This updates last_opportunity_at to current time, giving the market
 * highest priority protection from replacement for 30 days.
 */
export function recordMarketOpportunity(marketId: string): void {
  getStmts().recordMarketOpportunity!.run(marketId);
}

export function removeTrackedMarket(marketId: string): void {
  getStmts().removeTrackedMarket!.run(marketId);
}

export function setTrackedMarketActive(marketId: string, active: boolean): void {
  execute(getStmts().setTrackedMarketActive!, {
    market_id: marketId,
    active: active ? 1 : 0,
  });
}

/**
 * Get the lowest priority market for potential replacement.
 * Priority order (highest to lowest - these are PROTECTED from replacement):
 * 1. Had opportunity detected in last 30 days (HIGHEST protection)
 * 2. New market that ends soon
 * 3. Any market ending soon
 * 4. New market
 * 5. Everything else (lowest priority - best candidates for replacement)
 *
 * @param newMarketMins - Markets added within this many minutes are "new" (default: 120)
 * @param endingSoonMins - Markets ending within this many minutes are "ending soon" (default: 600)
 * Returns the market with lowest priority (best candidate for replacement).
 */
export function getLowestPriorityMarket(
  newMarketMins: number = 120,
  endingSoonMins: number = 600
): TrackedMarketRow | undefined {
  return queryOne<TrackedMarketRow>(getStmts().getLowestPriorityMarket!, {
    newMarketSecs: newMarketMins * 60,
    endingSoonSecs: endingSoonMins * 60,
  });
}

/**
 * Bulk add tracked markets efficiently using a transaction.
 * This is much faster than inserting one at a time for large batches.
 * Uses INSERT OR REPLACE to update existing markets.
 * @returns Number of markets added/updated
 */
export function bulkAddTrackedMarkets(markets: Array<{
  market_id: string;
  condition_id: string;
  token_id_yes: string;
  token_id_no: string;
  slug?: string;
  start_date?: number;
  end_date?: number;
}>): number {
  if (markets.length === 0) return 0;

  let count = 0;
  transaction(() => {
    const stmt = getStmts().addTrackedMarket!;
    for (const market of markets) {
      stmt.run({
        market_id: market.market_id,
        condition_id: market.condition_id,
        token_id_yes: market.token_id_yes,
        token_id_no: market.token_id_no,
        slug: market.slug ?? null,
        start_date: market.start_date ?? null,
        end_date: market.end_date ?? null,
      });
      count++;
    }
  });

  return count;
}

/**
 * Get count of active tracked markets
 */
export function getTrackedMarketsCount(): number {
  const db = getDatabase();
  const result = db.prepare('SELECT COUNT(*) as count FROM tracked_markets WHERE active = 1').get() as { count: number };
  return result.count;
}

/**
 * Get all tracked markets ending within the specified number of days,
 * sorted by end date (soonest first).
 * @param withinDays - Number of days from now
 * @param limit - Maximum number of markets to return (default: 10000)
 */
export function getTrackedMarketsEndingWithin(withinDays: number, limit: number = 10000): TrackedMarketRow[] {
  const db = getDatabase();
  const now = Math.floor(Date.now() / 1000);
  const maxEndDate = now + (withinDays * 24 * 60 * 60);

  return db.prepare(`
    SELECT * FROM tracked_markets
    WHERE active = 1
      AND end_date IS NOT NULL
      AND end_date > ?
      AND end_date <= ?
    ORDER BY end_date ASC
    LIMIT ?
  `).all(now, maxEndDate, limit) as TrackedMarketRow[];
}

/**
 * Mark markets that have already ended as inactive.
 * @returns Number of markets marked inactive
 */
export function markExpiredMarketsInactive(): number {
  const db = getDatabase();
  const now = Math.floor(Date.now() / 1000);
  const result = db.prepare(`
    UPDATE tracked_markets
    SET active = 0
    WHERE active = 1
      AND end_date IS NOT NULL
      AND end_date <= ?
  `).run(now);
  return result.changes;
}

/**
 * Get high priority markets for WebSocket subscription.
 * Returns markets sorted by priority (highest first):
 * 1. Markets with recent opportunities
 * 2. New markets that end soon
 * 3. Markets ending soon
 * 4. New markets
 * 5. Everything else
 *
 * Within same priority tier, markets WITH liquidity are preferred.
 *
 * @param limit - Maximum number of markets to return
 * @param newMarketMins - Markets added within this time are "new" (default: 120)
 * @param endingSoonMins - Markets ending within this time are "ending soon" (default: 600)
 */
export function getHighPriorityMarkets(
  limit: number,
  newMarketMins: number = 120,
  endingSoonMins: number = 600
): TrackedMarketRow[] {
  const db = getDatabase();
  const newMarketSecs = newMarketMins * 60;
  const endingSoonSecs = endingSoonMins * 60;

  return db.prepare(`
    SELECT * FROM tracked_markets
    WHERE active = 1
    ORDER BY
      CASE
        -- Priority 1: Had opportunity in last 30 days (highest - score 4)
        WHEN last_opportunity_at IS NOT NULL
             AND (unixepoch() - last_opportunity_at) <= 2592000
        THEN 4

        -- Priority 2: New AND ending soon (score 3)
        WHEN (unixepoch() - added_at) <= ?
             AND end_date IS NOT NULL
             AND (end_date - unixepoch()) <= ?
             AND (end_date - unixepoch()) > 0
        THEN 3

        -- Priority 3: Ending soon (score 2)
        WHEN end_date IS NOT NULL
             AND (end_date - unixepoch()) <= ?
             AND (end_date - unixepoch()) > 0
        THEN 2

        -- Priority 4: New market (score 1)
        WHEN (unixepoch() - added_at) <= ?
        THEN 1

        -- Priority 5: Everything else (lowest - score 0)
        ELSE 0
      END DESC,
      -- Within same priority tier, prefer markets WITH liquidity
      has_liquidity DESC,
      -- Then prefer markets ending sooner
      CASE WHEN end_date IS NULL THEN 2147483647 ELSE end_date END ASC,
      -- Then newer markets first
      added_at DESC
    LIMIT ?
  `).all(newMarketSecs, endingSoonSecs, endingSoonSecs, newMarketSecs, limit) as TrackedMarketRow[];
}

/**
 * Check if a market exists in tracked_markets (regardless of active status)
 */
export function isMarketTracked(marketId: string): boolean {
  const db = getDatabase();
  const result = db.prepare('SELECT 1 FROM tracked_markets WHERE market_id = ? LIMIT 1').get(marketId);
  return result !== undefined;
}

/**
 * Update liquidity status for a single market.
 * @param marketId - The market ID
 * @param hasLiquidity - true if both YES and NO tokens have bids and asks
 */
export function updateMarketLiquidity(marketId: string, hasLiquidity: boolean): void {
  execute(getStmts().updateMarketLiquidity!, {
    market_id: marketId,
    has_liquidity: hasLiquidity ? 1 : 0,
  });
}

/**
 * Bulk update liquidity status for multiple markets efficiently.
 * Uses a transaction for better performance.
 * @param updates - Array of {marketId, hasLiquidity} objects
 * @returns Number of markets updated
 */
export function bulkUpdateMarketLiquidity(updates: Array<{
  marketId: string;
  hasLiquidity: boolean;
}>): number {
  if (updates.length === 0) return 0;

  let count = 0;
  transaction(() => {
    const stmt = getStmts().updateMarketLiquidity!;
    for (const update of updates) {
      stmt.run({
        market_id: update.marketId,
        has_liquidity: update.hasLiquidity ? 1 : 0,
      });
      count++;
    }
  });

  return count;
}

