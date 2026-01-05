/**
 * TUI Application Context
 *
 * React context for managing application state across components.
 */

import React, { createContext, useContext, useReducer, type ReactNode } from 'react';
import type { AppState, IPCNotification, PositionState, OrderBookState, MetricsSnapshot, MarketTick } from '../ipc/protocol.js';
import type { Order, Alert } from '../../db/queries.js';

// Modal types
export type ModalType = 'config' | null;

// Extended app state with UI state
export interface UIState {
  // Connection state
  connectionStatus: 'connecting' | 'connected' | 'disconnected' | 'error';
  connectionError: string | null;

  // App state from daemon
  appState: AppState | null;

  // Orderbook data
  orderbook: OrderBookState | null;

  // Metrics data
  metrics: MetricsSnapshot | null;

  // Last market tick (for live feed display)
  lastTick: MarketTick | null;

  // Last info message (for terminal display)
  lastInfo: string | null;

  // Modal state
  modalOpen: ModalType;
}

// Initial state
const initialUIState: UIState = {
  connectionStatus: 'disconnected',
  connectionError: null,
  appState: null,
  orderbook: null,
  metrics: null,
  lastTick: null,
  lastInfo: null,
  modalOpen: null,
};

// Action types
type UIAction =
  | { type: 'SET_CONNECTION_STATUS'; status: UIState['connectionStatus']; error?: string }
  | { type: 'SET_APP_STATE'; state: AppState }
  | { type: 'UPDATE_APP_STATE'; state: Partial<AppState> }
  | { type: 'SET_ORDERBOOK'; orderbook: OrderBookState }
  | { type: 'SET_METRICS'; metrics: MetricsSnapshot }
  | { type: 'ADD_ALERT'; alert: Alert }
  | { type: 'UPDATE_ORDER'; order: Order }
  | { type: 'UPDATE_POSITION'; position: PositionState }
  | { type: 'HANDLE_NOTIFICATION'; notification: IPCNotification }
  | { type: 'OPEN_MODAL'; modal: ModalType }
  | { type: 'CLOSE_MODAL' };

// Reducer
function uiReducer(state: UIState, action: UIAction): UIState {
  switch (action.type) {
    case 'SET_CONNECTION_STATUS':
      return {
        ...state,
        connectionStatus: action.status,
        connectionError: action.error ?? null,
      };

    case 'SET_APP_STATE':
      return { ...state, appState: action.state };

    case 'UPDATE_APP_STATE':
      if (!state.appState) return state;
      return {
        ...state,
        appState: { ...state.appState, ...action.state },
      };

    case 'SET_ORDERBOOK':
      return { ...state, orderbook: action.orderbook };

    case 'SET_METRICS':
      return { ...state, metrics: action.metrics };

    case 'ADD_ALERT':
      if (!state.appState) return state;
      return {
        ...state,
        appState: {
          ...state.appState,
          alerts: [action.alert, ...state.appState.alerts],
        },
      };

    case 'UPDATE_ORDER':
      if (!state.appState) return state;
      return {
        ...state,
        appState: {
          ...state.appState,
          openOrders: state.appState.openOrders.map((o) =>
            o.id === action.order.id ? action.order : o
          ),
        },
      };

    case 'UPDATE_POSITION':
      if (!state.appState) return state;
      return {
        ...state,
        appState: {
          ...state.appState,
          positions: state.appState.positions.map((p) =>
            p.market_id === action.position.market_id && p.outcome === action.position.outcome
              ? action.position
              : p
          ),
        },
      };

    case 'HANDLE_NOTIFICATION':
      return handleNotification(state, action.notification);

    case 'OPEN_MODAL':
      return { ...state, modalOpen: action.modal };

    case 'CLOSE_MODAL':
      return { ...state, modalOpen: null };

    default:
      return state;
  }
}

// Handle IPC notifications
function handleNotification(state: UIState, notification: IPCNotification): UIState {
  switch (notification.type) {
    case 'STATE_UPDATE':
      if (!state.appState) return state;
      return {
        ...state,
        appState: { ...state.appState, ...notification.state },
      };

    case 'ALERT':
      if (!state.appState) return state;
      return {
        ...state,
        appState: {
          ...state.appState,
          alerts: [notification.alert, ...state.appState.alerts],
        },
      };

    case 'ORDER_UPDATE':
      if (!state.appState) return state;
      return {
        ...state,
        appState: {
          ...state.appState,
          openOrders: updateOrAdd(state.appState.openOrders, notification.order),
        },
      };

    case 'POSITION_UPDATE':
      if (!state.appState) return state;
      return {
        ...state,
        appState: {
          ...state.appState,
          positions: updateOrAddPosition(state.appState.positions, notification.position),
        },
      };

    case 'ORDERBOOK_UPDATE':
      return { ...state, orderbook: notification.orderbook };

    case 'METRICS_UPDATE':
      return { ...state, metrics: notification.metrics };

    case 'MARKET_TICK':
      return { ...state, lastTick: notification.tick };

    case 'INFO':
      return { ...state, lastInfo: notification.message };

    case 'CIRCUIT_BREAKER':
      if (!state.appState) return state;
      return {
        ...state,
        appState: {
          ...state.appState,
          circuitBreakers: state.appState.circuitBreakers.map((cb) =>
            cb.name === notification.breaker.name ? notification.breaker : cb
          ),
        },
      };

    case 'SHUTDOWN':
      return {
        ...state,
        connectionStatus: 'disconnected',
        connectionError: notification.reason,
      };

    default:
      return state;
  }
}

// Helper to update or add an item to an array by id
function updateOrAdd<T extends { id: string }>(items: T[], newItem: T): T[] {
  const index = items.findIndex((item) => item.id === newItem.id);
  if (index >= 0) {
    const updated = [...items];
    updated[index] = newItem;
    return updated;
  }
  return [...items, newItem];
}

// Helper to update or add a position
function updateOrAddPosition(
  positions: PositionState[],
  newPosition: PositionState
): PositionState[] {
  const index = positions.findIndex(
    (p) => p.market_id === newPosition.market_id && p.outcome === newPosition.outcome
  );
  if (index >= 0) {
    const updated = [...positions];
    updated[index] = newPosition;
    return updated;
  }
  return [...positions, newPosition];
}

// Context type
interface AppContextType {
  state: UIState;
  dispatch: React.Dispatch<UIAction>;
}

// Create context
const AppContext = createContext<AppContextType | null>(null);

// Provider component
export function AppProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(uiReducer, initialUIState);

  const contextValue: AppContextType = {
    state,
    dispatch,
  };

  return (
    <AppContext.Provider value={contextValue}>
      {children}
    </AppContext.Provider>
  );
}

// Hook to use the context
export function useAppContext(): AppContextType {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useAppContext must be used within an AppProvider');
  }
  return context;
}

// Export context for advanced usage
export { AppContext };
