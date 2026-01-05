/**
 * Terminal Component
 *
 * Scrollable output area for command results and notifications.
 */

import { Box, Text } from 'ink';
import { colors } from '../utils/colors.js';

import type { ReactNode } from 'react';

export interface OutputEntry {
  id: string;
  timestamp: number;
  type: 'command' | 'output' | 'error' | 'system' | 'notification' | 'alert' | 'heartbeat';
  content: ReactNode;
}

interface TerminalProps {
  entries: OutputEntry[];
}

/**
 * Format timestamp as HH:MM:SS
 */
function formatTime(ts: number): string {
  const date = new Date(ts);
  return date.toLocaleTimeString('en-US', { hour12: false });
}

/**
 * Get prefix color based on entry type
 */
function getPrefixColor(type: OutputEntry['type']): string {
  switch (type) {
    case 'command':
      return colors.textMuted;
    case 'error':
      return colors.error;
    case 'system':
      return colors.textMuted;
    case 'notification':
      return colors.textMuted;
    case 'alert':
      return colors.warning;
    default:
      return colors.text;
  }
}

/**
 * Get prefix text based on entry type
 */
function getPrefix(type: OutputEntry['type']): string {
  switch (type) {
    case 'command':
      return '>';
    case 'error':
      return '[ERROR]';
    case 'system':
      return '[SYSTEM]';
    case 'notification':
      return '[INFO]';
    case 'alert':
      return '[ALERT]';
    default:
      return '';
  }
}

/**
 * Render a single terminal entry
 */
function TerminalEntry({ entry }: { entry: OutputEntry }) {
  if (entry.type === 'command') {
    return (
      <Box>
        <Text color={colors.textDim}>{formatTime(entry.timestamp)} </Text>
        <Text color={getPrefixColor(entry.type)}>{getPrefix(entry.type)} </Text>
        <Text color={colors.primary}>{entry.content}</Text>
      </Box>
    );
  }

  if (entry.type === 'output' || entry.type === 'error') {
    // Output and error can contain Box elements, render with indentation
    return (
      <Box flexDirection="column" paddingLeft={2} paddingY={1}>
        {entry.content}
      </Box>
    );
  }

  if (entry.type === 'heartbeat') {
    // Heartbeat entries - just timestamp and content, no prefix
    return (
      <Box>
        <Text color={colors.textDim}>{formatTime(entry.timestamp)} </Text>
        {typeof entry.content === 'string' ? (
          <Text color={colors.textDim}>{entry.content}</Text>
        ) : (
          entry.content
        )}
      </Box>
    );
  }

  // System, notification, and alert entries with inline content
  const prefix = getPrefix(entry.type);
  return (
    <Box>
      <Text color={colors.textDim}>{formatTime(entry.timestamp)}</Text>
      <Text> </Text>
      {prefix && (
        <>
          <Text color={getPrefixColor(entry.type)}>{prefix}</Text>
          <Text> </Text>
        </>
      )}
      {typeof entry.content === 'string' ? (
        <Text color={colors.text}>{entry.content}</Text>
      ) : (
        entry.content
      )}
    </Box>
  );
}

export function Terminal({ entries }: TerminalProps) {
  return (
    <Box flexDirection="column" flexGrow={1} paddingX={1}>
      {entries.map((entry) => (
        <TerminalEntry key={entry.id} entry={entry} />
      ))}
    </Box>
  );
}

// Counter for unique IDs within same millisecond
let entryCounter = 0;

/**
 * Create an output entry helper
 */
export function createEntry(
  type: OutputEntry['type'],
  content: ReactNode
): OutputEntry {
  const now = Date.now();
  return {
    id: `${now}-${++entryCounter}`,
    timestamp: now,
    type,
    content,
  };
}
