/**
 * StatusLine Component
 *
 * One-liner status above the command input.
 */

import { useState, useEffect } from 'react';
import { Box, Text } from 'ink';
import { useAppContext } from '../state/AppContext.js';
import { colors, pnlColor } from '../utils/colors.js';

export function StatusLine() {
  const { state } = useAppContext();
  const { connectionStatus, appState, metrics } = state;
  const [time, setTime] = useState(new Date());

  // Update time every second
  useEffect(() => {
    const interval = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  // Mode indicator
  const mode = appState?.paper ? 'PAPER' : appState?.dryRun ? 'DRY-RUN' : 'LIVE';
  const modeColor = appState?.paper ? colors.paper : appState?.dryRun ? colors.warning : colors.live;

  // Combined state indicator (merges bot state + connection)
  let botState = 'STOPPED';
  let stateColor: string = colors.textMuted;
  if (connectionStatus === 'connecting' || connectionStatus === 'error') {
    botState = 'CONNECTING';
    stateColor = colors.warning;
  } else if (appState?.halted) {
    botState = 'HALTED';
    stateColor = colors.halted;
  } else if (appState?.running) {
    botState = 'RUNNING';
    stateColor = colors.success;
  } else if (connectionStatus === 'disconnected') {
    botState = 'DISCONNECTED';
    stateColor = colors.textMuted;
  }

  // Format time as HH:MM:SS
  const timeStr = time.toLocaleTimeString('en-US', { hour12: false });

  // Build status metrics
  const posCount = appState?.positions?.length ?? 0;
  const orderCount = appState?.openOrders?.length ?? 0;
  const marketCount = appState?.trackedMarkets?.length ?? 0;
  const pnl = appState?.dailyPnl
    ? appState.dailyPnl.realized_pnl + appState.dailyPnl.unrealized_pnl
    : 0;
  const pnlSign = pnl >= 0 ? '+' : '';

  // Error metrics from WebSocket
  const wsInvalid = metrics?.counters?.['ws.messages_invalid'] ?? 0;
  const wsReceived = metrics?.counters?.['ws.messages_received'] ?? 0;
  const hasErrors = wsInvalid > 0;
  const errorRate = wsReceived > 0 ? (wsInvalid / wsReceived) * 100 : 0;
  const errorColor = errorRate > 1 ? colors.error : errorRate > 0 ? colors.warning : colors.success;

  return (
    <Box paddingX={1}>
      <Text color={modeColor} bold>{mode}</Text>
      <Text color={colors.textDim}> │ </Text>
      <Text color={stateColor}>{botState}</Text>
      <Text color={colors.textDim}> │ </Text>
      <Text color={colors.textDim}>{timeStr}</Text>
      <Text color={colors.textDim}> │ </Text>
      <Text color={colors.text}>{posCount} pos</Text>
      <Text color={colors.textDim}> · </Text>
      <Text color={colors.text}>{orderCount} ord</Text>
      <Text color={colors.textDim}> · </Text>
      <Text color={colors.text}>{marketCount} mkt</Text>
      <Text color={colors.textDim}> │ </Text>
      <Text color={pnlColor(pnl)}>P&L: {pnlSign}${pnl.toFixed(2)}</Text>
      {hasErrors && (
        <>
          <Text color={colors.textDim}> │ </Text>
          <Text color={errorColor}>⚠ {wsInvalid} err</Text>
        </>
      )}
    </Box>
  );
}
