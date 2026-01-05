/**
 * Alerts Command
 *
 * View and acknowledge alerts.
 */

import { Text, Box } from 'ink';
import { colors } from '../utils/colors.js';

import type { CommandHandler } from './index.js';

export const alertsCommand: CommandHandler = async (args, context) => {
  const { daemon, state } = context;

  // Handle /alerts ack all
  if (args[0] === 'ack' && args[1] === 'all') {
    if (!daemon.isConnected) {
      return {
        output: <Text color={colors.error}>Not connected to daemon.</Text>,
        error: true,
      };
    }

    const alerts = state.appState?.alerts ?? [];
    const unacknowledged = alerts.filter((a) => !a.acknowledged);

    if (unacknowledged.length === 0) {
      return {
        output: <Text color={colors.textMuted}>No alerts to acknowledge.</Text>,
      };
    }

    try {
      for (const alert of unacknowledged) {
        await daemon.acknowledgeAlert(alert.id);
      }
      return {
        output: <Text color={colors.success}>Acknowledged {unacknowledged.length} alert(s).</Text>,
      };
    } catch (error) {
      return {
        output: (
          <Text color={colors.error}>
            Failed to acknowledge alerts: {error instanceof Error ? error.message : 'Unknown error'}
          </Text>
        ),
        error: true,
      };
    }
  }

  // Handle /alerts ack <id>
  if (args[0] === 'ack' && args[1]) {
    const alertId = parseInt(args[1], 10);

    if (isNaN(alertId)) {
      return {
        output: <Text color={colors.error}>Invalid alert ID: {args[1]}</Text>,
        error: true,
      };
    }

    if (!daemon.isConnected) {
      return {
        output: <Text color={colors.error}>Not connected to daemon.</Text>,
        error: true,
      };
    }

    try {
      await daemon.acknowledgeAlert(alertId);
      return {
        output: <Text color={colors.success}>Alert {alertId} acknowledged.</Text>,
      };
    } catch (error) {
      return {
        output: (
          <Text color={colors.error}>
            Failed to acknowledge alert: {error instanceof Error ? error.message : 'Unknown error'}
          </Text>
        ),
        error: true,
      };
    }
  }

  // Show alerts
  const alerts = state.appState?.alerts ?? [];
  const unacknowledged = alerts.filter((a) => !a.acknowledged);

  if (unacknowledged.length === 0) {
    return {
      output: <Text color={colors.textMuted}>No unacknowledged alerts.</Text>,
    };
  }

  const severityColor = (severity: string) => {
    switch (severity) {
      case 'critical':
        return colors.error;
      case 'high':
        return colors.warning;
      default:
        return colors.textMuted;
    }
  };

  return {
    output: (
      <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
        <Text bold color={colors.primary}>ALERTS ({unacknowledged.length})</Text>
        <Text> </Text>
        {unacknowledged.slice(0, 10).map((alert, i) => {
          const prefix = i === Math.min(unacknowledged.length, 10) - 1 ? '\u2514\u2500' : '\u251C\u2500';
          return (
            <Box key={alert.id} flexDirection="column" marginBottom={1}>
              <Box flexDirection="row">
                <Text color={colors.textDim}>{prefix} </Text>
                <Text color={severityColor(alert.severity)}>[{alert.severity.toUpperCase()}]</Text>
                <Text color={colors.text}> {alert.title}</Text>
                <Text color={colors.textDim}> (id: {alert.id})</Text>
              </Box>
              {alert.body && (
                <Text color={colors.textMuted}>    {alert.body}</Text>
              )}
            </Box>
          );
        })}
        {unacknowledged.length > 10 && (
          <Text color={colors.textMuted}>... and {unacknowledged.length - 10} more</Text>
        )}
        <Text> </Text>
        <Text color={colors.textMuted}>
          Use '/alerts ack &lt;id&gt;' or '/alerts ack all' to acknowledge.
        </Text>
      </Box>
    ),
  };
};
