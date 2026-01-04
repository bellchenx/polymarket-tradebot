/**
 * IPC Client for TUI
 *
 * Connects to the daemon process via Unix socket.
 * Used by TUI when running in client/attach mode.
 */

import net from 'net';
import { EventEmitter } from 'events';
import {
  IPC_SOCKET_PATH,
  serialize,
  parseMessages,
  isNotification,
  type IPCRequest,
  type IPCResponse,
  type IPCNotification,
  type IPCMessage,
  type IPCChannel,
} from './protocol.js';

export interface IPCClientEvents {
  connected: [];
  disconnected: [];
  notification: [notification: IPCNotification];
  error: [error: Error];
}

export class IPCClient extends EventEmitter<IPCClientEvents> {
  private socket: net.Socket | null = null;
  private buffer: string = '';
  private connected: boolean = false;
  private requestId: number = 0;
  private pendingRequests: Map<number, {
    resolve: (response: IPCResponse) => void;
    reject: (error: Error) => void;
    timeout: NodeJS.Timeout;
  }> = new Map();
  private socketPath: string;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private autoReconnect: boolean = true;
  private reconnectAttempts: number = 0;
  private readonly maxReconnectAttempts: number = 10;
  private readonly baseReconnectDelay: number = 1000;

  constructor(socketPath: string = IPC_SOCKET_PATH) {
    super();
    this.socketPath = socketPath;
  }

  /**
   * Connect to the IPC server
   */
  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.connected) {
        resolve();
        return;
      }

      this.socket = net.connect(this.socketPath, () => {
        this.connected = true;
        this.buffer = '';
        this.reconnectAttempts = 0; // Reset on successful connection
        this.emit('connected');
        resolve();
      });

      this.socket.on('data', (data: Buffer) => {
        this.handleData(data);
      });

      this.socket.on('close', () => {
        const wasConnected = this.connected;
        this.connected = false;
        this.socket = null;

        // Reject all pending requests
        for (const [_id, pending] of this.pendingRequests) {
          clearTimeout(pending.timeout);
          pending.reject(new Error('Connection closed'));
        }
        this.pendingRequests.clear();

        if (wasConnected) {
          this.emit('disconnected');

          // Auto-reconnect if enabled
          if (this.autoReconnect) {
            this.scheduleReconnect();
          }
        }
      });

      this.socket.on('error', (err) => {
        if (!this.connected) {
          reject(err);
        } else {
          this.emit('error', err);
        }
      });
    });
  }

  /**
   * Disconnect from the IPC server
   */
  disconnect(): void {
    this.autoReconnect = false;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.socket) {
      this.socket.end();
      this.socket = null;
    }

    this.connected = false;
  }

  /**
   * Send a request and wait for response
   */
  request<T extends IPCResponse>(req: IPCRequest, timeoutMs: number = 5000): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.connected || !this.socket) {
        reject(new Error('Not connected to daemon'));
        return;
      }

      const id = ++this.requestId;

      const timeout = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error(`Request timeout: ${req.type}`));
      }, timeoutMs);

      this.pendingRequests.set(id, {
        resolve: resolve as (response: IPCResponse) => void,
        reject,
        timeout,
      });

      const message: IPCMessage = { id, payload: req };
      this.socket.write(serialize(message));
    });
  }

  /**
   * Send a request without waiting for response (fire and forget)
   */
  send(req: IPCRequest): void {
    if (!this.connected || !this.socket) {
      throw new Error('Not connected to daemon');
    }

    const message: IPCMessage = { payload: req };
    this.socket.write(serialize(message));
  }

  /**
   * Subscribe to a notification channel
   */
  async subscribe(channel: IPCChannel): Promise<void> {
    await this.request({ type: 'SUBSCRIBE', channel });
  }

  /**
   * Unsubscribe from a notification channel
   */
  async unsubscribe(channel: IPCChannel): Promise<void> {
    await this.request({ type: 'UNSUBSCRIBE', channel });
  }

  /**
   * Ping the daemon
   */
  async ping(): Promise<number> {
    const start = Date.now();
    await this.request({ type: 'PING' });
    return Date.now() - start;
  }

  /**
   * Handle incoming data
   */
  private handleData(data: Buffer): void {
    const [messages, remaining] = parseMessages(this.buffer + data.toString());
    this.buffer = remaining;

    for (const message of messages) {
      this.handleMessage(message);
    }
  }

  /**
   * Handle a parsed message
   */
  private handleMessage(message: IPCMessage): void {
    const { id: messageId, payload } = message;

    // Check if this is a response to a pending request
    if (messageId !== undefined && this.pendingRequests.has(messageId)) {
      const pending = this.pendingRequests.get(messageId)!;
      this.pendingRequests.delete(messageId);
      clearTimeout(pending.timeout);
      pending.resolve(payload as IPCResponse);
      return;
    }

    // Check if this is a notification
    if (isNotification(payload)) {
      this.emit('notification', payload);
    }
  }

  /**
   * Schedule a reconnection attempt with exponential backoff
   */
  private scheduleReconnect(): void {
    if (this.reconnectTimer) {
      return;
    }

    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.emit('error', new Error(`Max reconnect attempts (${this.maxReconnectAttempts}) reached`));
      return;
    }

    // Exponential backoff: 1s, 2s, 4s, 8s... capped at 30s
    const delay = Math.min(
      this.baseReconnectDelay * Math.pow(2, this.reconnectAttempts),
      30000
    );
    this.reconnectAttempts++;

    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;

      try {
        await this.connect();
      } catch {
        // Retry on failure
        if (this.autoReconnect) {
          this.scheduleReconnect();
        }
      }
    }, delay);
  }

  /**
   * Check if connected
   */
  get isConnected(): boolean {
    return this.connected;
  }

  /**
   * Enable or disable auto-reconnect
   */
  setAutoReconnect(enabled: boolean): void {
    this.autoReconnect = enabled;
  }
}

// Singleton instance
let clientInstance: IPCClient | null = null;

/**
 * Get the IPC client singleton
 */
export function getIPCClient(): IPCClient {
  if (!clientInstance) {
    clientInstance = new IPCClient();
  }
  return clientInstance;
}
