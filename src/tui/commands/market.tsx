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

import type { CommandHandler } from './index.js';
import type { GammaMarket, OrderBook } from '../../clients/types.js';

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

// Main command handler
export const marketCommand: CommandHandler = async (args, _context) => {
  // Parse --all / -a flag
  const { cleanArgs, includeAll } = parseFlags(args);
  const subCommand = cleanArgs[0]?.toLowerCase();

  if (!subCommand) {
    // Show market overview
    return await showMarketOverview(includeAll);
  }

  try {
    switch (subCommand) {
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

      default:
        return {
          output: (
            <Box flexDirection="column">
              <Text>Unknown subcommand: {subCommand}</Text>
              <Text color={colors.textMuted}>Available: show, search, book, top</Text>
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
