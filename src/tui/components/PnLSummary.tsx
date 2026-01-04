/**
 * PnLSummary Component
 *
 * Shows daily P&L statistics.
 */

import { Box, Text } from 'ink';
import { useAppContext } from '../state/AppContext.js';
import { formatCurrency, formatPercent } from '../utils/format.js';
import { colors, pnlColor } from '../utils/colors.js';

export function PnLSummary() {
  const { state } = useAppContext();
  const pnl = state.appState?.dailyPnl;

  const realized = pnl?.realized_pnl ?? 0;
  const unrealized = pnl?.unrealized_pnl ?? 0;
  const total = realized + unrealized;
  const trades = pnl?.trades_count ?? 0;
  const wins = pnl?.win_count ?? 0;
  const losses = pnl?.loss_count ?? 0;
  const winRate = trades > 0 ? wins / trades : 0;

  return (
    <Box flexDirection="column" borderStyle="single" borderColor={colors.border} paddingX={1}>
      <Text bold color={colors.primary}>Today's P&L</Text>

      <Box flexDirection="row" justifyContent="space-between" marginTop={1}>
        <Box flexDirection="column" gap={0}>
          <Box flexDirection="row" gap={1}>
            <Text color={colors.textMuted}>Realized:</Text>
            <Text color={pnlColor(realized)} bold>
              {formatCurrency(realized)}
            </Text>
          </Box>
          <Box flexDirection="row" gap={1}>
            <Text color={colors.textMuted}>Unrealized:</Text>
            <Text color={pnlColor(unrealized)}>
              {formatCurrency(unrealized)}
            </Text>
          </Box>
          <Box flexDirection="row" gap={1}>
            <Text color={colors.textMuted}>Total:</Text>
            <Text color={pnlColor(total)} bold>
              {formatCurrency(total)}
            </Text>
          </Box>
        </Box>

        <Box flexDirection="column" gap={0}>
          <Box flexDirection="row" gap={1}>
            <Text color={colors.textMuted}>Trades:</Text>
            <Text>{trades}</Text>
          </Box>
          <Box flexDirection="row" gap={1}>
            <Text color={colors.textMuted}>W/L:</Text>
            <Text>
              <Text color={colors.success}>{wins}</Text>
              <Text color={colors.textMuted}>/</Text>
              <Text color={colors.error}>{losses}</Text>
            </Text>
          </Box>
          <Box flexDirection="row" gap={1}>
            <Text color={colors.textMuted}>Win Rate:</Text>
            <Text color={winRate >= 0.5 ? colors.success : colors.error}>
              {formatPercent(winRate)}
            </Text>
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
