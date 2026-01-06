/**
 * Help Command
 *
 * Display available commands.
 */

import { Text, Box } from 'ink';
import { colors } from '../utils/colors.js';

import type { CommandHandler } from './index.js';

const commands = [
  { category: 'Bot Management' },
  { cmd: '/status, /s', desc: 'Show bot status, positions, and P&L' },
  { cmd: '/bots, /b', desc: 'Manage bot instances (list, new, show, start, stop, delete)' },
  { cmd: '/halt [reason], /h', desc: 'Halt trading' },
  { cmd: '/resume, /r', desc: 'Resume trading' },
  { cmd: '/restart', desc: 'Restart bot with new config (e.g., after changing filter)' },

  { category: 'Market Analysis' },
  { cmd: '/market, /m', desc: 'View market info (show, search, book, top, new, ending)' },
  { cmd: '/market cushion, /m c', desc: 'Show arbitrage opportunities (cushion analysis)' },
  { cmd: '/market new [mins]', desc: 'Show markets created in last N minutes (default 60)' },
  { cmd: '/market ending [hrs]', desc: 'Show markets ending in next N hours (default 24)' },
  { cmd: '/tags, /t', desc: 'List and search Polymarket tags for filtering' },

  { category: 'Configuration & Debug' },
  { cmd: '/config [key] [value], /c', desc: 'View or edit configuration' },
  { cmd: '/debug [ws|book|latency], /d', desc: 'Show debug metrics and WebSocket health' },
  { cmd: '/alerts, /a', desc: "Show alerts (ack <id> or ack all to acknowledge)" },

  { category: 'Utility' },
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
        {commands.map((c, i) => {
          // Render category header
          if ('category' in c) {
            return (
              <Box key={`category-${i}`} flexDirection="column" marginTop={i > 0 ? 1 : 0}>
                <Text bold color={colors.accent}>{c.category}</Text>
              </Box>
            );
          }
          // Render command
          return (
            <Box key={c.cmd} flexDirection="row">
              <Box width={30}>
                <Text color={colors.text}>{c.cmd}</Text>
              </Box>
              <Text color={colors.textMuted}>{c.desc}</Text>
            </Box>
          );
        })}
        <Text> </Text>
        <Text color={colors.textDim}>Type a command starting with '/' to execute.</Text>
      </Box>
    ),
  };
};
