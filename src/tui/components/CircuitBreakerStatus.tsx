/**
 * CircuitBreakerStatus Component
 *
 * Shows circuit breaker status.
 */

import { Box, Text } from 'ink';
import { useAppContext } from '../state/AppContext.js';
import { progressBar } from '../utils/charts.js';
import { colors } from '../utils/colors.js';

export function CircuitBreakerStatus() {
  const { state } = useAppContext();
  const breakers = state.appState?.circuitBreakers ?? [];

  if (breakers.length === 0) {
    return null;
  }

  return (
    <Box flexDirection="column" borderStyle="single" borderColor={colors.border} paddingX={1}>
      <Text bold color={colors.primary}>Risk Limits</Text>

      <Box flexDirection="column" marginTop={1} gap={0}>
        {breakers.map((breaker) => {
          const ratio = breaker.limit > 0 ? breaker.current / breaker.limit : 0;
          const barColor = breaker.tripped
            ? colors.error
            : ratio > 0.8
            ? colors.warning
            : colors.success;

          return (
            <Box key={breaker.name} flexDirection="row" gap={1}>
              <Text color={breaker.tripped ? colors.error : colors.textMuted}>
                {breaker.tripped ? '\u2716' : '\u2714'}
              </Text>
              <Text color={colors.text} bold>
                {breaker.name.padEnd(20)}
              </Text>
              <Text color={barColor}>
                {progressBar(breaker.current, breaker.limit, 15)}
              </Text>
              <Text color={colors.textMuted}>
                ({breaker.current.toFixed(1)}/{breaker.limit.toFixed(1)})
              </Text>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}
