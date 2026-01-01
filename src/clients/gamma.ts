import { GAMMA_API_URL } from '../config.js';
import { createChildLogger } from '../logger.js';
import { sanitizeErrorMessage } from '../errors.js';
import { createSingleton } from '../utils.js';
import { GAMMA_CACHE_TTL_MS, DEFAULT_PAGINATION_LIMIT } from '../constants.js';
import type { GammaMarket, GammaMarketsResponse, GammaEvent, GammaEventsResponse } from './types.js';

interface GammaClientOptions {
  baseUrl?: string;
  cacheTimeout?: number; // ms
}

const DEFAULT_OPTIONS: Required<GammaClientOptions> = {
  baseUrl: GAMMA_API_URL,
  cacheTimeout: GAMMA_CACHE_TTL_MS,
};

interface CachedMarkets {
  markets: GammaMarket[];
  timestamp: number;
}

export class GammaClient {
  private readonly baseUrl: string;
  private readonly cacheTimeout: number;
  private readonly logger;
  private cache: CachedMarkets | null = null;

  constructor(options: GammaClientOptions = {}) {
    const opts = { ...DEFAULT_OPTIONS, ...options };
    this.baseUrl = opts.baseUrl;
    this.cacheTimeout = opts.cacheTimeout;
    this.logger = createChildLogger({ module: 'gamma' });
  }

  private async fetch<T>(path: string, params?: Record<string, string>): Promise<T> {
    const url = new URL(`${this.baseUrl}${path}`);
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        url.searchParams.append(key, value);
      });
    }

    const response = await fetch(url.toString());

    if (!response.ok) {
      const errorText = await response.text();
      // Sanitize error text to remove any sensitive data before logging/throwing
      const sanitizedError = sanitizeErrorMessage(errorText);
      this.logger.warn(
        { status: response.status, path, error: sanitizedError },
        'Gamma API request failed'
      );
      throw new Error(`Gamma API error ${response.status}: ${sanitizedError}`);
    }

    return response.json() as Promise<T>;
  }

  /**
   * Get active markets, optionally filtered by tags
   */
  async getMarkets(options: {
    tags?: string[];
    active?: boolean;
    limit?: number;
    cursor?: string;
  } = {}): Promise<GammaMarket[]> {
    const params: Record<string, string> = {};

    if (options.tags && options.tags.length > 0) {
      params.tag = options.tags.join(',');
    }
    if (options.active !== undefined) {
      params.active = options.active.toString();
    }
    if (options.limit) {
      params.limit = options.limit.toString();
    }
    if (options.cursor) {
      params.cursor = options.cursor;
    }

    const response = await this.fetch<GammaMarketsResponse>('/markets', params);
    return response.data;
  }

  /**
   * Get all markets with pagination
   */
  async getAllMarkets(options: {
    tags?: string[];
    active?: boolean;
  } = {}): Promise<GammaMarket[]> {
    const allMarkets: GammaMarket[] = [];
    let cursor: string | undefined;

    do {
      const params: Record<string, string> = { limit: DEFAULT_PAGINATION_LIMIT.toString() };

      if (options.tags && options.tags.length > 0) {
        params.tag = options.tags.join(',');
      }
      if (options.active !== undefined) {
        params.active = options.active.toString();
      }
      if (cursor) {
        params.cursor = cursor;
      }

      const response = await this.fetch<GammaMarketsResponse>('/markets', params);
      allMarkets.push(...response.data);
      cursor = response.nextCursor;

      this.logger.debug({ fetched: response.data.length, total: allMarkets.length }, 'Fetched markets page');
    } while (cursor);

    return allMarkets;
  }

  /**
   * Get a market by slug
   */
  async getMarketBySlug(slug: string): Promise<GammaMarket | null> {
    try {
      const response = await this.fetch<GammaMarket>(`/markets/${encodeURIComponent(slug)}`);
      return response;
    } catch (error) {
      if (error instanceof Error && error.message.includes('404')) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Get markets with caching
   */
  async getCachedMarkets(options: {
    tags?: string[];
    active?: boolean;
    forceRefresh?: boolean;
  } = {}): Promise<GammaMarket[]> {
    const now = Date.now();

    if (
      !options.forceRefresh &&
      this.cache &&
      now - this.cache.timestamp < this.cacheTimeout
    ) {
      this.logger.debug('Returning cached markets');
      return this.filterMarkets(this.cache.markets, options);
    }

    this.logger.info('Refreshing markets cache');
    const markets = await this.getAllMarkets({ active: options.active ?? true });

    this.cache = {
      markets,
      timestamp: now,
    };

    return this.filterMarkets(markets, options);
  }

  private filterMarkets(
    markets: GammaMarket[],
    options: { tags?: string[]; active?: boolean }
  ): GammaMarket[] {
    let filtered = markets;

    if (options.tags && options.tags.length > 0) {
      const tagSet = new Set(options.tags.map(t => t.toLowerCase()));
      filtered = filtered.filter(m =>
        m.tags.some(t => tagSet.has(t.toLowerCase()))
      );
    }

    if (options.active !== undefined) {
      filtered = filtered.filter(m => m.active === options.active);
    }

    return filtered;
  }

  /**
   * Invalidate the cache
   */
  invalidateCache(): void {
    this.cache = null;
    this.logger.debug('Cache invalidated');
  }

  /**
   * Extract YES and NO token IDs from a market
   * Each Polymarket market has two conditional tokens representing opposite outcomes
   * @param market - The GammaMarket object from the API
   * @returns Object with 'yes' and 'no' token IDs
   * @throws Error if market is missing token information
   */
  getMarketTokenIds(market: GammaMarket): { yes: string; no: string } {
    const yesToken = market.tokens.find(t => t.outcome === 'Yes');
    const noToken = market.tokens.find(t => t.outcome === 'No');

    if (!yesToken || !noToken) {
      throw new Error(`Market ${market.id} missing token information`);
    }

    return {
      yes: yesToken.token_id,
      no: noToken.token_id,
    };
  }

  // ==================== Events API ====================

  /**
   * Get events with optional filters
   */
  async getEvents(options: {
    tags?: string[];
    active?: boolean;
    limit?: number;
    cursor?: string;
  } = {}): Promise<GammaEvent[]> {
    const params: Record<string, string> = {};

    if (options.tags && options.tags.length > 0) {
      params.tag = options.tags.join(',');
    }
    if (options.active !== undefined) {
      params.active = options.active.toString();
    }
    if (options.limit) {
      params.limit = options.limit.toString();
    }
    if (options.cursor) {
      params.cursor = options.cursor;
    }

    const response = await this.fetch<GammaEventsResponse>('/events', params);
    return response.data;
  }

  /**
   * Get all events with pagination
   */
  async getAllEvents(options: {
    tags?: string[];
    active?: boolean;
  } = {}): Promise<GammaEvent[]> {
    const allEvents: GammaEvent[] = [];
    let cursor: string | undefined;

    do {
      const params: Record<string, string> = { limit: DEFAULT_PAGINATION_LIMIT.toString() };

      if (options.tags && options.tags.length > 0) {
        params.tag = options.tags.join(',');
      }
      if (options.active !== undefined) {
        params.active = options.active.toString();
      }
      if (cursor) {
        params.cursor = cursor;
      }

      const response = await this.fetch<GammaEventsResponse>('/events', params);
      allEvents.push(...response.data);
      cursor = response.nextCursor;

      this.logger.debug({ fetched: response.data.length, total: allEvents.length }, 'Fetched events page');
    } while (cursor);

    return allEvents;
  }

  /**
   * Get an event by ID or slug
   */
  async getEventBySlug(slug: string): Promise<GammaEvent | null> {
    try {
      const response = await this.fetch<GammaEvent>(`/events/${slug}`);
      return response;
    } catch (error) {
      if (error instanceof Error && error.message.includes('404')) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Get current (active, non-closed) events
   */
  async getCurrentEvents(options: {
    tags?: string[];
  } = {}): Promise<GammaEvent[]> {
    const allEvents = await this.getAllEvents({ ...options, active: true });
    return allEvents.filter(e => !e.closed && !e.archived);
  }
}

// Singleton using createSingleton pattern for consistency
const gammaClientSingleton = createSingleton(
  () => new GammaClient(),
  (client) => client.invalidateCache()
);

/**
 * Get the Gamma client singleton instance
 */
export const getGammaClient = gammaClientSingleton.get;

/**
 * Reset the Gamma client singleton (for config changes or testing)
 */
export const resetGammaClient = gammaClientSingleton.reset;
