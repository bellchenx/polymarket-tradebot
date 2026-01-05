# STQuant Architecture Documentation

This document provides a comprehensive overview of the STQuant Polymarket trading bot architecture, program flow, and component interactions.

## Table of Contents

1. [Overview](#overview)
2. [System Architecture](#system-architecture)
3. [Entry Points & Startup Flow](#entry-points--startup-flow)
4. [Core Components](#core-components)
5. [WebSocket Message Handling](#websocket-message-handling)
6. [Order Book Management](#order-book-management)
7. [Strategy Evaluation](#strategy-evaluation)
8. [Order Execution](#order-execution)
9. [TUI Architecture](#tui-architecture)
10. [IPC Communication](#ipc-communication)
11. [Database Schema](#database-schema)
12. [Configuration Management](#configuration-management)
13. [Background Loops](#background-loops)
14. [Shutdown Sequence](#shutdown-sequence)

---

## Overview

STQuant is a dual-outcome arbitrage trading bot for Polymarket prediction markets. It monitors binary markets (YES/NO outcomes) and exploits pricing inefficiencies when the sum of YES and NO prices deviates from 1.0.

### High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              STQuant System                                  │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌──────────────┐     ┌──────────────┐     ┌──────────────┐                │
│  │   Gamma API  │     │  CLOB REST   │     │  CLOB WS     │                │
│  │  (Markets)   │     │  (Orders)    │     │  (Real-time) │                │
│  └──────┬───────┘     └──────┬───────┘     └──────┬───────┘                │
│         │                    │                    │                         │
│         └────────────────────┼────────────────────┘                         │
│                              │                                              │
│                    ┌─────────▼─────────┐                                   │
│                    │    Bot Engine     │                                   │
│                    │  ┌─────────────┐  │                                   │
│                    │  │ OrderBook   │  │                                   │
│                    │  │ Manager     │  │                                   │
│                    │  └─────────────┘  │                                   │
│                    │  ┌─────────────┐  │                                   │
│                    │  │ Strategy    │  │                                   │
│                    │  │ Engine      │  │                                   │
│                    │  └─────────────┘  │                                   │
│                    │  ┌─────────────┐  │                                   │
│                    │  │ Execution   │  │                                   │
│                    │  │ Engine      │  │                                   │
│                    │  └─────────────┘  │                                   │
│                    └─────────┬─────────┘                                   │
│                              │                                              │
│                    ┌─────────▼─────────┐                                   │
│                    │   IPC Server      │                                   │
│                    │ (Unix Socket)     │                                   │
│                    └─────────┬─────────┘                                   │
│                              │                                              │
│                    ┌─────────▼─────────┐                                   │
│                    │   TUI (Ink)       │                                   │
│                    │ Terminal UI       │                                   │
│                    └───────────────────┘                                   │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## System Architecture

### Dual-Mode Operation

The bot supports two operational modes:

```
MODE 1: Unified (Default)              MODE 2: Separated
┌─────────────────────────┐           ┌─────────────────────────┐
│  Single Process         │           │  Daemon Process         │
│  ┌───────────────────┐  │           │  ┌───────────────────┐  │
│  │    Bot Engine     │  │           │  │    Bot Engine     │  │
│  └─────────┬─────────┘  │           │  └─────────┬─────────┘  │
│            │            │           │            │            │
│  ┌─────────▼─────────┐  │           │  ┌─────────▼─────────┐  │
│  │    IPC Server     │  │           │  │    IPC Server     │  │
│  └─────────┬─────────┘  │           │  └─────────┬─────────┘  │
│            │            │           │            │            │
│  ┌─────────▼─────────┐  │           └────────────┼────────────┘
│  │       TUI         │  │                        │
│  └───────────────────┘  │           ┌────────────▼────────────┐
└─────────────────────────┘           │  TUI Client Process     │
                                      │  ┌───────────────────┐  │
 Command: pnpm stquant                │  │    IPC Client     │  │
                                      │  └─────────┬─────────┘  │
                                      │  ┌─────────▼─────────┐  │
                                      │  │       TUI         │  │
                                      │  └───────────────────┘  │
                                      └─────────────────────────┘

                                       Commands: pnpm stquant --bot
                                                 pnpm stquant attach
```

### Component Diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           src/ Directory Structure                          │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │ Entry Points                                                         │   │
│  │ ├── index.ts          Main bot entry, startup logic                 │   │
│  │ └── cli/index.ts      Commander CLI, mode selection                 │   │
│  └─────────────────────────────────────────────────────────────────────┘   │
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │ API Clients (src/clients/)                                           │   │
│  │ ├── clob-ws.ts        WebSocket client, real-time data              │   │
│  │ ├── clob-rest.ts      REST API, order books & trading               │   │
│  │ ├── gamma.ts          Market metadata & discovery                   │   │
│  │ ├── order-builder.ts  Order construction                            │   │
│  │ ├── auth.ts           Signature generation                          │   │
│  │ └── types.ts          Type definitions, Zod schemas                 │   │
│  └─────────────────────────────────────────────────────────────────────┘   │
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │ Core Components (src/core/)                                          │   │
│  │ ├── book.ts           Order book state management                   │   │
│  │ ├── execution.ts      Order execution engine                        │   │
│  │ ├── position.ts       Position & P&L tracking                       │   │
│  │ ├── market-sync.ts    Gamma API market synchronization              │   │
│  │ ├── priority-manager.ts  Market rotation & reshuffling              │   │
│  │ ├── health.ts         Health check endpoint                         │   │
│  │ └── preflight.ts      Order validation                              │   │
│  └─────────────────────────────────────────────────────────────────────┘   │
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │ Strategy (src/strategy/)                                             │   │
│  │ ├── dual-outcome.ts   Arbitrage strategy logic                      │   │
│  │ └── types.ts          Strategy interface                            │   │
│  └─────────────────────────────────────────────────────────────────────┘   │
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │ TUI (src/tui/)                                                       │   │
│  │ ├── index.tsx         TUI entry, Ink renderer                       │   │
│  │ ├── App.tsx           Root component, layout                        │   │
│  │ ├── components/       UI components                                 │   │
│  │ ├── commands/         Slash command handlers                        │   │
│  │ ├── state/            React context and hooks                       │   │
│  │ └── ipc/              Unix socket IPC                               │   │
│  └─────────────────────────────────────────────────────────────────────┘   │
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │ Support Modules                                                      │   │
│  │ ├── config.ts         Configuration parsing & validation            │   │
│  │ ├── logger.ts         Pino logging                                  │   │
│  │ ├── db/               SQLite schema and queries                     │   │
│  │ ├── risk/             Circuit breakers & KRI                        │   │
│  │ └── perf/             Performance metrics                           │   │
│  └─────────────────────────────────────────────────────────────────────┘   │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Entry Points & Startup Flow

### CLI Entry Point

```
src/cli/index.ts (Commander)
        │
        ├─► pnpm stquant          → startUnified()   [Bot + TUI together]
        ├─► pnpm stquant --bot    → startDaemon()    [Bot daemon only]
        ├─► pnpm stquant attach   → startClient()    [TUI client only]
        ├─► pnpm stquant status   → showStatus()     [CLI status check]
        ├─► pnpm stquant halt     → haltBot()        [Emergency halt]
        └─► pnpm stquant resume   → resumeBot()      [Resume trading]
```

### Unified Mode Startup Sequence

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                      UNIFIED MODE STARTUP SEQUENCE                          │
│                       src/cli/index.ts:startUnified()                       │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ STEP 1: Initialize Infrastructure                                           │
│ ─────────────────────────────────────────────────────────────────────────── │
│  • initLogger()      → Silent console (avoid TUI interference)              │
│  • initDatabase()    → SQLite connection + schema migration                 │
│  • IPCServer.start() → Unix socket: /tmp/stquant-polymarket.sock            │
│  • attachRequestHandler() → Wire up request/response handlers               │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ STEP 2: Start TUI (Renders Immediately)                                     │
│ ─────────────────────────────────────────────────────────────────────────── │
│  src/tui/index.tsx:startTUI()                                               │
│         │                                                                   │
│         └─► App.tsx (React component)                                       │
│                 │                                                           │
│                 └─► SyncScreen (if runSync=true)                            │
│                         │                                                   │
│                         ├─► Display ASCII logo + spinner                    │
│                         ├─► syncMarketsFromGamma()                          │
│                         │       │                                           │
│                         │       ├─► Fetch binary markets from Gamma API     │
│                         │       ├─► Filter: Only YES/NO outcomes            │
│                         │       └─► Bulk insert into tracked_markets        │
│                         │                                                   │
│                         └─► [ESC to skip] → Continue with cached data       │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼ onSyncComplete()
┌─────────────────────────────────────────────────────────────────────────────┐
│ STEP 3: Start Bot Engine (Background)                                       │
│ ─────────────────────────────────────────────────────────────────────────── │
│  startBot({ skipSync: true, skipDbInit: true })                             │
│         │                                                                   │
│         └─► Initialize core components                                      │
│         └─► Connect WebSocket                                               │
│         └─► Subscribe to markets                                            │
│         └─► Start event loops                                               │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ STEP 4: Main TUI Active                                                     │
│ ─────────────────────────────────────────────────────────────────────────── │
│  • StatusLine showing bot state                                             │
│  • Terminal for output                                                      │
│  • CommandInput for slash commands                                          │
│  • IPC communication for state updates                                      │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Bot Initialization Detail

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        BOT INITIALIZATION                                    │
│                        src/index.ts:startBot()                               │
└─────────────────────────────────────────────────────────────────────────────┘

startBot({ skipDbInit?, skipLoggerInit?, skipSync? })
        │
        ├─► 1. Config Validation
        │       └─► validateConfig() → throws if env vars invalid
        │
        ├─► 2. Initialize Components (if not already done)
        │       ├─► initLogger()
        │       ├─► initDatabase()
        │       └─► Clear stale WebSocket validation alerts
        │
        ├─► 3. Create Core Component Singletons
        │       │
        │       ├─► getClobWSClient()          [WebSocket client]
        │       ├─► getOrderBookManager()      [Order book state]
        │       ├─► getDualOutcomeStrategy()   [Arbitrage strategy]
        │       ├─► getExecutionEngine()       [Order execution]
        │       ├─► getPositionManager()       [Position tracking]
        │       ├─► getPriorityManager()       [Market selection]
        │       └─► getCircuitBreakerManager() [Risk management]
        │
        ├─► 4. Wire WebSocket Event Handlers
        │       │
        │       ├─► 'book'           → bookManager.applySnapshot()
        │       ├─► 'price_change'   → bookManager.applyDelta()
        │       ├─► 'new_market'     → Handle new market discovery
        │       ├─► 'market_resolved' → Remove from tracking
        │       ├─► 'error_threshold' → Create alert
        │       └─► 'validation_error' → Broadcast to TUI
        │
        ├─► 5. Connect WebSocket
        │       └─► wss://ws-subscriptions-clob.polymarket.com/ws
        │
        ├─► 6. Market Sync (if !skipSync)
        │       └─► syncMarketsFromGamma()
        │
        ├─► 7. Select High-Priority Markets
        │       └─► getHighPriorityMarkets(limit)
        │           └─► Priority scoring via SQL query
        │
        ├─► 8. Subscribe to WebSocket
        │       ├─► wsClient.subscribeMarkets(tokenIds)
        │       └─► Fetch initial order books (REST API)
        │
        ├─► 9. Initialize Strategy
        │       └─► strategy.initialize()
        │
        ├─► 10. Mark Bot as Running
        │       ├─► setBotState('running', 'true')
        │       └─► setBotState('started_at', timestamp)
        │
        └─► 11. Start Event Loops
                ├─► Strategy evaluation (event-driven)
                ├─► Priority manager (every 60s)
                └─► Risk monitoring (every 30s)
```

---

## Core Components

### Singleton Pattern

All managers use a singleton pattern via `createSingleton()`:

```typescript
// Example: Order Book Manager singleton
let bookManager: OrderBookManager | null = null;

export function getOrderBookManager(): OrderBookManager {
  if (!bookManager) {
    bookManager = new OrderBookManager();
  }
  return bookManager;
}
```

### Component Relationships

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         COMPONENT RELATIONSHIPS                              │
└─────────────────────────────────────────────────────────────────────────────┘

                    ┌─────────────────┐
                    │   ClobWSClient  │
                    │   (EventEmitter)│
                    └────────┬────────┘
                             │
        ┌────────────────────┼────────────────────┐
        │                    │                    │
        ▼                    ▼                    ▼
┌───────────────┐    ┌───────────────┐    ┌───────────────┐
│  book event   │    │ price_change  │    │  new_market   │
│   (snapshot)  │    │   (delta)     │    │   (market)    │
└───────┬───────┘    └───────┬───────┘    └───────┬───────┘
        │                    │                    │
        └────────────┬───────┘                    │
                     ▼                            │
           ┌─────────────────┐                    │
           │ OrderBookManager│                    │
           │  (EventEmitter) │                    │
           └────────┬────────┘                    │
                    │                             │
                    ▼                             │
           ┌─────────────────┐                    │
           │  book:updated   │                    │
           │    (event)      │                    │
           └────────┬────────┘                    │
                    │                             │
                    ▼                             ▼
           ┌─────────────────┐           ┌─────────────────┐
           │ DualOutcome     │           │ Market Tracking │
           │ Strategy        │           │ (Database)      │
           └────────┬────────┘           └─────────────────┘
                    │
                    ▼
           ┌─────────────────┐
           │ Execution       │
           │ Engine          │
           └────────┬────────┘
                    │
        ┌───────────┴───────────┐
        ▼                       ▼
┌───────────────┐       ┌───────────────┐
│ Polymarket    │       │ Position      │
│ CLOB API      │       │ Manager       │
└───────────────┘       └───────────────┘
```

---

## WebSocket Message Handling

### Message Flow

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                      WEBSOCKET MESSAGE HANDLING                              │
│                        src/clients/clob-ws.ts                                │
└─────────────────────────────────────────────────────────────────────────────┘

WebSocket Server (Polymarket)
        │
        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  ClobWSClient.handleMarketMessage(data)                                      │
│  ───────────────────────────────────────────────────────────────────────── │
│  1. Parse JSON                                                              │
│  2. Increment ws.messages_received metric                                   │
│  3. Route by message structure                                              │
└─────────────────────────────────────────────────────────────────────────────┘
        │
        ├─────────────────────────────────────────────────────────────────────┐
        │                                                                     │
        ▼                                                                     │
┌─────────────────┐   ┌─────────────────┐   ┌─────────────────┐              │
│  Array Message  │   │ Control Message │   │  Data Message   │              │
│  (batch)        │   │ (type field)    │   │ (event_type)    │              │
└────────┬────────┘   └────────┬────────┘   └────────┬────────┘              │
         │                     │                     │                        │
         │                     │                     │                        │
         ▼                     ▼                     ▼                        │
┌─────────────────┐   ┌─────────────────┐   ┌─────────────────┐              │
│ Process each    │   │ • connected     │   │ Validate with   │              │
│ item in array   │   │ • subscribed    │   │ Zod schema      │              │
│ recursively     │   │ • error         │   │                 │              │
└─────────────────┘   └─────────────────┘   └────────┬────────┘              │
                                                     │                        │
         ┌───────────────────────────────────────────┴────────────────────┐  │
         │                                                                │  │
         ▼                   ▼                   ▼                   ▼    │  │
┌──────────────┐   ┌──────────────┐   ┌──────────────┐   ┌──────────────┐│  │
│ event_type:  │   │ event_type:  │   │ event_type:  │   │ event_type:  ││  │
│   'book'     │   │'price_change'│   │ 'new_market' │   │'market_      ││  │
│              │   │              │   │              │   │ resolved'    ││  │
└──────┬───────┘   └──────┬───────┘   └──────┬───────┘   └──────┬───────┘│  │
       │                  │                  │                  │        │  │
       ▼                  ▼                  ▼                  ▼        │  │
┌──────────────────────────────────────────────────────────────────────┐│  │
│                         EVENT EMITTERS                                ││  │
│  emit('book', msg)                                                   ││  │
│  emit('price_change', msg)                                           ││  │
│  emit('new_market', msg)                                             ││  │
│  emit('market_resolved', msg)                                        ││  │
└──────────────────────────────────────────────────────────────────────┘│  │
                                                                        │  │
         ┌─────────────────────────────────────────────────────────────┘  │
         │                                                                │
         ▼                                                                │
┌─────────────────────────────────────────────────────────────────────┐   │
│ Market Metadata (no event_type, has id/question/market/slug)        │   │
│ ─────────────────────────────────────────────────────────────────── │   │
│ • Sent when new markets are created/updated                         │   │
│ • emit('market_update', data)                                       │   │
└─────────────────────────────────────────────────────────────────────┘   │
                                                                          │
└─────────────────────────────────────────────────────────────────────────┘
```

### Message Types

| Event Type | Description | Handler |
|------------|-------------|---------|
| `book` | Order book snapshot | `bookManager.applySnapshot()` |
| `price_change` | Price delta/update | `bookManager.applyDelta()` |
| `last_trade_price` | Trade notification | Logged |
| `best_bid_ask` | Best bid/ask update | Logged |
| `new_market` | New market available | Add to tracking |
| `market_resolved` | Market resolution | Remove from tracking |

### Validation Error Handling

```
Validation Error Flow:
─────────────────────

  Invalid Message
        │
        ▼
  ┌─────────────────┐
  │ Increment       │
  │ invalidCount    │
  └────────┬────────┘
           │
           ▼
  ┌─────────────────┐
  │ Store sample    │
  │ (last 5)        │
  └────────┬────────┘
           │
           ▼
  ┌─────────────────┐
  │ emit            │
  │ 'validation_    │
  │  error'         │
  └────────┬────────┘
           │
           ▼
  ┌──────────────────────────────────────┐
  │ Threshold Check                       │
  │ If invalidCount crosses:              │
  │   [10, 50, 100, 500, 1000]           │
  │                                       │
  │ emit('error_threshold', {             │
  │   count, threshold, sample            │
  │ })                                    │
  │                                       │
  │ → Creates alert in database           │
  └──────────────────────────────────────┘
```

---

## Order Book Management

### Order Book Manager (src/core/book.ts)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        ORDER BOOK MANAGER                                    │
│                        src/core/book.ts                                      │
└─────────────────────────────────────────────────────────────────────────────┘

OrderBookManager (EventEmitter)
        │
        ├─► applySnapshot(WSBookMessage)
        │       │
        │       ├─► Create LocalOrderBook
        │       ├─► Parse all bid levels (price → size map)
        │       ├─► Parse all ask levels (price → size map)
        │       ├─► Track best bid and ask
        │       ├─► Store in books map (keyed by asset_id)
        │       │
        │       ├─► Metrics:
        │       │       ├─► book.apply_snapshot [histogram]
        │       │       ├─► book.snapshots_received [counter]
        │       │       └─► tracked_markets [gauge]
        │       │
        │       └─► emit('book:updated', asset_id)
        │
        ├─► applyDelta(WSPriceChangeMessage)
        │       │
        │       ├─► Group changes by asset_id
        │       │
        │       └─► For each price change:
        │               │
        │               ├─► side: 'BID'
        │               │       ├─► size > 0: update/insert bid
        │               │       └─► size = 0: delete bid
        │               │
        │               └─► side: 'ASK'
        │                       ├─► size > 0: update/insert ask
        │                       └─► size = 0: delete ask
        │
        ├─► getBook(asset_id)
        │       └─► Return LocalOrderBook or undefined
        │
        ├─► calculateCombinedSpread(yesTokenId, noTokenId)
        │       │
        │       ├─► Get YES token order book
        │       ├─► Get NO token order book
        │       │
        │       └─► Calculate:
        │               ├─► yesBestAsk = lowest ask on YES
        │               ├─► noBestAsk = lowest ask on NO
        │               ├─► combinedAsk = yesBestAsk + noBestAsk
        │               └─► cushion = 1.0 - combinedAsk
        │
        └─► simulateFill(asset_id, side, size)
                │
                ├─► BUY: Iterate asks from lowest price
                └─► SELL: Iterate bids from highest price
                        │
                        └─► Return { success, filledSize, avgFillPrice }
```

### LocalOrderBook Structure

```typescript
interface LocalOrderBook {
  assetId: string;
  bids: Map<number, number>;  // price → size
  asks: Map<number, number>;  // price → size
  bestBid: number | null;
  bestAsk: number | null;
  timestamp: number;
}
```

---

## Strategy Evaluation

### Dual-Outcome Arbitrage Strategy

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                     STRATEGY EVALUATION FLOW                                 │
│                     src/strategy/dual-outcome.ts                             │
└─────────────────────────────────────────────────────────────────────────────┘

Trigger: book:updated event (or fallback: every 5 seconds)
        │
        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  evaluateStrategy()                                                          │
│  ───────────────────────────────────────────────────────────────────────── │
│                                                                             │
│  1. Check if halted → return early                                          │
│  2. Check if already evaluating → queue pending                             │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  For each tracked market:                                                   │
│  ───────────────────────────────────────────────────────────────────────── │
│                                                                             │
│   ┌─────────────────────────────────────────────────────────────────────┐  │
│   │                      SPREAD CALCULATION                              │  │
│   │                                                                      │  │
│   │   YES Order Book          NO Order Book                             │  │
│   │   ┌─────────────┐         ┌─────────────┐                           │  │
│   │   │ Best Ask    │    +    │ Best Ask    │    =    Combined Ask     │  │
│   │   │  $0.48      │         │  $0.47      │         $0.95             │  │
│   │   └─────────────┘         └─────────────┘                           │  │
│   │                                                                      │  │
│   │   Cushion = 1.0 - Combined Ask = 1.0 - 0.95 = 0.05 (5%)            │  │
│   │                                                                      │  │
│   │   Effective Cushion = Cushion - Fee Rate                            │  │
│   │                     = 0.05 - 0.002 = 0.048 (4.8%)                   │  │
│   │                                                                      │  │
│   └─────────────────────────────────────────────────────────────────────┘  │
│                                                                             │
│   ┌─────────────────────────────────────────────────────────────────────┐  │
│   │                      OPPORTUNITY CHECK                               │  │
│   │                                                                      │  │
│   │   If effectiveCushion > strategy.cushionMin:                        │  │
│   │       │                                                              │  │
│   │       ├─► Check position limits                                     │  │
│   │       │       remainingCapacity = maxPosition - currentNotional     │  │
│   │       │                                                              │  │
│   │       ├─► Calculate order size                                      │  │
│   │       │       ├─► Simulate fills at best ask prices                │  │
│   │       │       ├─► Apply depthUsageRatio                            │  │
│   │       │       ├─► Cap at maxSharesPerTrade                         │  │
│   │       │       └─► Check min order size                             │  │
│   │       │                                                              │  │
│   │       └─► Record opportunity                                        │  │
│   │                                                                      │  │
│   └─────────────────────────────────────────────────────────────────────┘  │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  Select Best Opportunity (highest cushion)                                  │
│  ───────────────────────────────────────────────────────────────────────── │
│                                                                             │
│  Generate Signal:                                                           │
│  {                                                                          │
│    marketId: "123",                                                         │
│    orders: [                                                                │
│      { side: "BUY", outcome: "YES", price: 0.48, size: 100 },              │
│      { side: "BUY", outcome: "NO",  price: 0.47, size: 100 }               │
│    ],                                                                       │
│    metadata: { cushion, combinedAsk, ... }                                 │
│  }                                                                          │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
        │
        ▼
    Execute Orders
```

---

## Order Execution

### Execution Modes

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        EXECUTION MODES                                       │
└─────────────────────────────────────────────────────────────────────────────┘

┌─────────────────┐  ┌─────────────────┐  ┌─────────────────┐  ┌─────────────────┐
│  MODE: paper    │  │ MODE: dry-run   │  │ MODE: canary    │  │  MODE: live     │
├─────────────────┤  ├─────────────────┤  ├─────────────────┤  ├─────────────────┤
│                 │  │                 │  │                 │  │                 │
│ Simulated fills │  │ Validate order  │  │ REAL orders     │  │ REAL orders     │
│ at requested    │  │ format but      │  │ with STRICT     │  │ with normal     │
│ price           │  │ don't send      │  │ safety limits   │  │ risk limits     │
│                 │  │                 │  │                 │  │                 │
│ No real orders  │  │ No market       │  │ Limits:         │  │ Risk limits:    │
│ Real market     │  │ interaction     │  │ • Max 100       │  │ • maxDailyLoss  │
│ data            │  │                 │  │   orders        │  │ • maxOrderRate  │
│                 │  │ For testing     │  │ • Max $1,000    │  │ • maxConsec-    │
│ For development │  │ execution       │  │   notional      │  │   utiveLosses   │
│ and testing     │  │ logic           │  │ • Max 5 errors  │  │                 │
│                 │  │                 │  │ • 1hr session   │  │ Full production │
│                 │  │                 │  │                 │  │                 │
│ Good for        │  │                 │  │ For gradual     │  │                 │
│ development     │  │                 │  │ rollout         │  │                 │
│                 │  │                 │  │                 │  │                 │
└─────────────────┘  └─────────────────┘  └─────────────────┘  └─────────────────┘
```

### Execution Flow

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        ORDER EXECUTION FLOW                                  │
│                        src/core/execution.ts                                 │
└─────────────────────────────────────────────────────────────────────────────┘

executionEngine.executeOrders([order1, order2])
        │
        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  For each order:                                                             │
│  ───────────────────────────────────────────────────────────────────────── │
│                                                                             │
│  1. Generate order ID (UUID)                                                │
│  2. Validate order parameters                                               │
│  3. Check canary mode limits (if applicable)                                │
│  4. Check circuit breaker status                                            │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  Execute based on MODE:                                                      │
│  ───────────────────────────────────────────────────────────────────────── │
│                                                                             │
│  PAPER:                                                                     │
│      ├─► Simulate fill at requested price                                   │
│      ├─► Update position with simulated fill                                │
│      └─► Log as paper order                                                 │
│                                                                             │
│  DRY-RUN:                                                                   │
│      ├─► Validate order format                                              │
│      ├─► Log but do NOT send                                                │
│      └─► Return success with no fill                                        │
│                                                                             │
│  CANARY:                                                                    │
│      ├─► Check strict limits                                                │
│      ├─► Send real signed order to Polymarket                               │
│      ├─► Track in canary session                                            │
│      ├─► Halt if limits exceeded                                            │
│      └─► Update position on fill                                            │
│                                                                             │
│  LIVE:                                                                      │
│      ├─► Send real signed order to Polymarket                               │
│      ├─► Sign with Turnkey or direct private key                            │
│      ├─► Store in orders table (pending)                                    │
│      └─► Poll for fills/updates                                             │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  Return ExecutionResult[]                                                    │
│  ───────────────────────────────────────────────────────────────────────── │
│                                                                             │
│  { success: boolean, orderId: string, polymarketOrderId?: string }         │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## TUI Architecture

### Component Hierarchy

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         TUI COMPONENT HIERARCHY                              │
│                         src/tui/                                             │
└─────────────────────────────────────────────────────────────────────────────┘

src/tui/index.tsx:startTUI()
        │
        └─► Ink render()
                │
                └─► App.tsx
                        │
                        ├─► AppProvider (React Context)
                        │       │
                        │       └─► UIState reducer
                        │               ├─ connectionStatus
                        │               ├─ appState (from daemon)
                        │               ├─ orderbook, metrics, alerts
                        │               └─ modalOpen (config menu)
                        │
                        ├─► useDaemon() Hook
                        │       │
                        │       ├─► Connect to IPC socket
                        │       ├─► Subscribe to state/alerts
                        │       └─► Methods: refreshState(), halt(), etc.
                        │
                        └─► Main Components
                                │
                                ├─► SyncScreen (if syncing)
                                │       ├─ ASCII logo
                                │       ├─ Sync progress
                                │       └─ ESC to skip
                                │
                                ├─► StatusLine
                                │       ├─ ASCII logo bar
                                │       ├─ MODE │ STATUS │ Connection
                                │       ├─ Runtime duration
                                │       ├─ Position/order counts
                                │       └─ Daily P&L
                                │
                                ├─► Terminal
                                │       ├─ Scrollable output
                                │       ├─ Last 500 entries
                                │       └─ Colored prefixes
                                │
                                ├─► CommandInput
                                │       ├─ Text input field
                                │       ├─ Command history
                                │       └─ Auto-complete
                                │
                                └─► ConfigMenu (modal)
                                        ├─ All runtime_config values
                                        └─ Save/cancel buttons
```

### TUI Layout

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  ▄▀▀ ▀█▀ █▀█ █ █ ▄▀█ █▄ █ ▀█▀ │ PAPER │ RUNNING │ Connected                │
│   ▀▄  █  █ █ █ █ █▀█ █ ▀█  █  │ 00:32:08 │ 0 pos · 0 orders · 5 mkts      │
│  ▀▀   ▀  ▀▀█ ▀▀▀ ▀ ▀ ▀  ▀  ▀  │ P&L: +$0.00                               │
├──────────────────────────────────────────────────────────────────────────────┤
│  [SYSTEM] Connected to daemon.                                               │
│  [SYSTEM] Bot started in paper mode                                          │
│  [INFO] Subscribed to 5 markets                                              │
│  [MARKET] New market detected: trump-wins-2024                               │
│  > /status                                                                   │
│  [STATUS] Running: true, Halted: false, Mode: paper                          │
│  [STATUS] Positions: 0, Orders: 0, Markets: 5                                │
│  > _                                                                         │
├──────────────────────────────────────────────────────────────────────────────┤
│  /help /status /config /halt /resume /market /debug /alerts /quit            │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Terminal Output Prefixes

| Prefix | Color | Description |
|--------|-------|-------------|
| `>` | Gray | Command echo |
| `[SYSTEM]` | Gray | System messages |
| `[INFO]` | Gray | Notifications |
| `[MARKET]` | Gray | Market events |
| `[ALERT]` | Orange | Alerts |
| `[ERROR]` | Red | Errors |
| `[WS]` | Gray | WebSocket technical errors |

### Slash Commands

| Command | Description |
|---------|-------------|
| `/help` | Show available commands |
| `/status` | Show bot status and positions |
| `/status cushion` | Show live cushion values |
| `/config` | Open full-screen configuration menu |
| `/config <key> <value>` | Set a config value directly |
| `/halt` | Emergency stop trading |
| `/resume` | Resume trading after halt |
| `/market` | Show tracked markets with priority |
| `/market search <query>` | Search markets by keyword |
| `/market show <id>` | Show market details |
| `/market book <id>` | Show order book with analysis |
| `/market top [n]` | Show top N markets by volume |
| `/market sync [days]` | Manually sync markets |
| `/debug` | Show all debug metrics |
| `/debug ws` | Show WebSocket health |
| `/debug book` | Show order book metrics |
| `/debug latency` | Show latency histograms |
| `/alerts` | View unacknowledged alerts |
| `/alerts ack <id>` | Acknowledge a specific alert |
| `/alerts ack all` | Acknowledge all alerts |
| `/clear` | Clear terminal output |
| `/quit` | Exit TUI |

---

## IPC Communication

### Protocol Overview

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         IPC COMMUNICATION                                    │
│                    Unix Socket: /tmp/stquant-polymarket.sock                 │
└─────────────────────────────────────────────────────────────────────────────┘

    TUI Client                                          Daemon Server
  ┌──────────────┐                                    ┌──────────────┐
  │              │                                    │              │
  │              │  ──── GET_STATE ──────────────►   │              │
  │              │  ◄─── STATE response ────────────  │              │
  │              │                                    │              │
  │   Terminal   │  ──── GET_CONFIG ─────────────►   │    Bot       │
  │   Interface  │  ◄─── CONFIG response ───────────  │    Engine    │
  │              │                                    │              │
  │              │  ──── UPDATE_CONFIG ──────────►   │              │
  │              │  ◄─── OK/ERROR response ─────────  │              │
  │              │                                    │              │
  │              │  ──── HALT / RESUME ──────────►   │              │
  │              │  ◄─── OK response ───────────────  │              │
  │              │                                    │              │
  │              │  ◄─── STATE_UPDATE (push) ───────  │              │
  │              │  ◄─── ALERT (push) ──────────────  │              │
  │              │  ◄─── INFO (push) ───────────────  │              │
  └──────────────┘                                    └──────────────┘
```

### Request Types

| Request | Description | Response |
|---------|-------------|----------|
| `GET_STATE` | Get current bot state | `STATE` with positions, orders, alerts |
| `GET_CONFIG` | Get runtime configuration | `CONFIG` with all settings |
| `UPDATE_CONFIG` | Update a config value | `OK` or `ERROR` |
| `HALT` | Emergency halt trading | `OK` |
| `RESUME` | Resume trading | `OK` |
| `SUBSCRIBE` | Subscribe to push updates | N/A (enables push) |

### Push Notifications

| Type | Description |
|------|-------------|
| `STATE_UPDATE` | Bot state changed (positions, orders, halted) |
| `ALERT` | New alert created |
| `INFO` | Terminal message (market events, etc.) |
| `ERROR` | Error occurred |
| `MARKET_TICK` | Price update (optional) |

---

## Database Schema

### Entity Relationship

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         DATABASE SCHEMA                                      │
│                         src/db/schema.sql                                    │
└─────────────────────────────────────────────────────────────────────────────┘

┌───────────────────┐    ┌───────────────────┐    ┌───────────────────┐
│  tracked_markets  │    │      orders       │    │    positions      │
├───────────────────┤    ├───────────────────┤    ├───────────────────┤
│ market_id (PK)    │◄───│ market_id (FK)    │    │ market_id (FK)    │
│ condition_id      │    │ id (PK)           │    │ outcome           │
│ token_id_yes      │    │ polymarket_id     │    │ size              │
│ token_id_no       │    │ side (BUY/SELL)   │    │ avg_entry_price   │
│ slug              │    │ outcome (YES/NO)  │    │ realized_pnl      │
│ end_date          │    │ price, size       │    │ paper (flag)      │
│ last_opportunity  │    │ filled_size       │    └───────────────────┘
│ has_liquidity     │    │ order_type        │
│ active            │    │ status            │    ┌───────────────────┐
└───────────────────┘    │ paper (flag)      │    │    bot_state      │
                         └───────────────────┘    ├───────────────────┤
                                                  │ key (PK)          │
┌───────────────────┐    ┌───────────────────┐    │ value             │
│      alerts       │    │  runtime_config   │    │ (halted, running, │
├───────────────────┤    ├───────────────────┤    │  started_at, etc) │
│ id (PK)           │    │ key (PK)          │    └───────────────────┘
│ severity          │    │ value             │
│ code              │    │ description       │    ┌───────────────────┐
│ title, body       │    │ (strategy.*,      │    │    daily_pnl      │
│ context (JSON)    │    │  priority.*,      │    ├───────────────────┤
│ acknowledged      │    │  risk.*)          │    │ date (PK)         │
│ created_at        │    └───────────────────┘    │ realized_pnl      │
└───────────────────┘                             │ unrealized_pnl    │
                                                  │ trades_count      │
                                                  │ win_count         │
                                                  │ loss_count        │
                                                  │ paper (flag)      │
                                                  └───────────────────┘
```

### Table Descriptions

| Table | Purpose |
|-------|---------|
| `tracked_markets` | All markets known to the bot (synced from Gamma) |
| `orders` | Order history (pending, filled, cancelled) |
| `positions` | Current positions by market and outcome |
| `bot_state` | Key-value store for bot state (halted, running, timestamps) |
| `runtime_config` | Mutable configuration (can change without restart) |
| `alerts` | User-facing alerts (validation errors, risk events) |
| `daily_pnl` | Daily P&L aggregations |

---

## Configuration Management

### Two-Tier Configuration

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                      CONFIGURATION MANAGEMENT                                │
└─────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────┐
│ TIER 1: Static Configuration (Environment Variables)                         │
│ ─────────────────────────────────────────────────────────────────────────── │
│                                                                             │
│  Loaded via dotenv at startup, validated with Zod schema                    │
│                                                                             │
│  • POLY_ADDRESS, POLY_API_KEY, POLY_SECRET, POLY_PASSPHRASE                │
│  • TURNKEY_API_PUBLIC_KEY, TURNKEY_API_PRIVATE_KEY, etc.                   │
│  • MODE (paper/dry-run/canary/live)                                        │
│  • LOG_LEVEL, DATABASE_PATH                                                │
│                                                                             │
│  Cannot be changed without restart                                          │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ TIER 2: Runtime Configuration (Database)                                     │
│ ─────────────────────────────────────────────────────────────────────────── │
│                                                                             │
│  Stored in SQLite `runtime_config` table                                    │
│  Can be modified via TUI (/config) or CLI without restart                   │
│                                                                             │
│  strategy.*                                                                  │
│  ├── cushionMin         Minimum spread cushion (0.005)                      │
│  ├── maxPosition        Max position USD (1000)                             │
│  ├── depthUsageRatio    Order book depth usage (0.8)                        │
│  ├── maxSharesPerTrade  Max shares per trade (1000)                         │
│  ├── syncWithinDays     Sync markets ending within N days (365)             │
│  └── monitorLimit       Max markets to monitor (1000)                       │
│                                                                             │
│  priority.*                                                                  │
│  ├── newMarketMins      Minutes to consider "new" (120)                     │
│  └── endingSoonMins     Minutes to consider "ending soon" (600)             │
│                                                                             │
│  risk.*                                                                      │
│  ├── maxDailyLoss       Daily loss limit USD (200)                          │
│  ├── maxOrderRate       Max orders per minute (10)                          │
│  └── maxConsecutiveLosses  Consecutive loss limit (5)                       │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘

Config Access Pattern:
  getRuntimeConfig(key, defaultValue) → Returns DB value or fallback to default
  setRuntimeConfig(key, value)        → Updates DB + broadcasts to TUI
```

---

## Background Loops

### Concurrent Processes

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         BACKGROUND LOOPS                                     │
└─────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────┐
│                                                                             │
│  ┌─────────────────────┐  ┌─────────────────────┐  ┌─────────────────────┐ │
│  │  Strategy Loop      │  │  Priority Manager   │  │   Risk Monitor      │ │
│  │  (event-driven)     │  │  (every 60 sec)     │  │   (every 30 sec)    │ │
│  ├─────────────────────┤  ├─────────────────────┤  ├─────────────────────┤ │
│  │                     │  │                     │  │                     │ │
│  │ Trigger:            │  │ • Update liquidity  │  │ • Check daily P&L   │ │
│  │ • book:updated      │  │   status for all    │  │ • Circuit breakers  │ │
│  │   event             │  │   monitored markets │  │ • KRI calculations  │ │
│  │ • Fallback: 5s      │  │                     │  │   (every 5 min)     │ │
│  │                     │  │ • Recalculate       │  │                     │ │
│  │ Actions:            │  │   priorities        │  │ • Halt if limits    │ │
│  │ • Evaluate all      │  │                     │  │   exceeded          │ │
│  │   markets           │  │ • Swap out low      │  │                     │ │
│  │ • Generate signals  │  │   priority markets  │  │ • Record spread     │ │
│  │ • Execute orders    │  │   for high priority │  │   availability      │ │
│  │                     │  │                     │  │                     │ │
│  │                     │  │ • Subscribe/unsub   │  │                     │ │
│  │                     │  │   WebSocket tokens  │  │                     │ │
│  │                     │  │                     │  │                     │ │
│  └─────────────────────┘  └─────────────────────┘  └─────────────────────┘ │
│                                                                             │
│  ┌─────────────────────┐  ┌─────────────────────┐                          │
│  │   IPC Server        │  │  WebSocket Client   │                          │
│  │   (continuous)      │  │  (continuous)       │                          │
│  ├─────────────────────┤  ├─────────────────────┤                          │
│  │                     │  │                     │                          │
│  │ • Accept TUI        │  │ • Receive messages  │                          │
│  │   connections       │  │ • Parse & validate  │                          │
│  │                     │  │ • Emit events       │                          │
│  │ • Handle requests   │  │                     │                          │
│  │   (GET_STATE, etc)  │  │ • Heartbeat         │                          │
│  │                     │  │   mechanism         │                          │
│  │ • Broadcast state   │  │                     │                          │
│  │   updates           │  │ • Auto-reconnect    │                          │
│  │                     │  │   with backoff      │                          │
│  │ • Push alerts       │  │                     │                          │
│  │                     │  │                     │                          │
│  └─────────────────────┘  └─────────────────────┘                          │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Shutdown Sequence

### Graceful Shutdown

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         SHUTDOWN SEQUENCE                                    │
└─────────────────────────────────────────────────────────────────────────────┘

Triggers:
  • SIGINT (Ctrl+C)
  • SIGTERM (kill signal)
  • /quit command in TUI

        │
        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ STEP 1: Set Shutdown Flag                                                    │
│ ─────────────────────────────────────────────────────────────────────────── │
│  isShuttingDown = true                                                      │
│  (Prevents new strategy evaluations)                                        │
└─────────────────────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ STEP 2: Clear Timers                                                         │
│ ─────────────────────────────────────────────────────────────────────────── │
│  • clearInterval(strategyInterval)                                          │
│  • clearInterval(riskMonitorInterval)                                       │
│  • priorityManager.stop()                                                   │
└─────────────────────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ STEP 3: Cancel Open Orders (if live mode)                                    │
│ ─────────────────────────────────────────────────────────────────────────── │
│  executionEngine.cancelAllOrders()                                          │
│  → POST /orders/{orderId}/cancel for each open order                        │
└─────────────────────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ STEP 4: Disconnect WebSocket                                                 │
│ ─────────────────────────────────────────────────────────────────────────── │
│  wsClient.disconnect()                                                      │
│  → Close connection gracefully                                              │
└─────────────────────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ STEP 5: Update Bot State                                                     │
│ ─────────────────────────────────────────────────────────────────────────── │
│  • setBotState('running', 'false')                                          │
│  • setBotState('stopped_at', ISO timestamp)                                 │
│  → Persisted to database                                                    │
└─────────────────────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ STEP 6: Close Database                                                       │
│ ─────────────────────────────────────────────────────────────────────────── │
│  closeDatabase()                                                            │
│  → SQLite cleanup                                                           │
└─────────────────────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ STEP 7: Exit Process                                                         │
│ ─────────────────────────────────────────────────────────────────────────── │
│  process.exit(0)                                                            │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Performance Metrics

### Available Metrics

| Metric | Type | Description |
|--------|------|-------------|
| `ws.messages_received` | Counter | Total WebSocket messages |
| `ws.messages_invalid` | Counter | Failed validation count |
| `ws.market_updates` | Counter | Market metadata updates |
| `ws.book_message` | Counter | Book snapshot messages |
| `ws.price_change_message` | Counter | Price change messages |
| `ws.new_market_event` | Counter | New market events |
| `ws.market_resolved_event` | Counter | Market resolved events |
| `ws.message_parse` | Histogram | JSON+Zod parse latency |
| `ws.message_handle` | Histogram | Total message handling time |
| `book.apply_snapshot` | Histogram | Snapshot application latency |
| `book.apply_delta` | Histogram | Delta application latency |
| `book.snapshots_received` | Counter | Total snapshots received |
| `tracked_markets` | Gauge | Currently tracked markets |
| `strategy.evaluate` | Histogram | Strategy evaluation latency |
| `strategy.signals_generated` | Counter | Signals generated |
| `strategy.opportunities_found` | Counter | Opportunities found |

---

## Error Handling & Resilience

### Resilience Patterns

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                      ERROR HANDLING & RESILIENCE                             │
└─────────────────────────────────────────────────────────────────────────────┘

WebSocket Reconnection:
├─► On disconnect: schedule reconnect
├─► Exponential backoff: base 1s → max 30s
├─► Auto-resubscribe to previous token IDs
├─► Heartbeat mechanism for alive check
└─► Validation error alerts on schema mismatches

Order Execution Failures:
├─► Validation error → Log + skip order
├─► Network error → Retry with exponential backoff
├─► Insufficient balance → Insert alert
├─► Order rejected by API → Update status to 'rejected'
└─► Canary mode → Increment consecutive errors, may halt

Circuit Breaker Protection:
├─► Daily loss limit exceeded → Halt all trading
├─► Order rate limit exceeded → Slow down
├─► Consecutive loss limit exceeded → Halt
├─► Manual reset required to resume
└─► All changes logged to event table

Database Integrity:
├─► Foreign key constraints on markets/orders/positions
├─► Unique constraints on (market_id, outcome) for positions
├─► Atomic transactions for order + fills + position updates
└─► Append-only event log for audit trail
```

---

## Key Data Flow Sequences

### Sequence 1: New Market Discovery

```
WebSocket 'new_market' event
        │
        ├─► Parse message: { id, question, market, slug, assets_ids, outcomes }
        ├─► Check binary: YES/NO in outcomes array
        │
        ├─► At capacity?
        │       ├─ YES: Find lowest priority market
        │       │        Unsubscribe from old tokens
        │       │        Remove from tracking
        │       └─ NO: Continue
        │
        ├─► Add to tracked_markets table
        ├─► Subscribe to YES/NO tokens
        ├─► Fetch initial order book
        ├─► Register with strategy
        └─► Broadcast to TUI: "[MARKET] Added: <slug>"
```

### Sequence 2: Order Execution Path

```
book:updated event (snapshot or delta)
        │
        ├─► evaluateStrategy()
        │       ├─ Calculate combined spread
        │       ├─ Check if cushion > threshold
        │       └─ Generate Signal (if opportunity)
        │
        ├─► Signal → { marketId, orders: [buyYes, buyNo] }
        │
        ├─► recordMarketOpportunity(marketId)
        │       └─ Update last_opportunity_at (prevents replacement)
        │
        ├─► executionEngine.executeOrders([order1, order2])
        │       ├─ Validate each order
        │       ├─ Sign order (Turnkey or private key)
        │       ├─ POST to Polymarket CLOB API
        │       ├─ Store in orders table (status: pending)
        │       └─ Return { success, orderId, polymarketOrderId }
        │
        └─► Monitor fills via polling or WebSocket
                ├─ Update order status (open/partial/filled)
                ├─ Record fills in fills table
                ├─ Update position (avg_entry_price, size)
                └─ Calculate unrealized PnL
```

### Sequence 3: Priority Reshuffle (Every 60 seconds)

```
priorityManager.reshuffle()
        │
        ├─► Update liquidity for all monitored markets
        │       ├─ Check if YES book has bids+asks
        │       ├─ Check if NO book has bids+asks
        │       └─ Update tracked_markets.has_liquidity
        │
        ├─► Get current monitored markets (from strategy)
        ├─► Get high-priority markets from database
        │       └─ SQL query with priority score + liquidity tiebreaker
        │
        ├─► Identify changes
        │       ├─ Markets to promote (high-priority but not monitored)
        │       └─ Markets to demote (low-priority but monitored)
        │
        ├─► Execute changes
        │       ├─ For demoted: unsubscribeMarkets() + strategy.untrackMarket()
        │       ├─ For promoted: subscribeMarkets() + strategy.trackMarket()
        │       └─ Fetch initial order books for promoted
        │
        └─► Log results + emit('reshuffle', { promoted, demoted, elapsed })
```

---

## Appendix: File Index

| File | Purpose |
|------|---------|
| `src/index.ts` | Main bot entry, startup logic |
| `src/config.ts` | Configuration parsing & validation |
| `src/logger.ts` | Pino logging setup |
| `src/cli/index.ts` | Commander CLI, mode selection |
| `src/clients/clob-ws.ts` | WebSocket client, message routing |
| `src/clients/clob-rest.ts` | REST API client, order books |
| `src/clients/gamma.ts` | Gamma API, market metadata |
| `src/clients/order-builder.ts` | Order construction |
| `src/clients/auth.ts` | Signature generation |
| `src/clients/types.ts` | Type definitions, Zod schemas |
| `src/core/book.ts` | Order book management |
| `src/core/execution.ts` | Order execution engine |
| `src/core/position.ts` | Position & P&L tracking |
| `src/core/market-sync.ts` | Gamma API market sync |
| `src/core/priority-manager.ts` | Market rotation |
| `src/core/health.ts` | Health check endpoint |
| `src/core/preflight.ts` | Order validation |
| `src/strategy/dual-outcome.ts` | Arbitrage strategy |
| `src/risk/circuit-breakers.ts` | Trading halts |
| `src/risk/kri.ts` | Key Risk Indicators |
| `src/db/index.ts` | SQLite connection |
| `src/db/schema.sql` | Database schema |
| `src/db/queries.ts` | Query functions |
| `src/perf/metrics.ts` | Performance tracking |
| `src/tui/index.tsx` | TUI entry, Ink renderer |
| `src/tui/App.tsx` | Root component, layout |
| `src/tui/options.ts` | TUI options |
| `src/tui/components/` | UI components |
| `src/tui/commands/` | Slash command handlers |
| `src/tui/state/` | React context and hooks |
| `src/tui/ipc/` | Unix socket IPC |
