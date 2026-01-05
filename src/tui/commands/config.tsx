/**
 * Config Command
 *
 * View or update runtime configuration.
 */

import { Text } from 'ink';
import { colors } from '../utils/colors.js';

import type { CommandHandler } from './index.js';
import type { RuntimeConfig } from '../ipc/protocol.js';

// Valid config keys that can be modified at runtime
const configKeys = [
  'strategy.cushionMin',
  'strategy.maxPosition',
  'strategy.depthUsageRatio',
  'strategy.maxSharesPerTrade',
  'strategy.maxMarketsToTrack',
  'strategy.marketFilterMode',
  'strategy.marketNewWithinMins',
  'strategy.marketEndingSoonMins',
  'risk.maxDailyLoss',
  'risk.maxOrderRate',
  'risk.maxConsecutiveLosses',
  'tui.refreshInterval',
] as const satisfies readonly (keyof RuntimeConfig)[];

export const configCommand: CommandHandler = async (args, context) => {
  const { daemon, dispatch } = context;

  if (!daemon.isConnected) {
    return {
      output: <Text color={colors.error}>Not connected to daemon.</Text>,
      error: true,
    };
  }

  // If no args, open full-screen config menu
  if (args.length === 0) {
    dispatch({ type: 'OPEN_MODAL', modal: 'config' });
    return {
      output: null, // No output, menu takes over
    };
  }

  // Helper to validate config key
  const isValidKey = (k: string): k is typeof configKeys[number] =>
    (configKeys as readonly string[]).includes(k);

  // If one arg, show that config value
  if (args.length === 1) {
    const key = args[0]!;
    if (!isValidKey(key)) {
      return {
        output: (
          <Text color={colors.error}>
            Unknown config key: {key}
          </Text>
        ),
        error: true,
      };
    }

    return {
      output: (
        <Text color={colors.textMuted}>
          {key}: (use /config {key} &lt;value&gt; to set)
        </Text>
      ),
    };
  }

  // If two args, set the config value
  const key = args[0]!;
  const value = args.slice(1).join(' ');

  if (!isValidKey(key)) {
    return {
      output: (
        <Text color={colors.error}>
          Unknown config key: {key}
        </Text>
      ),
      error: true,
    };
  }

  try {
    await daemon.updateConfig(key, value);
    return {
      output: (
        <Text color={colors.success}>
          Set {key} = {value}
        </Text>
      ),
    };
  } catch (error) {
    return {
      output: (
        <Text color={colors.error}>
          Failed to set config: {error instanceof Error ? error.message : 'Unknown error'}
        </Text>
      ),
      error: true,
    };
  }
};
