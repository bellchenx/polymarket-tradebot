/**
 * Debug Command
 *
 * Display WebSocket health, performance metrics, and error counts.
 * Useful for diagnosing connection and data flow issues.
 */

import { Text, Box } from 'ink';
import { colors } from '../utils/colors.js';

import type { CommandHandler } from './index.js';
import type { MetricsSnapshot } from '../ipc/protocol.js';

/**
 * Format a number with thousands separators
 */
function formatNumber(n: number): string {
  return n.toLocaleString();
}

/**
 * Format duration in microseconds to a readable string
 */
function formatLatency(us: number): string {
  if (us < 1000) return `${us.toFixed(0)}µs`;
  if (us < 1000000) return `${(us / 1000).toFixed(2)}ms`;
  return `${(us / 1000000).toFixed(2)}s`;
}

/**
 * Get health status color based on error rate
 */
function getHealthColor(invalidCount: number, totalCount: number): string {
  if (totalCount === 0) return colors.textMuted;
  const errorRate = invalidCount / totalCount;
  if (errorRate === 0) return colors.success;
  if (errorRate < 0.01) return colors.warning; // < 1% errors
  return colors.error; // >= 1% errors
}

/**
 * Render WebSocket health section
 */
function renderWSHealth(metrics: MetricsSnapshot, showSamples: boolean = false) {
  const received = metrics.counters['ws.messages_received'] ?? 0;
  const invalid = metrics.counters['ws.messages_invalid'] ?? 0;
  const bookMsgs = metrics.counters['ws.book_message'] ?? 0;
  const priceChangeMsgs = metrics.counters['ws.price_change_message'] ?? 0;
  const marketUpdates = metrics.counters['ws.market_updates'] ?? 0;
  const invalidSamples = metrics.wsInvalidSamples ?? [];

  const errorRate = received > 0 ? ((invalid / received) * 100).toFixed(2) : '0.00';
  const healthColor = getHealthColor(invalid, received);

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text bold color={colors.accent}>WEBSOCKET HEALTH</Text>
      <Box flexDirection="row">
        <Text color={colors.textMuted}>  Status: </Text>
        <Text color={healthColor}>
          {invalid === 0 ? 'HEALTHY' : invalid < 10 ? 'DEGRADED' : 'ERRORS'}
        </Text>
      </Box>
      <Box flexDirection="row">
        <Text color={colors.textMuted}>  Messages received: </Text>
        <Text color={colors.text}>{formatNumber(received)}</Text>
      </Box>
      <Box flexDirection="row">
        <Text color={colors.textMuted}>  Invalid messages: </Text>
        <Text color={invalid > 0 ? colors.error : colors.success}>{formatNumber(invalid)}</Text>
        <Text color={colors.textMuted}> ({errorRate}%)</Text>
      </Box>
      <Box flexDirection="row">
        <Text color={colors.textMuted}>  Book snapshots: </Text>
        <Text color={colors.text}>{formatNumber(bookMsgs)}</Text>
      </Box>
      <Box flexDirection="row">
        <Text color={colors.textMuted}>  Price changes: </Text>
        <Text color={colors.text}>{formatNumber(priceChangeMsgs)}</Text>
      </Box>
      {marketUpdates > 0 && (
        <Box flexDirection="row">
          <Text color={colors.textMuted}>  Market updates: </Text>
          <Text color={colors.text}>{formatNumber(marketUpdates)}</Text>
        </Box>
      )}
      {showSamples && invalidSamples.length > 0 && (
        <Box flexDirection="column" marginTop={1}>
          <Text bold color={colors.warning}>  Invalid Message Samples:</Text>
          {invalidSamples.map((sample, i) => (
            <Text key={i} color={colors.textDim} wrap="wrap">    {i + 1}. {sample}</Text>
          ))}
        </Box>
      )}
    </Box>
  );
}

/**
 * Render order book metrics section
 */
function renderBookMetrics(metrics: MetricsSnapshot) {
  const snapshots = metrics.counters['book.snapshots_received'] ?? 0;
  const deltas = metrics.counters['book.deltas_received'] ?? 0;
  // book.tracked_markets counts tokens, divide by 2 for markets (YES + NO per market)
  const trackedMarkets = Math.floor((metrics.gauges['book.tracked_markets'] ?? 0) / 2);

  const snapshotLatency = metrics.histograms['book.apply_snapshot'];
  const deltaLatency = metrics.histograms['book.apply_delta'];
  const spreadLatency = metrics.histograms['book.calculate_spread'];

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text bold color={colors.accent}>ORDER BOOK</Text>
      <Box flexDirection="row">
        <Text color={colors.textMuted}>  Tracked markets: </Text>
        <Text color={colors.text}>{trackedMarkets}</Text>
      </Box>
      <Box flexDirection="row">
        <Text color={colors.textMuted}>  Snapshots applied: </Text>
        <Text color={colors.text}>{formatNumber(snapshots)}</Text>
        {snapshotLatency && (
          <Text color={colors.textDim}>  (avg: {formatLatency(snapshotLatency.mean)})</Text>
        )}
      </Box>
      <Box flexDirection="row">
        <Text color={colors.textMuted}>  Deltas applied: </Text>
        <Text color={colors.text}>{formatNumber(deltas)}</Text>
        {deltaLatency && (
          <Text color={colors.textDim}>  (avg: {formatLatency(deltaLatency.mean)})</Text>
        )}
      </Box>
      {spreadLatency && (
        <Box flexDirection="row">
          <Text color={colors.textMuted}>  Spread calc latency: </Text>
          <Text color={colors.text}>
            p50={formatLatency(spreadLatency.p50)} p99={formatLatency(spreadLatency.p99)}
          </Text>
        </Box>
      )}
    </Box>
  );
}

/**
 * Render strategy metrics section
 */
function renderStrategyMetrics(metrics: MetricsSnapshot) {
  const signals = metrics.counters['strategy.signals_generated'] ?? 0;
  const orders = metrics.counters['execution.orders_placed'] ?? 0;
  const openOrders = metrics.gauges['execution.open_orders'] ?? 0;

  const evalLatency = metrics.histograms['strategy.evaluate'];
  const orderLatency = metrics.histograms['execution.place_order'];

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text bold color={colors.accent}>STRATEGY</Text>
      <Box flexDirection="row">
        <Text color={colors.textMuted}>  Signals generated: </Text>
        <Text color={colors.text}>{formatNumber(signals)}</Text>
      </Box>
      <Box flexDirection="row">
        <Text color={colors.textMuted}>  Orders placed: </Text>
        <Text color={colors.text}>{formatNumber(orders)}</Text>
      </Box>
      <Box flexDirection="row">
        <Text color={colors.textMuted}>  Open orders: </Text>
        <Text color={colors.text}>{openOrders}</Text>
      </Box>
      {evalLatency && (
        <Box flexDirection="row">
          <Text color={colors.textMuted}>  Eval latency: </Text>
          <Text color={colors.text}>
            p50={formatLatency(evalLatency.p50)} p99={formatLatency(evalLatency.p99)}
          </Text>
        </Box>
      )}
      {orderLatency && (
        <Box flexDirection="row">
          <Text color={colors.textMuted}>  Order latency: </Text>
          <Text color={colors.text}>
            p50={formatLatency(orderLatency.p50)} p99={formatLatency(orderLatency.p99)}
          </Text>
        </Box>
      )}
    </Box>
  );
}

/**
 * Render message parsing latency
 */
function renderLatencyMetrics(metrics: MetricsSnapshot) {
  const parseLatency = metrics.histograms['ws.message_parse'];
  const handleLatency = metrics.histograms['ws.message_handle'];

  if (!parseLatency && !handleLatency) return null;

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text bold color={colors.accent}>MESSAGE LATENCY</Text>
      {parseLatency && (
        <Box flexDirection="row">
          <Text color={colors.textMuted}>  Parse (JSON+Zod): </Text>
          <Text color={colors.text}>
            avg={formatLatency(parseLatency.mean)} p50={formatLatency(parseLatency.p50)} p99={formatLatency(parseLatency.p99)}
          </Text>
        </Box>
      )}
      {handleLatency && (
        <Box flexDirection="row">
          <Text color={colors.textMuted}>  Handle (total): </Text>
          <Text color={colors.text}>
            avg={formatLatency(handleLatency.mean)} p50={formatLatency(handleLatency.p50)} p99={formatLatency(handleLatency.p99)}
          </Text>
        </Box>
      )}
    </Box>
  );
}

export const debugCommand: CommandHandler = async (args, context) => {
  const { state, daemon } = context;

  // Refresh metrics from daemon and use the returned value directly
  // (React state updates are async so state.metrics might be stale)
  let metrics = state.metrics;
  if (daemon.isConnected) {
    try {
      const freshMetrics = await daemon.refreshMetrics();
      if (freshMetrics) {
        metrics = freshMetrics;
      }
    } catch {
      // Ignore errors, use cached data
    }
  }

  // Handle subcommands
  const subcommand = args[0]?.toLowerCase();

  if (subcommand === 'help') {
    return {
      output: (
        <Box flexDirection="column">
          <Text bold color={colors.primary}>Debug Commands</Text>
          <Text color={colors.textMuted}>  /debug         Show all debug metrics</Text>
          <Text color={colors.textMuted}>  /debug ws      Show WebSocket health + invalid message samples</Text>
          <Text color={colors.textMuted}>  /debug book    Show order book metrics only</Text>
          <Text color={colors.textMuted}>  /debug latency Show latency histograms</Text>
        </Box>
      ),
    };
  }

  if (!metrics) {
    return {
      output: (
        <Text color={colors.textMuted}>
          No metrics available. Connect to daemon to fetch metrics.
        </Text>
      ),
    };
  }

  // Show specific section based on subcommand
  if (subcommand === 'ws') {
    return {
      output: (
        <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
          {renderWSHealth(metrics, true)}
        </Box>
      ),
    };
  }

  if (subcommand === 'book') {
    return {
      output: (
        <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
          {renderBookMetrics(metrics)}
        </Box>
      ),
    };
  }

  if (subcommand === 'latency') {
    return {
      output: (
        <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
          {renderLatencyMetrics(metrics)}
        </Box>
      ),
    };
  }

  // Show all sections
  const timestamp = new Date(metrics.timestamp).toLocaleTimeString();

  return {
    output: (
      <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
        <Box flexDirection="row" marginBottom={1}>
          <Text bold color={colors.primary}>DEBUG METRICS</Text>
          <Text color={colors.textDim}>  (as of {timestamp})</Text>
        </Box>

        {renderWSHealth(metrics)}
        {renderBookMetrics(metrics)}
        {renderStrategyMetrics(metrics)}
        {renderLatencyMetrics(metrics)}

        <Text color={colors.textDim}>Use /debug help for more options</Text>
      </Box>
    ),
  };
};
