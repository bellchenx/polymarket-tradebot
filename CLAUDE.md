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
  core/              # Order book management, execution engine
  strategy/          # Trading strategies (dual-outcome arbitrage)
  cli/               # Command-line tools (health, status, perf)
  tui/               # Terminal UI (Ink/React components)
    components/      # UI components (StatusBar, Terminal, ConfigMenu, etc.)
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
| `/config` | Open full-screen configuration menu |
| `/config <key> <value>` | Set a config value directly |
| `/halt` | Emergency stop trading |
| `/resume` | Resume trading after halt |
| `/market` | Show market overview (top 5 by volume) |
| `/market search <query>` | Search markets by keyword |
| `/market show <id>` | Show market details |
| `/market book <id>` | Show order book with arbitrage analysis |
| `/market top [n]` | Show top N markets by volume |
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
- `[ERROR]` - Errors (red)

## Configuration

Runtime config is stored in SQLite (`runtime_config` table) and can be changed via TUI without restart:

| Key | Description | Default |
|-----|-------------|---------|
| `strategy.cushionMin` | Min spread cushion | 0.005 |
| `strategy.maxPosition` | Max position USD | 1000 |
| `strategy.depthUsageRatio` | Order book depth usage | 0.8 |
| `strategy.maxSharesPerTrade` | Max shares per trade | 1000 |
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
