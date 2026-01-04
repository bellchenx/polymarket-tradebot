/**
 * Help Command
 *
 * Display available commands.
 */

import { Text, Box } from 'ink';
import { colors } from '../utils/colors.js';

import type { CommandHandler } from './index.js';

const commands = [
  { cmd: '/status, /s', desc: 'Show bot status, positions, and P&L' },
  { cmd: '/market, /m', desc: 'View market info (show, search, book, top)' },
  { cmd: '/config [key] [value], /c', desc: 'View or edit configuration' },
  { cmd: '/halt [reason], /h', desc: 'Halt trading' },
  { cmd: '/resume, /r', desc: 'Resume trading' },
  { cmd: '/alerts, /a', desc: "Show alerts (use '/alerts ack <id>' to acknowledge)" },
  { cmd: '/clear', desc: 'Clear terminal output' },
  { cmd: '/help, /?', desc: 'Show this help' },
  { cmd: '/quit, /q', desc: 'Exit' },
];

export const helpCommand: CommandHandler = async () => {
  return {
    output: (
      <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
        <Text bold color={colors.primary}>Available Commands</Text>
        <Text> </Text>
        {commands.map((c) => (
          <Box key={c.cmd} flexDirection="row">
            <Box width={30}>
              <Text color={colors.accent}>{c.cmd}</Text>
            </Box>
            <Text color={colors.text}>{c.desc}</Text>
          </Box>
        ))}
        <Text> </Text>
        <Text color={colors.textMuted}>Type a command starting with '/' to execute.</Text>
      </Box>
    ),
  };
};
