/**
 * useDaemon Hook
 *
 * Manages connection to the bot daemon via IPC.
 */

import { useEffect, useRef, useCallback } from 'react';
import { useAppContext } from './AppContext.js';
import { IPCClient } from '../ipc/client.js';
import type {
  IPCRequest,
  IPCResponse,
  IPCNotification,
  IPCChannel,
  RuntimeConfig,
  MetricsSnapshot,
  CushionData,
} from '../ipc/protocol.js';
import { IPC_SOCKET_PATH, isNotification } from '../ipc/protocol.js';

export interface UseDaemonOptions {
  socketPath?: string;
  autoConnect?: boolean;
  autoReconnect?: boolean;
  reconnectInterval?: number; // ms
}

export interface BotInfo {
  botId: string;
  strategyType: string;
  status: string;
  config: {
    paper?: boolean;
    actorPolicy?: string;
    parameters?: Record<string, unknown>;
  };
  startedAt?: number;
  stoppedAt?: number;
  error?: string;
}

export interface UseDaemonResult {
  // Connection state
  isConnected: boolean;
  connect: () => void;
  disconnect: () => void;

  // Commands
  halt: (reason?: string) => Promise<void>;
  resume: () => Promise<void>;
  restart: () => Promise<void>;
  acknowledgeAlert: (alertId: number) => Promise<void>;
  updateConfig: (key: keyof RuntimeConfig, value: string) => Promise<void>;
  addMarket: (tag: string) => Promise<void>;
  removeMarket: (marketId: string) => Promise<void>;
  closePosition: (marketId: string, outcome: 'YES' | 'NO') => Promise<void>;

  // Bot management
  listBots: () => Promise<BotInfo[]>;
  getBot: (botId: string) => Promise<BotInfo | null>;
  startBot: (botId: string) => Promise<void>;
  stopBot: (botId: string, reason?: string) => Promise<void>;
  deleteBot: (botId: string) => Promise<void>;

  // Subscriptions
  subscribe: (channel: IPCChannel) => Promise<void>;
  unsubscribe: (channel: IPCChannel) => Promise<void>;

  // Data requests
  refreshState: () => Promise<void>;
  refreshMetrics: () => Promise<MetricsSnapshot | null>;
  requestOrderbook: (marketId: string) => Promise<void>;
  getConfig: () => Promise<RuntimeConfig>;
  getCushions: () => Promise<{ cushions: CushionData[]; feeRate: number; cushionMin: number } | null>;
}

const DEFAULT_RECONNECT_INTERVAL = 5000; // 5 seconds

export function useDaemon(options: UseDaemonOptions = {}): UseDaemonResult {
  const {
    socketPath = IPC_SOCKET_PATH,
    autoConnect = true,
    autoReconnect = true,
    reconnectInterval = DEFAULT_RECONNECT_INTERVAL,
  } = options;
  const { state, dispatch } = useAppContext();
  const clientRef = useRef<IPCClient | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isConnectedRef = useRef(false);

  // Helper to attempt connection
  const attemptConnect = useCallback((client: IPCClient) => {
    dispatch({ type: 'SET_CONNECTION_STATUS', status: 'connecting' });
    client.connect().catch((err: Error) => {
      dispatch({
        type: 'SET_CONNECTION_STATUS',
        status: 'error',
        error: err.message,
      });
    });
  }, [dispatch]);

  // Initialize client
  useEffect(() => {
    const client = new IPCClient(socketPath);
    clientRef.current = client;

    // Connection event handlers
    client.on('connected', () => {
      isConnectedRef.current = true;
      // Clear any pending reconnect timer
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      dispatch({ type: 'SET_CONNECTION_STATUS', status: 'connected' });
    });

    client.on('disconnected', () => {
      isConnectedRef.current = false;
      dispatch({ type: 'SET_CONNECTION_STATUS', status: 'disconnected' });

      // Schedule reconnect if enabled
      if (autoReconnect && !reconnectTimerRef.current) {
        reconnectTimerRef.current = setTimeout(() => {
          reconnectTimerRef.current = null;
          if (clientRef.current && !isConnectedRef.current) {
            attemptConnect(clientRef.current);
          }
        }, reconnectInterval);
      }
    });

    client.on('error', (error: Error) => {
      isConnectedRef.current = false;
      dispatch({
        type: 'SET_CONNECTION_STATUS',
        status: 'error',
        error: error.message,
      });

      // Schedule reconnect if enabled
      if (autoReconnect && !reconnectTimerRef.current) {
        reconnectTimerRef.current = setTimeout(() => {
          reconnectTimerRef.current = null;
          if (clientRef.current && !isConnectedRef.current) {
            attemptConnect(clientRef.current);
          }
        }, reconnectInterval);
      }
    });

    // Handle incoming messages
    client.on('message', (payload: IPCResponse | IPCNotification) => {
      if (isNotification(payload)) {
        dispatch({ type: 'HANDLE_NOTIFICATION', notification: payload });
      }
    });

    // Auto-connect if enabled
    if (autoConnect) {
      attemptConnect(client);
    }

    // Cleanup on unmount
    return () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      client.disconnect();
      clientRef.current = null;
    };
  }, [socketPath, autoConnect, autoReconnect, reconnectInterval, dispatch, attemptConnect]);

  // Helper to send request and wait for response
  const sendRequest = useCallback(
    async (request: IPCRequest): Promise<IPCResponse> => {
      const client = clientRef.current;
      if (!client) {
        throw new Error('IPC client not initialized');
      }
      return client.request(request);
    },
    []
  );

  // Connection methods
  const connect = useCallback(() => {
    const client = clientRef.current;
    if (client) {
      dispatch({ type: 'SET_CONNECTION_STATUS', status: 'connecting' });
      client.connect();
    }
  }, [dispatch]);

  const disconnect = useCallback(() => {
    const client = clientRef.current;
    if (client) {
      client.disconnect();
    }
  }, []);

  // Command methods
  const halt = useCallback(
    async (reason?: string) => {
      const response = await sendRequest({ type: 'HALT', reason });
      if (response.type === 'ERROR') {
        throw new Error(response.message);
      }
    },
    [sendRequest]
  );

  const resume = useCallback(async () => {
    const response = await sendRequest({ type: 'RESUME' });
    if (response.type === 'ERROR') {
      throw new Error(response.message);
    }
  }, [sendRequest]);

  const restart = useCallback(async () => {
    const response = await sendRequest({ type: 'RESTART' });
    if (response.type === 'ERROR') {
      throw new Error(response.message);
    }
  }, [sendRequest]);

  const acknowledgeAlert = useCallback(
    async (alertId: number) => {
      const response = await sendRequest({
        type: 'ACKNOWLEDGE_ALERT',
        alertId,
      });
      if (response.type === 'ERROR') {
        throw new Error(response.message);
      }
    },
    [sendRequest]
  );

  const updateConfig = useCallback(
    async (key: keyof RuntimeConfig, value: string) => {
      const response = await sendRequest({
        type: 'UPDATE_CONFIG',
        key,
        value,
      });
      if (response.type === 'ERROR') {
        throw new Error(response.message);
      }
    },
    [sendRequest]
  );

  const addMarket = useCallback(
    async (tag: string) => {
      const response = await sendRequest({ type: 'ADD_MARKET', tag });
      if (response.type === 'ERROR') {
        throw new Error(response.message);
      }
    },
    [sendRequest]
  );

  const removeMarket = useCallback(
    async (marketId: string) => {
      const response = await sendRequest({ type: 'REMOVE_MARKET', marketId });
      if (response.type === 'ERROR') {
        throw new Error(response.message);
      }
    },
    [sendRequest]
  );

  const closePosition = useCallback(
    async (marketId: string, outcome: 'YES' | 'NO') => {
      const response = await sendRequest({
        type: 'CLOSE_POSITION',
        marketId,
        outcome,
      });
      if (response.type === 'ERROR') {
        throw new Error(response.message);
      }
    },
    [sendRequest]
  );

  // Subscription methods
  const subscribe = useCallback(
    async (channel: IPCChannel) => {
      const response = await sendRequest({ type: 'SUBSCRIBE', channel });
      if (response.type === 'ERROR') {
        throw new Error(response.message);
      }
    },
    [sendRequest]
  );

  const unsubscribe = useCallback(
    async (channel: IPCChannel) => {
      const response = await sendRequest({ type: 'UNSUBSCRIBE', channel });
      if (response.type === 'ERROR') {
        throw new Error(response.message);
      }
    },
    [sendRequest]
  );

  // Data request methods
  const refreshState = useCallback(async () => {
    const response = await sendRequest({ type: 'GET_STATE' });
    if (response.type === 'STATE') {
      dispatch({ type: 'SET_APP_STATE', state: response.state });
    } else if (response.type === 'ERROR') {
      throw new Error(response.message);
    }
  }, [sendRequest, dispatch]);

  const refreshMetrics = useCallback(async (): Promise<MetricsSnapshot | null> => {
    const response = await sendRequest({ type: 'GET_METRICS' });
    if (response.type === 'METRICS') {
      dispatch({ type: 'SET_METRICS', metrics: response.metrics });
      return response.metrics;
    } else if (response.type === 'ERROR') {
      throw new Error(response.message);
    }
    return null;
  }, [sendRequest, dispatch]);

  const requestOrderbook = useCallback(
    async (marketId: string) => {
      const response = await sendRequest({ type: 'GET_ORDERBOOK', marketId });
      if (response.type === 'ORDERBOOK') {
        dispatch({ type: 'SET_ORDERBOOK', orderbook: response.orderbook });
      } else if (response.type === 'ERROR') {
        throw new Error(response.message);
      }
    },
    [sendRequest, dispatch]
  );

  const getConfig = useCallback(async (): Promise<RuntimeConfig> => {
    const response = await sendRequest({ type: 'GET_CONFIG' });
    if (response.type === 'CONFIG') {
      // Fill in defaults for any missing keys
      const defaults: RuntimeConfig = {
        'strategy.cushionMin': 0.005,
        'strategy.maxPosition': 1000,
        'strategy.depthUsageRatio': 0.8,
        'strategy.maxSharesPerTrade': 1000,
        'strategy.maxMarketsToTrack': 1000,
        'strategy.syncWithinDays': 365, // 1 year
        'strategy.monitorLimit': 1000, // Max markets to monitor via WebSocket
        'strategy.tagId': '', // All tags (use tag ID like '235' for Bitcoin, '126' for Trump)
        'strategy.marketFilterMode': 'all',
        'strategy.marketNewWithinMins': 10080, // 7 days
        'strategy.marketEndingSoonMins': 10080, // 7 days
        'priority.newMarketMins': 120, // 2 hours
        'priority.endingSoonMins': 600, // 10 hours
        'risk.maxDailyLoss': 200,
        'risk.maxOrderRate': 10,
        'risk.maxConsecutiveLosses': 5,
        'tui.refreshInterval': 1000,
      };
      return { ...defaults, ...response.config };
    } else if (response.type === 'ERROR') {
      throw new Error(response.message);
    }
    throw new Error('Unexpected response type');
  }, [sendRequest]);

  const getCushions = useCallback(async (): Promise<{ cushions: CushionData[]; feeRate: number; cushionMin: number } | null> => {
    const response = await sendRequest({ type: 'GET_CUSHIONS' });
    if (response.type === 'CUSHIONS') {
      return {
        cushions: response.cushions,
        feeRate: response.feeRate,
        cushionMin: response.cushionMin,
      };
    } else if (response.type === 'ERROR') {
      throw new Error(response.message);
    }
    return null;
  }, [sendRequest]);

  // Bot management methods
  const listBots = useCallback(async (): Promise<BotInfo[]> => {
    const response = await sendRequest({ type: 'LIST_BOTS' });
    if (response.type === 'BOT_LIST') {
      return response.bots as BotInfo[];
    } else if (response.type === 'ERROR') {
      throw new Error(response.message);
    }
    return [];
  }, [sendRequest]);

  const getBot = useCallback(async (botId: string): Promise<BotInfo | null> => {
    const response = await sendRequest({ type: 'GET_BOT', botId });
    if (response.type === 'BOT_INFO') {
      return response.bot as BotInfo;
    } else if (response.type === 'ERROR') {
      throw new Error(response.message);
    }
    return null;
  }, [sendRequest]);

  const startBot = useCallback(async (botId: string): Promise<void> => {
    const response = await sendRequest({ type: 'START_BOT', botId });
    if (response.type === 'ERROR') {
      throw new Error(response.message);
    }
  }, [sendRequest]);

  const stopBot = useCallback(async (botId: string, reason?: string): Promise<void> => {
    const response = await sendRequest({ type: 'STOP_BOT', botId, reason });
    if (response.type === 'ERROR') {
      throw new Error(response.message);
    }
  }, [sendRequest]);

  const deleteBot = useCallback(async (botId: string): Promise<void> => {
    const response = await sendRequest({ type: 'UNREGISTER_BOT', botId });
    if (response.type === 'ERROR') {
      throw new Error(response.message);
    }
  }, [sendRequest]);

  return {
    isConnected: state.connectionStatus === 'connected',
    connect,
    disconnect,
    halt,
    resume,
    restart,
    acknowledgeAlert,
    updateConfig,
    addMarket,
    removeMarket,
    closePosition,
    listBots,
    getBot,
    startBot,
    stopBot,
    deleteBot,
    subscribe,
    unsubscribe,
    refreshState,
    refreshMetrics,
    requestOrderbook,
    getConfig,
    getCushions,
  };
}
