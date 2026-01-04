/**
 * AlertBanner Component
 *
 * Shows unacknowledged alerts.
 */

import { Box, Text } from 'ink';
import { useAppContext } from '../state/AppContext.js';
import { formatRelativeTime } from '../utils/format.js';
import { colors } from '../utils/colors.js';

export function AlertBanner() {
  const { state } = useAppContext();
  const alerts = state.appState?.alerts?.filter((a) => !a.acknowledged) ?? [];

  if (alerts.length === 0) {
    return null;
  }

  // Show only the latest unacknowledged alert
  const latestAlert = alerts[0];

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'critical':
        return colors.error;
      case 'warning':
        return colors.warning;
      default:
        return colors.info;
    }
  };

  const getSeverityIcon = (severity: string) => {
    switch (severity) {
      case 'critical':
        return '\u2716'; // X mark
      case 'warning':
        return '\u26A0'; // Warning sign
      default:
        return '\u2139'; // Info
    }
  };

  return (
    <Box
      flexDirection="column"
      borderStyle="single"
      borderColor={getSeverityColor(latestAlert.severity)}
      paddingX={1}
      marginBottom={1}
    >
      <Box flexDirection="row" justifyContent="space-between">
        <Box flexDirection="row" gap={1}>
          <Text color={getSeverityColor(latestAlert.severity)}>
            {getSeverityIcon(latestAlert.severity)}
          </Text>
          <Text bold color={getSeverityColor(latestAlert.severity)}>
            [{latestAlert.severity.toUpperCase()}] {latestAlert.title}
          </Text>
        </Box>
        <Text color={colors.textMuted}>
          {formatRelativeTime(latestAlert.created_at * 1000)}
        </Text>
      </Box>

      {latestAlert.body && (
        <Text color={colors.text}>{latestAlert.body}</Text>
      )}

      {alerts.length > 1 && (
        <Text color={colors.textMuted}>
          +{alerts.length - 1} more alert{alerts.length > 2 ? 's' : ''} (press 'a' to acknowledge)
        </Text>
      )}
    </Box>
  );
}
