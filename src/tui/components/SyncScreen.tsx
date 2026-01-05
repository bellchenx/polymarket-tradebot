/**
 * Sync Screen Component
 *
 * Displays market sync progress before entering the main TUI.
 * Allows ESC to skip the sync.
 */

import { useState, useEffect, useCallback } from 'react';
import { Box, Text, useInput, useApp } from 'ink';
import Spinner from 'ink-spinner';
import { colors } from '../utils/colors.js';
import { syncMarketsFromGamma, type SyncResult, type SyncOptions } from '../../core/market-sync.js';
import { getRuntimeConfig } from '../../db/queries.js';

interface SyncScreenProps {
  /** Called when sync completes or is skipped */
  onComplete: (result: SyncResult | null) => void;
}

interface SyncProgress {
  message: string;
  current: number;
  total: number;
}

export function SyncScreen({ onComplete }: SyncScreenProps) {
  const { exit } = useApp();
  const [progress, setProgress] = useState<SyncProgress>({
    message: 'Initializing...',
    current: 0,
    total: 0,
  });
  const [result, setResult] = useState<SyncResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [abortController] = useState(() => new AbortController());

  // Handle sync completion display before calling onComplete
  const handleComplete = useCallback((syncResult: SyncResult | null) => {
    // Brief delay to show completion message
    setTimeout(() => {
      onComplete(syncResult);
    }, 1000);
  }, [onComplete]);

  // Start sync on mount
  useEffect(() => {
    let mounted = true;

    async function runSync() {
      try {
        // Get sync config from runtime settings
        const syncWithinDays = parseInt(getRuntimeConfig('strategy.syncWithinDays') ?? '365', 10);

        const syncOptions: SyncOptions = {
          withinDays: syncWithinDays,
          signal: abortController.signal,
          onProgress: (message, current, total) => {
            if (mounted) {
              setProgress({ message, current, total });
            }
          },
        };

        const syncResult = await syncMarketsFromGamma(syncOptions);

        if (mounted) {
          setResult(syncResult);
          handleComplete(syncResult);
        }
      } catch (err) {
        if (mounted) {
          const errorMsg = err instanceof Error ? err.message : 'Unknown error';
          setError(errorMsg);
          // Exit after showing error - don't continue to TUI with broken state
        }
      }
    }

    runSync();

    return () => {
      mounted = false;
    };
  }, [abortController, onComplete, handleComplete]);

  // Handle keyboard input
  useInput((input, key) => {
    // If error occurred, any key exits
    if (error) {
      exit();
      return;
    }

    // ESC to skip sync
    if (key.escape || input === '\x1b') {
      setProgress(prev => ({
        ...prev,
        message: 'Skipping sync...',
      }));
      abortController.abort();
    }
  });

  // Show completion screen
  if (result) {
    return (
      <Box flexDirection="column" padding={1}>
        <Box marginBottom={1}>
          <Text color={colors.primary} bold>
            {' '}
            {'\u2588'.repeat(4)} Market Sync Complete
          </Text>
        </Box>

        <Box flexDirection="column" marginLeft={2}>
          <Text color={colors.text}>
            <Text color={colors.textMuted}>Fetched:</Text>{' '}
            {result.totalFetched.toLocaleString()} markets
          </Text>
          <Text color={colors.success}>
            <Text color={colors.textMuted}>New:</Text>{' '}
            {result.newMarkets.toLocaleString()} markets added
          </Text>
          <Text color={colors.text}>
            <Text color={colors.textMuted}>Updated:</Text>{' '}
            {result.updatedMarkets.toLocaleString()} markets refreshed
          </Text>
          {result.expiredMarkets > 0 && (
            <Text color={colors.textMuted}>
              <Text color={colors.textMuted}>Expired:</Text>{' '}
              {result.expiredMarkets.toLocaleString()} markets marked inactive
            </Text>
          )}
          {result.skippedNonBinary > 0 && (
            <Text color={colors.textDim}>
              <Text color={colors.textMuted}>Skipped:</Text>{' '}
              {result.skippedNonBinary.toLocaleString()} non-binary markets
            </Text>
          )}
          <Text color={colors.textMuted}>
            <Text color={colors.textMuted}>Time:</Text>{' '}
            {(result.elapsedMs / 1000).toFixed(1)}s
            {result.aborted && <Text color={colors.warning}> (interrupted)</Text>}
          </Text>
        </Box>

        <Box marginTop={1} marginLeft={2}>
          <Text color={colors.textDim}>Starting TUI...</Text>
        </Box>
      </Box>
    );
  }

  // Show error screen
  if (error) {
    return (
      <Box flexDirection="column" padding={1}>
        <Box marginBottom={1}>
          <Text color={colors.error} bold>
            {' '}
            {'\u2588'.repeat(4)} Sync Failed
          </Text>
        </Box>

        <Box marginLeft={2} flexDirection="column">
          <Text color={colors.error}>{error}</Text>
        </Box>

        <Box marginTop={2} marginLeft={2}>
          <Text color={colors.textDim}>
            Press any key to exit
          </Text>
        </Box>
      </Box>
    );
  }

  // Show progress screen
  return (
    <Box flexDirection="column" padding={1}>
      {/* Logo */}
      <Box flexDirection="column" marginBottom={1}>
        <Text color={colors.primary}> {'\u2584\u2580\u2580'} {'\u2580\u2588\u2580'} {'\u2588\u2580\u2588'} {'\u2588'} {'\u2588'} {'\u2584\u2580\u2588'} {'\u2588\u2584'} {'\u2588'} {'\u2580\u2588\u2580'}</Text>
        <Text color={colors.primary}>  {'\u2580\u2584'}  {'\u2588'}  {'\u2588'} {'\u2588'} {'\u2588'} {'\u2588'} {'\u2588\u2580\u2588'} {'\u2588'} {'\u2580\u2588'}  {'\u2588'} </Text>
        <Text color={colors.primary}> {'\u2580\u2580'}   {'\u2580'}  {'\u2580\u2580\u2588'} {'\u2580\u2580\u2580'} {'\u2580'} {'\u2580'} {'\u2580'}  {'\u2580'}  {'\u2580'} </Text>
      </Box>

      {/* Sync status */}
      <Box marginBottom={1}>
        <Text color={colors.primary}>
          <Spinner type="dots" />
        </Text>
        <Text color={colors.text}> Syncing Markets</Text>
      </Box>

      {/* Progress info */}
      <Box flexDirection="column" marginLeft={2}>
        <Text color={colors.text}>{progress.message}</Text>
        {progress.current > 0 && (
          <Text color={colors.textMuted}>
            {progress.current.toLocaleString()} markets fetched
          </Text>
        )}
      </Box>

      {/* ESC hint */}
      <Box marginTop={2} marginLeft={2}>
        <Text color={colors.textDim}>
          Press <Text color={colors.text}>ESC</Text> to skip sync
        </Text>
      </Box>
    </Box>
  );
}
