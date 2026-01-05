/**
 * Status Command
 *
 * Display bot status, positions, and P&L.
 */

import React from 'react';
import { Text, Box } from 'ink';
import { colors, pnlColor } from '../utils/colors.js';
import { formatCurrency, formatPrice, formatDuration } from '../utils/format.js';
import type { UseDaemonResult } from '../state/useDaemon.js';

import type { CommandHandler } from './index.js';

// Format percentage with sign (4 decimal precision for cushion analysis)
function formatPct(value: number, showSign: boolean = false): string {
  const pct = value * 100;
  const prefix = showSign && pct > 0 ? '+' : '';
  return `${prefix}${pct.toFixed(4)}%`;
}

// Show cushion data for all tracked markets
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
            <Text color={colors.textDim}>  (Fee: {formatPct(feeRate)}, Min: {formatPct(cushionMin)})</Text>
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
                <Text color={colors.error}>{formatPct(best.yesAsk)}</Text>
                <Text color={colors.textMuted}> + NO: </Text>
                <Text color={colors.error}>{formatPct(best.noAsk)}</Text>
                <Text color={colors.textMuted}> = </Text>
                <Text bold>{formatPct(best.combinedAsk)}</Text>
              </Box>
              <Box>
                <Text color={colors.textMuted}>  Cushion: </Text>
                <Text color={best.cushion > 0 ? colors.success : colors.textMuted}>{formatPct(best.cushion, true)}</Text>
                <Text color={colors.textMuted}> → Effective: </Text>
                <Text color={best.meetsThreshold ? colors.success : colors.warning} bold>
                  {formatPct(best.effectiveCushion, true)}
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
                {sorted.slice(0, 5).map((c) => {
                  const slug = c.slug.length > 32 ? c.slug.slice(0, 29) + '...' : c.slug;
                  return (
                    <Box key={c.marketId}>
                      <Text color={colors.textMuted}>  </Text>
                      <Text color={colors.text}>{slug.padEnd(33)}</Text>
                      <Text color={colors.text}>
                        {formatPct(c.combinedAsk).padStart(12)}
                      </Text>
                      <Text color={c.cushion > 0 ? colors.success : colors.textMuted}>
                        {formatPct(c.cushion, true).padStart(14)}
                      </Text>
                      <Text color={c.meetsThreshold ? colors.success : colors.warning}>
                        {formatPct(c.effectiveCushion, true).padStart(14)}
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
              Signal requires: Effective cushion ≥ {formatPct(cushionMin)} (Combined ask ≤ {formatPct(1 - cushionMin - feeRate)})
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

export const statusCommand: CommandHandler = async (args, context) => {
  const { state, daemon } = context;

  // Handle /status cushion subcommand
  if (args[0]?.toLowerCase() === 'cushion' || args[0]?.toLowerCase() === 'c') {
    return showCushions(daemon);
  }

  // Trigger background refresh (don't await - use cached state for immediate display)
  if (daemon.isConnected) {
    daemon.refreshState().catch(() => {});
  }

  const appState = state.appState;

  if (!appState) {
    return {
      output: (
        <Text color={colors.textMuted}>
          Not connected to daemon. Use 'stquant --bot' to start the bot server.
        </Text>
      ),
    };
  }

  // Calculate uptime (convert ms to seconds)
  const uptime = appState.startedAt
    ? formatDuration(Math.floor((Date.now() - appState.startedAt) / 1000))
    : 'N/A';

  // Mode string
  const mode = appState.paper ? 'PAPER' : appState.dryRun ? 'DRY-RUN' : 'LIVE';

  // State string
  const botState = appState.halted ? 'HALTED' : appState.running ? 'RUNNING' : 'STOPPED';
  const stateColor = appState.halted ? colors.halted : appState.running ? colors.success : colors.textMuted;

  const positions = appState.positions ?? [];
  const orders = appState.openOrders ?? [];
  const pnl = appState.dailyPnl;

  return {
    output: (
      <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
        {/* Header */}
        <Box flexDirection="row" marginBottom={1}>
          <Text bold color={colors.primary}>STATUS</Text>
        </Box>

        {/* Status line */}
        <Box flexDirection="row" marginBottom={1}>
          <Text>Mode: </Text>
          <Text color={appState.paper ? colors.paper : colors.live}>{mode}</Text>
          <Text color={colors.textDim}>  |  </Text>
          <Text>State: </Text>
          <Text color={stateColor}>{botState}</Text>
          <Text color={colors.textDim}>  |  </Text>
          <Text>Uptime: </Text>
          <Text color={colors.text}>{uptime}</Text>
        </Box>

        {/* Positions */}
        <Box flexDirection="column" marginBottom={1}>
          <Text bold color={colors.accent}>POSITIONS ({positions.length})</Text>
          {positions.length === 0 ? (
            <Text color={colors.textMuted}>  No open positions</Text>
          ) : (
            positions.map((p, i) => {
              const prefix = i === positions.length - 1 ? '  \u2514\u2500' : '  \u251C\u2500';
              const pnlValue = p.unrealized_pnl ?? 0;
              return (
                <Box key={`${p.market_id}-${p.outcome}`} flexDirection="row">
                  <Text color={colors.textDim}>{prefix} </Text>
                  <Text color={colors.text}>
                    {p.market_id.slice(0, 12)} {p.outcome}
                  </Text>
                  <Text color={colors.textMuted}>  </Text>
                  <Text color={colors.text}>
                    {p.size} @ {formatPrice(p.avg_entry_price)}
                  </Text>
                  <Text color={colors.textMuted}>  P&L: </Text>
                  <Text color={pnlColor(pnlValue)}>
                    {pnlValue >= 0 ? '+' : ''}{formatCurrency(pnlValue)}
                  </Text>
                </Box>
              );
            })
          )}
        </Box>

        {/* Open Orders */}
        <Box flexDirection="column" marginBottom={1}>
          <Text bold color={colors.accent}>OPEN ORDERS ({orders.length})</Text>
          {orders.length === 0 ? (
            <Text color={colors.textMuted}>  No open orders</Text>
          ) : (
            orders.slice(0, 5).map((o, i) => {
              const prefix = i === Math.min(orders.length, 5) - 1 ? '  \u2514\u2500' : '  \u251C\u2500';
              const sideColor = o.side === 'BUY' ? colors.success : colors.error;
              return (
                <Box key={o.id} flexDirection="row">
                  <Text color={colors.textDim}>{prefix} </Text>
                  <Text color={colors.text}>{o.market_id.slice(0, 12)} </Text>
                  <Text color={sideColor}>{o.side} </Text>
                  <Text color={colors.text}>{o.size} @ {formatPrice(o.price)}</Text>
                  <Text color={colors.textMuted}>  {o.status}</Text>
                </Box>
              );
            })
          )}
          {orders.length > 5 && (
            <Text color={colors.textMuted}>  ... and {orders.length - 5} more</Text>
          )}
        </Box>

        {/* Daily P&L */}
        {pnl && (
          <Box flexDirection="row">
            <Text bold color={colors.accent}>DAILY P&L: </Text>
            <Text color={pnlColor(pnl.realized_pnl)}>
              {pnl.realized_pnl >= 0 ? '+' : ''}{formatCurrency(pnl.realized_pnl)} realized
            </Text>
            <Text color={colors.textDim}>  |  </Text>
            <Text color={pnlColor(pnl.unrealized_pnl)}>
              {pnl.unrealized_pnl >= 0 ? '+' : ''}{formatCurrency(pnl.unrealized_pnl)} unrealized
            </Text>
          </Box>
        )}
      </Box>
    ),
  };
};
