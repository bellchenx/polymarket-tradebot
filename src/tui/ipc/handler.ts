/**
 * IPC Request Handler
 *
 * Handles incoming IPC requests from TUI clients.
 */

import { EventEmitter } from 'events';
import type { IPCServer } from './server.js';
import type { IPCRequest, IPCResponse, AppState, MarketTick, CushionData } from './protocol.js';
import {
  getBotState,
  setBotState,
  getAllPositions,
  getOpenOrders,
  getDailyPnl,
  getTodayDateString,
  getActiveTrackedMarkets,
  getUnacknowledgedAlerts,
  acknowledgeAlert as dbAcknowledgeAlert,
  insertEvent,
  getRuntimeConfig,
  setRuntimeConfig,
} from '../../db/queries.js';
import { isPaperMode, getConfig } from '../../config.js';
import { getClobWSClient } from '../../clients/clob-ws.js';
import { getOrderBookManager } from '../../core/book.js';
import { metrics } from '../../perf/index.js';

// Track last prices for change calculation
const lastPrices = new Map<string, number>();

// Global event emitter for handler events (like restart)
export const handlerEvents = new EventEmitter();

// Reference to the IPC server for broadcasting
let ipcServerRef: IPCServer | null = null;

/**
 * Broadcast an info message to all connected TUI clients
 */
export function broadcastInfo(message: string): void {
  if (ipcServerRef) {
    ipcServerRef.notifyAll({ type: 'INFO', message });
  }
}

/**
 * Attach request handlers to an IPC server
 */
export function attachRequestHandler(server: IPCServer): void {
  // Store reference for broadcasting
  ipcServerRef = server;

  server.on('request', (_socket, request, respond) => {
    try {
      const response = handleRequest(request);
      respond(response);
    } catch (error) {
      respond({
        type: 'ERROR',
        code: 'HANDLER_ERROR',
        message: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  });

  // Wire up WebSocket market events to broadcast to TUI clients
  try {
    const wsClient = getClobWSClient();

    // Forward price changes as market ticks
    wsClient.on('price_change', (msg: { asset_id: string; price: string }) => {
      const price = parseFloat(msg.price);
      const lastPrice = lastPrices.get(msg.asset_id);
      const change = lastPrice !== undefined ? price - lastPrice : undefined;
      lastPrices.set(msg.asset_id, price);

      const tick: MarketTick = {
        asset_id: msg.asset_id,
        price,
        change,
        timestamp: Date.now(),
      };
      server.broadcast('state', { type: 'MARKET_TICK', tick });
    });

    // Forward best bid/ask updates
    wsClient.on('best_bid_ask', (msg: { asset_id: string; bid?: string; ask?: string }) => {
      if (msg.bid) {
        const tick: MarketTick = {
          asset_id: msg.asset_id,
          price: parseFloat(msg.bid),
          side: 'bid',
          timestamp: Date.now(),
        };
        server.broadcast('state', { type: 'MARKET_TICK', tick });
      }
    });

    // Forward last trade prices
    wsClient.on('last_trade_price', (msg: { asset_id: string; price: string }) => {
      const tick: MarketTick = {
        asset_id: msg.asset_id,
        price: parseFloat(msg.price),
        timestamp: Date.now(),
      };
      server.broadcast('state', { type: 'MARKET_TICK', tick });
    });
  } catch {
    // WebSocket client may not be available in all contexts
  }
}

/**
 * Handle an individual request
 */
function handleRequest(request: IPCRequest): IPCResponse {
  switch (request.type) {
    case 'PING':
      return { type: 'PONG', timestamp: Date.now() };

    case 'GET_STATE':
      return { type: 'STATE', state: buildAppState() };

    case 'GET_METRICS': {
      const snapshot = metrics.getSnapshot();
      // Add WebSocket invalid message samples for debugging
      try {
        const wsClient = getClobWSClient();
        snapshot.wsInvalidSamples = wsClient.getInvalidSamples();
      } catch {
        // WebSocket client may not be available
      }
      return {
        type: 'METRICS',
        metrics: snapshot,
      };
    }

    case 'GET_CONFIG':
      return {
        type: 'CONFIG',
        config: {
          'strategy.cushionMin': parseFloat(getRuntimeConfig('strategy.cushionMin') ?? '0.005'),
          'strategy.maxPosition': parseFloat(getRuntimeConfig('strategy.maxPosition') ?? '1000'),
          'strategy.depthUsageRatio': parseFloat(getRuntimeConfig('strategy.depthUsageRatio') ?? '0.8'),
          'strategy.maxSharesPerTrade': parseFloat(getRuntimeConfig('strategy.maxSharesPerTrade') ?? '1000'),
          'strategy.maxMarketsToTrack': parseFloat(getRuntimeConfig('strategy.maxMarketsToTrack') ?? '1000'),
          'strategy.syncWithinDays': parseFloat(getRuntimeConfig('strategy.syncWithinDays') ?? '365'),
          'strategy.monitorLimit': parseFloat(getRuntimeConfig('strategy.monitorLimit') ?? '1000'),
          'strategy.tagId': getRuntimeConfig('strategy.tagId') ?? '',
          'strategy.marketFilterMode': getRuntimeConfig('strategy.marketFilterMode') ?? 'all',
          'strategy.marketNewWithinMins': parseFloat(getRuntimeConfig('strategy.marketNewWithinMins') ?? '10080'),
          'strategy.marketEndingSoonMins': parseFloat(getRuntimeConfig('strategy.marketEndingSoonMins') ?? '10080'),
          'priority.newMarketMins': parseFloat(getRuntimeConfig('priority.newMarketMins') ?? '120'),
          'priority.endingSoonMins': parseFloat(getRuntimeConfig('priority.endingSoonMins') ?? '600'),
          'risk.maxDailyLoss': parseFloat(getRuntimeConfig('risk.maxDailyLoss') ?? '200'),
          'risk.maxOrderRate': parseFloat(getRuntimeConfig('risk.maxOrderRate') ?? '10'),
          'risk.maxConsecutiveLosses': parseFloat(getRuntimeConfig('risk.maxConsecutiveLosses') ?? '5'),
          'tui.refreshInterval': parseFloat(getRuntimeConfig('tui.refreshInterval') ?? '1000'),
        },
      };

    case 'GET_CUSHIONS': {
      const config = getConfig();
      const feeRate = config.strategy.feeRate;
      const cushionMin = config.strategy.cushionMin;
      const trackedMarkets = getActiveTrackedMarkets();
      const cushions: CushionData[] = [];

      try {
        const bookManager = getOrderBookManager();
        for (const market of trackedMarkets) {
          const spread = bookManager.calculateCombinedSpread(
            market.token_id_yes,
            market.token_id_no
          );

          const slug = market.slug ?? market.market_id;
          if (spread) {
            const effectiveCushion = spread.cushion - feeRate;
            cushions.push({
              marketId: market.market_id,
              slug,
              yesAsk: spread.yesAsk,
              noAsk: spread.noAsk,
              combinedAsk: spread.combinedAsk,
              cushion: spread.cushion,
              effectiveCushion,
              meetsThreshold: effectiveCushion >= cushionMin,
            });
          } else {
            // No order book data for this market
            cushions.push({
              marketId: market.market_id,
              slug,
              yesAsk: 0,
              noAsk: 0,
              combinedAsk: 0,
              cushion: 0,
              effectiveCushion: 0,
              meetsThreshold: false,
            });
          }
        }
      } catch {
        // Order book manager may not be initialized
      }

      return {
        type: 'CUSHIONS',
        cushions,
        feeRate,
        cushionMin,
      };
    }

    case 'GET_ORDERBOOK':
      // TODO: Get orderbook from OrderBookManager
      return {
        type: 'ORDERBOOK',
        orderbook: {
          marketId: request.marketId,
          bids: [],
          asks: [],
          timestamp: Date.now(),
        },
      };

    case 'GET_KRI_HISTORY':
      // TODO: Implement KRI history query
      return { type: 'KRI_HISTORY', snapshots: [] };

    case 'HALT': {
      const reason = request.reason ?? 'Halted via TUI';
      setBotState('halted', 'true');
      setBotState('halted_at', new Date().toISOString());
      insertEvent({
        event_type: 'HALT',
        entity_type: 'bot',
        entity_id: null,
        payload: JSON.stringify({ reason, source: 'tui' }),
      });
      return { type: 'OK', message: `Halted: ${reason}` };
    }

    case 'RESUME':
      setBotState('halted', 'false');
      setBotState('resumed_at', new Date().toISOString());
      insertEvent({
        event_type: 'RESUME',
        entity_type: 'bot',
        entity_id: null,
        payload: JSON.stringify({ source: 'tui' }),
      });
      return { type: 'OK', message: 'Resumed' };

    case 'RESTART':
      insertEvent({
        event_type: 'RESTART',
        entity_type: 'bot',
        entity_id: null,
        payload: JSON.stringify({ source: 'tui' }),
      });
      // Emit restart event - the CLI will handle the actual restart
      setImmediate(() => handlerEvents.emit('restart'));
      return { type: 'OK', message: 'Restarting bot...' };

    case 'UPDATE_CONFIG':
      setRuntimeConfig(request.key, request.value);
      return { type: 'OK', message: `Updated ${request.key}` };

    case 'ADD_MARKET':
      // TODO: Implement market discovery and addition
      return { type: 'ERROR', code: 'NOT_IMPLEMENTED', message: 'Market discovery not yet implemented' };

    case 'REMOVE_MARKET':
      // TODO: Implement market removal
      return { type: 'ERROR', code: 'NOT_IMPLEMENTED', message: 'Market removal not yet implemented' };

    case 'CLOSE_POSITION':
      // TODO: Implement position closing
      return { type: 'ERROR', code: 'NOT_IMPLEMENTED', message: 'Position closing not yet implemented' };

    case 'ACKNOWLEDGE_ALERT':
      dbAcknowledgeAlert(request.alertId);
      return { type: 'OK', message: `Alert ${request.alertId} acknowledged` };

    case 'SUBSCRIBE':
    case 'UNSUBSCRIBE':
      // These are handled internally by the server
      return { type: 'OK' };

    default:
      return { type: 'ERROR', code: 'UNKNOWN_REQUEST', message: 'Unknown request type' };
  }
}

/**
 * Build the current app state from database
 */
function buildAppState(): AppState {
  const config = getConfig();
  const paper = isPaperMode(config);
  const startedAtStr = getBotState('started_at');

  return {
    mode: 'unified',
    connected: true,
    running: getBotState('running') === 'true',
    halted: getBotState('halted') === 'true',
    paper,
    dryRun: process.env.DRY_RUN === 'true',
    startedAt: startedAtStr ? new Date(startedAtStr).getTime() : null,
    positions: getAllPositions(paper).map((p) => ({
      ...p,
      unrealized_pnl: 0, // TODO: Calculate from current prices
      current_price: 0,
    })),
    openOrders: getOpenOrders(paper),
    dailyPnl: getDailyPnl(getTodayDateString(), paper) ?? null,
    circuitBreakers: [], // TODO: Get from circuit breaker manager
    alerts: getUnacknowledgedAlerts(10),
    trackedMarkets: getActiveTrackedMarkets().map((m) => m.market_id),
  };
}
