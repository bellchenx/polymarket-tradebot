# CLI/TUI System - Product Requirements Document

## Overview

Build an interactive command-line UI system for the Polymarket trading bot, similar to Claude Code or Python CLI. The system allows real-time bot control, state inspection, configuration changes, and visual monitoring through text-driven dashboards.

## Goals

1. **Interactive Control**: Enter a REPL-like environment to control the bot
2. **Real-time Monitoring**: Text-based graphs and dashboards for portfolio/market monitoring
3. **Runtime Configuration**: Change settings without restarting the bot
4. **Flexible Architecture**: Run TUI with bot (unified) or attach to a background daemon

---

## Research Findings

### Technology Stack Selection

Based on [How Claude Code is Built](https://newsletter.pragmaticengineer.com/p/how-claude-code-is-built), Claude Code uses:
- **Ink** - React for interactive command-line apps
- **Commander** - CLI argument parsing
- TypeScript with Zod validation

### Libraries Evaluated

| Library | Description | Decision |
|---------|-------------|----------|
| [Ink](https://github.com/vadimdemedes/ink) | React-based terminal UI, modern TypeScript | **Selected** |
| [blessed-contrib](https://github.com/yaronn/blessed-contrib) | Traditional widgets with built-in charts | Considered |
| [Vorpal](https://github.com/dthree/vorpal) | REPL-focused shell framework | Rejected (less active) |
| [asciichart](https://github.com/kroitor/asciichart) | Lightweight ASCII line charts | **Selected** for graphs |
| [Commander](https://github.com/tj/commander.js) | CLI argument parsing | **Selected** |

**Rationale**: Ink matches Claude Code's stack, offers excellent TypeScript support, and the React component model enables reusable, testable UI components.

---

## User Requirements

### Architecture Modes

1. **Unified Mode** (default): Bot and TUI run in the same process
2. **Background Mode** (`--background`): Bot runs as daemon without TUI
3. **Client Mode** (`attach`): TUI connects to running daemon via IPC

### Views Required

1. **Portfolio Dashboard**: Positions, P&L, exposure, unrealized gains (real-time)
2. **Market Depth/Orderbook**: Live orderbook visualization, spread, depth charts
3. **Performance Metrics**: Fill rates, slippage, Sharpe ratio, KRI graphs over time
4. **Configuration**: Runtime settings editor

### Runtime Configuration

Settings must be:
- Changeable at runtime without restart
- **Persisted to database** (not environment variables)
- Include: markets, strategy params, risk limits

---

## Technical Architecture

### System Diagram

```
┌─────────────────────────────────────────────────────────────────┐
│                      polymarket-bot CLI                         │
└─────────────────────────────────────────────────────────────────┘
                              │
        ┌─────────────────────┼─────────────────────┐
        │                     │                     │
        ▼                     ▼                     ▼
   ┌─────────┐          ┌─────────────┐       ┌─────────┐
   │ start   │          │ start       │       │ attach  │
   │ (default)│         │ --background│       │         │
   └─────────┘          └─────────────┘       └─────────┘
        │                     │                     │
        ▼                     ▼                     ▼
   UNIFIED MODE         DAEMON MODE          CLIENT MODE
   Bot + TUI            Bot only             TUI only
   Same process         IPC server           IPC client
                              └──────────────────┘
                              Unix socket: /tmp/polymarket-tradebot.sock
```

### File Structure

```
src/
  tui/
    index.ts                    # TUI entry point
    App.tsx                     # Root Ink component

    views/
      Dashboard.tsx             # Portfolio (positions, P&L, alerts)
      OrderBook.tsx             # Market depth visualization
      Metrics.tsx               # Performance graphs (KRI, latency)
      Config.tsx                # Runtime configuration editor

    components/
      Layout.tsx                # Header + content + footer
      Header.tsx                # Status bar (mode, uptime, connection)
      Footer.tsx                # Keybindings help
      TabBar.tsx                # View navigation (1-4)
      PositionTable.tsx         # Positions with P&L
      OrderTable.tsx            # Open orders
      PnLSummary.tsx            # Daily P&L stats
      DepthChart.tsx            # ASCII orderbook depth
      SpreadIndicator.tsx       # Bid/ask spread
      HistogramChart.tsx        # Latency histograms
      KRIGraph.tsx              # Sparkline for KRI trends
      GaugeBar.tsx              # Progress bars
      CircuitBreakerStatus.tsx  # Risk indicators
      AlertBanner.tsx           # Unacknowledged alerts
      MarketSelector.tsx        # Market picker
      ConfigForm.tsx            # Settings editor
      MarketList.tsx            # Add/remove markets
      RiskLimitsForm.tsx        # Risk limit editor

    state/
      AppContext.tsx            # React context provider
      useBot.ts                 # Bot state hook
      useMetrics.ts             # Metrics hook
      useConfig.ts              # Config hook
      useDaemon.ts              # IPC client hook

    ipc/
      protocol.ts               # Message types
      server.ts                 # Unix socket server
      client.ts                 # Unix socket client

    utils/
      colors.ts                 # Theme colors
      format.ts                 # Number/date formatting
      charts.ts                 # asciichart wrappers

  cli/
    index.ts                    # Commander entry point
    commands/
      start.ts                  # Start bot (--background, --paper)
      attach.ts                 # Attach to daemon
      config.ts                 # Config get/set
      markets.ts                # Market management
      risk.ts                   # Risk commands
```

### Database Schema Additions

```sql
-- Runtime configuration (replaces env vars for runtime settings)
CREATE TABLE IF NOT EXISTS runtime_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  description TEXT,
  updated_at INTEGER DEFAULT (unixepoch())
);

-- Config keys:
-- strategy.cushionMin, strategy.maxPosition, strategy.depthUsageRatio
-- risk.maxDailyLoss, risk.maxOrderRate, risk.maxConsecutiveLosses
-- tui.refreshInterval

-- Tracked markets (managed at runtime)
CREATE TABLE IF NOT EXISTS tracked_markets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  market_id TEXT NOT NULL UNIQUE,
  condition_id TEXT NOT NULL,
  token_id_yes TEXT NOT NULL,
  token_id_no TEXT NOT NULL,
  slug TEXT,
  added_at INTEGER DEFAULT (unixepoch()),
  active INTEGER DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_tracked_markets_active ON tracked_markets(active);
```

### IPC Protocol

```typescript
// Request types (client -> daemon)
type IPCRequest =
  | { type: 'PING' }
  | { type: 'GET_STATE' }
  | { type: 'GET_METRICS' }
  | { type: 'GET_CONFIG' }
  | { type: 'HALT'; reason?: string }
  | { type: 'RESUME' }
  | { type: 'UPDATE_CONFIG'; key: string; value: string }
  | { type: 'ADD_MARKET'; tag: string }
  | { type: 'REMOVE_MARKET'; marketId: string }
  | { type: 'CLOSE_POSITION'; marketId: string; outcome: 'YES' | 'NO' }
  | { type: 'SUBSCRIBE'; channel: 'state' | 'metrics' | 'alerts' }
  | { type: 'UNSUBSCRIBE'; channel: string }

// Response types (daemon -> client)
type IPCResponse =
  | { type: 'PONG' }
  | { type: 'STATE'; state: Partial<AppState> }
  | { type: 'METRICS'; metrics: MetricsSnapshot }
  | { type: 'CONFIG'; config: RuntimeConfig }
  | { type: 'OK' }
  | { type: 'ERROR'; message: string }

// Push notifications (daemon -> client, unsolicited)
type IPCNotification =
  | { type: 'STATE_UPDATE'; state: Partial<AppState> }
  | { type: 'ALERT'; alert: Alert }
  | { type: 'ORDER_UPDATE'; order: Order }
  | { type: 'POSITION_UPDATE'; position: PositionState }
  | { type: 'CIRCUIT_BREAKER'; breaker: CircuitBreaker }
```

---

## CLI Commands

```bash
# Main commands
polymarket-bot start              # Unified mode (bot + TUI)
polymarket-bot start --background # Daemon mode (bot only)
polymarket-bot start --paper      # Paper trading mode
polymarket-bot attach             # Connect TUI to running daemon

# Quick commands (no TUI, immediate output)
polymarket-bot status [--json]    # Show bot status
polymarket-bot halt [--reason "..."] # Halt trading
polymarket-bot resume             # Resume after halt
polymarket-bot health [--json]    # Health check

# Configuration management
polymarket-bot config get [key]   # Get config value(s)
polymarket-bot config set <key> <value>  # Set config value

# Market management
polymarket-bot markets list       # List tracked markets
polymarket-bot markets add <tag>  # Add markets by tag
polymarket-bot markets remove <id> # Remove a market

# Risk management
polymarket-bot risk status        # Show circuit breaker status
polymarket-bot risk reset <breaker> [--force]  # Reset breaker

# Position management
polymarket-bot positions list     # List open positions
polymarket-bot positions close <market-id> [outcome]  # Close position

# Performance
polymarket-bot perf [--live]      # Show performance metrics
```

---

## Dependencies

```json
{
  "dependencies": {
    "ink": "^5.0.1",
    "ink-select-input": "^5.0.0",
    "ink-text-input": "^5.0.1",
    "ink-spinner": "^5.0.0",
    "react": "^18.2.0",
    "commander": "^12.1.0",
    "asciichart": "^1.5.25"
  },
  "devDependencies": {
    "@types/react": "^18.2.0"
  }
}
```

---

## Keyboard Shortcuts (TUI)

### Global Shortcuts

| Key | Action |
|-----|--------|
| `Ctrl+C` | Exit TUI |
| `Ctrl+L` | Clear terminal output |
| `↑`/`↓` | Navigate command history |

### Config Menu Shortcuts

| Key | Action |
|-----|--------|
| `↑`/`↓` | Navigate between config items |
| `Enter` | Start editing selected item |
| `Esc` | Cancel edit / Close menu |

---

## Slash Commands

The TUI uses a Claude Code-style slash command interface:

| Command | Description |
|---------|-------------|
| `/help` | Show available commands |
| `/status` | Show bot status and positions |
| `/config` | Open full-screen configuration menu |
| `/config <key> <value>` | Set a config value directly |
| `/halt` | Emergency stop trading |
| `/resume` | Resume trading after halt |
| `/market` | Show tracked markets |
| `/clear` | Clear terminal output |
| `/quit` or `/q` | Exit TUI |

---

## Implementation Plan

### Phase 0: Documentation
- [x] Write PRD to `/docs/cli-tui-prd.md`

### Phase 1: Infrastructure (IPC + DB)
1. Add `runtime_config` and `tracked_markets` tables to schema
2. Add DB queries for runtime config CRUD
3. Implement IPC protocol types (`src/tui/ipc/protocol.ts`)
4. Implement Unix socket server (`src/tui/ipc/server.ts`)
5. Implement Unix socket client (`src/tui/ipc/client.ts`)
6. Modify `src/index.ts` to start IPC server when bot runs

### Phase 2: CLI Framework
1. Install dependencies (ink, commander, react, asciichart)
2. Create Commander CLI entry (`src/cli/index.ts`)
3. Implement `start` command with `--background` flag
4. Implement `attach` command
5. Port existing CLI commands (halt, resume, status, health)

### Phase 3: Core TUI Components
1. Create Ink app entry (`src/tui/App.tsx`)
2. Implement Layout, Header, Footer, TabBar
3. Create AppContext and state reducer
4. Implement keyboard navigation (Tab, 1-4 for views, q to quit)
5. Create useBot, useMetrics, useConfig hooks

### Phase 4: Dashboard View
1. PositionTable - positions with unrealized P&L
2. OrderTable - open orders list
3. PnLSummary - daily realized/unrealized stats
4. CircuitBreakerStatus - risk limit indicators
5. AlertBanner - unacknowledged alerts

### Phase 5: Orderbook View
1. MarketSelector - dropdown to pick market
2. DepthChart - ASCII visualization of depth
3. SpreadIndicator - bid/ask spread display
4. Real-time updates from OrderBookManager events

### Phase 6: Metrics View
1. HistogramChart - latency distributions (p50/p95/p99)
2. KRIGraph - sparklines using asciichart
3. GaugeBar - progress bars for limits
4. Integration with MetricsRegistry

### Phase 7: Config View
1. ConfigForm - container with save/cancel
2. MarketList - add/remove tracked markets
3. RiskLimitsForm - edit risk parameters
4. Strategy params (cushion, max position, depth usage)

### Phase 8: Integration & Polish
1. Test unified mode (bot + TUI)
2. Test daemon + attach mode
3. Error handling and reconnection logic
4. Graceful shutdown handling

---

## Critical Files to Modify

| File | Changes |
|------|---------|
| `src/index.ts` | Add IPC server startup, daemon mode support |
| `src/db/schema.sql` | Add runtime_config, tracked_markets tables |
| `src/db/queries.ts` | Add queries for runtime config and tracked markets |
| `src/config.ts` | Integrate runtime config loading from DB |
| `src/core/book.ts` | Ensure EventEmitter events are accessible for TUI |
| `src/perf/metrics.ts` | Add IPC-friendly export method |
| `package.json` | Add dependencies, update scripts |

---

## Success Criteria

1. **Unified mode works**: `pnpm bot:start` launches bot with interactive TUI
2. **Daemon mode works**: `pnpm bot:daemon` runs bot in background
3. **Attach works**: `pnpm bot:attach` connects TUI to running daemon
4. **All views functional**: Dashboard, Orderbook, Metrics, Config all render correctly
5. **Runtime config persists**: Settings changed in TUI survive restarts
6. **Real-time updates**: Positions, P&L, orderbooks update without refresh
7. **No regressions**: Existing CLI commands (halt, resume, status) work unchanged

---

## Visual Design

### Status Bar (ASCII Art Logo)

The TUI features a 3-line ASCII art logo with status display:

```
 ▄▀▀ ▀█▀ █▀█ █ █ ▄▀█ █▄ █ ▀█▀ │ PAPER │ RUNNING │ Connected
  ▀▄  █  █ █ █ █ █▀█ █ ▀█  █  │ 00:32:08 │ 0 pos · 0 orders · 0 mkts
 ▀▀   ▀  ▀▀█ ▀▀▀ ▀ ▀ ▀  ▀  ▀  │ P&L: +$0.00
──────────────────────────────────────────────────────────────────────
```

- **Line 1**: Mode (PAPER/DRY-RUN/LIVE) | State (RUNNING/STOPPED/HALTED) | Connection
- **Line 2**: Time | Position count | Order count | Market count
- **Line 3**: Daily P&L

### Color Theme (Light Background)

Optimized for light/white terminal backgrounds:

| Element | Color | Hex |
|---------|-------|-----|
| Primary (logo, accents) | Very dark green | `#004400` |
| Text | Black | `#000000` |
| Muted text | Dark gray | `#444444` |
| Dim text (hints) | Medium gray | `#666666` |
| Success/Profit | Very dark green | `#004400` |
| Warning/Paper mode | Dark orange | `#cc6600` |
| Error/Loss/Halted | Dark red | `#cc0000` |
| Separator lines | Medium gray | `#888888` |

### Terminal Output Prefixes

| Type | Prefix | Color |
|------|--------|-------|
| Command | `>` | Gray |
| System | `[SYSTEM]` | Gray |
| Info/Notification | `[INFO]` | Gray |
| Error | `[ERROR]` | Red |

### Full-Screen Config Menu

```
─────────────────────────────────────────────────────────────────────────────
 STQuant Configuration
─────────────────────────────────────────────────────────────────────────────

 STRATEGY
   cushionMin           0.005              (0 - 0.1)
 > maxPosition          1000               (> 0)          ← selected
   depthUsageRatio      0.8                (0.1 - 1.0)
   maxSharesPerTrade    1000               (> 0)

 RISK
   maxDailyLoss         200                (> 0)
   maxOrderRate         10                 (> 0)
   maxConsecutiveLosses 5                  (> 0)

 TUI
   refreshInterval      1000               (ms)

─────────────────────────────────────────────────────────────────────────────
 ↑/↓: Navigate  Enter: Edit  Esc: Exit
─────────────────────────────────────────────────────────────────────────────
```

Edit mode (inline):
```
 > maxPosition          [1500]             (> 0)
```
