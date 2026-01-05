# CLAUDE.md

This file provides context to Claude Code about the STQuant Polymarket trading bot project.

## Project Overview

STQuant is a dual-outcome arbitrage trading bot for Polymarket prediction markets. It monitors binary markets (YES/NO outcomes) and exploits pricing inefficiencies when the sum of YES and NO prices deviates from 1.0.

## Tech Stack

- **Runtime**: Node.js >= 20, TypeScript 5.x
- **Package Manager**: pnpm
- **TUI Framework**: Ink (React for terminal) + ink-text-input
- **Signing**: Turnkey (AWS Nitro Enclaves for secure key management)
- **Database**: SQLite (better-sqlite3)
- **Logging**: Pino
- **Testing**: Vitest

## Architecture

```
src/
  clients/           # API clients (CLOB REST, WebSocket, Gamma, Turnkey)
  core/              # Order book management, execution engine, market sync
    market-sync.ts   # Gamma API market synchronization
  strategy/          # Trading strategies (dual-outcome arbitrage)
  cli/               # Command-line tools (health, status, perf)
  tui/               # Terminal UI (Ink/React components)
    components/      # UI components (StatusBar, Terminal, SyncScreen, etc.)
    commands/        # Slash command handlers (/help, /config, /status, etc.)
    state/           # React context and hooks (AppContext, useDaemon)
    ipc/             # Unix socket IPC (daemon <-> TUI communication)
    utils/           # Colors, formatting helpers
  db/                # SQLite schema and queries
  perf/              # Performance metrics and benchmarking
  config.ts          # Configuration management
  index.ts           # Main entry point
```

## Key Commands

```bash
# Development
pnpm dev             # Start with hot reload
pnpm test            # Run tests in watch mode
pnpm test:run        # Run tests once
pnpm typecheck       # Type check without building
pnpm build           # Build for production

# Bot Operations
pnpm start           # Start bot (uses MODE from .env)
pnpm stquant         # Start TUI (connects to daemon)
pnpm stquant:start   # Start bot + TUI unified

# Utilities
pnpm run health      # Check configuration and connectivity
pnpm run status      # Show current positions and P&L
pnpm setup:turnkey   # Configure Turnkey credentials
```

## Startup Flow

When running `pnpm stquant`, the bot follows this sequence:

1. **Sync Screen** - TUI renders immediately showing market sync progress
2. **Market Sync** - Fetches all binary markets from Gamma API (metadata only)
3. **Bot Startup** - After sync completes, trading bot initializes
4. **Main TUI** - Command interface with status bar

### Sync Screen

```
 ▄▀▀ ▀█▀ █▀█ █ █ ▄▀█ █▄ █ ▀█▀
  ▀▄  █  █ █ █ █ █▀█ █ ▀█  █
 ▀▀   ▀  ▀▀█ ▀▀▀ ▀ ▀ ▀  ▀  ▀

 ⠋ Syncing Markets

   Fetched 1,234 markets (offset 500)...

   Press ESC to skip sync
```

- **ESC** skips sync (uses cached/partial data)
- On error, press any key to exit
- Shows completion summary before transitioning to main TUI

## TUI Design

The TUI uses a Claude Code-style interface with slash commands.

### Status Bar (ASCII Art Logo)

```
 ▄▀▀ ▀█▀ █▀█ █ █ ▄▀█ █▄ █ ▀█▀ │ PAPER │ RUNNING │ Connected
  ▀▄  █  █ █ █ █ █▀█ █ ▀█  █  │ 00:32:08 │ 0 pos · 0 orders · 0 mkts
 ▀▀   ▀  ▀▀█ ▀▀▀ ▀ ▀ ▀  ▀  ▀  │ P&L: +$0.00
──────────────────────────────────────────────────────────────────────
```

### Slash Commands

| Command | Description |
|---------|-------------|
| `/help` | Show available commands |
| `/status` | Show bot status and positions |
| `/status cushion` | Show live cushion values for signal analysis |
| `/config` | Open full-screen configuration menu |
| `/config <key> <value>` | Set a config value directly |
| `/halt` | Emergency stop trading |
| `/resume` | Resume trading after halt |
| `/market` | Show tracked markets with priority info |
| `/market search <query>` | Search markets by keyword |
| `/market show <id>` | Show market details |
| `/market book <id>` | Show order book with arbitrage analysis |
| `/market top [n]` | Show top N markets by volume |
| `/market sync [days]` | Manually sync markets from Gamma API |
| `/debug` | Show all debug metrics (WS health, order book, strategy, latency) |
| `/debug ws` | Show WebSocket health + invalid message samples |
| `/debug book` | Show order book metrics only |
| `/debug latency` | Show latency histograms |
| `/alerts` | View unacknowledged alerts |
| `/alerts ack <id>` | Acknowledge a specific alert |
| `/alerts ack all` | Acknowledge all alerts |
| `/clear` | Clear terminal output |
| `/quit` | Exit TUI |

**Market Command Flags:**
- `--all` or `-a`: Include closed/resolved markets (default: open only)

### Color Theme (Light Background)

Optimized for white/light terminal backgrounds:

| Element | Hex |
|---------|-----|
| Primary (logo) | `#004400` (very dark green) |
| Text | `#000000` (black) |
| Muted | `#444444` (dark gray) |
| Dim | `#666666` (medium gray) |
| Warning | `#cc6600` (dark orange) |
| Error | `#cc0000` (dark red) |

### Terminal Prefixes

- `>` - Command echo (gray)
- `[SYSTEM]` - System messages (gray)
- `[INFO]` - Notifications (gray)
- `[MARKET]` - Market events (new market detected, resolved, etc.)
- `[ALERT]` - Alerts (warning/orange)
- `[ERROR]` - Errors (red)
- `[WS]` - WebSocket technical errors (validation failures)

## Configuration

Runtime config is stored in SQLite (`runtime_config` table) and can be changed via TUI without restart:

| Key | Description | Default |
|-----|-------------|---------|
| `strategy.cushionMin` | Min spread cushion | 0.005 |
| `strategy.maxPosition` | Max position USD | 1000 |
| `strategy.depthUsageRatio` | Order book depth usage | 0.8 |
| `strategy.maxSharesPerTrade` | Max shares per trade | 1000 |
| `strategy.syncWithinDays` | Sync markets ending within N days | 365 |
| `strategy.monitorLimit` | Max markets to monitor via WebSocket | 1000 |
| `priority.newMarketMins` | Minutes to consider market "new" | 120 |
| `priority.endingSoonMins` | Minutes to consider market "ending soon" | 600 |
| `risk.maxDailyLoss` | Daily loss limit USD | 200 |
| `risk.maxOrderRate` | Max orders per minute | 10 |
| `risk.maxConsecutiveLosses` | Consecutive loss limit | 5 |

## Trading Modes

| Mode | Description |
|------|-------------|
| `paper` | Simulated trading with real market data |
| `dry-run` | Validate orders without executing |
| `canary` | Real orders with strict safety limits |
| `live` | Full live trading |

## IPC Protocol

The daemon and TUI communicate via Unix socket (`/tmp/stquant-bot.sock`):

- **Requests**: GET_STATE, GET_CONFIG, UPDATE_CONFIG, HALT, RESUME, SUBSCRIBE
- **Responses**: STATE, CONFIG, OK, ERROR
- **Push notifications**: STATE_UPDATE, ALERT, TICK

## Testing

```bash
pnpm test:run              # Run all tests
pnpm test:run src/tui      # Run TUI tests only
pnpm test:bench            # Run benchmarks
```

## File Naming Conventions

- Components: PascalCase (`StatusBar.tsx`, `ConfigMenu.tsx`)
- Hooks: camelCase with `use` prefix (`useDaemon.ts`, `useTerminalSize.ts`)
- Utils: camelCase (`colors.ts`, `format.ts`)
- Commands: camelCase (`config.tsx`, `status.tsx`)

## API Clients

### Gamma API (`src/clients/gamma.ts`)
Market metadata and discovery. Returns transformed `GammaMarket` objects with:
- `tokens[]` array (parsed from `clobTokenIds`, `outcomes`, `outcomePrices` JSON strings)
- Default `closed=false` filter (only open markets)

### CLOB REST API (`src/clients/clob-rest.ts`)
Order book and trading operations:
- `GET /book?token_id=...` - Single token order book
- `POST /books` with `[{token_id: ...}]` - Batch order books
- Authentication: L1 (wallet) and L2 (API key) for trading operations

### CLOB WebSocket (`src/clients/clob-ws.ts`)
Real-time market data via WebSocket. Handles multiple message formats:

**Data messages** (with `event_type` field):
- `book` - Order book snapshots
- `price_change` - Price deltas/updates
- `last_trade_price` - Trade notifications
- `tick_size_change` - Tick size changes
- `best_bid_ask` - Best bid/ask updates (requires `custom_feature_enabled`)
- `new_market` - New market available (requires `custom_feature_enabled`)
- `market_resolved` - Market resolution (requires `custom_feature_enabled`)

**Control messages** (with `type` field):
- `connected` / `subscribed` - Connection acknowledgments
- `error` - Error messages

**Market metadata updates** (no `event_type`):
- Messages with `id`, `question`, `market`, `slug` fields
- Sent when new markets are created/updated

**Batch messages**:
- Arrays containing multiple updates in a single WebSocket message

#### new_market Event Schema
```json
{
  "event_type": "new_market",
  "id": "1031769",                    // Market ID (numeric string)
  "question": "Will X happen?",       // Market question
  "market": "0x311d0c...",            // Condition ID (hex string)
  "slug": "market-slug",              // URL slug
  "description": "Resolution rules",   // Market description
  "assets_ids": ["token1", "token2"], // [YES token, NO token]
  "outcomes": ["Yes", "No"],          // Outcome names
  "event_message": {...},             // Parent event info (optional)
  "timestamp": "1766790415550"        // Unix ms
}
```

#### market_resolved Event Schema
```json
{
  "event_type": "market_resolved",
  "id": "1031769",
  "question": "Will X happen?",
  "market": "0x311d0c...",            // Condition ID
  "slug": "market-slug",
  "description": "...",
  "assets_ids": ["token1", "token2"],
  "outcomes": ["Yes", "No"],
  "winning_asset_id": "token1",       // Winning token ID
  "winning_outcome": "Yes",           // Winning outcome name
  "event_message": {...},
  "timestamp": "1766790415550"
}

## Performance Metrics

The bot tracks performance metrics via `src/perf/metrics.ts`:

| Metric | Type | Description |
|--------|------|-------------|
| `ws.messages_received` | Counter | Total WebSocket messages |
| `ws.messages_invalid` | Counter | Failed validation count |
| `ws.market_updates` | Counter | Market metadata updates |
| `ws.book_message` | Counter | Book snapshot messages |
| `ws.price_change_message` | Counter | Price change messages |
| `ws.message_parse` | Histogram | JSON+Zod parse latency |
| `ws.message_handle` | Histogram | Total message handling time |
| `book.apply_snapshot` | Histogram | Snapshot application latency |
| `book.apply_delta` | Histogram | Delta application latency |
| `strategy.evaluate` | Histogram | Strategy evaluation latency |

Use `/debug` in TUI to view live metrics.

## Market Tracking

The bot tracks markets in `tracked_markets` SQLite table with a priority system:

### Priority Levels

| Priority | Reason | Description |
|----------|--------|-------------|
| 4 | `opportunity` | Market had arbitrage opportunity recently |
| 3 | `new+ending` | New market that's also ending soon |
| 2 | `ending` | Ending within `priority.endingSoonMins` |
| 1 | `new` | Added within `priority.newMarketMins` |
| 0 | `normal` | Default priority |

### Market Sync (`src/core/market-sync.ts`)

- **Startup sync**: Fetches all binary markets ending within `strategy.syncWithinDays`
- **Incremental updates**: WebSocket `new_market` events add markets in real-time
- **Capacity management**: When at `strategy.monitorLimit`, lowest priority market is replaced
- **Expired cleanup**: Markets past end date are marked inactive automatically

### Priority Manager (`src/core/priority-manager.ts`)

Handles periodic recalculation of market priorities and reshuffling of monitored markets.

**Every 60 seconds:**
1. Updates liquidity status for all monitored markets (based on order book data)
2. Recalculates priority scores via SQL query
3. Swaps out low-priority markets for higher-priority ones from the tracked pool

**Liquidity as tiebreaker:**
- Within the same priority tier, markets WITH liquidity are preferred
- A market has liquidity when BOTH YES and NO tokens have bids AND asks

**TUI Terminal Messages:**
- `[MARKET] New market detected: <slug>` - WebSocket new_market event received
- `[MARKET] Added: <slug>` - Market successfully added to monitoring
- `[MARKET] Resolved: <slug> → <outcome>` - Market resolution received
- `[MARKET] Skipped (not binary): <slug>` - Non-binary market ignored
- `[MARKET] At capacity, cannot add: <slug>` - No room and no lower priority to replace
