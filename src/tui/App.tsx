/**
 * TUI Application Root
 *
 * Claude Code-style terminal interface with slash commands.
 */

import { useEffect, useState, useCallback, useRef } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import { AppProvider, useAppContext } from './state/AppContext.js';
import { useDaemon } from './state/useDaemon.js';
import { getTUIOptions } from './options.js';
import { StatusLine } from './components/StatusLine.js';
import { Terminal, createEntry, type OutputEntry } from './components/Terminal.js';
import { CommandInput } from './components/CommandInput.js';
import { Separator } from './components/Separator.js';
import { ConfigMenu } from './components/ConfigMenu.js';
import { SyncScreen } from './components/SyncScreen.js';
import { executeCommand, isQuitCommand, isClearCommand } from './commands/index.js';
import { colors } from './utils/colors.js';
import type { RuntimeConfig } from './ipc/protocol.js';
import type { SyncResult } from '../core/market-sync.js';

/**
 * Main app content with terminal layout
 */
function AppContent() {
  const { exit } = useApp();
  const { state, dispatch } = useAppContext();

  const options = getTUIOptions();
  const daemon = useDaemon({
    socketPath: options.socketPath,
    autoConnect: true,
  });

  // Sync state - show sync screen first in unified mode
  const [syncComplete, setSyncComplete] = useState(!options.runSync);

  // Terminal output entries
  const [entries, setEntries] = useState<OutputEntry[]>([]);
  // Command history for up/down navigation
  const [commandHistory, setCommandHistory] = useState<string[]>([]);

  // Terminal dimensions - not used for height constraints anymore
  // Let content flow naturally for native scrolling

  // Track what we've already shown to prevent duplicates
  const shownAlertsRef = useRef<Set<string>>(new Set());
  const lastConnectionStatusRef = useRef<string | null>(null);
  const lastConnectionErrorRef = useRef<string | null>(null);
  const welcomeShownRef = useRef(false);

  // Add entry helper - stable reference
  // Keep last 500 entries for scrollback
  const addEntry = useCallback((entry: OutputEntry) => {
    setEntries((prev) => [...prev.slice(-499), entry]);
  }, []);

  // Logo and welcome message with padding
  const printWelcome = useCallback(() => {
    const logo = [
      '',
      '',
      '',
      ' ▄▀▀ ▀█▀ █▀█ █ █ ▄▀█ █▄ █ ▀█▀',
      '  ▀▄  █  █ █ █ █ █▀█ █ ▀█  █ ',
      ' ▀▀   ▀  ▀▀█ ▀▀▀ ▀ ▀ ▀  ▀  ▀ ',
      '',
      ' ST Quantitative Trading System',
      ' Type /help for commands',
      '',
      '',
    ];
    console.log(logo.join('\n'));
  }, []);

  // Show logo on mount (run once) - don't clear terminal
  useEffect(() => {
    if (welcomeShownRef.current) return;
    welcomeShownRef.current = true;
    printWelcome();
  }, [printWelcome]);

  // Connection status messages - only fire on actual status change
  useEffect(() => {
    // Handle successful connection
    if (state.connectionStatus === 'connected') {
      if (lastConnectionStatusRef.current !== 'connected') {
        lastConnectionStatusRef.current = 'connected';
        lastConnectionErrorRef.current = null;
        addEntry(createEntry('notification', (
          <Text color={colors.success}>Connected to daemon.</Text>
        )));
        // Refresh state on connection
        daemon.refreshState().catch(() => {});
        daemon.subscribe('state').catch(() => {});
        daemon.subscribe('alerts').catch(() => {});
      }
      return;
    }

    // Handle disconnection (only show once)
    if (state.connectionStatus === 'disconnected') {
      if (lastConnectionStatusRef.current === 'connected') {
        lastConnectionStatusRef.current = 'disconnected';
        addEntry(createEntry('notification', (
          <Text color={colors.warning}>Disconnected from daemon. Reconnecting...</Text>
        )));
      }
      return;
    }

    // Handle errors - only show first unique error, suppress reconnect spam
    if (state.connectionStatus === 'error' && state.connectionError) {
      if (lastConnectionErrorRef.current !== state.connectionError) {
        lastConnectionErrorRef.current = state.connectionError;
        // Only show error if we haven't shown it before
        if (lastConnectionStatusRef.current === 'connected') {
          // Lost connection - show error
          addEntry(createEntry('error', state.connectionError));
        } else if (lastConnectionStatusRef.current === null) {
          // Initial connection failed - show error once
          addEntry(createEntry('error', `${state.connectionError} (will retry)`));
        }
        // Suppress repeated reconnect errors
        lastConnectionStatusRef.current = 'error';
      }
    }
  }, [state.connectionStatus, state.connectionError, daemon, addEntry]);

  // Handle incoming alert notifications
  useEffect(() => {
    const alerts = state.appState?.alerts ?? [];
    if (alerts.length === 0) return;

    const latestAlert = alerts[0];
    if (!latestAlert || latestAlert.acknowledged) return;

    const alertKey = `alert-${latestAlert.id}`;
    if (shownAlertsRef.current.has(alertKey)) return;

    // Mark as shown and add entry
    shownAlertsRef.current.add(alertKey);
    addEntry({
      id: alertKey,
      timestamp: Date.now(),
      type: 'alert',
      content: (
        <Text color={colors.warning}>
          {latestAlert.title}: {latestAlert.body}
        </Text>
      ),
    });
  }, [state.appState?.alerts, addEntry]);

  // Refresh state from daemon every second (status bar displays the data)
  useEffect(() => {
    const interval = setInterval(() => {
      if (state.connectionStatus === 'connected') {
        daemon.refreshState().catch(() => {});
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [state.connectionStatus, daemon]);

  // Display market ticks as they arrive
  const lastTickRef = useRef<string | null>(null);
  useEffect(() => {
    const tick = state.lastTick;
    if (!tick) return;

    // Dedupe by timestamp + asset
    const tickKey = `${tick.timestamp}-${tick.asset_id}`;
    if (lastTickRef.current === tickKey) return;
    lastTickRef.current = tickKey;

    // Format price change
    const changeStr = tick.change !== undefined
      ? (tick.change >= 0 ? `+${(tick.change * 100).toFixed(2)}%` : `${(tick.change * 100).toFixed(2)}%`)
      : '';
    const changeColor = tick.change !== undefined
      ? (tick.change >= 0 ? colors.success : colors.error)
      : colors.textDim;

    // Truncate asset ID for display
    const shortId = tick.asset_id.slice(0, 8) + '...';

    addEntry(createEntry('system', (
      <Text>
        <Text color={colors.textDim}>{shortId}</Text>
        <Text color={colors.text}> ${tick.price.toFixed(4)} </Text>
        {changeStr && <Text color={changeColor}>{changeStr}</Text>}
      </Text>
    )));
  }, [state.lastTick, addEntry]);

  // Display info messages as they arrive
  const lastInfoRef = useRef<string | null>(null);
  useEffect(() => {
    const info = state.lastInfo;
    if (!info) return;

    // Dedupe by message content
    if (lastInfoRef.current === info) return;
    lastInfoRef.current = info;

    addEntry(createEntry('notification', (
      <Text color={colors.textMuted}>{info}</Text>
    )));
  }, [state.lastInfo, addEntry]);

  // Handle command submission
  const handleCommand = useCallback(async (input: string) => {
    // Add command to history
    setCommandHistory((prev) => [...prev, input]);

    // Add command echo to terminal
    addEntry(createEntry('command', input));

    // Check for special commands
    if (isQuitCommand(input)) {
      exit();
      return;
    }

    if (isClearCommand(input)) {
      // Clear terminal scrollback and entries, then show welcome
      process.stdout.write('\x1B[2J\x1B[3J\x1B[0;0H');
      setEntries([]);
      printWelcome();
      return;
    }

    // Execute command
    const result = await executeCommand(input, { daemon, state, dispatch });

    // Add result to terminal (skip if null - modal took over)
    if (result.output !== null) {
      addEntry(createEntry(result.error ? 'error' : 'output', result.output));
    }
  }, [daemon, state, dispatch, addEntry, exit]);

  // Global keyboard shortcuts (only when modal not open)
  useInput((input, key) => {
    if (state.modalOpen) return; // Let modal handle input

    // Ctrl+C to exit
    if (key.ctrl && input === 'c') {
      exit();
    }
    // Ctrl+L to clear
    if (key.ctrl && input === 'l') {
      process.stdout.write('\x1B[2J\x1B[3J\x1B[0;0H');
      setEntries([]);
      printWelcome();
    }
  });

  // Close modal handler
  const handleCloseModal = useCallback(() => {
    dispatch({ type: 'CLOSE_MODAL' });
  }, [dispatch]);

  // Save config handler
  const handleSaveConfig = useCallback(async (key: keyof RuntimeConfig, value: string) => {
    await daemon.updateConfig(key, value);
  }, [daemon]);

  // Fetch config handler
  const handleFetchConfig = useCallback(async () => {
    return daemon.getConfig();
  }, [daemon]);

  // Handle sync completion
  const handleSyncComplete = useCallback((result: SyncResult | null) => {
    setSyncComplete(true);

    // Add sync result to terminal entries if we got results
    if (result) {
      const summary = result.aborted
        ? `Sync skipped: ${result.totalFetched} markets fetched (partial)`
        : `Sync complete: ${result.newMarkets} new, ${result.updatedMarkets} updated`;
      addEntry(createEntry('system', (
        <Text color={colors.textMuted}>{summary}</Text>
      )));
    }

    // Notify parent that sync is complete (triggers bot startup)
    options.onSyncComplete?.();
  }, [addEntry, options]);

  // If sync not complete, show sync screen
  if (!syncComplete) {
    return <SyncScreen onComplete={handleSyncComplete} />;
  }

  // If config modal is open, render only the config menu
  if (state.modalOpen === 'config') {
    return (
      <ConfigMenu
        fetchConfig={daemon.isConnected ? handleFetchConfig : undefined}
        onSave={handleSaveConfig}
        onClose={handleCloseModal}
      />
    );
  }

  return (
    <Box flexDirection="column">
      {/* Terminal output - grows naturally for scrollback */}
      <Terminal entries={entries} />

      {/* Input */}
      <CommandInput
        onSubmit={handleCommand}
        commandHistory={commandHistory}
      />

      {/* Separator before status line */}
      <Separator />

      {/* Status line at bottom */}
      <StatusLine />
    </Box>
  );
}

/**
 * Main App component
 */
export function App() {
  return (
    <AppProvider>
      <AppContent />
    </AppProvider>
  );
}

export default App;
