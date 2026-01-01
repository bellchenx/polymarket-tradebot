/**
 * Unit Tests for Database Queries
 *
 * Tests CRUD operations for all database tables.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { initDatabase, closeDatabase, getDatabase } from '../../src/db/index.js';
import {
  insertMarket,
  getMarket,
  getActiveMarkets,
  updateMarketActive,
  insertOrder,
  getOrder,
  getOpenOrders,
  updateOrderStatus,
  updateOrderFill,
  insertFill,
  getFillsByOrder,
  upsertPosition,
  getPosition,
  getAllPositions,
  insertAlert,
  getUnacknowledgedAlerts,
  acknowledgeAlert,
  insertEvent,
  getRecentEvents,
  getBotState,
  setBotState,
  getDailyPnl,
  upsertDailyPnl,
  insertKRISnapshot,
  getRecentKRISnapshots,
  clearStatementsCache,
} from '../../src/db/queries.js';

describe('Database Queries', () => {
  beforeEach(() => {
    process.env.DATABASE_PATH = ':memory:';
    initDatabase();
    clearStatementsCache();

    // Clean up all tables before each test
    const db = getDatabase();
    db.exec('DELETE FROM fills');
    db.exec('DELETE FROM orders');
    db.exec('DELETE FROM positions');
    db.exec('DELETE FROM markets');
    db.exec('DELETE FROM alerts');
    db.exec('DELETE FROM events');
    db.exec('DELETE FROM bot_state');
    db.exec('DELETE FROM daily_pnl');
    db.exec('DELETE FROM kri_snapshots');
  });

  afterEach(() => {
    closeDatabase();
  });

  describe('Market Queries', () => {
    it('should insert and retrieve a market', () => {
      insertMarket({
        id: 'test-market-1',
        condition_id: 'cond-1',
        token_id_yes: 'yes-1',
        token_id_no: 'no-1',
        slug: 'test-slug',
        question: 'Test question?',
        end_date: Date.now() + 86400000,
        tags: 'test,crypto',
        neg_risk: 0,
        tick_size: 0.01,
        min_order_size: 5,
        active: 1,
      });

      const market = getMarket('test-market-1');
      expect(market).toBeDefined();
      expect(market!.condition_id).toBe('cond-1');
      expect(market!.slug).toBe('test-slug');
      expect(market!.active).toBe(1);
    });

    it('should return undefined for non-existent market', () => {
      const market = getMarket('non-existent');
      expect(market).toBeUndefined();
    });

    it('should get only active markets', () => {
      insertMarket({
        id: 'active-market',
        condition_id: 'cond-1',
        token_id_yes: 'yes-1',
        token_id_no: 'no-1',
        slug: null,
        question: null,
        end_date: null,
        tags: null,
        neg_risk: 0,
        tick_size: null,
        min_order_size: null,
        active: 1,
      });

      insertMarket({
        id: 'inactive-market',
        condition_id: 'cond-2',
        token_id_yes: 'yes-2',
        token_id_no: 'no-2',
        slug: null,
        question: null,
        end_date: null,
        tags: null,
        neg_risk: 0,
        tick_size: null,
        min_order_size: null,
        active: 0,
      });

      const activeMarkets = getActiveMarkets();
      expect(activeMarkets).toHaveLength(1);
      expect(activeMarkets[0].id).toBe('active-market');
    });

    it('should update market active status', () => {
      insertMarket({
        id: 'market-to-update',
        condition_id: 'cond-1',
        token_id_yes: 'yes-1',
        token_id_no: 'no-1',
        slug: null,
        question: null,
        end_date: null,
        tags: null,
        neg_risk: 0,
        tick_size: null,
        min_order_size: null,
        active: 1,
      });

      updateMarketActive('market-to-update', false);

      const market = getMarket('market-to-update');
      expect(market!.active).toBe(0);
    });

    it('should upsert market (update on conflict)', () => {
      insertMarket({
        id: 'upsert-market',
        condition_id: 'cond-1',
        token_id_yes: 'yes-1',
        token_id_no: 'no-1',
        slug: 'old-slug',
        question: null,
        end_date: null,
        tags: null,
        neg_risk: 0,
        tick_size: null,
        min_order_size: null,
        active: 1,
      });

      // Insert again with different data
      insertMarket({
        id: 'upsert-market',
        condition_id: 'cond-1',
        token_id_yes: 'yes-1',
        token_id_no: 'no-1',
        slug: 'new-slug',
        question: 'Updated question?',
        end_date: null,
        tags: 'updated',
        neg_risk: 1,
        tick_size: 0.001,
        min_order_size: 10,
        active: 0,
      });

      const market = getMarket('upsert-market');
      expect(market!.slug).toBe('new-slug');
      expect(market!.question).toBe('Updated question?');
      expect(market!.neg_risk).toBe(1);
    });
  });

  describe('Order Queries', () => {
    // Helper to create a market for foreign key constraint
    const setupMarket = () => {
      insertMarket({
        id: 'market-1',
        condition_id: 'cond-1',
        token_id_yes: 'yes-1',
        token_id_no: 'no-1',
        slug: null,
        question: null,
        end_date: null,
        tags: null,
        neg_risk: 0,
        tick_size: null,
        min_order_size: null,
        active: 1,
      });
    };

    it('should insert and retrieve an order', () => {
      setupMarket();

      insertOrder({
        id: 'order-1',
        market_id: 'market-1',
        polymarket_order_id: 'pm-order-1',
        side: 'BUY',
        outcome: 'YES',
        price: 0.50,
        size: 100,
        filled_size: 0,
        order_type: 'FAK',
        status: 'pending',
        strategy: 'test-strategy',
        hash: 'hash123',
        paper: 1,
      });

      const order = getOrder('order-1');
      expect(order).toBeDefined();
      expect(order!.market_id).toBe('market-1');
      expect(order!.side).toBe('BUY');
      expect(order!.price).toBe(0.50);
      expect(order!.paper).toBe(1);
    });

    it('should get open orders by paper mode', () => {
      setupMarket();

      insertOrder({
        id: 'paper-order',
        market_id: 'market-1',
        polymarket_order_id: null,
        side: 'BUY',
        outcome: 'YES',
        price: 0.50,
        size: 100,
        filled_size: 0,
        order_type: 'FAK',
        status: 'open',
        strategy: null,
        hash: null,
        paper: 1,
      });

      insertOrder({
        id: 'live-order',
        market_id: 'market-1',
        polymarket_order_id: null,
        side: 'BUY',
        outcome: 'YES',
        price: 0.50,
        size: 100,
        filled_size: 0,
        order_type: 'FAK',
        status: 'open',
        strategy: null,
        hash: null,
        paper: 0,
      });

      const paperOrders = getOpenOrders(true);
      const liveOrders = getOpenOrders(false);

      expect(paperOrders).toHaveLength(1);
      expect(paperOrders[0].id).toBe('paper-order');

      expect(liveOrders).toHaveLength(1);
      expect(liveOrders[0].id).toBe('live-order');
    });

    it('should update order status', () => {
      setupMarket();

      insertOrder({
        id: 'order-to-update',
        market_id: 'market-1',
        polymarket_order_id: null,
        side: 'BUY',
        outcome: 'YES',
        price: 0.50,
        size: 100,
        filled_size: 0,
        order_type: 'FAK',
        status: 'pending',
        strategy: null,
        hash: null,
        paper: 1,
      });

      updateOrderStatus('order-to-update', 'filled', 'pm-123');

      const order = getOrder('order-to-update');
      expect(order!.status).toBe('filled');
      expect(order!.polymarket_order_id).toBe('pm-123');
    });

    it('should update order fill', () => {
      setupMarket();

      insertOrder({
        id: 'order-to-fill',
        market_id: 'market-1',
        polymarket_order_id: null,
        side: 'BUY',
        outcome: 'YES',
        price: 0.50,
        size: 100,
        filled_size: 0,
        order_type: 'FAK',
        status: 'open',
        strategy: null,
        hash: null,
        paper: 1,
      });

      updateOrderFill('order-to-fill', 50, 'partial');

      const order = getOrder('order-to-fill');
      expect(order!.filled_size).toBe(50);
      expect(order!.status).toBe('partial');
    });
  });

  describe('Fill Queries', () => {
    // Helper to set up market and order for foreign key constraints
    const setupOrderForFills = () => {
      insertMarket({
        id: 'market-1',
        condition_id: 'cond-1',
        token_id_yes: 'yes-1',
        token_id_no: 'no-1',
        slug: null,
        question: null,
        end_date: null,
        tags: null,
        neg_risk: 0,
        tick_size: null,
        min_order_size: null,
        active: 1,
      });
      insertOrder({
        id: 'order-1',
        market_id: 'market-1',
        polymarket_order_id: null,
        side: 'BUY',
        outcome: 'YES',
        price: 0.50,
        size: 150,
        filled_size: 0,
        order_type: 'FAK',
        status: 'open',
        strategy: null,
        hash: null,
        paper: 1,
      });
    };

    it('should insert and retrieve fills', () => {
      setupOrderForFills();

      insertFill({
        order_id: 'order-1',
        price: 0.50,
        size: 100,
        fee: 1.0,
      });

      insertFill({
        order_id: 'order-1',
        price: 0.51,
        size: 50,
        fee: 0.5,
      });

      const fills = getFillsByOrder('order-1');
      expect(fills).toHaveLength(2);
      expect(fills[0].price).toBe(0.50);
      expect(fills[1].price).toBe(0.51);
    });

    it('should return empty array for order with no fills', () => {
      const fills = getFillsByOrder('non-existent-order');
      expect(fills).toHaveLength(0);
    });
  });

  describe('Position Queries', () => {
    it('should upsert and retrieve position', () => {
      upsertPosition({
        market_id: 'market-1',
        outcome: 'YES',
        size: 100,
        avg_entry_price: 0.50,
        realized_pnl: 0,
        paper: 1,
      });

      const position = getPosition('market-1', 'YES', true);
      expect(position).toBeDefined();
      expect(position!.size).toBe(100);
      expect(position!.avg_entry_price).toBe(0.50);
    });

    it('should update position on conflict', () => {
      upsertPosition({
        market_id: 'market-1',
        outcome: 'YES',
        size: 100,
        avg_entry_price: 0.50,
        realized_pnl: 0,
        paper: 1,
      });

      upsertPosition({
        market_id: 'market-1',
        outcome: 'YES',
        size: 200,
        avg_entry_price: 0.45,
        realized_pnl: 10,
        paper: 1,
      });

      const position = getPosition('market-1', 'YES', true);
      expect(position!.size).toBe(200);
      expect(position!.avg_entry_price).toBe(0.45);
      expect(position!.realized_pnl).toBe(10);
    });

    it('should get all positions by paper mode', () => {
      upsertPosition({
        market_id: 'market-1',
        outcome: 'YES',
        size: 100,
        avg_entry_price: 0.50,
        realized_pnl: 0,
        paper: 1,
      });

      upsertPosition({
        market_id: 'market-1',
        outcome: 'NO',
        size: 50,
        avg_entry_price: 0.40,
        realized_pnl: 5,
        paper: 1,
      });

      upsertPosition({
        market_id: 'market-2',
        outcome: 'YES',
        size: 75,
        avg_entry_price: 0.60,
        realized_pnl: 0,
        paper: 0,
      });

      const paperPositions = getAllPositions(true);
      const livePositions = getAllPositions(false);

      expect(paperPositions).toHaveLength(2);
      expect(livePositions).toHaveLength(1);
    });
  });

  describe('Alert Queries', () => {
    it('should insert and retrieve alerts', () => {
      const id = insertAlert({
        severity: 'warning',
        code: 'TEST_ALERT',
        title: 'Test Alert',
        body: 'This is a test alert',
        context: '{"key": "value"}',
        strategy: 'test-strategy',
      });

      expect(id).toBeGreaterThan(0);

      const alerts = getUnacknowledgedAlerts(10);
      expect(alerts).toHaveLength(1);
      expect(alerts[0].code).toBe('TEST_ALERT');
      expect(alerts[0].acknowledged).toBe(0);
    });

    it('should acknowledge alert', () => {
      const id = insertAlert({
        severity: 'critical',
        code: 'CRITICAL_ALERT',
        title: 'Critical Alert',
        body: null,
        context: null,
        strategy: null,
      });

      acknowledgeAlert(id);

      const alerts = getUnacknowledgedAlerts(10);
      expect(alerts).toHaveLength(0);
    });

    it('should limit alert results', () => {
      for (let i = 0; i < 10; i++) {
        insertAlert({
          severity: 'info',
          code: `ALERT_${i}`,
          title: `Alert ${i}`,
          body: null,
          context: null,
          strategy: null,
        });
      }

      const alerts = getUnacknowledgedAlerts(5);
      expect(alerts).toHaveLength(5);
    });
  });

  describe('Event Queries', () => {
    it('should insert and retrieve events', () => {
      const id = insertEvent({
        event_type: 'order_placed',
        entity_type: 'order',
        entity_id: 'order-123',
        payload: '{"price": 0.50}',
      });

      expect(id).toBeGreaterThan(0);

      const events = getRecentEvents(10);
      expect(events).toHaveLength(1);
      expect(events[0].event_type).toBe('order_placed');
      expect(events[0].payload).toBe('{"price": 0.50}');
    });

    it('should limit event results', () => {
      for (let i = 0; i < 10; i++) {
        insertEvent({
          event_type: `event_${i}`,
          entity_type: 'test',
          entity_id: `entity-${i}`,
          payload: null,
        });
      }

      const events = getRecentEvents(3);
      expect(events).toHaveLength(3);
    });
  });

  describe('Bot State Queries', () => {
    it('should set and get bot state', () => {
      setBotState('running', 'true');
      setBotState('mode', 'paper');

      expect(getBotState('running')).toBe('true');
      expect(getBotState('mode')).toBe('paper');
    });

    it('should return undefined for non-existent state', () => {
      expect(getBotState('non-existent')).toBeUndefined();
    });

    it('should update state on conflict', () => {
      setBotState('test_key', 'value1');
      setBotState('test_key', 'value2');

      expect(getBotState('test_key')).toBe('value2');
    });
  });

  describe('Daily PnL Queries', () => {
    it('should upsert and get daily PnL', () => {
      upsertDailyPnl('2024-01-15', 100.50, 25.00, 10, 7, 3, true);

      const pnl = getDailyPnl('2024-01-15', true);
      expect(pnl).toBeDefined();
      expect(pnl!.realized_pnl).toBe(100.50);
      expect(pnl!.unrealized_pnl).toBe(25.00);
      expect(pnl!.trades_count).toBe(10);
      expect(pnl!.win_count).toBe(7);
      expect(pnl!.loss_count).toBe(3);
    });

    it('should update daily PnL on conflict', () => {
      upsertDailyPnl('2024-01-15', 50.00, 10.00, 5, 3, 2, true);
      upsertDailyPnl('2024-01-15', 150.00, 30.00, 15, 10, 5, true);

      const pnl = getDailyPnl('2024-01-15', true);
      expect(pnl!.realized_pnl).toBe(150.00);
      expect(pnl!.trades_count).toBe(15);
    });

    it('should store paper flag in daily PnL', () => {
      // Note: Schema has date as PRIMARY KEY only, so paper/live for same date
      // would overwrite. This test verifies the paper flag is stored.
      upsertDailyPnl('2024-01-15', 100.00, 0, 5, 3, 2, true);

      const pnl = getDailyPnl('2024-01-15', true);
      expect(pnl).toBeDefined();
      expect(pnl!.realized_pnl).toBe(100.00);
      expect(pnl!.paper).toBe(1);
    });
  });

  describe('KRI Snapshot Queries', () => {
    it('should insert and retrieve KRI snapshots', () => {
      const id = insertKRISnapshot({
        timestamp: Date.now(),
        fillRate: 0.95,
        partialFillRate: 0.10,
        spreadAvailability: 0.80,
        avgSlippage: 0.002,
        sharpeRatio7d: 1.5,
        depthRatio: 2.0,
        paper: true,
      });

      expect(id).toBeGreaterThan(0);

      const snapshots = getRecentKRISnapshots(10, true);
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0].fill_rate).toBe(0.95);
      expect(snapshots[0].sharpe_ratio_7d).toBe(1.5);
    });

    it('should limit and order snapshots by timestamp', () => {
      const now = Date.now();

      for (let i = 0; i < 5; i++) {
        insertKRISnapshot({
          timestamp: now - (5 - i) * 1000, // Older first
          fillRate: 0.90 + i * 0.01,
          partialFillRate: 0.10,
          spreadAvailability: 0.80,
          avgSlippage: 0.002,
          sharpeRatio7d: 1.0 + i * 0.1,
          depthRatio: 2.0,
          paper: true,
        });
      }

      const snapshots = getRecentKRISnapshots(3, true);
      expect(snapshots).toHaveLength(3);

      // Should be ordered by timestamp DESC (most recent first)
      expect(snapshots[0].fill_rate).toBeCloseTo(0.94, 4);
      expect(snapshots[1].fill_rate).toBeCloseTo(0.93, 4);
      expect(snapshots[2].fill_rate).toBeCloseTo(0.92, 4);
    });
  });
});
