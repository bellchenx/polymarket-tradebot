/**
 * Market Sync Module
 *
 * Handles synchronization of markets from Gamma API to the tracked_markets database.
 * Provides efficient initial sync and incremental updates.
 */

import { getGammaClient } from '../clients/gamma.js';
import {
  bulkAddTrackedMarkets,
  getTrackedMarketsCount,
  markExpiredMarketsInactive,
  getActiveTrackedMarkets,
} from '../db/queries.js';
import { createChildLogger } from '../logger.js';
import type { GammaMarket } from '../clients/types.js';

const logger = createChildLogger({ module: 'market-sync' });

export interface SyncResult {
  totalFetched: number;
  newMarkets: number;
  updatedMarkets: number;
  expiredMarkets: number;
  skippedNonBinary: number;
  elapsedMs: number;
  aborted: boolean;
}

export interface SyncOptions {
  /** Maximum days in the future to track markets (default: 365) */
  withinDays?: number;
  /** Maximum markets to fetch (default: unlimited) */
  limit?: number;
  /** Filter by tag ID (e.g., '235' for Bitcoin, '126' for Trump, '24' for USA Election) */
  tagId?: string;
  /** Progress callback for UI updates */
  onProgress?: (message: string, current: number, total: number) => void;
  /** AbortSignal to cancel the sync (e.g., on ESC key press) */
  signal?: AbortSignal;
}

/**
 * Sync all markets from Gamma API to the tracked_markets database.
 * This is designed for:
 * 1. Initial startup - populate database with all relevant markets
 * 2. Manual sync - catch up on markets added while bot was offline
 *
 * Only stores metadata (no order book fetching), so it's fast.
 *
 * @param options Sync configuration
 * @returns Summary of sync operation
 */
export async function syncMarketsFromGamma(options: SyncOptions = {}): Promise<SyncResult> {
  const startTime = Date.now();
  const {
    withinDays = 365,
    limit,
    tagId,
    onProgress,
    signal,
  } = options;

  const gammaClient = getGammaClient();

  // Check if already aborted
  if (signal?.aborted) {
    return {
      totalFetched: 0,
      newMarkets: 0,
      updatedMarkets: 0,
      expiredMarkets: 0,
      skippedNonBinary: 0,
      elapsedMs: Date.now() - startTime,
      aborted: true,
    };
  }

  // First, mark expired markets as inactive
  const expiredCount = markExpiredMarketsInactive();
  if (expiredCount > 0) {
    logger.info({ count: expiredCount }, 'Marked expired markets as inactive');
    onProgress?.('Cleaned up expired markets', expiredCount, 0);
  }

  // Fetch markets from Gamma API sorted by end date (soonest first)
  onProgress?.('Fetching markets from Gamma API...', 0, 0);

  let allMarkets: GammaMarket[] = [];
  const BATCH_SIZE = 500;
  let offset = 0;

  // Calculate the max end date we're interested in
  const maxEndDate = new Date();
  maxEndDate.setDate(maxEndDate.getDate() + withinDays);
  const now = new Date();

  let aborted = false;
  while (true) {
    // Check for abort signal
    if (signal?.aborted) {
      logger.info({ fetched: allMarkets.length }, 'Sync aborted by user');
      onProgress?.('Sync cancelled - saving fetched markets...', allMarkets.length, 0);
      aborted = true;
      break;
    }

    logger.debug({ offset, batchSize: BATCH_SIZE }, 'Fetching markets batch');

    const batch = await gammaClient.getMarkets({
      active: true,
      closed: false,
      tagId,  // Filter by tag ID if specified
      limit: BATCH_SIZE,
      offset,  // Now properly using offset for pagination
      order: 'endDate',
      ascending: true,
    });

    // If no results, we've exhausted the API
    if (batch.length === 0) {
      logger.debug({ offset }, 'No more markets from API');
      break;
    }

    // Filter to only markets ending within our window and not already ended
    const validBatch = batch.filter(m => {
      if (!m.endDate) return false;
      const endDate = new Date(m.endDate);
      return endDate <= maxEndDate && endDate > now;
    });

    allMarkets.push(...validBatch);

    onProgress?.(`Fetched ${allMarkets.length} markets (offset ${offset})...`, allMarkets.length, limit ?? 0);

    // If we got fewer than requested, we've reached the end
    if (batch.length < BATCH_SIZE) {
      logger.debug({ fetched: batch.length, expected: BATCH_SIZE }, 'Last page reached');
      break;
    }

    // Check if all remaining markets are beyond our window (since sorted by endDate ascending)
    const lastMarket = batch[batch.length - 1];
    if (lastMarket?.endDate) {
      const lastEndDate = new Date(lastMarket.endDate);
      if (lastEndDate > maxEndDate) {
        logger.debug({ lastEndDate: lastEndDate.toISOString(), maxEndDate: maxEndDate.toISOString() }, 'Remaining markets beyond window');
        break;
      }
    }

    // If we have a limit and reached it, stop
    if (limit && allMarkets.length >= limit) {
      allMarkets = allMarkets.slice(0, limit);
      logger.debug({ limit }, 'Reached limit');
      break;
    }

    offset += BATCH_SIZE;

    // Small delay to avoid rate limiting
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  logger.info({ count: allMarkets.length, withinDays, pagesScanned: Math.ceil(offset / BATCH_SIZE) + 1 }, 'Fetched markets from Gamma');

  // Filter for binary markets only
  let skippedNonBinary = 0;
  const binaryMarkets = allMarkets.filter(m => {
    // Safety check: ensure tokens array exists
    if (!m.tokens || !Array.isArray(m.tokens)) {
      skippedNonBinary++;
      return false;
    }
    const isBinary = m.tokens.length === 2 &&
      m.tokens.some(t => t.outcome?.toLowerCase() === 'yes') &&
      m.tokens.some(t => t.outcome?.toLowerCase() === 'no');
    if (!isBinary) skippedNonBinary++;
    return isBinary;
  });

  logger.info(
    { binary: binaryMarkets.length, skipped: skippedNonBinary },
    'Filtered for binary markets'
  );

  // Separate new markets from existing ones
  // Fetch all tracked IDs once (O(1) lookup instead of O(n) DB queries)
  const trackedMarkets = getActiveTrackedMarkets();
  const trackedIds = new Set(trackedMarkets.map(m => m.market_id));

  const newMarkets: typeof binaryMarkets = [];
  const existingMarkets: typeof binaryMarkets = [];

  for (const market of binaryMarkets) {
    if (trackedIds.has(market.id)) {
      existingMarkets.push(market);
    } else {
      newMarkets.push(market);
    }
  }

  // Prepare market data for bulk insert
  const marketsToAdd: Array<{
    market_id: string;
    condition_id: string;
    token_id_yes: string;
    token_id_no: string;
    slug: string;
    start_date?: number;
    end_date?: number;
  }> = [];

  for (const market of binaryMarkets) {
    const yesToken = market.tokens.find(t => t.outcome?.toLowerCase() === 'yes');
    const noToken = market.tokens.find(t => t.outcome?.toLowerCase() === 'no');

    // Skip if tokens not found (shouldn't happen after filter, but be safe)
    if (!yesToken || !noToken) {
      logger.warn({ marketId: market.id }, 'Market passed filter but missing YES/NO tokens');
      continue;
    }

    marketsToAdd.push({
      market_id: market.id,
      condition_id: market.conditionId,
      token_id_yes: yesToken.token_id,
      token_id_no: noToken.token_id,
      slug: market.slug,
      start_date: market.startDate ? Math.floor(new Date(market.startDate).getTime() / 1000) : undefined,
      end_date: market.endDate ? Math.floor(new Date(market.endDate).getTime() / 1000) : undefined,
    });
  }

  // Bulk add to database (this will update existing markets too)
  onProgress?.('Saving to database...', binaryMarkets.length, binaryMarkets.length);
  bulkAddTrackedMarkets(marketsToAdd);

  const elapsedMs = Date.now() - startTime;
  const result: SyncResult = {
    totalFetched: allMarkets.length,
    newMarkets: newMarkets.length,
    updatedMarkets: existingMarkets.length,
    expiredMarkets: expiredCount,
    skippedNonBinary,
    elapsedMs,
    aborted,
  };

  logger.info(result, aborted ? 'Market sync aborted (partial)' : 'Market sync completed');

  return result;
}

/**
 * Quick sync - only fetch markets ending soon (for faster startup)
 * @param endingSoonDays Number of days to consider "ending soon" (default: 30)
 */
export async function quickSyncEndingSoon(
  endingSoonDays: number = 30,
  onProgress?: (message: string, current: number, total: number) => void
): Promise<SyncResult> {
  return syncMarketsFromGamma({
    withinDays: endingSoonDays,
    onProgress,
  });
}

/**
 * Get current sync status
 */
export function getSyncStatus(): {
  trackedCount: number;
} {
  return {
    trackedCount: getTrackedMarketsCount(),
  };
}
