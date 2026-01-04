/**
 * PositionTable Component
 *
 * Displays current positions with P&L information.
 */

import { Box, Text } from 'ink';
import { useAppContext } from '../state/AppContext.js';
import { formatCurrency, formatPrice, truncate } from '../utils/format.js';
import { colors, pnlColor } from '../utils/colors.js';

export function PositionTable() {
  const { state } = useAppContext();
  const positions = state.appState?.positions ?? [];

  if (positions.length === 0) {
    return (
      <Box paddingY={1}>
        <Text color={colors.textMuted}>No open positions</Text>
      </Box>
    );
  }

  // Column widths
  const cols = {
    market: 24,
    outcome: 6,
    size: 10,
    entry: 8,
    current: 8,
    unrealized: 12,
    realized: 12,
  };

  return (
    <Box flexDirection="column">
      {/* Header */}
      <Box flexDirection="row" marginBottom={1}>
        <Text color={colors.textMuted} bold>
          {'Market'.padEnd(cols.market)}
          {'Out'.padEnd(cols.outcome)}
          {'Size'.padStart(cols.size)}
          {'Entry'.padStart(cols.entry)}
          {'Price'.padStart(cols.current)}
          {'Unrealized'.padStart(cols.unrealized)}
          {'Realized'.padStart(cols.realized)}
        </Text>
      </Box>

      {/* Rows */}
      {positions.map((pos) => {
        const unrealizedPnl = pos.unrealized_pnl ?? 0;
        const realizedPnl = pos.realized_pnl ?? 0;

        return (
          <Box key={`${pos.market_id}-${pos.outcome}`} flexDirection="row">
            <Text>
              {truncate(pos.market_id, cols.market - 1).padEnd(cols.market)}
            </Text>
            <Text color={pos.outcome === 'YES' ? colors.success : colors.error}>
              {pos.outcome.padEnd(cols.outcome)}
            </Text>
            <Text>
              {pos.size.toFixed(0).padStart(cols.size)}
            </Text>
            <Text>
              {formatPrice(pos.avg_entry_price).padStart(cols.entry)}
            </Text>
            <Text>
              {formatPrice(pos.current_price).padStart(cols.current)}
            </Text>
            <Text color={pnlColor(unrealizedPnl)}>
              {formatCurrency(unrealizedPnl).padStart(cols.unrealized)}
            </Text>
            <Text color={pnlColor(realizedPnl)}>
              {formatCurrency(realizedPnl).padStart(cols.realized)}
            </Text>
          </Box>
        );
      })}
    </Box>
  );
}
