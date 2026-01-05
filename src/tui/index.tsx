/**
 * TUI Entry Point
 *
 * Renders the Ink-based terminal UI.
 */

import { render } from 'ink';
import { App } from './App.js';
import { setTUIOptions, type TUIOptions } from './options.js';
import { setSilentConsole } from '../logger.js';

export type { TUIOptions } from './options.js';
export { getTUIOptions } from './options.js';

/**
 * Start the TUI
 */
export async function startTUI(options: TUIOptions = { mode: 'unified' }): Promise<void> {
  // Silence console logging to prevent interference with TUI
  setSilentConsole(true);

  setTUIOptions(options);

  // Handle stdin errors gracefully (EIO on Ctrl+C)
  process.stdin.on('error', (err) => {
    // Ignore EIO errors - they happen when terminal closes
    if ((err as NodeJS.ErrnoException).code === 'EIO') {
      return;
    }
    // Log other errors but don't crash
    console.error('stdin error:', err.message);
  });

  const { waitUntilExit, unmount } = render(<App />);

  // Handle SIGINT gracefully
  const cleanup = () => {
    unmount();
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);

  try {
    await waitUntilExit();
  } catch (err) {
    // Ignore errors during exit
  }
}

/**
 * Export components for direct usage
 */
export { App } from './App.js';
export { AppProvider, useAppContext } from './state/AppContext.js';
export { useDaemon } from './state/useDaemon.js';
export type { UIState } from './state/AppContext.js';
export type { UseDaemonOptions, UseDaemonResult } from './state/useDaemon.js';
