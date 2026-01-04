/**
 * Separator Component
 *
 * A horizontal line separator.
 */

import { Text } from 'ink';
import { useTerminalSize } from '../hooks/useTerminalSize.js';
import { colors } from '../utils/colors.js';

export function Separator() {
  const { columns: termWidth } = useTerminalSize();

  return <Text color={colors.separator}>{'─'.repeat(termWidth)}</Text>;
}
