/**
 * Status Command
 *
 * Display bot status, positions, and P&L.
 */

import { Text, Box } from 'ink';
import { colors, pnlColor } from '../utils/colors.js';
import { formatCurrency, formatPrice, formatDuration } from '../utils/format.js';

import type { CommandHandler } from './index.js';

export const statusCommand: CommandHandler = async (_args, context) => {
  const { state, daemon } = context;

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
