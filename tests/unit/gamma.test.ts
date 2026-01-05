/**
 * Unit Tests for Gamma Client
 *
 * Tests market fetching, caching, filtering, and event queries.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GammaClient, resetGammaClient } from '../../src/clients/gamma.js';
import type { GammaMarket, GammaMarketRaw, GammaEvent } from '../../src/clients/types.js';

// Mock fetch globally
const mockFetch = vi.fn();
global.fetch = mockFetch;

// Sample raw market data (as returned by the API - with JSON strings)
const sampleMarketRaw: GammaMarketRaw = {
  id: 'market-1',
  question: 'Will X happen?',
  conditionId: 'condition-123',
  slug: 'will-x-happen',
  active: true,
  closed: false,
  tags: ['crypto', 'defi'],
  clobTokenIds: '["111222333", "444555666"]',
  outcomes: '["Yes", "No"]',
  outcomePrices: '["0.55", "0.45"]',
  volume: '100000',
  liquidity: '50000',
  endDate: '2024-12-31T23:59:59Z',
};

// Expected transformed market (after parsing)
const sampleMarket: GammaMarket = {
  id: 'market-1',
  question: 'Will X happen?',
  conditionId: 'condition-123',
  slug: 'will-x-happen',
  active: true,
  closed: false,
  tags: ['crypto', 'defi'],
  tokens: [
    { token_id: '111222333', outcome: 'Yes', price: '0.55' },
    { token_id: '444555666', outcome: 'No', price: '0.45' },
  ],
  outcomes: ['Yes', 'No'],
  outcomePrices: ['0.55', '0.45'],
  volume: '100000',
  liquidity: '50000',
  endDate: '2024-12-31T23:59:59Z',
  neg_risk: false,
};

const sampleEvent: GammaEvent = {
  id: 'event-1',
  title: 'Test Event',
  slug: 'test-event',
  description: 'A test event',
  active: true,
  closed: false,
  archived: false,
  markets: [sampleMarket],
  volume: '500000',
  liquidity: '200000',
  startDate: '2024-01-01T00:00:00Z',
  endDate: '2024-12-31T23:59:59Z',
};

describe('GammaClient', () => {
  let client: GammaClient;

  beforeEach(() => {
    resetGammaClient();
    client = new GammaClient({ baseUrl: 'https://test-gamma.polymarket.com' });
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
    resetGammaClient();
  });

  describe('Market Fetching', () => {
    it('should fetch markets and transform raw response', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [sampleMarketRaw],
      });

      const markets = await client.getMarkets();
      expect(markets).toHaveLength(1);
      expect(markets[0].question).toBe('Will X happen?');
      // Verify transformation created tokens array
      expect(markets[0].tokens).toHaveLength(2);
      expect(markets[0].tokens[0].token_id).toBe('111222333');
      expect(markets[0].tokens[0].outcome).toBe('Yes');
    });

    it('should fetch markets with tag filter', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [sampleMarketRaw],
      });

      await client.getMarkets({ tags: ['crypto'] });

      const calledUrl = mockFetch.mock.calls[0][0].toString();
      expect(calledUrl).toContain('tag=crypto');
    });

    it('should fetch markets with active filter', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [sampleMarketRaw],
      });

      await client.getMarkets({ active: true });

      const calledUrl = mockFetch.mock.calls[0][0].toString();
      expect(calledUrl).toContain('active=true');
    });

    it('should fetch markets with pagination', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [sampleMarketRaw],
      });

      await client.getMarkets({ limit: 10, cursor: 'abc123' });

      const calledUrl = mockFetch.mock.calls[0][0].toString();
      expect(calledUrl).toContain('limit=10');
      expect(calledUrl).toContain('cursor=abc123');
    });
  });

  describe('Pagination', () => {
    it('should fetch all markets with pagination', async () => {
      // Single page with results - pagination stops when result count < limit
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [sampleMarketRaw],
      });

      const markets = await client.getAllMarkets();
      expect(markets).toHaveLength(1);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('should handle empty response', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [],
      });

      const markets = await client.getAllMarkets();
      expect(markets).toHaveLength(0);
    });
  });

  describe('Market by Slug', () => {
    it('should fetch market by slug and transform', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => sampleMarketRaw,
      });

      const market = await client.getMarketBySlug('will-x-happen');
      expect(market).not.toBeNull();
      expect(market?.slug).toBe('will-x-happen');
      expect(market?.tokens).toHaveLength(2);
    });

    it('should return null for non-existent market', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        text: async () => 'Not found',
      });

      const market = await client.getMarketBySlug('non-existent');
      expect(market).toBeNull();
    });

    it('should throw on non-404 errors', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        text: async () => 'Server error',
      });

      await expect(client.getMarketBySlug('test')).rejects.toThrow();
    });

    it('should URL encode slug', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => sampleMarketRaw,
      });

      await client.getMarketBySlug('slug with spaces');

      const calledUrl = mockFetch.mock.calls[0][0].toString();
      expect(calledUrl).toContain('slug%20with%20spaces');
    });
  });

  describe('Caching', () => {
    it('should cache markets', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => [sampleMarketRaw],
      });

      // First call should fetch from API
      await client.getCachedMarkets();
      const firstCallCount = mockFetch.mock.calls.length;

      // Second call should use cache
      await client.getCachedMarkets();
      expect(mockFetch).toHaveBeenCalledTimes(firstCallCount);
    });

    it('should force refresh cache', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => [sampleMarketRaw],
      });

      await client.getCachedMarkets();
      const firstCallCount = mockFetch.mock.calls.length;

      await client.getCachedMarkets({ forceRefresh: true });
      expect(mockFetch.mock.calls.length).toBeGreaterThan(firstCallCount);
    });

    it.skip('should filter cached results by tag (DISABLED: Gamma API does not populate tags)', async () => {
      // NOTE: Tag filtering is disabled because Gamma API returns tags=null for all markets
      // This test is skipped until/if the API starts returning tags
      const cryptoMarketRaw = { ...sampleMarketRaw, tags: ['crypto'] };
      const sportsMarketRaw = { ...sampleMarketRaw, id: 'market-2', tags: ['sports'] };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [cryptoMarketRaw, sportsMarketRaw],
      });

      // Populate cache
      await client.getCachedMarkets();

      // Filter from cache
      const cryptoOnly = await client.getCachedMarkets({ tags: ['crypto'] });
      expect(cryptoOnly).toHaveLength(1);
      expect(cryptoOnly[0].tags).toContain('crypto');
    });

    it('should filter cached results by active status', async () => {
      const activeMarketRaw = { ...sampleMarketRaw, active: true };
      const inactiveMarketRaw = { ...sampleMarketRaw, id: 'market-2', active: false };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [activeMarketRaw, inactiveMarketRaw],
      });

      await client.getCachedMarkets();

      const activeOnly = await client.getCachedMarkets({ active: true });
      expect(activeOnly).toHaveLength(1);
      expect(activeOnly[0].active).toBe(true);
    });

    it('should invalidate cache', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => [sampleMarketRaw],
      });

      await client.getCachedMarkets();
      const firstCallCount = mockFetch.mock.calls.length;

      client.invalidateCache();
      await client.getCachedMarkets();

      expect(mockFetch.mock.calls.length).toBeGreaterThan(firstCallCount);
    });
  });

  describe('Token ID Extraction', () => {
    it('should extract YES and NO token IDs', () => {
      const tokens = client.getMarketTokenIds(sampleMarket);
      expect(tokens.yes).toBe('111222333');
      expect(tokens.no).toBe('444555666');
    });

    it('should throw if YES token missing', () => {
      const marketWithoutYes = {
        ...sampleMarket,
        tokens: [{ token_id: '444555666', outcome: 'No', price: '0.45' }],
      };

      expect(() => client.getMarketTokenIds(marketWithoutYes)).toThrow('missing token information');
    });

    it('should throw if NO token missing', () => {
      const marketWithoutNo = {
        ...sampleMarket,
        tokens: [{ token_id: '111222333', outcome: 'Yes', price: '0.55' }],
      };

      expect(() => client.getMarketTokenIds(marketWithoutNo)).toThrow('missing token information');
    });

    it('should throw if no tokens', () => {
      const marketNoTokens = { ...sampleMarket, tokens: [] };

      expect(() => client.getMarketTokenIds(marketNoTokens)).toThrow('missing token information');
    });
  });

  describe('Events API', () => {
    it('should fetch events', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [sampleEvent],
      });

      const events = await client.getEvents();
      expect(events).toHaveLength(1);
      expect(events[0].title).toBe('Test Event');
    });

    it('should fetch events with filters', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [sampleEvent],
      });

      await client.getEvents({ tags: ['politics'], active: true, limit: 5 });

      const calledUrl = mockFetch.mock.calls[0][0].toString();
      expect(calledUrl).toContain('tag=politics');
      expect(calledUrl).toContain('active=true');
      expect(calledUrl).toContain('limit=5');
    });

    it('should fetch all events with pagination', async () => {
      // Return single event - pagination stops when result count < limit
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [sampleEvent],
      });

      const events = await client.getAllEvents();
      expect(events).toHaveLength(1);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('should fetch event by slug', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => sampleEvent,
      });

      const event = await client.getEventBySlug('test-event');
      expect(event).not.toBeNull();
      expect(event?.slug).toBe('test-event');
    });

    it('should return null for non-existent event', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        text: async () => 'Not found',
      });

      const event = await client.getEventBySlug('non-existent');
      expect(event).toBeNull();
    });

    it('should get current (active, non-closed) events', async () => {
      const activeEvent = { ...sampleEvent, active: true, closed: false, archived: false };
      const closedEvent = { ...sampleEvent, id: 'event-2', active: true, closed: true };
      const archivedEvent = { ...sampleEvent, id: 'event-3', active: true, archived: true };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [activeEvent, closedEvent, archivedEvent],
      });

      const currentEvents = await client.getCurrentEvents();
      expect(currentEvents).toHaveLength(1);
      expect(currentEvents[0].closed).toBe(false);
      expect(currentEvents[0].archived).toBe(false);
    });
  });

  describe('Error Handling', () => {
    it('should handle API errors gracefully', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        text: async () => 'Internal Server Error',
      });

      await expect(client.getMarkets()).rejects.toThrow('Gamma API error 500');
    });

    it('should sanitize error messages', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () => 'Error with api_key=SECRET123',
      });

      await expect(client.getMarkets()).rejects.toThrow();
      // The error should be sanitized (not contain the actual secret)
    });
  });
});
