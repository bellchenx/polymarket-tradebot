/**
 * TUI Options
 *
 * Global options storage for the TUI.
 */

import { IPC_SOCKET_PATH } from './ipc/protocol.js';

export interface TUIOptions {
  // Mode of operation
  mode: 'unified' | 'client';

  // Socket path for client mode
  socketPath?: string;

  // Whether to run market sync on startup (default: true for unified mode)
  runSync?: boolean;

  // Callback when sync completes (used to trigger bot startup after TUI renders)
  onSyncComplete?: () => void;
}

// Store options globally for access by hooks
let globalTUIOptions: TUIOptions = { mode: 'unified' };

/**
 * Set TUI options
 */
export function setTUIOptions(options: TUIOptions): void {
  globalTUIOptions = {
    ...options,
    socketPath: options.socketPath ?? IPC_SOCKET_PATH,
  };
}

/**
 * Get current TUI options
 */
export function getTUIOptions(): TUIOptions {
  return globalTUIOptions;
}
