/**
 * CommandInput Component
 *
 * Fixed bottom input box for slash commands.
 */

import { useState, useCallback } from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';
import { useTerminalSize } from '../hooks/useTerminalSize.js';
import { colors } from '../utils/colors.js';

interface CommandInputProps {
  onSubmit: (command: string) => void;
  commandHistory: string[];
}

export function CommandInput({ onSubmit, commandHistory }: CommandInputProps) {
  const [value, setValue] = useState('');
  const [historyIndex, setHistoryIndex] = useState(-1);
  const { columns: termWidth } = useTerminalSize();

  const handleSubmit = useCallback((input: string) => {
    const trimmed = input.trim();
    if (trimmed) {
      onSubmit(trimmed);
      setValue('');
      setHistoryIndex(-1);
    }
  }, [onSubmit]);

  // Handle up/down for command history
  useInput((_input, key) => {
    if (key.upArrow && commandHistory.length > 0) {
      const newIndex = historyIndex < commandHistory.length - 1
        ? historyIndex + 1
        : historyIndex;
      setHistoryIndex(newIndex);
      if (newIndex >= 0 && newIndex < commandHistory.length) {
        setValue(commandHistory[commandHistory.length - 1 - newIndex]);
      }
    } else if (key.downArrow) {
      const newIndex = historyIndex > 0 ? historyIndex - 1 : -1;
      setHistoryIndex(newIndex);
      if (newIndex >= 0 && newIndex < commandHistory.length) {
        setValue(commandHistory[commandHistory.length - 1 - newIndex]);
      } else {
        setValue('');
      }
    } else if (key.escape) {
      setValue('');
      setHistoryIndex(-1);
    }
  });

  return (
    <Box flexDirection="column">
      <Text color={colors.separator}>{'─'.repeat(termWidth)}</Text>
      <Box flexDirection="row" paddingX={1}>
        <Text color={colors.primary}>&gt; </Text>
        <TextInput
          value={value}
          onChange={setValue}
          onSubmit={handleSubmit}
          placeholder="Type a command (e.g., /help)"
        />
      </Box>
    </Box>
  );
}
