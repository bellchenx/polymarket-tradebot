/**
 * Bots Command
 *
 * Manage bot instances from TUI.
 */

import { Text, Box } from 'ink';
import { colors } from '../utils/colors.js';

import type { CommandHandler } from './index.js';

const statusIcons: Record<string, string> = {
  running: '\u2705',   // ✅
  stopped: '\u23F9\uFE0F',   // ⏹️
  failed: '\u274C',    // ❌
  starting: '\u23F3',  // ⏳
  stopping: '\u23F3',  // ⏳
};

export const botsCommand: CommandHandler = async (args, context) => {
  const { daemon } = context;

  if (!daemon.isConnected) {
    return {
      output: (
        <Box flexDirection="column">
          <Text color={colors.textMuted}>
            Not connected to daemon.
          </Text>
          <Text color={colors.textDim}>
            Start with: stquant --daemon
          </Text>
        </Box>
      ),
    };
  }

  const subcommand = args[0]?.toLowerCase();

  // Default: list bots
  if (!subcommand || subcommand === 'list' || subcommand === 'ls') {
    return listBots(daemon);
  }

  // Show specific bot
  if (subcommand === 'show') {
    const botId = args[1];
    if (!botId) {
      return {
        output: <Text color={colors.error}>Usage: /bots show &lt;bot-id&gt;</Text>,
        error: true,
      };
    }
    return showBot(daemon, botId);
  }

  // Start bot
  if (subcommand === 'start') {
    const botId = args[1];
    if (!botId) {
      return {
        output: <Text color={colors.error}>Usage: /bots start &lt;bot-id&gt;</Text>,
        error: true,
      };
    }
    return startBot(daemon, botId);
  }

  // Stop bot
  if (subcommand === 'stop') {
    const botId = args[1];
    if (!botId) {
      return {
        output: <Text color={colors.error}>Usage: /bots stop &lt;bot-id&gt;</Text>,
        error: true,
      };
    }
    return stopBot(daemon, botId);
  }

  // Delete bot
  if (subcommand === 'delete' || subcommand === 'del' || subcommand === 'rm') {
    const botId = args[1];
    if (!botId) {
      return {
        output: <Text color={colors.error}>Usage: /bots delete &lt;bot-id&gt;</Text>,
        error: true,
      };
    }
    const confirmed = args[2] === '--confirm';
    return deleteBot(daemon, botId, confirmed);
  }

  // Create new bot
  if (subcommand === 'new' || subcommand === 'create' || subcommand === 'add') {
    return {
      output: (
        <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
          <Text bold color={colors.primary}>Create New Bot</Text>
          <Text> </Text>
          <Text color={colors.textMuted}>To create a new bot, use the CLI:</Text>
          <Text> </Text>
          <Text color={colors.accent}>  pnpm stquant bots create</Text>
          <Text> </Text>
          <Text color={colors.textDim}>Follow the interactive wizard to configure your bot.</Text>
          <Text color={colors.textDim}>After creation, use /bots start &lt;id&gt; to activate it.</Text>
        </Box>
      ),
    };
  }

  // Help for bots command
  if (subcommand === 'help') {
    return {
      output: (
        <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
          <Text bold color={colors.primary}>Bot Management Commands</Text>
          <Text> </Text>
          <Box flexDirection="row">
            <Box width={25}><Text color={colors.accent}>/bots, /bots list</Text></Box>
            <Text color={colors.text}>List all configured bots</Text>
          </Box>
          <Box flexDirection="row">
            <Box width={25}><Text color={colors.accent}>/bots new</Text></Box>
            <Text color={colors.text}>Create a new bot (via CLI)</Text>
          </Box>
          <Box flexDirection="row">
            <Box width={25}><Text color={colors.accent}>/bots show &lt;id&gt;</Text></Box>
            <Text color={colors.text}>Show bot details</Text>
          </Box>
          <Box flexDirection="row">
            <Box width={25}><Text color={colors.accent}>/bots start &lt;id&gt;</Text></Box>
            <Text color={colors.text}>Start a bot</Text>
          </Box>
          <Box flexDirection="row">
            <Box width={25}><Text color={colors.accent}>/bots stop &lt;id&gt;</Text></Box>
            <Text color={colors.text}>Stop a bot</Text>
          </Box>
          <Box flexDirection="row">
            <Box width={25}><Text color={colors.accent}>/bots delete &lt;id&gt;</Text></Box>
            <Text color={colors.text}>Delete a stopped bot</Text>
          </Box>
        </Box>
      ),
    };
  }

  return {
    output: (
      <Box flexDirection="column">
        <Text color={colors.error}>Unknown subcommand: {subcommand}</Text>
        <Text color={colors.textMuted}>Try: /bots help</Text>
      </Box>
    ),
    error: true,
  };
};

async function listBots(daemon: { listBots: () => Promise<unknown[]> }) {
  try {
    const bots = await daemon.listBots();

    if (!bots || bots.length === 0) {
      return {
        output: (
          <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
            <Text bold color={colors.primary}>Configured Bots</Text>
            <Text> </Text>
            <Text color={colors.textMuted}>No bots configured.</Text>
            <Text> </Text>
            <Text color={colors.textDim}>Create a bot with:</Text>
            <Text color={colors.accent}>  stquant bots create --strategy dual-outcome</Text>
          </Box>
        ),
      };
    }

    return {
      output: (
        <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
          <Text bold color={colors.primary}>Configured Bots ({bots.length})</Text>
          <Text> </Text>
          {bots.map((bot: unknown) => {
            const b = bot as { botId: string; strategyType: string; status: string };
            const icon = statusIcons[b.status] || '\u2753';
            const statusColor = b.status === 'running' ? colors.success :
                               b.status === 'failed' ? colors.error :
                               colors.textMuted;
            return (
              <Box key={b.botId} flexDirection="row">
                <Text>{icon} </Text>
                <Box width={25}><Text color={colors.text}>{b.botId}</Text></Box>
                <Box width={20}><Text color={colors.textMuted}>{b.strategyType}</Text></Box>
                <Text color={statusColor}>{b.status}</Text>
              </Box>
            );
          })}
          <Text> </Text>
          <Text color={colors.textDim}>Use /bots show &lt;id&gt; for details</Text>
        </Box>
      ),
    };
  } catch (error) {
    return {
      output: <Text color={colors.error}>Failed to list bots: {error instanceof Error ? error.message : 'Unknown error'}</Text>,
      error: true,
    };
  }
}

async function showBot(daemon: { getBot: (id: string) => Promise<unknown> }, botId: string) {
  try {
    const bot = await daemon.getBot(botId);

    if (!bot) {
      return {
        output: <Text color={colors.error}>Bot not found: {botId}</Text>,
        error: true,
      };
    }

    const b = bot as {
      botId: string;
      strategyType: string;
      status: string;
      config: { paper?: boolean; actorPolicy?: string; parameters?: Record<string, unknown> };
      startedAt?: number;
      stoppedAt?: number;
      error?: string;
    };
    const icon = statusIcons[b.status] || '\u2753';
    const statusColor = b.status === 'running' ? colors.success :
                       b.status === 'failed' ? colors.error :
                       colors.textMuted;

    return {
      output: (
        <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
          <Box flexDirection="row" marginBottom={1}>
            <Text>{icon} </Text>
            <Text bold color={colors.primary}>{b.botId}</Text>
          </Box>

          <Box flexDirection="row">
            <Box width={15}><Text color={colors.textMuted}>Strategy:</Text></Box>
            <Text color={colors.text}>{b.strategyType}</Text>
          </Box>
          <Box flexDirection="row">
            <Box width={15}><Text color={colors.textMuted}>Status:</Text></Box>
            <Text color={statusColor}>{b.status}</Text>
          </Box>
          <Box flexDirection="row">
            <Box width={15}><Text color={colors.textMuted}>Paper Mode:</Text></Box>
            <Text color={colors.text}>{b.config.paper ? 'Yes' : 'No'}</Text>
          </Box>
          <Box flexDirection="row">
            <Box width={15}><Text color={colors.textMuted}>Actor Policy:</Text></Box>
            <Text color={colors.text}>{b.config.actorPolicy || 'sticky'}</Text>
          </Box>

          {b.startedAt && (
            <Box flexDirection="row">
              <Box width={15}><Text color={colors.textMuted}>Started:</Text></Box>
              <Text color={colors.text}>{new Date(b.startedAt * 1000).toLocaleString()}</Text>
            </Box>
          )}

          {b.stoppedAt && (
            <Box flexDirection="row">
              <Box width={15}><Text color={colors.textMuted}>Stopped:</Text></Box>
              <Text color={colors.text}>{new Date(b.stoppedAt * 1000).toLocaleString()}</Text>
            </Box>
          )}

          {b.error && (
            <Box flexDirection="row" marginTop={1}>
              <Text color={colors.error}>Error: {b.error}</Text>
            </Box>
          )}

          {b.config.parameters && Object.keys(b.config.parameters).length > 0 && (
            <>
              <Text> </Text>
              <Text bold color={colors.accent}>Parameters:</Text>
              {Object.entries(b.config.parameters).map(([key, value]) => (
                <Box key={key} flexDirection="row">
                  <Text color={colors.textMuted}>  {key}: </Text>
                  <Text color={colors.text}>{JSON.stringify(value)}</Text>
                </Box>
              ))}
            </>
          )}
        </Box>
      ),
    };
  } catch (error) {
    return {
      output: <Text color={colors.error}>Failed to get bot: {error instanceof Error ? error.message : 'Unknown error'}</Text>,
      error: true,
    };
  }
}

async function startBot(daemon: { startBot: (id: string) => Promise<void> }, botId: string) {
  try {
    await daemon.startBot(botId);
    return {
      output: (
        <Box flexDirection="column">
          <Text color={colors.success}>{'\u2705'} Bot {botId} started</Text>
          <Text color={colors.textDim}>Use /bots to see status</Text>
        </Box>
      ),
    };
  } catch (error) {
    return {
      output: <Text color={colors.error}>Failed to start bot: {error instanceof Error ? error.message : 'Unknown error'}</Text>,
      error: true,
    };
  }
}

async function stopBot(daemon: { stopBot: (id: string, reason?: string) => Promise<void> }, botId: string) {
  try {
    await daemon.stopBot(botId);
    return {
      output: (
        <Box flexDirection="column">
          <Text color={colors.warning}>{'\u23F9\uFE0F'} Bot {botId} stopped</Text>
          <Text color={colors.textDim}>Use /bots start {botId} to restart</Text>
        </Box>
      ),
    };
  } catch (error) {
    return {
      output: <Text color={colors.error}>Failed to stop bot: {error instanceof Error ? error.message : 'Unknown error'}</Text>,
      error: true,
    };
  }
}

async function deleteBot(daemon: { getBot: (id: string) => Promise<unknown>; deleteBot: (id: string) => Promise<void> }, botId: string, confirmed: boolean = false) {
  try {
    // First, get bot info to check status
    const bot = await daemon.getBot(botId);

    if (!bot) {
      return {
        output: <Text color={colors.error}>Bot not found: {botId}</Text>,
        error: true,
      };
    }

    const b = bot as {
      botId: string;
      strategyType: string;
      status: string;
    };

    // Check if bot is running
    if (b.status === 'running') {
      return {
        output: (
          <Box flexDirection="column">
            <Text color={colors.error}>Cannot delete running bot: {botId}</Text>
            <Text color={colors.textDim}>Stop the bot first with: /bots stop {botId}</Text>
          </Box>
        ),
        error: true,
      };
    }

    // If not confirmed, show confirmation warning
    if (!confirmed) {
      return {
        output: (
          <Box flexDirection="column" borderStyle="round" borderColor={colors.warning} paddingX={2} paddingY={1}>
            <Text bold color={colors.warning}>⚠️  Confirm Bot Deletion</Text>
            <Text> </Text>
            <Text color={colors.text}>Bot ID: {b.botId}</Text>
            <Text color={colors.textMuted}>Strategy: {b.strategyType}</Text>
            <Text color={colors.textMuted}>Status: {b.status}</Text>
            <Text> </Text>
            <Text color={colors.error}>This will permanently remove:</Text>
            <Text color={colors.textMuted}>  • Bot configuration</Text>
            <Text color={colors.textMuted}>  • Historical run data</Text>
            <Text> </Text>
            <Text color={colors.warning}>To confirm, run:</Text>
            <Text color={colors.accent}>  /bots delete {botId} --confirm</Text>
          </Box>
        ),
      };
    }

    // Confirmed - proceed with deletion
    await daemon.deleteBot(botId);
    return {
      output: (
        <Box flexDirection="column">
          <Text color={colors.success}>{'\u2705'} Bot {botId} deleted successfully</Text>
          <Text color={colors.textDim}>Configuration and historical data have been removed</Text>
        </Box>
      ),
    };
  } catch (error) {
    return {
      output: <Text color={colors.error}>Failed to delete bot: {error instanceof Error ? error.message : 'Unknown error'}</Text>,
      error: true,
    };
  }
}
