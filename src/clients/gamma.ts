import { GAMMA_API_URL } from '../config.js';
import { createChildLogger } from '../logger.js';
import { sanitizeErrorMessage } from '../errors.js';
import { createSingleton } from '../utils.js';
import { GAMMA_CACHE_TTL_MS, DEFAULT_PAGINATION_LIMIT } from '../constants.js';
import type { GammaMarket, GammaMarketRaw, GammaEvent, GammaTag } from './types.js';

interface GammaClientOptions {
  baseUrl?: string;
  cacheTimeout?: number; // ms
}

const DEFAULT_OPTIONS: Required<GammaClientOptions> = {
  baseUrl: GAMMA_API_URL,
  cacheTimeout: GAMMA_CACHE_TTL_MS,
};

/**
 * Safely parse a JSON string, returning fallback if parsing fails or value is null/undefined.
 */
function safeJsonParse<T>(value: string | T | null | undefined, fallback: T): T {
  // Return fallback for null/undefined
  if (value === null || value === undefined) return fallback;
  // If not a string, return as-is (already parsed)
  if (typeof value !== 'string') return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/**
 * Transform raw Gamma API response into our internal GammaMarket format.
 * The API returns clobTokenIds, outcomes, and outcomePrices as JSON strings,
 * but we need parsed arrays and a unified tokens array.
 */
function transformMarket(raw: GammaMarketRaw): GammaMarket {
  // Parse JSON strings - API returns these as stringified arrays
  const outcomes = safeJsonParse<string[]>(raw.outcomes, []);
  const outcomePrices = safeJsonParse<string[]>(raw.outcomePrices, []);
  const clobTokenIds = safeJsonParse<string[]>(raw.clobTokenIds, []);

  // Build tokens array by combining clobTokenIds with outcomes and prices
  const tokens = clobTokenIds.map((tokenId, index) => ({
    token_id: tokenId,
    outcome: outcomes[index] || (index === 0 ? 'Yes' : 'No'),
    price: outcomePrices[index] || '0',
  }));

  return {
    id: raw.id,
    question: raw.question,
    slug: raw.slug,
    conditionId: raw.conditionId,
    outcomes,
    outcomePrices,
    volume: raw.volume,
    liquidity: raw.liquidity,
    startDate: raw.startDate,
    endDate: raw.endDate,
    createdAt: raw.createdAt,
    active: raw.active,
    closed: raw.closed,
    tokens,
    tags: raw.tags || [],
    neg_risk: raw.neg_risk ?? false,
  };
}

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
   * Get markets, optionally filtered by tags and status
   * @param options.closed - Filter by closed status. Defaults to false (only open markets).
   *                         Set to true for closed markets, or undefined to include all.
   */
  async getMarkets(options: {
    tags?: string[];
    tagId?: string;        // Filter by tag ID (e.g., '235' for Bitcoin, '126' for Trump)
    active?: boolean;
    closed?: boolean;
    limit?: number;
    offset?: number;       // Offset for pagination (0-based)
    cursor?: string;
    order?: string;        // Sort field (e.g., 'endDate', 'volume', 'liquidity')
    ascending?: boolean;   // Sort direction (true = ascending, false = descending)
  } = {}): Promise<GammaMarket[]> {
    const params: Record<string, string> = {};

    if (options.tags && options.tags.length > 0) {
      params.tag = options.tags.join(',');
    }
    if (options.tagId) {
      params.tag_id = options.tagId;
    }
    if (options.active !== undefined) {
      params.active = options.active.toString();
    }
    // Default to closed=false to only show open markets unless explicitly set
    const closed = options.closed ?? false;
    params.closed = closed.toString();

    if (options.limit) {
      params.limit = options.limit.toString();
    }
    if (options.offset !== undefined) {
      params.offset = options.offset.toString();
    }
    if (options.cursor) {
      params.cursor = options.cursor;
    }
    if (options.order) {
      params.order = options.order;
    }
    if (options.ascending !== undefined) {
      params.ascending = options.ascending.toString();
    }

    // API returns array directly, not wrapped in { data: [...] }
    // Transform raw response to add tokens array
    const rawMarkets = await this.fetch<GammaMarketRaw[]>('/markets', params);
    return rawMarkets.map(transformMarket);
  }

  /**
   * Get markets sorted by end date (soonest first)
   * Useful for finding markets that are ending soon
   */
  async getMarketsEndingSoon(options: {
    limit?: number;
    active?: boolean;
  } = {}): Promise<GammaMarket[]> {
    return this.getMarkets({
      active: options.active ?? true,
      closed: false,
      limit: options.limit ?? 500,
      order: 'endDate',
      ascending: true,
    });
  }

  /**
   * Get all markets with pagination
   * @param options.closed - Filter by closed status. Defaults to false (only open markets).
   */
  async getAllMarkets(options: {
    tags?: string[];
    active?: boolean;
    closed?: boolean;
  } = {}): Promise<GammaMarket[]> {
    const allMarkets: GammaMarket[] = [];
    let offset = 0;
    const limit = parseInt(DEFAULT_PAGINATION_LIMIT.toString(), 10);

    // Gamma API uses offset-based pagination, not cursor-based
    while (true) {
      const params: Record<string, string> = {
        limit: limit.toString(),
        offset: offset.toString(),
      };

      if (options.tags && options.tags.length > 0) {
        params.tag = options.tags.join(',');
      }
      if (options.active !== undefined) {
        params.active = options.active.toString();
      }
      // Default to closed=false to only show open markets unless explicitly set
      const closed = options.closed ?? false;
      params.closed = closed.toString();

      const rawMarkets = await this.fetch<GammaMarketRaw[]>('/markets', params);
      const markets = rawMarkets.map(transformMarket);
      allMarkets.push(...markets);

      this.logger.debug({ fetched: rawMarkets.length, total: allMarkets.length }, 'Fetched markets page');

      // Stop if we got fewer results than the limit (last page)
      if (markets.length < limit) {
        break;
      }

      offset += limit;
    }

    return allMarkets;
  }

  /**
   * Get a market by slug or ID
   */
  async getMarketBySlug(slug: string): Promise<GammaMarket | null> {
    try {
      const raw = await this.fetch<GammaMarketRaw>(`/markets/${encodeURIComponent(slug)}`);
      return transformMarket(raw);
    } catch (error) {
      if (error instanceof Error && error.message.includes('404')) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Get markets with caching
   * @param options.closed - Filter by closed status. Defaults to false (only open markets).
   * @param options.limit - Maximum markets to fetch. Defaults to 500 to avoid fetching all 20k+ markets.
   */
  async getCachedMarkets(options: {
    tags?: string[];
    active?: boolean;
    closed?: boolean;
    forceRefresh?: boolean;
    limit?: number;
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
    // Use limit to avoid fetching all 20k+ markets - default to 500 which is reasonable
    // The bot only tracks maxMarketsToTrack markets anyway
    const limit = options.limit ?? 500;
    const markets = await this.getMarkets({
      active: options.active ?? true,
      closed: options.closed ?? false,
      limit,
    });

    this.cache = {
      markets,
      timestamp: now,
    };

    return this.filterMarkets(markets, options);
  }

  private filterMarkets(
    markets: GammaMarket[],
    options: { tags?: string[]; active?: boolean; closed?: boolean }
  ): GammaMarket[] {
    let filtered = markets;

    // Note: Tag filtering is disabled because Gamma API doesn't populate tags field
    // The API returns tags=null for all markets, making local filtering impossible
    // TODO: Re-enable when/if Gamma API starts returning tags
    // if (options.tags && options.tags.length > 0) {
    //   const tagSet = new Set(options.tags.map(t => t.toLowerCase()));
    //   filtered = filtered.filter(m =>
    //     m.tags.some(t => tagSet.has(t.toLowerCase()))
    //   );
    // }

    if (options.active !== undefined) {
      filtered = filtered.filter(m => m.active === options.active);
    }

    if (options.closed !== undefined) {
      filtered = filtered.filter(m => m.closed === options.closed);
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
   * @param options.closed - Filter by closed status. Defaults to false (only open events).
   */
  async getEvents(options: {
    tags?: string[];
    active?: boolean;
    closed?: boolean;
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
    // Default to closed=false to only show open events unless explicitly set
    const closed = options.closed ?? false;
    params.closed = closed.toString();

    if (options.limit) {
      params.limit = options.limit.toString();
    }
    if (options.cursor) {
      params.cursor = options.cursor;
    }

    // API returns array directly
    const events = await this.fetch<GammaEvent[]>('/events', params);
    return events;
  }

  /**
   * Get all events with pagination
   * @param options.closed - Filter by closed status. Defaults to false (only open events).
   */
  async getAllEvents(options: {
    tags?: string[];
    active?: boolean;
    closed?: boolean;
  } = {}): Promise<GammaEvent[]> {
    const allEvents: GammaEvent[] = [];
    let offset = 0;
    const limit = parseInt(DEFAULT_PAGINATION_LIMIT.toString(), 10);

    while (true) {
      const params: Record<string, string> = {
        limit: limit.toString(),
        offset: offset.toString(),
      };

      if (options.tags && options.tags.length > 0) {
        params.tag = options.tags.join(',');
      }
      if (options.active !== undefined) {
        params.active = options.active.toString();
      }
      // Default to closed=false to only show open events unless explicitly set
      const closed = options.closed ?? false;
      params.closed = closed.toString();

      const events = await this.fetch<GammaEvent[]>('/events', params);
      allEvents.push(...events);

      this.logger.debug({ fetched: events.length, total: allEvents.length }, 'Fetched events page');

      if (events.length < limit) {
        break;
      }

      offset += limit;
    }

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

  // ==================== Tags API ====================

  /**
   * Get all available tags
   * @returns Array of tags with id, label, and slug
   */
  async getTags(): Promise<GammaTag[]> {
    const tags = await this.fetch<GammaTag[]>('/tags');
    return tags;
  }

  /**
   * Search tags by label (case-insensitive)
   * @param query Search query
   * @returns Filtered tags matching the query
   */
  async searchTags(query: string): Promise<GammaTag[]> {
    const tags = await this.getTags();
    const queryLower = query.toLowerCase();
    return tags.filter(t =>
      t.label.toLowerCase().includes(queryLower) ||
      t.slug.toLowerCase().includes(queryLower)
    );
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
