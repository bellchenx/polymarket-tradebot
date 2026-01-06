/**
 * Market Command
 *
 * View market information and order books.
 */

import React from 'react';
import { Text, Box } from 'ink';
import { colors } from '../utils/colors.js';
import { GammaClient } from '../../clients/gamma.js';
import { ClobRestClient } from '../../clients/clob-rest.js';
import {
  getActiveTrackedMarkets,
  getRuntimeConfig,
  getTrackedMarketsCount,
  type TrackedMarketRow,
} from '../../db/queries.js';
import { syncMarketsFromGamma } from '../../core/market-sync.js';

import type { CommandHandler } from './index.js';
import type { GammaMarket, OrderBook } from '../../clients/types.js';
import type { UseDaemonResult } from '../state/useDaemon.js';
import type { CushionData } from '../ipc/protocol.js';

// Helper functions
function formatNumber(num: number): string {
  if (num >= 1_000_000) {
    return (num / 1_000_000).toFixed(2) + 'M';
  }
  if (num >= 1_000) {
    return (num / 1_000).toFixed(2) + 'K';
  }
  return num.toFixed(2);
}

function formatSize(num: number): string {
  if (num >= 1_000_000) {
    return (num / 1_000_000).toFixed(1) + 'M';
  }
  if (num >= 1_000) {
    return (num / 1_000).toFixed(1) + 'K';
  }
  return num.toFixed(0);
}

function formatPercent(value: number): string {
  return (value * 100).toFixed(1) + '%';
}

function formatPct(value: number): string {
  // Compact percent format for order book
  const pct = value * 100;
  if (pct >= 10) {
    return pct.toFixed(1);
  }
  return pct.toFixed(2);
}

function createPriceBar(price: number, width: number = 20): string {
  const filled = Math.round(price * width);
  return '\u2588'.repeat(filled) + '\u2591'.repeat(width - filled);
}

// Styled components
function Header({ children }: { children: React.ReactNode }) {
  return <Text color={colors.primary} bold>{children}</Text>;
}

function Label({ children }: { children: string }) {
  return <Text color={colors.textMuted}>{children}</Text>;
}

function Value({ children, color }: { children: React.ReactNode; color?: string }) {
  return <Text color={color || colors.text}>{children}</Text>;
}

function Divider() {
  return <Text color={colors.separator}>{'─'.repeat(65)}</Text>;
}

function Row({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  return (
    <Box>
      <Text color={colors.textMuted}>{label}: </Text>
      <Value color={valueColor}>{value}</Value>
    </Box>
  );
}

// Helper to parse --all flag from args
function parseFlags(args: string[]): { cleanArgs: string[]; includeAll: boolean } {
  const includeAll = args.includes('--all') || args.includes('-a');
  const cleanArgs = args.filter(a => a !== '--all' && a !== '-a');
  return { cleanArgs, includeAll };
}

// Sub-commands
async function showMarket(slugOrId: string, includeAll: boolean = false): Promise<{ output: React.ReactNode; error?: boolean }> {
  const gammaClient = new GammaClient();

  let market: GammaMarket | null = null;

  // Try direct lookup if numeric ID
  if (/^\d+$/.test(slugOrId)) {
    try {
      market = await gammaClient.getMarketBySlug(slugOrId);
    } catch {
      // Fallback to search
    }
  }

  // Search if not found - include closed markets if --all flag is set
  if (!market) {
    const markets = await gammaClient.getMarkets({
      active: true,
      closed: includeAll ? undefined : false,
      limit: 500,
    });
    market = markets.find(m =>
      m.slug === slugOrId ||
      m.slug.includes(slugOrId) ||
      m.id === slugOrId
    ) ?? null;
  }

  if (!market) {
    return {
      output: (
        <Box flexDirection="column">
          <Text color={colors.error}>Market not found: {slugOrId}</Text>
          <Text color={colors.textMuted}>Tip: Use /market search &lt;keyword&gt; to find markets</Text>
        </Box>
      ),
      error: true,
    };
  }

  const status = market.closed ? 'CLOSED' : market.active ? 'ACTIVE' : 'INACTIVE';
  const statusColor = market.closed ? colors.error : market.active ? colors.success : colors.textMuted;
  const question = market.question.length > 60 ? market.question.slice(0, 57) + '...' : market.question;

  return {
    output: (
      <Box flexDirection="column" gap={0}>
        <Header>MARKET INFO</Header>
        <Divider />
        <Text>{question}</Text>
        <Box gap={2}>
          <Row label="ID" value={market.id} />
          <Row label="Status" value={status} valueColor={statusColor} />
        </Box>
        <Box gap={2}>
          <Row label="Volume" value={`$${formatNumber(parseFloat(market.volume || '0'))}`} />
          <Row label="Liquidity" value={`$${formatNumber(parseFloat(market.liquidity || '0'))}`} />
        </Box>

        {market.tokens && market.tokens.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Label>OUTCOMES</Label>
            {market.tokens.map((token) => {
              const price = parseFloat(token.price);
              return (
                <Box key={token.token_id}>
                  <Text color={colors.textMuted}>  {token.outcome.padEnd(4)}: </Text>
                  <Text color={colors.text}>{formatPercent(price).padStart(6)} </Text>
                  <Text color={colors.primary}>{createPriceBar(price)}</Text>
                </Box>
              );
            })}
          </Box>
        )}

        <Box marginTop={1}>
          <Label>Slug: </Label>
          <Text color={colors.textDim}>{market.slug}</Text>
        </Box>
        <Divider />
      </Box>
    ),
  };
}

async function searchMarkets(query: string, limit: number = 5, includeAll: boolean = false): Promise<{ output: React.ReactNode; error?: boolean }> {
  const gammaClient = new GammaClient();
  const markets = await gammaClient.getMarkets({
    active: true,
    closed: includeAll ? undefined : false,
    limit: 500,
  });

  const queryLower = query.toLowerCase();
  const filtered = markets
    .filter(m =>
      m.question?.toLowerCase().includes(queryLower) ||
      m.slug?.toLowerCase().includes(queryLower) ||
      (m.tags && m.tags.some(t => t.toLowerCase().includes(queryLower)))
    )
    .slice(0, limit);

  if (filtered.length === 0) {
    return {
      output: <Text color={colors.textMuted}>No markets found matching: {query}</Text>,
    };
  }

  return {
    output: (
      <Box flexDirection="column">
        <Header>SEARCH RESULTS ({filtered.length})</Header>
        <Divider />
        {filtered.map((market, i) => {
          const statusIcon = market.closed ? '✗' : market.active ? '●' : '○';
          const statusColor = market.closed ? colors.error : market.active ? colors.success : colors.textMuted;
          const question = market.question.length > 55 ? market.question.slice(0, 52) + '...' : market.question;

          return (
            <Box key={market.id} flexDirection="column" marginBottom={i < filtered.length - 1 ? 1 : 0}>
              <Box>
                <Text color={statusColor}>{statusIcon} </Text>
                <Text>{question}</Text>
              </Box>
              <Box paddingLeft={2} gap={2}>
                <Text color={colors.textMuted}>ID: </Text>
                <Text color={colors.text}>{market.id}</Text>
                <Text color={colors.textMuted}> │ Vol: </Text>
                <Text>${formatNumber(parseFloat(market.volume || '0'))}</Text>
                <Text color={colors.textMuted}> │ Liq: </Text>
                <Text>${formatNumber(parseFloat(market.liquidity || '0'))}</Text>
              </Box>
              <Box paddingLeft={2}>
                <Text color={colors.textDim}>{market.slug}</Text>
              </Box>
            </Box>
          );
        })}
        <Divider />
      </Box>
    ),
  };
}

async function showOrderBook(slugOrId: string, depth: number = 5, includeAll: boolean = false): Promise<{ output: React.ReactNode; error?: boolean }> {
  const gammaClient = new GammaClient();

  let market: GammaMarket | null = null;

  if (/^\d+$/.test(slugOrId)) {
    try {
      market = await gammaClient.getMarketBySlug(slugOrId);
    } catch {
      // Fallback
    }
  }

  if (!market) {
    const markets = await gammaClient.getMarkets({
      active: true,
      closed: includeAll ? undefined : false,
      limit: 500,
    });
    market = markets.find(m =>
      m.slug === slugOrId ||
      m.slug.includes(slugOrId) ||
      m.id === slugOrId
    ) ?? null;
  }

  if (!market) {
    return {
      output: <Text color={colors.error}>Market not found: {slugOrId}</Text>,
      error: true,
    };
  }

  if (!market.tokens || market.tokens.length < 2) {
    return {
      output: <Text color={colors.textMuted}>No token data available for this market</Text>,
    };
  }

  const tokenIds = {
    yes: market.tokens.find(t => t.outcome === 'Yes')?.token_id,
    no: market.tokens.find(t => t.outcome === 'No')?.token_id,
  };

  if (!tokenIds.yes || !tokenIds.no) {
    return {
      output: <Text color={colors.textMuted}>Could not find YES/NO tokens for this market</Text>,
    };
  }

  const clobClient = new ClobRestClient();
  const books = await clobClient.getOrderBooks([tokenIds.yes, tokenIds.no]);
  const yesBook = books.find(b => b.asset_id === tokenIds.yes);
  const noBook = books.find(b => b.asset_id === tokenIds.no);

  if (!yesBook || !noBook) {
    return {
      output: <Text color={colors.error}>Failed to fetch order books</Text>,
      error: true,
    };
  }

  // Process order books
  const processBook = (book: OrderBook) => {
    const asks = [...book.asks]
      .map(l => ({ price: parseFloat(l.price), size: parseFloat(l.size) }))
      .sort((a, b) => a.price - b.price)
      .slice(0, depth);

    const bids = [...book.bids]
      .map(l => ({ price: parseFloat(l.price), size: parseFloat(l.size) }))
      .sort((a, b) => b.price - a.price)
      .slice(0, depth);

    const bestBid = bids[0]?.price ?? 0;
    const bestAsk = asks[0]?.price ?? 1;
    const spread = bestAsk - bestBid;

    return { asks, bids, bestBid, bestAsk, spread };
  };

  const yesData = processBook(yesBook);
  const noData = processBook(noBook);

  // Combined analysis
  const combinedAsk = yesData.bestAsk + noData.bestAsk;
  const cushion = 1 - combinedAsk;
  const question = market.question.length > 50 ? market.question.slice(0, 47) + '...' : market.question;

  // Render a single order book column
  const BookColumn = ({ data, type }: { data: typeof yesData; type: 'YES' | 'NO' }) => {
    const COL_WIDTH = 28;
    const headerLine = `${type} ${type === 'YES' ? '(Buy)' : '(Buy)'}`.padEnd(COL_WIDTH);

    return (
      <Box flexDirection="column">
        <Text color={colors.primary} bold>{headerLine}</Text>
        <Text color={colors.textMuted}>{'  Price    Size'}</Text>
        {/* Show best ask at top, then descending */}
        {data.asks.slice(0, 5).map((l, i) => (
          <Text key={`ask-${i}`} color={colors.error}>
            {'  '}{formatPct(l.price).padStart(5)}%  {formatSize(l.size).padStart(7)}{i === 0 ? ' ◀' : ''}
          </Text>
        ))}
        {data.asks.length === 0 && <Text color={colors.textDim}>  (no asks)</Text>}
        <Text color={colors.textMuted}>  ────────────────</Text>
        {/* Show best bid at top, then descending */}
        {data.bids.slice(0, 5).map((l, i) => (
          <Text key={`bid-${i}`} color={colors.success}>
            {'  '}{formatPct(l.price).padStart(5)}%  {formatSize(l.size).padStart(7)}{i === 0 ? ' ◀' : ''}
          </Text>
        ))}
        {data.bids.length === 0 && <Text color={colors.textDim}>  (no bids)</Text>}
        <Text color={colors.textMuted}>  Spread: {formatPercent(data.spread)}</Text>
      </Box>
    );
  };

  const hasArb = cushion > 0.001; // 0.1% minimum

  return {
    output: (
      <Box flexDirection="column">
        <Header>ORDER BOOK: {market.id}</Header>
        <Text color={colors.textDim}>{question}</Text>
        <Divider />

        <Box gap={2}>
          <BookColumn data={yesData} type="YES" />
          <Text color={colors.separator}>│</Text>
          <BookColumn data={noData} type="NO" />
        </Box>

        <Divider />
        <Box flexDirection="column">
          <Box>
            <Text color={colors.textMuted}>Combined: </Text>
            <Text color={colors.error}>{formatPercent(yesData.bestAsk)}</Text>
            <Text color={colors.textMuted}> + </Text>
            <Text color={colors.error}>{formatPercent(noData.bestAsk)}</Text>
            <Text color={colors.textMuted}> = </Text>
            <Text bold>{formatPercent(combinedAsk)}</Text>
            <Text color={colors.textMuted}> │ Cushion: </Text>
            <Text color={hasArb ? colors.success : colors.textMuted} bold>
              {formatPercent(cushion)} {hasArb ? '✓ ARB' : ''}
            </Text>
          </Box>
        </Box>
        <Divider />
      </Box>
    ),
  };
}

async function showMarketOverview(includeAll: boolean = false): Promise<{ output: React.ReactNode; error?: boolean }> {
  const gammaClient = new GammaClient();

  try {
    const markets = await gammaClient.getMarkets({
      active: true,
      closed: includeAll ? undefined : false,
      limit: 100,
    });

    // Calculate stats
    const totalVolume = markets.reduce((sum, m) => sum + parseFloat(m.volume || '0'), 0);
    const totalLiquidity = markets.reduce((sum, m) => sum + parseFloat(m.liquidity || '0'), 0);
    const activeCount = markets.filter(m => m.active && !m.closed).length;

    // Top 5 by volume
    const topByVolume = [...markets]
      .sort((a, b) => parseFloat(b.volume || '0') - parseFloat(a.volume || '0'))
      .slice(0, 5);

    return {
      output: (
        <Box flexDirection="column">
          <Header>MARKET OVERVIEW</Header>
          <Divider />
          <Box gap={2}>
            <Row label="Active Markets" value={String(activeCount)} />
            <Row label="Total Volume" value={`$${formatNumber(totalVolume)}`} />
            <Row label="Total Liquidity" value={`$${formatNumber(totalLiquidity)}`} />
          </Box>

          <Box flexDirection="column" marginTop={1}>
            <Label>TOP 5 BY VOLUME</Label>
            {topByVolume.map((market, i) => {
              const q = market.question.length > 45 ? market.question.slice(0, 42) + '...' : market.question;
              const vol = formatNumber(parseFloat(market.volume || '0'));
              const liq = formatNumber(parseFloat(market.liquidity || '0'));
              return (
                <Box key={market.id}>
                  <Text color={colors.primary} bold>{String(i + 1).padStart(2)}. </Text>
                  <Text>{q.padEnd(45)} </Text>
                  <Text color={colors.textMuted}>{market.id.padStart(6)} </Text>
                  <Text color={colors.success}>${vol.padStart(8)} </Text>
                  <Text color={colors.textMuted}>${liq.padStart(7)}</Text>
                </Box>
              );
            })}
          </Box>

          <Box flexDirection="column" marginTop={1}>
            <Box>
              <Label>Commands: </Label>
              <Text color={colors.textDim}>/market show | search | book | top</Text>
            </Box>
            <Box>
              <Label>Flags: </Label>
              <Text color={colors.textDim}>--all (-a) to include closed markets</Text>
            </Box>
          </Box>
          <Divider />
        </Box>
      ),
    };
  } catch (error) {
    return {
      output: <Text color={colors.error}>Failed to fetch markets: {error instanceof Error ? error.message : 'Unknown error'}</Text>,
      error: true,
    };
  }
}

function showNewMarkets(withinMins: number = 120, limit: number = 10): { output: React.ReactNode; error?: boolean } {
  // Use tracked markets from database (more reliable than Gamma API)
  const allMarkets = getActiveTrackedMarkets();
  const now = Math.floor(Date.now() / 1000);
  const thresholdSecs = withinMins * 60;

  // Filter for markets added within the threshold
  const newMarkets = allMarkets
    .filter(m => (now - m.added_at) <= thresholdSecs)
    .sort((a, b) => b.added_at - a.added_at) // Most recent first
    .slice(0, limit);

  if (newMarkets.length === 0) {
    return {
      output: (
        <Box flexDirection="column">
          <Header>NEW TRACKED MARKETS (last {withinMins}m)</Header>
          <Text color={colors.textMuted}>No markets added in the last {withinMins} minutes.</Text>
          <Text color={colors.textDim}>New markets are discovered via WebSocket when Polymarket creates them.</Text>
        </Box>
      ),
    };
  }

  return {
    output: (
      <Box flexDirection="column">
        <Header>NEW TRACKED MARKETS (last {withinMins}m) - {newMarkets.length} found</Header>
        <Box>
          <Text color={colors.textMuted}>{'  Added'.padEnd(10)}</Text>
          <Text color={colors.textMuted}>{'Ends'.padEnd(8)}</Text>
          <Text color={colors.textMuted}>{'Market'}</Text>
        </Box>
        <Divider />
        {newMarkets.map((market) => {
          const slug = (market.slug || market.market_id).slice(0, 50);
          const addedAgo = Math.floor((now - market.added_at) / 60);
          const addedStr = addedAgo < 60 ? `${addedAgo}m ago` : `${Math.floor(addedAgo / 60)}h ago`;
          const endsStr = formatEndDate(market.end_date);
          return (
            <Box key={market.market_id}>
              <Text color={colors.success}>  {addedStr.padEnd(8)}</Text>
              <Text color={colors.textMuted}>{endsStr.padEnd(8)}</Text>
              <Text>{slug}</Text>
            </Box>
          );
        })}
        <Divider />
        <Text color={colors.textDim}>Use /market show &lt;slug&gt; for details</Text>
      </Box>
    ),
  };
}

function showEndingMarkets(withinMins: number = 1440, limit: number = 10): { output: React.ReactNode; error?: boolean } {
  // Use tracked markets from database (more reliable than Gamma API)
  const allMarkets = getActiveTrackedMarkets();
  const now = Math.floor(Date.now() / 1000);
  const thresholdSecs = withinMins * 60;

  // Filter for markets ending within the threshold
  const endingMarkets = allMarkets
    .filter(m => {
      if (!m.end_date) return false;
      const timeUntilEnd = m.end_date - now;
      return timeUntilEnd > 0 && timeUntilEnd <= thresholdSecs;
    })
    .sort((a, b) => (a.end_date ?? Infinity) - (b.end_date ?? Infinity)) // Soonest first
    .slice(0, limit);

  const hours = Math.round(withinMins / 60);

  if (endingMarkets.length === 0) {
    // Show the soonest ending market for context
    const soonest = allMarkets
      .filter(m => m.end_date && m.end_date > now)
      .sort((a, b) => (a.end_date ?? Infinity) - (b.end_date ?? Infinity))[0];

    return {
      output: (
        <Box flexDirection="column">
          <Header>ENDING SOON (next {hours}h)</Header>
          <Text color={colors.textMuted}>No tracked markets ending in the next {hours} hours.</Text>
          {soonest && (
            <Text color={colors.textDim}>
              Soonest: {formatEndDate(soonest.end_date)} - {(soonest.slug || soonest.market_id).slice(0, 40)}
            </Text>
          )}
        </Box>
      ),
    };
  }

  return {
    output: (
      <Box flexDirection="column">
        <Header>ENDING SOON (next {hours}h) - {endingMarkets.length} found</Header>
        <Box>
          <Text color={colors.textMuted}>{'  Ends'.padEnd(10)}</Text>
          <Text color={colors.textMuted}>{'Pri'.padEnd(4)}</Text>
          <Text color={colors.textMuted}>{'Market'}</Text>
        </Box>
        <Divider />
        {endingMarkets.map((market) => {
          const slug = (market.slug || market.market_id).slice(0, 50);
          const endsStr = formatEndDate(market.end_date);
          const priority = calculatePriorityScore(market);
          return (
            <Box key={market.market_id}>
              <Text color={colors.warning}>  {endsStr.padEnd(8)}</Text>
              <Text color={priority.score >= 2 ? colors.success : colors.textMuted}>{String(priority.score).padEnd(4)}</Text>
              <Text>{slug}</Text>
            </Box>
          );
        })}
        <Divider />
        <Text color={colors.textDim}>Use /market show &lt;slug&gt; for details</Text>
      </Box>
    ),
  };
}

/**
 * Calculate priority score for a tracked market (matches SQL logic)
 * Priority order: 4=opportunity, 3=new+ending, 2=new, 1=ending, 0=normal
 */
function calculatePriorityScore(market: TrackedMarketRow): { score: number; reason: string } {
  const now = Math.floor(Date.now() / 1000);
  const addedAgo = now - market.added_at;
  const endsIn = market.end_date ? market.end_date - now : null;
  const lastOppAgo = market.last_opportunity_at ? now - market.last_opportunity_at : null;

  // Get thresholds from config (convert minutes to seconds)
  const newMarketMins = parseInt(getRuntimeConfig('priority.newMarketMins') ?? '120', 10);
  const endingSoonMins = parseInt(getRuntimeConfig('priority.endingSoonMins') ?? '600', 10);
  const newMarketSecs = newMarketMins * 60;
  const endingSoonSecs = endingSoonMins * 60;

  // Priority 1: Had opportunity in last 30 days (highest - score 4)
  if (lastOppAgo !== null && lastOppAgo <= 2592000) {
    const daysAgo = Math.floor(lastOppAgo / 86400);
    return { score: 4, reason: `opp ${daysAgo}d ago` };
  }

  // Priority 2: New AND ending soon (score 3)
  if (addedAgo <= newMarketSecs && endsIn !== null && endsIn > 0 && endsIn <= endingSoonSecs) {
    return { score: 3, reason: 'new+ending' };
  }

  // Priority 3: New market (score 2) - prioritize new over ending
  if (addedAgo <= newMarketSecs) {
    const minsAgo = Math.floor(addedAgo / 60);
    return { score: 2, reason: `new ${minsAgo}m` };
  }

  // Priority 4: Ending soon (score 1)
  if (endsIn !== null && endsIn > 0 && endsIn <= endingSoonSecs) {
    const minsLeft = Math.floor(endsIn / 60);
    return { score: 1, reason: `ends ${minsLeft}m` };
  }

  // Priority 5: Everything else (lowest - score 0)
  return { score: 0, reason: 'normal' };
}

/**
 * Format end date relative to now
 */
function formatEndDate(endDate: number | null): string {
  if (!endDate) return 'N/A';
  const now = Math.floor(Date.now() / 1000);
  const diff = endDate - now;

  if (diff <= 0) return 'ended';
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

/**
 * Format start date relative to now (how long ago)
 */
function formatStartDate(startDate: number | null): string {
  if (!startDate) return 'N/A';
  const now = Math.floor(Date.now() / 1000);
  const diff = now - startDate;

  if (diff < 0) return 'future'; // Shouldn't happen
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

/**
 * Show tracked markets sorted by priority, then by end date (soonest first)
 */
function showTrackedMarkets(limit: number = 10, showEnded: boolean = false): { output: React.ReactNode; error?: boolean } {
  const allMarkets = getActiveTrackedMarkets();
  const now = Math.floor(Date.now() / 1000);

  // Filter out ended markets unless explicitly requested
  const markets = showEnded
    ? allMarkets
    : allMarkets.filter(m => !m.end_date || m.end_date > now);

  const endedCount = allMarkets.length - markets.length;

  if (markets.length === 0) {
    return {
      output: (
        <Box flexDirection="column">
          <Header>TRACKED MARKETS</Header>
          <Text color={colors.textMuted}>No active markets currently tracked.</Text>
          {endedCount > 0 && (
            <Text color={colors.textDim}>{endedCount} ended markets hidden. Use /market --all to show.</Text>
          )}
          <Text color={colors.textDim}>Markets are added automatically via WebSocket or at startup.</Text>
        </Box>
      ),
    };
  }

  // Calculate priority and sort
  const withPriority = markets.map(m => ({
    ...m,
    priority: calculatePriorityScore(m),
  }));

  // Sort by: 1) priority (highest first), 2) start_date (earlier first), 3) end_date (soonest first)
  withPriority.sort((a, b) => {
    // Primary sort: priority score (descending)
    if (b.priority.score !== a.priority.score) {
      return b.priority.score - a.priority.score;
    }
    // Secondary sort: start_date (ascending - earlier first)
    const aStart = a.start_date ?? Infinity;
    const bStart = b.start_date ?? Infinity;
    if (aStart !== bStart) {
      return aStart - bStart;
    }
    // Tertiary sort: end_date (ascending - soonest first)
    const aEnd = a.end_date ?? Infinity;
    const bEnd = b.end_date ?? Infinity;
    return aEnd - bEnd;
  });

  const display = withPriority.slice(0, limit);

  // Count markets with liquidity
  const withLiquidity = markets.filter(m => m.has_liquidity === 1).length;

  // Priority score colors (4=opp, 3=new+ending, 2=new, 1=ending, 0=normal)
  const getPriorityColor = (score: number): string => {
    switch (score) {
      case 4: return colors.success;  // Opportunity detected
      case 3: return colors.success;  // New + ending
      case 2: return colors.primary;  // New
      case 1: return colors.warning;  // Ending soon
      default: return colors.textMuted; // Normal
    }
  };

  const headerText = endedCount > 0
    ? `TRACKED MARKETS (${markets.length} active, ${endedCount} ended hidden)`
    : `TRACKED MARKETS (${markets.length} total)`;

  return {
    output: (
      <Box flexDirection="column">
        <Header>{headerText}</Header>
        <Text color={colors.textDim}>Sorted by: Priority ↓, Start ↑, End ↑</Text>
        <Box>
          <Text color={colors.textMuted}>{'Pri'.padEnd(4)}</Text>
          <Text color={colors.textMuted}>{'Reason'.padEnd(12)}</Text>
          <Text color={colors.textMuted}>{'Start'.padEnd(7)}</Text>
          <Text color={colors.textMuted}>{'Ends'.padEnd(7)}</Text>
          <Text color={colors.textMuted}>{'Liq'.padEnd(4)}</Text>
          <Text color={colors.textMuted}>{'Market'}</Text>
        </Box>
        <Divider />
        {display.map((market) => {
          const slug = market.slug
            ? (market.slug.length > 35 ? market.slug.slice(0, 32) + '...' : market.slug)
            : market.market_id.slice(0, 20) + '...';

          const liqIndicator = market.has_liquidity === 1 ? '✓' : '·';
          const liqColor = market.has_liquidity === 1 ? colors.success : colors.textDim;

          return (
            <Box key={market.market_id}>
              <Text color={getPriorityColor(market.priority.score)} bold>
                {String(market.priority.score).padEnd(4)}
              </Text>
              <Text color={getPriorityColor(market.priority.score)}>
                {market.priority.reason.padEnd(12)}
              </Text>
              <Text color={colors.textDim}>
                {formatStartDate(market.start_date).padEnd(7)}
              </Text>
              <Text color={market.end_date && (market.end_date - Date.now() / 1000) < 3600 ? colors.warning : colors.textMuted}>
                {formatEndDate(market.end_date).padEnd(7)}
              </Text>
              <Text color={liqColor}>{liqIndicator.padEnd(4)}</Text>
              <Text>{slug}</Text>
            </Box>
          );
        })}
        <Divider />
        <Box flexDirection="column">
          <Text color={colors.textMuted}>
            Priority: 4=opp  3=new+end  2=new  1=ending  0=normal │ Liq: {withLiquidity}/{markets.length}
          </Text>
          <Text color={colors.textDim}>
            (new={'<'}{getRuntimeConfig('priority.newMarketMins') ?? '120'}m, ending={'<'}{getRuntimeConfig('priority.endingSoonMins') ?? '600'}m)
          </Text>
          {endedCount > 0 && !showEnded && (
            <Text color={colors.textDim}>Use /market --all to include {endedCount} ended markets</Text>
          )}
        </Box>
      </Box>
    ),
  };
}

async function showTopMarkets(limit: number = 5, sortBy: 'volume' | 'liquidity' = 'volume', includeAll: boolean = false): Promise<{ output: React.ReactNode; error?: boolean }> {
  const gammaClient = new GammaClient();
  const markets = await gammaClient.getMarkets({
    active: true,
    closed: includeAll ? undefined : false,
    limit: Math.max(100, limit * 2),
  });

  const sorted = [...markets]
    .sort((a, b) => parseFloat(b[sortBy] || '0') - parseFloat(a[sortBy] || '0'))
    .slice(0, limit);

  return {
    output: (
      <Box flexDirection="column">
        <Header>TOP {sorted.length} BY {sortBy.toUpperCase()}</Header>
        <Box>
          <Text color={colors.textMuted}>{'  # '.padEnd(4)}</Text>
          <Text color={colors.textMuted}>{'Question'.padEnd(45)}</Text>
          <Text color={colors.textMuted}>{'    ID'}</Text>
          <Text color={colors.textMuted}>{'    Volume'}</Text>
          <Text color={colors.textMuted}>{'     Liq'}</Text>
        </Box>
        <Divider />
        {sorted.map((market, i) => {
          const q = market.question.length > 45 ? market.question.slice(0, 42) + '...' : market.question;
          const vol = formatNumber(parseFloat(market.volume || '0'));
          const liq = formatNumber(parseFloat(market.liquidity || '0'));
          return (
            <Box key={market.id}>
              <Text color={colors.primary} bold>{String(i + 1).padStart(2)}. </Text>
              <Text>{q.padEnd(45)} </Text>
              <Text color={colors.textMuted}>{market.id.padStart(6)} </Text>
              <Text color={colors.success}>${vol.padStart(8)} </Text>
              <Text color={colors.textMuted}>${liq.padStart(7)}</Text>
            </Box>
          );
        })}
        <Divider />
      </Box>
    ),
  };
}

/**
 * Sync markets from Gamma API - fast metadata sync (no order book checking)
 * This uses the optimized syncMarketsFromGamma function
 */
async function syncMarketsCommand(withinDays?: number): Promise<{ output: React.ReactNode }> {
  const syncWithinDays = withinDays ?? parseInt(getRuntimeConfig('strategy.syncWithinDays') ?? '365', 10);
  const beforeCount = getTrackedMarketsCount();

  // Collect progress messages
  const progressLog: string[] = [];
  progressLog.push(`Starting sync (markets ending within ${syncWithinDays} days)...`);

  const syncResult = await syncMarketsFromGamma({
    withinDays: syncWithinDays,
    onProgress: (message, current, _total) => {
      // Only log significant progress updates
      if (message.includes('Fetched') && current > 0 && current % 500 === 0) {
        progressLog.push(`  → ${message}`);
      } else if (message.includes('Cleaned up') || message.includes('Saving')) {
        progressLog.push(`  → ${message}`);
      }
    },
  });

  const afterCount = getTrackedMarketsCount();
  const delta = afterCount - beforeCount;
  const deltaStr = delta > 0 ? `+${delta}` : delta < 0 ? String(delta) : '±0';

  const output = (
    <Box flexDirection="column">
      <Header>MARKET SYNC</Header>
      <Divider />

      {/* Progress log */}
      {progressLog.map((line, i) => (
        <Text key={i} color={colors.textDim}>{line}</Text>
      ))}

      <Text color={colors.textDim}>  → Fetched {syncResult.totalFetched} markets total</Text>
      <Text color={colors.textDim}>  → Filtered to {syncResult.totalFetched - syncResult.skippedNonBinary} binary markets</Text>
      <Text color={colors.textDim}>  → Saved to database in {(syncResult.elapsedMs / 1000).toFixed(1)}s</Text>

      <Divider />
      <Header>RESULTS</Header>

      <Box gap={2} marginTop={0}>
        <Box>
          <Text color={colors.textMuted}>New markets:     </Text>
          <Text color={syncResult.newMarkets > 0 ? colors.success : colors.textMuted} bold>
            {String(syncResult.newMarkets).padStart(5)}
          </Text>
        </Box>
      </Box>
      <Box gap={2}>
        <Box>
          <Text color={colors.textMuted}>Updated:         </Text>
          <Text color={colors.text}>{String(syncResult.updatedMarkets).padStart(5)}</Text>
        </Box>
      </Box>
      <Box gap={2}>
        <Box>
          <Text color={colors.textMuted}>Expired removed: </Text>
          <Text color={syncResult.expiredMarkets > 0 ? colors.warning : colors.textMuted}>
            {String(syncResult.expiredMarkets).padStart(5)}
          </Text>
        </Box>
      </Box>
      <Box gap={2}>
        <Box>
          <Text color={colors.textMuted}>Non-binary skip: </Text>
          <Text color={colors.textDim}>{String(syncResult.skippedNonBinary).padStart(5)}</Text>
        </Box>
      </Box>

      <Divider />
      <Box>
        <Text color={colors.textMuted}>Tracked markets: </Text>
        <Text>{beforeCount}</Text>
        <Text color={colors.textMuted}> → </Text>
        <Text bold>{afterCount}</Text>
        <Text color={delta > 0 ? colors.success : delta < 0 ? colors.warning : colors.textMuted}> ({deltaStr})</Text>
      </Box>
      <Text color={colors.textDim}>
        Sync window: {syncWithinDays} days │ WebSocket adds new markets automatically
      </Text>
    </Box>
  );

  return { output };
}

// Cushion analysis (moved from /status cushion)
function formatPctPrecise(value: number, showSign: boolean = false): string {
  const pct = value * 100;
  const prefix = showSign && pct > 0 ? '+' : '';
  return `${prefix}${pct.toFixed(4)}%`;
}

async function showCushions(daemon: UseDaemonResult): Promise<{ output: React.ReactNode; error?: boolean }> {
  if (!daemon.isConnected) {
    return {
      output: (
        <Text color={colors.textMuted}>
          Not connected to daemon. Use 'stquant --bot' to start the bot server.
        </Text>
      ),
    };
  }

  try {
    const result = await daemon.getCushions();

    if (!result) {
      return {
        output: <Text color={colors.error}>Failed to get cushion data</Text>,
        error: true,
      };
    }

    const { cushions, feeRate, cushionMin } = result;

    if (cushions.length === 0) {
      return {
        output: (
          <Box flexDirection="column">
            <Text bold color={colors.primary}>CUSHION ANALYSIS</Text>
            <Text color={colors.textMuted}>No tracked markets</Text>
          </Box>
        ),
      };
    }

    // Separate markets with data from those without
    const withData = cushions.filter(c => c.combinedAsk > 0);
    const withoutData = cushions.length - withData.length;

    // Sort markets with data by effective cushion descending (best opportunities first)
    const sorted = [...withData].sort((a, b) => b.effectiveCushion - a.effectiveCushion);

    // Count markets meeting threshold
    const meetingThreshold = withData.filter(c => c.meetsThreshold).length;

    // Find best opportunity (from markets with data only)
    const best = sorted[0];

    return {
      output: (
        <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
          <Box flexDirection="row" marginBottom={1}>
            <Text bold color={colors.primary}>CUSHION ANALYSIS</Text>
            <Text color={colors.textDim}>  (Fee: {formatPctPrecise(feeRate)}, Min: {formatPctPrecise(cushionMin)})</Text>
          </Box>

          {/* Summary */}
          <Box marginBottom={1}>
            <Text color={colors.textMuted}>Tracked: </Text>
            <Text color={colors.text}>{cushions.length}</Text>
            <Text color={colors.textDim}>  |  </Text>
            <Text color={colors.textMuted}>With book data: </Text>
            <Text color={withData.length > 0 ? colors.text : colors.warning}>{withData.length}</Text>
            <Text color={colors.textDim}>  |  </Text>
            <Text color={colors.textMuted}>Meeting threshold: </Text>
            <Text color={meetingThreshold > 0 ? colors.success : colors.textMuted}>{meetingThreshold}</Text>
          </Box>

          {/* Best opportunity */}
          {best && best.combinedAsk > 0 && (
            <Box flexDirection="column" marginBottom={1}>
              <Text bold color={colors.accent}>BEST OPPORTUNITY</Text>
              <Box>
                <Text color={colors.textMuted}>  </Text>
                <Text color={colors.text}>{best.slug.length > 40 ? best.slug.slice(0, 37) + '...' : best.slug}</Text>
              </Box>
              <Box>
                <Text color={colors.textMuted}>  YES: </Text>
                <Text color={colors.error}>{formatPctPrecise(best.yesAsk)}</Text>
                <Text color={colors.textMuted}> + NO: </Text>
                <Text color={colors.error}>{formatPctPrecise(best.noAsk)}</Text>
                <Text color={colors.textMuted}> = </Text>
                <Text bold>{formatPctPrecise(best.combinedAsk)}</Text>
              </Box>
              <Box>
                <Text color={colors.textMuted}>  Cushion: </Text>
                <Text color={best.cushion > 0 ? colors.success : colors.textMuted}>{formatPctPrecise(best.cushion, true)}</Text>
                <Text color={colors.textMuted}> → Effective: </Text>
                <Text color={best.meetsThreshold ? colors.success : colors.warning} bold>
                  {formatPctPrecise(best.effectiveCushion, true)}
                </Text>
                <Text color={colors.textMuted}> </Text>
                <Text color={best.meetsThreshold ? colors.success : colors.textMuted}>
                  {best.meetsThreshold ? '✓ SIGNAL' : '✗ NO SIGNAL'}
                </Text>
              </Box>
            </Box>
          )}

          {/* Top 5 markets table */}
          <Box flexDirection="column">
            <Text bold color={colors.accent}>TOP 5 MARKETS</Text>
            {sorted.length === 0 ? (
              <Text color={colors.textMuted}>  No markets with order book data yet ({withoutData} awaiting data)</Text>
            ) : (
              <>
                <Box>
                  <Text color={colors.textMuted}>{'  Slug'.padEnd(35)}</Text>
                  <Text color={colors.textMuted}>{'Y+N'.padStart(12)}</Text>
                  <Text color={colors.textMuted}>{'Cushion'.padStart(14)}</Text>
                  <Text color={colors.textMuted}>{'Effect'.padStart(14)}</Text>
                  <Text color={colors.textMuted}>{'  '}</Text>
                </Box>
                {sorted.slice(0, 5).map((c: CushionData) => {
                  const slug = c.slug.length > 32 ? c.slug.slice(0, 29) + '...' : c.slug;
                  return (
                    <Box key={c.marketId}>
                      <Text color={colors.textMuted}>  </Text>
                      <Text color={colors.text}>{slug.padEnd(33)}</Text>
                      <Text color={colors.text}>
                        {formatPctPrecise(c.combinedAsk).padStart(12)}
                      </Text>
                      <Text color={c.cushion > 0 ? colors.success : colors.textMuted}>
                        {formatPctPrecise(c.cushion, true).padStart(14)}
                      </Text>
                      <Text color={c.meetsThreshold ? colors.success : colors.warning}>
                        {formatPctPrecise(c.effectiveCushion, true).padStart(14)}
                      </Text>
                      <Text color={c.meetsThreshold ? colors.success : colors.textDim}>
                        {c.meetsThreshold ? '  ✓' : ''}
                      </Text>
                    </Box>
                  );
                })}
              </>
            )}
          </Box>

          {/* Explanation */}
          <Box marginTop={1}>
            <Text color={colors.textDim}>
              Signal requires: Effective cushion ≥ {formatPctPrecise(cushionMin)} (Combined ask ≤ {formatPctPrecise(1 - cushionMin - feeRate)})
            </Text>
          </Box>
        </Box>
      ),
    };
  } catch (error) {
    return {
      output: <Text color={colors.error}>Error: {error instanceof Error ? error.message : 'Unknown error'}</Text>,
      error: true,
    };
  }
}

// Main command handler
export const marketCommand: CommandHandler = async (args, context) => {
  // Parse --all / -a flag
  const { cleanArgs, includeAll } = parseFlags(args);
  const subCommand = cleanArgs[0]?.toLowerCase();

  if (!subCommand) {
    // Show tracked markets by priority (default)
    return showTrackedMarkets(10, includeAll);
  }

  try {
    switch (subCommand) {
      case 'cushion':
      case 'c':
        // Cushion analysis (moved from /status cushion)
        return showCushions(context.daemon);

      case 'show':
      case 's':
        if (!cleanArgs[1]) {
          return {
            output: <Text color={colors.error}>Usage: /market show &lt;slug or id&gt; [--all]</Text>,
            error: true,
          };
        }
        return await showMarket(cleanArgs.slice(1).join('-'), includeAll);

      case 'search':
        if (!cleanArgs[1]) {
          return {
            output: <Text color={colors.error}>Usage: /market search &lt;query&gt; [--all]</Text>,
            error: true,
          };
        }
        const searchLimit = parseInt(cleanArgs[cleanArgs.length - 1]) || 5;
        const query = cleanArgs.slice(1).join(' ').replace(/\d+$/, '').trim();
        return await searchMarkets(query, searchLimit, includeAll);

      case 'book':
      case 'b':
        if (!cleanArgs[1]) {
          return {
            output: <Text color={colors.error}>Usage: /market book &lt;slug or id&gt; [--all]</Text>,
            error: true,
          };
        }
        return await showOrderBook(cleanArgs.slice(1).join('-'), 5, includeAll);

      case 'top':
      case 't':
        const topLimit = parseInt(cleanArgs[1]) || 5;
        const sortBy = cleanArgs[2] === 'liquidity' ? 'liquidity' : 'volume';
        return await showTopMarkets(topLimit, sortBy, includeAll);

      case 'new':
      case 'n':
        // /market new [minutes] - default from config (priority.newMarketMins)
        const defaultNewMins = parseInt(getRuntimeConfig('priority.newMarketMins') ?? '120', 10);
        const newMins = parseInt(cleanArgs[1]) || defaultNewMins;
        return showNewMarkets(newMins, 10);

      case 'ending':
      case 'e':
        // /market ending [hours] - default from config (priority.endingSoonMins / 60)
        const defaultEndingHours = Math.ceil(parseInt(getRuntimeConfig('priority.endingSoonMins') ?? '600', 10) / 60);
        const endingHours = parseInt(cleanArgs[1]) || defaultEndingHours;
        return showEndingMarkets(endingHours * 60, 10);

      case 'overview':
      case 'o':
        // Show Gamma API market overview (old default)
        return await showMarketOverview(includeAll);

      case 'tracked':
        // Explicit tracked markets view with optional limit
        const trackedLimit = parseInt(cleanArgs[1]) || 10;
        return showTrackedMarkets(trackedLimit, includeAll);

      case 'sync':
        // /market sync [days] - sync markets ending within N days (default from config)
        const syncDays = cleanArgs[1] && /^\d+$/.test(cleanArgs[1])
          ? parseInt(cleanArgs[1])
          : undefined;
        return await syncMarketsCommand(syncDays);

      case 'scan':
        // /market scan is now an alias for sync (both just sync metadata)
        const scanDays = cleanArgs[1] && /^\d+$/.test(cleanArgs[1])
          ? parseInt(cleanArgs[1])
          : undefined;
        return await syncMarketsCommand(scanDays);

      default:
        // Check if it's a number (shorthand for /market tracked N)
        if (/^\d+$/.test(subCommand)) {
          return showTrackedMarkets(parseInt(subCommand), includeAll);
        }

        return {
          output: (
            <Box flexDirection="column">
              <Text>Unknown subcommand: {subCommand}</Text>
              <Text color={colors.textMuted}>Available: cushion, show, search, book, top, new, ending, overview, tracked, sync, scan</Text>
              <Text color={colors.textMuted}>Use --all or -a to include closed markets</Text>
            </Box>
          ),
          error: true,
        };
    }
  } catch (error) {
    return {
      output: <Text color={colors.error}>Error: {error instanceof Error ? error.message : 'Unknown error'}</Text>,
      error: true,
    };
  }
};
