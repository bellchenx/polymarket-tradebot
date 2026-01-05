# Polymarket Tradebot

Dual-outcome arbitrage trading bot for Polymarket prediction markets.

## Quick Start

```bash
# 1. Clone and install
git clone <repo-url>
cd polymarket-tradebot
pnpm install

# 2. Set up Turnkey (secure key management)
pnpm setup:turnkey

# 3. Verify configuration
pnpm run health

# 4. Start in paper mode (simulated trading)
pnpm start
```

## Prerequisites

- **Node.js** >= 20.0.0
- **pnpm** (install: `npm install -g pnpm`)
- **Turnkey account** at https://app.turnkey.com

## Setup

### Option A: First-Time Setup (Interactive)

Run the setup script:

```bash
pnpm setup:turnkey
```

This will:
1. Prompt for your Turnkey Organization ID
2. Generate a secure API key pair
3. Wait for you to add the public key to Turnkey dashboard
4. Create a wallet with Ethereum address
5. Configure `.env` automatically

### Option B: Automated Deployment (CI/CD)

For deploying to new machines without interaction:

```bash
# Set bootstrap credentials from your secrets manager
export TURNKEY_ORGANIZATION_ID="your-org-id"
export TURNKEY_BOOTSTRAP_PUBLIC_KEY="your-bootstrap-public-key"
export TURNKEY_BOOTSTRAP_PRIVATE_KEY_FILE="/path/to/bootstrap.private"

# Run automated setup
pnpm setup:turnkey --silent
```

Each machine gets a unique API key automatically registered with Turnkey.

### Cleanup

To remove all local Turnkey keys and reset configuration:

```bash
pnpm setup:turnkey --clean
```

This will:
1. List all keys in `~/.config/turnkey/keys/`
2. Delete local key files (after confirmation)
3. Clear Turnkey variables from `.env`

**Note**: Keys registered in Turnkey dashboard must be removed manually at https://app.turnkey.com

## Configuration

All configuration is in `.env`. See `.env.example` for all options.

### Key Settings

| Variable | Description | Default |
|----------|-------------|---------|
| `MODE` | `paper`, `dry-run`, `canary`, or `live` | `paper` |
| `STRATEGY_MAX_POSITION` | Max position size in USD | `1000` |
| `RISK_MAX_DAILY_LOSS` | Daily loss limit in USD | `200` |
| `LOG_LEVEL` | `trace`, `debug`, `info`, `warn`, `error` | `info` |

### Trading Modes

| Mode | Description |
|------|-------------|
| `paper` | Simulated trading with real market data |
| `dry-run` | Validate orders without executing |
| `canary` | Real orders with strict safety limits |
| `live` | Full live trading |

## Commands

### Trading

```bash
pnpm start           # Start bot (uses MODE from .env)
pnpm start:paper     # Force paper trading mode
pnpm start:dry-run   # Force dry-run mode
```

### Terminal UI (TUI)

```bash
pnpm stquant         # Start interactive TUI (connects to daemon)
pnpm stquant:start   # Start bot + TUI in unified mode
```

The TUI provides a Claude Code-style terminal interface with:

```
 ▄▀▀ ▀█▀ █▀█ █ █ ▄▀█ █▄ █ ▀█▀ │ PAPER │ RUNNING │ Connected
  ▀▄  █  █ █ █ █ █▀█ █ ▀█  █  │ 00:32:08 │ 0 pos · 0 orders · 0 mkts
 ▀▀   ▀  ▀▀█ ▀▀▀ ▀ ▀ ▀  ▀  ▀  │ P&L: +$0.00
──────────────────────────────────────────────────────────────────────
```

#### TUI Slash Commands

| Command | Description |
|---------|-------------|
| `/help` | Show available commands |
| `/status` | Show bot status and positions |
| `/status cushion` | Show live cushion values for signal analysis |
| `/config` | Open full-screen configuration menu |
| `/config <key> <value>` | Set a config value directly |
| `/halt` | Emergency stop trading |
| `/resume` | Resume trading after halt |
| `/market` | Show tracked markets |
| `/debug` | Show WebSocket health and performance metrics |
| `/debug ws` | Show WebSocket health + invalid message samples |
| `/alerts` | View unacknowledged alerts |
| `/alerts ack all` | Acknowledge all alerts |
| `/clear` | Clear terminal output |
| `/quit` or `/q` | Exit TUI |

#### Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `Ctrl+C` | Exit TUI |
| `Ctrl+L` | Clear screen |
| `↑`/`↓` | Navigate command history |

### Operations

```bash
pnpm run health      # Check configuration and connectivity
pnpm run status      # Show current positions and P&L
pnpm run halt        # Emergency stop all trading
pnpm run resume      # Resume trading after halt
```

### Development

```bash
pnpm dev             # Start with hot reload
pnpm test            # Run tests
pnpm test:run        # Run tests once
pnpm typecheck       # Type check without building
pnpm build           # Build for production
```

## Architecture

```
src/
  clients/           # API clients (CLOB, WebSocket, Turnkey)
  core/              # Order book, execution engine
  strategy/          # Trading strategies
  cli/               # Command-line tools
  config.ts          # Configuration management
  index.ts           # Main entry point
```

## Security

- **Turnkey Integration**: Private keys are stored in AWS Nitro Enclaves, never on disk
- **File-based Key References**: `.env` contains file paths, not raw keys
- **Machine-specific Keys**: Each deployment gets a unique API key
- **Automatic Key Rotation**: Bootstrap key can be rotated without affecting deployed machines

### Key Storage

Keys are stored in `~/.config/turnkey/keys/` with `0600` permissions:
- `*.private` - Private keys (read-only by owner)
- `*.public` - Public keys

## Funding Your Wallet

After setup, fund your wallet with USDC on Polygon:

1. Get your wallet address: `pnpm run health`
2. Send USDC (Polygon) to the displayed address
3. The bot will use this for trading

## Troubleshooting

### "Turnkey not configured"

Run `pnpm setup:turnkey` to configure Turnkey credentials.

### "Private key file not found"

Ensure `TURNKEY_API_PRIVATE_KEY_FILE` points to an existing file in `~/.config/turnkey/keys/`.

### API Connection Failed

1. Verify your public key is added to Turnkey dashboard
2. Check your Organization ID is correct
3. Run `pnpm run health` to diagnose

## License

ISC
