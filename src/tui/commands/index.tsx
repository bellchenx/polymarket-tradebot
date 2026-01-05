/**
 * Command Registry
 *
 * Routes slash commands to their handlers.
 */

import { Text, Box } from 'ink';
import { colors } from '../utils/colors.js';
import { helpCommand } from './help.js';
import { statusCommand } from './status.js';
import { haltCommand, resumeCommand, restartCommand } from './control.js';
import { configCommand } from './config.js';
import { alertsCommand } from './alerts.js';
import { marketCommand } from './market.js';
import { debugCommand } from './debug.js';
import { tagsCommand } from './tags.js';

import type { ReactNode, Dispatch } from 'react';
import type { UseDaemonResult } from '../state/useDaemon.js';
import type { UIState, ModalType } from '../state/AppContext.js';

// Action type for modal control
type UIAction = { type: 'OPEN_MODAL'; modal: ModalType } | { type: 'CLOSE_MODAL' };

export interface CommandContext {
  daemon: UseDaemonResult;
  state: UIState;
  dispatch: Dispatch<UIAction>;
}

export interface CommandResult {
  output: ReactNode;
  error?: boolean;
}

export type CommandHandler = (
  args: string[],
  context: CommandContext
) => Promise<CommandResult>;

// Command registry
const commands: Record<string, CommandHandler> = {
  // Help
  help: helpCommand,
  '?': helpCommand,

  // Status
  status: statusCommand,
  s: statusCommand,

  // Bot control
  halt: haltCommand,
  h: haltCommand,
  resume: resumeCommand,
  r: resumeCommand,
  restart: restartCommand,

  // Config
  config: configCommand,
  c: configCommand,

  // Alerts
  alerts: alertsCommand,
  a: alertsCommand,

  // Market info
  market: marketCommand,
  m: marketCommand,

  // Debug/diagnostics
  debug: debugCommand,
  d: debugCommand,

  // Tags
  tags: tagsCommand,
  t: tagsCommand,

  // Clear (handled in App.tsx)
  clear: async () => ({
    output: <Text color={colors.textMuted}>Terminal cleared.</Text>,
  }),

  // Quit (handled in App.tsx)
  quit: async () => ({
    output: <Text color={colors.textMuted}>Exiting...</Text>,
  }),
  q: async () => ({
    output: <Text color={colors.textMuted}>Exiting...</Text>,
  }),
};

/**
 * Parse command input into name and arguments
 */
function parseCommand(input: string): { name: string; args: string[] } {
  const trimmed = input.trim();

  // Remove leading slash if present
  const withoutSlash = trimmed.startsWith('/') ? trimmed.slice(1) : trimmed;

  const parts = withoutSlash.split(/\s+/);
  const name = parts[0]?.toLowerCase() ?? '';
  const args = parts.slice(1);

  return { name, args };
}

/**
 * Execute a command
 */
export async function executeCommand(
  input: string,
  context: CommandContext
): Promise<CommandResult> {
  const { name, args } = parseCommand(input);

  if (!name) {
    return {
      output: <Text color={colors.textMuted}>Type /help for available commands.</Text>,
    };
  }

  const handler = commands[name];

  if (!handler) {
    return {
      output: (
        <Box flexDirection="column">
          <Text color={colors.error}>Unknown command: /{name}</Text>
          <Text color={colors.textMuted}>Type /help for available commands.</Text>
        </Box>
      ),
      error: true,
    };
  }

  try {
    return await handler(args, context);
  } catch (error) {
    return {
      output: (
        <Text color={colors.error}>
          Error: {error instanceof Error ? error.message : 'Unknown error'}
        </Text>
      ),
      error: true,
    };
  }
}

/**
 * Check if input is a quit command
 */
export function isQuitCommand(input: string): boolean {
  const { name } = parseCommand(input);
  return name === 'quit' || name === 'q';
}

/**
 * Check if input is a clear command
 */
export function isClearCommand(input: string): boolean {
  const { name } = parseCommand(input);
  return name === 'clear';
}
