/**
 * OrderTable Component
 *
 * Displays open orders.
 */

import { Box, Text } from 'ink';
import { useAppContext } from '../state/AppContext.js';
import { formatPrice, formatRelativeTime, truncate } from '../utils/format.js';
import { colors } from '../utils/colors.js';

export function OrderTable() {
  const { state } = useAppContext();
  const orders = state.appState?.openOrders ?? [];

  if (orders.length === 0) {
    return (
      <Box paddingY={1}>
        <Text color={colors.textMuted}>No open orders</Text>
      </Box>
    );
  }

  // Column widths
  const cols = {
    market: 20,
    side: 6,
    outcome: 6,
    price: 8,
    size: 10,
    filled: 10,
    status: 10,
    time: 10,
  };

  return (
    <Box flexDirection="column">
      {/* Header */}
      <Box flexDirection="row" marginBottom={1}>
        <Text color={colors.textMuted} bold>
          {'Market'.padEnd(cols.market)}
          {'Side'.padEnd(cols.side)}
          {'Out'.padEnd(cols.outcome)}
          {'Price'.padStart(cols.price)}
          {'Size'.padStart(cols.size)}
          {'Filled'.padStart(cols.filled)}
          {'Status'.padEnd(cols.status)}
          {'Time'.padEnd(cols.time)}
        </Text>
      </Box>

      {/* Rows */}
      {orders.slice(0, 10).map((order) => (
        <Box key={order.id} flexDirection="row">
          <Text>
            {truncate(order.market_id, cols.market - 1).padEnd(cols.market)}
          </Text>
          <Text color={order.side === 'BUY' ? colors.success : colors.error}>
            {order.side.padEnd(cols.side)}
          </Text>
          <Text color={order.outcome === 'YES' ? colors.success : colors.error}>
            {order.outcome.padEnd(cols.outcome)}
          </Text>
          <Text>
            {formatPrice(order.price).padStart(cols.price)}
          </Text>
          <Text>
            {order.size.toFixed(0).padStart(cols.size)}
          </Text>
          <Text>
            {order.filled_size.toFixed(0).padStart(cols.filled)}
          </Text>
          <Text color={getStatusColor(order.status)}>
            {order.status.padEnd(cols.status)}
          </Text>
          <Text color={colors.textMuted}>
            {formatRelativeTime(order.created_at * 1000).padEnd(cols.time)}
          </Text>
        </Box>
      ))}

      {orders.length > 10 && (
        <Text color={colors.textMuted}>
          ... and {orders.length - 10} more orders
        </Text>
      )}
    </Box>
  );
}

function getStatusColor(status: string): string {
  switch (status) {
    case 'open':
      return colors.success;
    case 'partial':
      return colors.warning;
    case 'pending':
      return colors.textMuted;
    default:
      return colors.text;
  }
}
