/**
 * IPC Server for daemon mode
 *
 * Runs in the bot process when started with --background flag.
 * Accepts connections from TUI clients and handles requests.
 */

import net from 'net';
import fs from 'fs';
import { EventEmitter } from 'events';
import {
  IPC_SOCKET_PATH,
  serialize,
  parseMessages,
  type IPCRequest,
  type IPCResponse,
  type IPCNotification,
  type IPCMessage,
  type IPCChannel,
} from './protocol.js';
import { getLogger } from '../../logger.js';

function log() {
  try {
    return getLogger();
  } catch {
    // Logger not initialized, return a no-op log()
    return {
      info: () => {},
      error: () => {},
      warn: () => {},
      debug: () => {},
    };
  }
}

export interface IPCServerEvents {
  request: [socket: net.Socket, request: IPCRequest, respond: (response: IPCResponse) => void];
  clientConnected: [socket: net.Socket];
  clientDisconnected: [socket: net.Socket];
  error: [error: Error];
}

export class IPCServer extends EventEmitter<IPCServerEvents> {
  private server: net.Server | null = null;
  private clients: Set<net.Socket> = new Set();
  private subscriptions: Map<net.Socket, Set<IPCChannel>> = new Map();
  private buffers: Map<net.Socket, string> = new Map();
  private socketPath: string;

  constructor(socketPath: string = IPC_SOCKET_PATH) {
    super();
    this.socketPath = socketPath;
  }

  /**
   * Start the IPC server
   */
  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      // Clean up existing socket file
      if (fs.existsSync(this.socketPath)) {
        try {
          fs.unlinkSync(this.socketPath);
        } catch (err) {
          reject(new Error(`Failed to remove existing socket: ${err}`));
          return;
        }
      }

      this.server = net.createServer((socket) => {
        this.handleConnection(socket);
      });

      this.server.on('error', (err) => {
        log().error({ err }, 'IPC server error');
        this.emit('error', err);
      });

      this.server.listen(this.socketPath, () => {
        // Set socket permissions to owner only
        fs.chmodSync(this.socketPath, 0o600);
        log().info({ socketPath: this.socketPath }, 'IPC server listening');
        resolve();
      });
    });
  }

  /**
   * Stop the IPC server
   */
  stop(): Promise<void> {
    return new Promise((resolve) => {
      // Notify all clients of shutdown
      this.broadcast('state', { type: 'SHUTDOWN', reason: 'Server stopping' });

      // Close all client connections
      for (const socket of this.clients) {
        socket.end();
      }
      this.clients.clear();
      this.subscriptions.clear();
      this.buffers.clear();

      if (this.server) {
        this.server.close(() => {
          // Clean up socket file
          if (fs.existsSync(this.socketPath)) {
            try {
              fs.unlinkSync(this.socketPath);
            } catch {
              // Ignore cleanup errors
            }
          }
          this.server = null;
          log().info('IPC server stopped');
          resolve();
        });
      } else {
        resolve();
      }
    });
  }

  /**
   * Handle new client connection
   */
  private handleConnection(socket: net.Socket): void {
    this.clients.add(socket);
    this.subscriptions.set(socket, new Set());
    this.buffers.set(socket, '');

    log().info('IPC client connected');
    this.emit('clientConnected', socket);

    socket.on('data', (data: Buffer) => {
      this.handleData(socket, data);
    });

    socket.on('close', () => {
      this.clients.delete(socket);
      this.subscriptions.delete(socket);
      this.buffers.delete(socket);
      log().info('IPC client disconnected');
      this.emit('clientDisconnected', socket);
    });

    socket.on('error', (err) => {
      log().error({ err }, 'IPC client socket error');
      socket.destroy();
    });
  }

  /**
   * Handle incoming data from client
   */
  private handleData(socket: net.Socket, data: Buffer): void {
    const currentBuffer = this.buffers.get(socket) ?? '';
    const [messages, remaining] = parseMessages(currentBuffer + data.toString());
    this.buffers.set(socket, remaining);

    for (const message of messages) {
      this.handleMessage(socket, message);
    }
  }

  /**
   * Handle a parsed message
   */
  private handleMessage(socket: net.Socket, message: IPCMessage): void {
    const { id, payload } = message;

    // Create response function for this request
    const respond = (response: IPCResponse): void => {
      const responseMessage: IPCMessage = { id, payload: response };
      socket.write(serialize(responseMessage));
    };

    // Handle subscription requests internally
    if (payload.type === 'SUBSCRIBE') {
      const subs = this.subscriptions.get(socket);
      if (subs) {
        subs.add(payload.channel);
        respond({ type: 'OK', message: `Subscribed to ${payload.channel}` });
      }
      return;
    }

    if (payload.type === 'UNSUBSCRIBE') {
      const subs = this.subscriptions.get(socket);
      if (subs) {
        subs.delete(payload.channel);
        respond({ type: 'OK', message: `Unsubscribed from ${payload.channel}` });
      }
      return;
    }

    // Emit request for external handling
    this.emit('request', socket, payload as IPCRequest, respond);
  }

  /**
   * Broadcast a notification to subscribed clients
   */
  broadcast(channel: IPCChannel, notification: IPCNotification): void {
    const message = serialize({ payload: notification });

    for (const [socket, channels] of this.subscriptions) {
      if (channels.has(channel)) {
        socket.write(message);
      }
    }
  }

  /**
   * Send a notification to all connected clients
   */
  notifyAll(notification: IPCNotification): void {
    const message = serialize({ payload: notification });

    for (const socket of this.clients) {
      socket.write(message);
    }
  }

  /**
   * Get the number of connected clients
   */
  get clientCount(): number {
    return this.clients.size;
  }

  /**
   * Check if server is running
   */
  get isRunning(): boolean {
    return this.server !== null && this.server.listening;
  }
}

// Singleton instance
let serverInstance: IPCServer | null = null;

/**
 * Get the IPC server singleton
 */
export function getIPCServer(): IPCServer {
  if (!serverInstance) {
    serverInstance = new IPCServer();
  }
  return serverInstance;
}

/**
 * Check if an IPC server is already running.
 * Actually tests the socket connection - cleans up stale sockets automatically.
 */
export async function isServerRunning(): Promise<boolean> {
  // If socket file doesn't exist, server is definitely not running
  if (!fs.existsSync(IPC_SOCKET_PATH)) {
    return false;
  }

  // Socket file exists - try to connect to verify server is actually listening
  return new Promise((resolve) => {
    const socket = net.connect(IPC_SOCKET_PATH);
    const timeout = setTimeout(() => {
      socket.destroy();
      // Timeout means server is not responding - clean up stale socket
      cleanupStaleSocket();
      resolve(false);
    }, 1000);

    socket.on('connect', () => {
      clearTimeout(timeout);
      socket.destroy();
      resolve(true); // Server is running
    });

    socket.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timeout);
      socket.destroy();
      if (err.code === 'ECONNREFUSED' || err.code === 'ENOENT') {
        // Socket exists but no server listening - clean up stale socket
        cleanupStaleSocket();
      }
      resolve(false);
    });
  });
}

/**
 * Clean up a stale socket file
 */
function cleanupStaleSocket(): void {
  try {
    if (fs.existsSync(IPC_SOCKET_PATH)) {
      fs.unlinkSync(IPC_SOCKET_PATH);
      console.log('Cleaned up stale socket file.');
    }
  } catch {
    // Ignore cleanup errors
  }
}
