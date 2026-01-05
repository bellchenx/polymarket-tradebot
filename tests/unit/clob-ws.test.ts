/**
 * Unit Tests for CLOB WebSocket Client
 *
 * Tests connection management, message handling, and subscription logic.
 * Note: These tests mock the WebSocket connection since we're testing client logic.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'events';

// Mock the WebSocket module
const MockWebSocket = vi.fn();
MockWebSocket.prototype = Object.create(EventEmitter.prototype);
MockWebSocket.prototype.send = vi.fn();
MockWebSocket.prototype.close = vi.fn();
MockWebSocket.prototype.ping = vi.fn();

vi.mock('ws', () => ({
  default: MockWebSocket,
}));

// Mock the auth module
vi.mock('../../src/clients/auth.js', () => ({
  getWSAuthCredentials: vi.fn().mockReturnValue({
    apiKey: 'test-api-key',
    secret: 'test-secret',
    passphrase: 'test-passphrase',
  }),
}));

// Mock the config module
vi.mock('../../src/config.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/config.js')>();
  return {
    ...original,
    CLOB_WS_URL: 'wss://test-ws.polymarket.com',
  };
});

describe('ClobWSClient', () => {
  let ClobWSClient: typeof import('../../src/clients/clob-ws.js').ClobWSClient;
  let resetClobWSClient: typeof import('../../src/clients/clob-ws.js').resetClobWSClient;

  beforeEach(async () => {
    vi.clearAllMocks();
    MockWebSocket.mockClear();
    MockWebSocket.prototype.send.mockClear();
    MockWebSocket.prototype.close.mockClear();

    // Dynamic import to get fresh module
    const module = await import('../../src/clients/clob-ws.js');
    ClobWSClient = module.ClobWSClient;
    resetClobWSClient = module.resetClobWSClient;
    resetClobWSClient();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('Constructor', () => {
    it('should create client with default options', () => {
      const client = new ClobWSClient();
      expect(client).toBeDefined();
      expect(typeof client.connectMarket).toBe('function');
      expect(typeof client.disconnect).toBe('function');
    });

    it('should create client with custom options', () => {
      const client = new ClobWSClient({
        marketUrl: 'wss://custom-market.example.com',
        userUrl: 'wss://custom-user.example.com',
        reconnectDelay: 5000,
        maxReconnectDelay: 60000,
        heartbeatInterval: 10000,
      });
      expect(client).toBeDefined();
    });
  });

  describe('Connection Status', () => {
    it('should start disconnected', () => {
      const client = new ClobWSClient();
      const status = client.getStatus();
      expect(status.market).toBe('disconnected');
      expect(status.user).toBe('disconnected');
    });

    it('should return empty subscribed assets when disconnected', () => {
      const client = new ClobWSClient();
      const assets = client.getSubscribedAssets();
      expect(assets).toHaveLength(0);
    });
  });

  describe('Disconnect', () => {
    it('should disconnect without error when not connected', () => {
      const client = new ClobWSClient();
      expect(() => client.disconnect()).not.toThrow();
    });

    it('should clear subscribed assets on disconnect', async () => {
      const client = new ClobWSClient();
      client.disconnect();
      expect(client.getSubscribedAssets()).toHaveLength(0);
    });
  });

  describe('Event Emitter', () => {
    it('should be an EventEmitter', () => {
      const client = new ClobWSClient();
      expect(typeof client.on).toBe('function');
      expect(typeof client.emit).toBe('function');
      expect(typeof client.removeAllListeners).toBe('function');
    });

    it('should emit events correctly', () => {
      const client = new ClobWSClient();
      const callback = vi.fn();

      client.on('test_event', callback);
      client.emit('test_event', { data: 'test' });

      expect(callback).toHaveBeenCalledWith({ data: 'test' });
    });
  });

  describe('Message Parsing', () => {
    it('should export parseWSMessage function', async () => {
      const { parseWSMessage } = await import('../../src/clients/types.js');
      expect(typeof parseWSMessage).toBe('function');
    });

    it('should parse valid book message', async () => {
      const { parseWSMessage } = await import('../../src/clients/types.js');

      const bookMessage = {
        event_type: 'book',
        asset_id: 'test-token-123',
        market: 'test-market',
        hash: 'abc123',
        timestamp: new Date().toISOString(),
        bids: [{ price: '0.50', size: '100' }],
        asks: [{ price: '0.55', size: '100' }],
      };

      const parsed = parseWSMessage(bookMessage);
      expect(parsed).not.toBeNull();
      expect(parsed?.event_type).toBe('book');
    });

    it('should parse valid price_change message', async () => {
      const { parseWSMessage } = await import('../../src/clients/types.js');

      const priceChangeMessage = {
        event_type: 'price_change',
        market: 'test-market',
        timestamp: new Date().toISOString(),
        price_changes: [
          {
            asset_id: 'test-token-123',
            price: '0.55',
            side: 'BUY',
            size: '100',
            hash: 'abc123',
            best_bid: '0.50',
            best_ask: '0.55',
          },
        ],
      };

      const parsed = parseWSMessage(priceChangeMessage);
      expect(parsed).not.toBeNull();
      expect(parsed?.event_type).toBe('price_change');
    });

    it('should parse valid tick_size_change message', async () => {
      const { parseWSMessage } = await import('../../src/clients/types.js');

      const tickSizeMessage = {
        event_type: 'tick_size_change',
        asset_id: 'test-token-123',
        market: 'test-market',
        old_tick_size: '0.01',
        new_tick_size: '0.001',
        timestamp: new Date().toISOString(),
      };

      const parsed = parseWSMessage(tickSizeMessage);
      expect(parsed).not.toBeNull();
      expect(parsed?.event_type).toBe('tick_size_change');
    });

    it('should parse connected message', async () => {
      const { parseWSMessage } = await import('../../src/clients/types.js');

      const connectedMessage = {
        event_type: 'connected',
      };

      const parsed = parseWSMessage(connectedMessage);
      expect(parsed).not.toBeNull();
      expect(parsed?.event_type).toBe('connected');
    });

    it('should parse error message', async () => {
      const { parseWSMessage } = await import('../../src/clients/types.js');

      const errorMessage = {
        event_type: 'error',
        message: 'Test error',
      };

      const parsed = parseWSMessage(errorMessage);
      expect(parsed).not.toBeNull();
      expect(parsed?.event_type).toBe('error');
    });

    it('should return null for invalid message', async () => {
      const { parseWSMessage } = await import('../../src/clients/types.js');

      const invalidMessage = {
        invalid: 'data',
      };

      const parsed = parseWSMessage(invalidMessage);
      expect(parsed).toBeNull();
    });
  });
});

describe('WebSocket Message Types', () => {
  it('should export WSBookMessage type', async () => {
    const types = await import('../../src/clients/types.js');
    // Type check - this tests that the type exists at compile time
    const bookMsg: import('../../src/clients/types.js').WSBookMessage = {
      event_type: 'book',
      asset_id: 'test',
      market: 'test-market',
      hash: 'abc',
      timestamp: new Date().toISOString(),
      bids: [],
      asks: [],
    };
    expect(bookMsg.event_type).toBe('book');
  });

  it('should export WSPriceChangeMessage type', async () => {
    const types = await import('../../src/clients/types.js');
    const priceMsg: import('../../src/clients/types.js').WSPriceChangeMessage = {
      event_type: 'price_change',
      market: 'test-market',
      timestamp: new Date().toISOString(),
      price_changes: [{
        asset_id: 'test',
        price: '0.50',
        side: 'BUY',
        size: '100',
        hash: 'abc123',
        best_bid: '0.49',
        best_ask: '0.51',
      }],
    };
    expect(priceMsg.event_type).toBe('price_change');
  });

  it('should export WSOrderMessage type', async () => {
    const types = await import('../../src/clients/types.js');
    const orderMsg: import('../../src/clients/types.js').WSOrderMessage = {
      event_type: 'order_placed',
      order_id: 'order-123',
      market: 'test-market',
      side: 'BUY',
      price: '0.50',
      size: '100',
      timestamp: new Date().toISOString(),
    };
    expect(orderMsg.event_type).toBe('order_placed');
  });
});

describe('Connection State Machine', () => {
  it('should have valid connection states', async () => {
    const module = await import('../../src/clients/clob-ws.js');
    const client = new module.ClobWSClient();

    // Should start disconnected
    const status = client.getStatus();
    expect(['disconnected', 'connecting', 'connected', 'reconnecting']).toContain(status.market);
    expect(['disconnected', 'connecting', 'connected', 'reconnecting']).toContain(status.user);
  });

  it('should track market and user states separately', async () => {
    const module = await import('../../src/clients/clob-ws.js');
    const client = new module.ClobWSClient();

    const status = client.getStatus();
    expect(status).toHaveProperty('market');
    expect(status).toHaveProperty('user');
  });
});

describe('Subscription Management', () => {
  it('should track subscribed assets', async () => {
    const module = await import('../../src/clients/clob-ws.js');
    const client = new module.ClobWSClient();

    // Initially empty
    expect(client.getSubscribedAssets()).toHaveLength(0);
  });

  it('should throw when subscribing while disconnected', async () => {
    const module = await import('../../src/clients/clob-ws.js');
    const client = new module.ClobWSClient();

    await expect(client.subscribeMarkets(['token-1', 'token-2'])).rejects.toThrow(
      'Market WebSocket not connected'
    );
  });

  it('should throw when adding subscriptions while disconnected', async () => {
    const module = await import('../../src/clients/clob-ws.js');
    const client = new module.ClobWSClient();

    await expect(client.addMarketSubscriptions(['token-3'])).rejects.toThrow(
      'Market WebSocket not connected'
    );
  });

  it('should throw when unsubscribing while disconnected', async () => {
    const module = await import('../../src/clients/clob-ws.js');
    const client = new module.ClobWSClient();

    await expect(client.unsubscribeMarkets(['token-1'])).rejects.toThrow(
      'Market WebSocket not connected'
    );
  });
});

describe('Singleton Management', () => {
  it('should export getClobWSClient function', async () => {
    const { getClobWSClient } = await import('../../src/clients/clob-ws.js');
    expect(typeof getClobWSClient).toBe('function');
  });

  it('should export resetClobWSClient function', async () => {
    const { resetClobWSClient } = await import('../../src/clients/clob-ws.js');
    expect(typeof resetClobWSClient).toBe('function');
  });

  it('should return same instance on multiple calls', async () => {
    const { getClobWSClient, resetClobWSClient } = await import('../../src/clients/clob-ws.js');
    resetClobWSClient();

    const client1 = getClobWSClient();
    const client2 = getClobWSClient();

    expect(client1).toBe(client2);
  });

  it('should return new instance after reset', async () => {
    const { getClobWSClient, resetClobWSClient } = await import('../../src/clients/clob-ws.js');
    resetClobWSClient();

    const client1 = getClobWSClient();
    resetClobWSClient();
    const client2 = getClobWSClient();

    expect(client1).not.toBe(client2);
  });
});
