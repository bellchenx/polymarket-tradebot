/**
 * Unit Tests for CLOB REST Client
 *
 * Tests rate limiting, retry logic, token validation, and caching.
 * Note: API calls are mocked - these test the client's internal logic.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ClobRestClient, resetClobRestClient } from '../../src/clients/clob-rest.js';
import { ValidationError } from '../../src/errors.js';

// Mock fetch globally
const mockFetch = vi.fn();
global.fetch = mockFetch;

describe('ClobRestClient', () => {
  let client: ClobRestClient;

  beforeEach(() => {
    resetClobRestClient();
    // Create client with minimal retry delays for faster tests
    client = new ClobRestClient({
      baseUrl: 'https://test-clob.polymarket.com',
      retryConfig: {
        maxRetries: 2,
        baseDelay: 10,
        maxDelay: 50,
      },
    });
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
    resetClobRestClient();
  });

  describe('Token ID Validation', () => {
    it('should reject invalid token ID (non-numeric)', async () => {
      await expect(client.getBook('invalid-token')).rejects.toThrow(ValidationError);
    });

    it('should reject invalid token ID (empty)', async () => {
      await expect(client.getBook('')).rejects.toThrow(ValidationError);
    });

    it('should reject invalid token ID (hex)', async () => {
      await expect(client.getBook('0x1234abcd')).rejects.toThrow(ValidationError);
    });

    it('should accept valid numeric token ID', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          market: 'test-market',
          asset_id: '12345678901234567890',
          bids: [],
          asks: [],
        }),
      });

      const result = await client.getBook('12345678901234567890');
      expect(result.asset_id).toBe('12345678901234567890');
    });

    it('should validate batch token IDs', async () => {
      await expect(
        client.getOrderBooks(['12345', 'invalid-id', '67890'])
      ).rejects.toThrow(ValidationError);
    });

    it('should accept valid batch of numeric token IDs', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { market: 'test-1', asset_id: '12345', bids: [], asks: [] },
          { market: 'test-2', asset_id: '67890', bids: [], asks: [] },
        ],
      });

      const result = await client.getOrderBooks(['12345', '67890']);
      expect(result).toHaveLength(2);
    });
  });

  describe('Rate Limiting', () => {
    it('should track available rate limit tokens', () => {
      const status = client.getRateLimitStatus();
      expect(status.order).toBeGreaterThan(0);
      expect(status.general).toBeGreaterThan(0);
      expect(status.data).toBeGreaterThan(0);
    });

    it('should consume tokens on requests', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ timestamp: '1234567890' }),
      });

      const initialStatus = client.getRateLimitStatus();
      await client.getServerTime();
      const afterStatus = client.getRateLimitStatus();

      // General limiter should have fewer tokens
      expect(afterStatus.general).toBeLessThan(initialStatus.general);
    });

    it('should refill tokens over time', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ timestamp: '1234567890' }),
      });

      // Make a request to consume tokens
      await client.getServerTime();
      const afterRequest = client.getRateLimitStatus();

      // Wait a bit for tokens to refill (real time since no fake timers)
      await new Promise(resolve => setTimeout(resolve, 100));

      const afterWait = client.getRateLimitStatus();
      expect(afterWait.general).toBeGreaterThan(afterRequest.general);
    });
  });

  describe('Retry Logic', () => {
    it('should retry on 5xx errors', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          text: async () => 'Internal Server Error',
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ timestamp: '1234567890' }),
        });

      // With short retry delays (10ms), this should complete quickly
      const result = await client.getServerTime();

      expect(result).toBe(1234567890);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('should retry on 429 rate limit errors', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          text: async () => 'Too Many Requests',
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ timestamp: '1234567890' }),
        });

      const result = await client.getServerTime();

      expect(result).toBe(1234567890);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('should NOT retry on 4xx errors (except 429)', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () => 'Bad Request',
      });

      await expect(client.getServerTime()).rejects.toThrow('API error 400');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('should NOT retry on 401 unauthorized', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 401,
        text: async () => 'Unauthorized',
      });

      await expect(client.getServerTime()).rejects.toThrow('API error 401');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('should NOT retry on 404 not found', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        text: async () => 'Not Found',
      });

      await expect(client.getServerTime()).rejects.toThrow('API error 404');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('should fail after max retries', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 500,
        text: async () => 'Internal Server Error',
      });

      await expect(client.getServerTime()).rejects.toThrow('Retryable error 500');
      // 2 retries + initial attempt = 3 calls (using client from beforeEach with maxRetries: 2)
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });
  });

  describe('Market Info Caching', () => {
    it('should cache market info', async () => {
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes('/tick-size')) {
          return { ok: true, json: async () => ({ tick_size: '0.01' }) };
        }
        if (url.includes('/neg-risk')) {
          return { ok: true, json: async () => ({ neg_risk: false }) };
        }
        if (url.includes('/book')) {
          return {
            ok: true,
            json: async () => ({ market: 'test', asset_id: '12345', bids: [], asks: [] }),
          };
        }
        if (url.includes('/fee-rate')) {
          return { ok: true, json: async () => ({ fee_rate_bps: '20' }) };
        }
        return { ok: false, status: 404, text: async () => 'Not found' };
      });

      // First call should fetch from API
      const info1 = await client.getMarketInfo('12345');
      expect(info1.tick_size).toBe('0.01');
      const firstCallCount = mockFetch.mock.calls.length;

      // Second call should use cache
      const info2 = await client.getMarketInfo('12345');
      expect(info2.tick_size).toBe('0.01');
      expect(mockFetch).toHaveBeenCalledTimes(firstCallCount); // No new calls
    });

    it('should refresh cache when forced', async () => {
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes('/tick-size')) {
          return { ok: true, json: async () => ({ tick_size: '0.01' }) };
        }
        if (url.includes('/neg-risk')) {
          return { ok: true, json: async () => ({ neg_risk: false }) };
        }
        if (url.includes('/book')) {
          return {
            ok: true,
            json: async () => ({ market: 'test', asset_id: '12345', bids: [], asks: [] }),
          };
        }
        if (url.includes('/fee-rate')) {
          return { ok: true, json: async () => ({ fee_rate_bps: '20' }) };
        }
        return { ok: false, status: 404, text: async () => 'Not found' };
      });

      await client.getMarketInfo('12345');
      const firstCallCount = mockFetch.mock.calls.length;

      // Force refresh
      await client.getMarketInfo('12345', true);
      expect(mockFetch.mock.calls.length).toBeGreaterThan(firstCallCount);
    });

    it('should clear cache', async () => {
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes('/tick-size')) {
          return { ok: true, json: async () => ({ tick_size: '0.01' }) };
        }
        if (url.includes('/neg-risk')) {
          return { ok: true, json: async () => ({ neg_risk: false }) };
        }
        if (url.includes('/book')) {
          return {
            ok: true,
            json: async () => ({ market: 'test', asset_id: '12345', bids: [], asks: [] }),
          };
        }
        if (url.includes('/fee-rate')) {
          return { ok: true, json: async () => ({ fee_rate_bps: '20' }) };
        }
        return { ok: false, status: 404, text: async () => 'Not found' };
      });

      await client.getMarketInfo('12345');
      const firstCallCount = mockFetch.mock.calls.length;

      // Clear cache and fetch again
      client.clearMarketInfoCache();
      await client.getMarketInfo('12345');
      expect(mockFetch.mock.calls.length).toBeGreaterThan(firstCallCount);
    });
  });

  describe('Order Operations', () => {
    it('should enforce max batch order limit', async () => {
      const tooManyOrders = Array(20).fill({ tokenId: '12345', price: '0.50', size: '10' });

      await expect(client.createOrders(tooManyOrders)).rejects.toThrow('Maximum');
    });

    it('should enforce max batch signed order limit', async () => {
      const tooManyOrders = Array(20).fill({
        order: { salt: '1', maker: '0x', signer: '0x', taker: '0x', tokenId: '1', makerAmount: '1', takerAmount: '1', expiration: '0', nonce: '0', feeRateBps: '0', side: 'BUY', signatureType: 0, signature: '0x' },
        orderType: 'GTC',
      });

      await expect(client.postSignedOrders(tooManyOrders)).rejects.toThrow('Maximum');
    });
  });

  describe('Server Time Sync', () => {
    it('should sync server time', async () => {
      const serverTime = Math.floor(Date.now() / 1000) + 5; // Server is 5 seconds ahead
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ timestamp: serverTime.toString() }),
      });

      await client.syncServerTime();

      // Make another request to verify time was synced
      expect(mockFetch).toHaveBeenCalled();
    });

    it('should skip sync if recently synced', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ timestamp: Math.floor(Date.now() / 1000).toString() }),
      });

      await client.syncServerTime();
      const callCount = mockFetch.mock.calls.length;

      // Try to sync again immediately
      await client.syncServerTime();

      // Should not have made another call
      expect(mockFetch).toHaveBeenCalledTimes(callCount);
    });
  });

  describe('API Endpoints', () => {
    it('should get server time', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ timestamp: '1234567890' }),
      });

      const time = await client.getServerTime();
      expect(time).toBe(1234567890);
    });

    it('should get tick size', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ tick_size: '0.01' }),
      });

      const tickSize = await client.getTickSize('12345');
      expect(tickSize).toBe('0.01');
    });

    it('should get neg risk status', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ neg_risk: true }),
      });

      const negRisk = await client.getNegRisk('12345');
      expect(negRisk).toBe(true);
    });

    it('should get midpoint price', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ mid: '0.55' }),
      });

      const midpoint = await client.getMidpoint('12345');
      expect(midpoint).toBe('0.55');
    });

    it('should get spread', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ bid: '0.50', ask: '0.55', spread: '0.05' }),
      });

      const spread = await client.getSpread('12345');
      expect(spread.bid).toBe('0.50');
      expect(spread.ask).toBe('0.55');
      expect(spread.spread).toBe('0.05');
    });

    it('should get last trade price', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ price: '0.52' }),
      });

      const price = await client.getLastTradePrice('12345');
      expect(price).toBe('0.52');
    });

    it('should cancel order', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      });

      const result = await client.cancelOrder('order-123');
      expect(result.success).toBe(true);
    });

    it('should cancel all orders', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ cancelled: 5 }),
      });

      const result = await client.cancelAllOrders();
      expect(result.cancelled).toBe(5);
    });
  });

  describe('Geo Block Token', () => {
    it('should append geo block token to requests', async () => {
      const clientWithGeo = new ClobRestClient({
        baseUrl: 'https://test-clob.polymarket.com',
        geoBlockToken: 'test-geo-token',
      });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ timestamp: '1234567890' }),
      });

      await clientWithGeo.getServerTime();

      const calledUrl = mockFetch.mock.calls[0][0];
      expect(calledUrl).toContain('geo_block_token=test-geo-token');
    });
  });
});
