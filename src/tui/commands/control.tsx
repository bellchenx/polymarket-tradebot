/**
 * Bot Control Commands
 *
 * Halt and resume trading.
 */

import { Text } from 'ink';
import { colors } from '../utils/colors.js';

import type { CommandHandler } from './index.js';

export const haltCommand: CommandHandler = async (args, context) => {
  const { daemon } = context;

  if (!daemon.isConnected) {
    return {
      output: <Text color={colors.error}>Not connected to daemon.</Text>,
      error: true,
    };
  }

  const reason = args.join(' ') || 'Manual halt via TUI';

  try {
    await daemon.halt(reason);
    return {
      output: (
        <Text color={colors.warning}>
          Trading halted: {reason}
        </Text>
      ),
    };
  } catch (error) {
    return {
      output: (
        <Text color={colors.error}>
          Failed to halt: {error instanceof Error ? error.message : 'Unknown error'}
        </Text>
      ),
      error: true,
    };
  }
};

export const resumeCommand: CommandHandler = async (_args, context) => {
  const { daemon } = context;

  if (!daemon.isConnected) {
    return {
      output: <Text color={colors.error}>Not connected to daemon.</Text>,
      error: true,
    };
  }

  try {
    await daemon.resume();
    return {
      output: <Text color={colors.success}>Trading resumed.</Text>,
    };
  } catch (error) {
    return {
      output: (
        <Text color={colors.error}>
          Failed to resume: {error instanceof Error ? error.message : 'Unknown error'}
        </Text>
      ),
      error: true,
    };
  }
};

export const restartCommand: CommandHandler = async (_args, context) => {
  const { daemon } = context;

  if (!daemon.isConnected) {
    return {
      output: <Text color={colors.error}>Not connected to daemon.</Text>,
      error: true,
    };
  }

  try {
    await daemon.restart();
    return {
      output: (
        <Text color={colors.warning}>
          Restarting bot... New config will take effect.
        </Text>
      ),
    };
  } catch (error) {
    return {
      output: (
        <Text color={colors.error}>
          Failed to restart: {error instanceof Error ? error.message : 'Unknown error'}
        </Text>
      ),
      error: true,
    };
  }
};
