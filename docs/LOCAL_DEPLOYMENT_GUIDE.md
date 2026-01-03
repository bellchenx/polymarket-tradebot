# Local Deployment Testing Guide

This guide walks you through setting up and testing the Polymarket Trade Bot locally.

## Prerequisites

- **Node.js**: v20.0.0 or higher
- **pnpm**: v10.12.1 or higher
- **Polygon Wallet**: With some MATIC for gas (only for live mode)
- **Polymarket Account**: With USDC balance for trading

## Step 1: Clone and Install

```bash
cd ~/polymarket-tradebot

# Install dependencies
pnpm install

# Verify installation - should show 561 tests passing
pnpm test:run
```

## Step 2: Configure Environment

### Option A: Turnkey (Recommended - Secure Remote Signing)

Turnkey stores your private key in AWS Nitro Enclaves, so it never touches your local machine. This is the most secure option for production use.

**Setup Turnkey:**

1. Create a Turnkey account at https://app.turnkey.com
2. Create an organization and a wallet
3. Generate API credentials (public/private key pair)
4. Note your organization ID and wallet address

```bash
# Copy the example environment file
cp .env.example .env

# Edit .env with your Turnkey credentials
```

Required environment variables:
```bash
# Turnkey Configuration
TURNKEY_API_PUBLIC_KEY=02...your-public-key
TURNKEY_API_PRIVATE_KEY=...your-private-key
TURNKEY_ORGANIZATION_ID=org-xxx-xxx
TURNKEY_WALLET_ADDRESS=0xYourWalletAddress

# Start in paper mode for testing
MODE=paper
```

The bot will automatically derive L2 API credentials from Turnkey on first run. These are cached locally for subsequent runs.

### Option B: With Existing L2 Credentials

If you already have Polymarket API credentials (from using the official client):

```bash
# Copy the example environment file
cp .env.example .env

# Edit .env with your credentials
```

Required environment variables:
```bash
# Your Polygon wallet address
POLY_ADDRESS=0xYourWalletAddress

# L2 API credentials (from Polymarket)
POLY_API_KEY=your-api-key
POLY_SECRET=your-secret
POLY_PASSPHRASE=your-passphrase

# Start in paper mode for testing
MODE=paper
```

### Option C: Local Private Key (Testing Only)

**WARNING**: This stores your private key on disk. Only use for testing with small amounts!

If you need to create/derive credentials from your wallet private key:

```bash
# Copy the example environment file
cp .env.example .env

# Add your private key (for testing only!)
POLY_PRIVATE_KEY=0xYourPrivateKey

# Start in paper mode for testing
MODE=paper
```

The bot will automatically derive L2 API credentials from the private key on first run.

**IMPORTANT**: Never commit your private key or .env file to version control.

## Step 3: Configuration Options

Edit `.env` to customize your settings:

```bash
# ============ Trading Mode ============
# paper - Simulates trades using real order book (no real money)
# dry-run - Validates orders but doesn't execute
# live - Real trading (use with caution!)
MODE=paper

# ============ Strategy Settings ============
# Minimum cushion (profit margin) to trade
# 0.005 = 0.5% cushion after fees
STRATEGY_CUSHION_MIN=0.005

# Maximum notional per market ($)
STRATEGY_MAX_POSITION=1000

# Market categories to trade
STRATEGY_MARKETS=crypto,politics

# What percentage of available depth to use
STRATEGY_DEPTH_USAGE_RATIO=0.8

# Max shares per trade
STRATEGY_MAX_SHARES_PER_TRADE=1000

# Max markets to track (for performance)
STRATEGY_MAX_MARKETS=50

# ============ Risk Limits ============
# Stop trading after losing this much in a day
RISK_MAX_DAILY_LOSS=200

# Stop after this many consecutive losses
RISK_MAX_CONSECUTIVE_LOSSES=5

# ============ Logging ============
LOG_LEVEL=info
LOG_FILE=./logs/tradebot.log
```

## Step 4: Run Tests

Before starting the bot, verify everything works:

```bash
# Run all tests
pnpm test:run

# Expected output: 266 tests passing

# Type check
pnpm run typecheck
```

## Step 5: Start the Bot

### Paper Mode (Recommended for Testing)

Paper mode simulates trades using the real order book but doesn't place actual orders:

```bash
# Start in paper mode
pnpm start --paper
```

Expected output:
```
[INFO] Polymarket Trade Bot starting { mode: 'paper', strategy: 'dual-outcome' }
[INFO] Connected to CLOB WebSocket
[INFO] Fetching markets from Gamma API
[INFO] Markets fetched { count: 50 }
[INFO] Subscribed to markets { count: 25 }
[INFO] Bot started successfully { mode: 'paper', trackedMarkets: 25 }
[INFO] Bot is running. Press Ctrl+C to stop.
```

### Dry-Run Mode

Validates orders but doesn't execute them:

```bash
pnpm start --dry-run
```

### Live Mode

**WARNING**: Live mode uses real USDC. Start with small position limits.

```bash
# Edit .env first
# STRATEGY_MAX_POSITION=100  # Start small!
# MODE=live

pnpm start
```

## Step 6: Monitor the Bot

### Check Status

In a new terminal:

```bash
pnpm run status
```

Expected output:
```
=== Polymarket Trade Bot Status ===

Mode: paper
Running: true
Started: 2024-01-15T10:30:00.000Z

=== Positions ===
Total: 0
Total Notional: $0.00
Unrealized PnL: $0.00
Realized PnL: $0.00

=== Circuit Breakers ===
✅ daily_loss
   State: active
   Current: 0.00 / 200

✅ consecutive_losses
   State: active
   Current: 0 / 5
```

### View Logs

```bash
# Follow log file
tail -f logs/tradebot.log

# Or pipe through pino-pretty for formatted output
tail -f logs/tradebot.log | pnpm pino-pretty
```

### Health Check

Run a comprehensive health check:

```bash
pnpm run health
```

Expected output:
```
Polymarket Trade Bot Health Check
══════════════════════════════════════════════════
✅ Overall Status: HEALTHY
Uptime: 5m 23s
══════════════════════════════════════════════════

✅ Database
   Database is accessible
   walMode: true

✅ Websocket
   WebSocket connected
   marketChannel: "connected"
   userChannel: "disconnected"
   subscribedAssets: 50

✅ Trading
   Bot is running
   running: true
   halted: false

✅ Memory
   Memory usage normal
   heapUsedMB: 45.23
   heapTotalMB: 68.5
   heapUsagePercent: 66.03
```

For JSON output (useful for monitoring systems):
```bash
pnpm run health --json
```

### What to Look For

Healthy signals:
```
[INFO] Signal generated { marketId: '...', orders: 2, metadata: { cushion: 0.008 } }
[INFO] Order executed { orderId: '...' }
```

Warning signals:
```
[WARN] KRI thresholds breached { breaches: [...] }
[WARN] Size too small { marketId: '...', size: 0.5, minOrderSize: 1 }
```

Error signals:
```
[ERROR] CIRCUIT BREAKER TRIPPED { type: 'daily_loss', reason: '...' }
[ERROR] Strategy evaluation error { error: {...} }
```

## Step 7: Emergency Controls

### Halt Trading

If you need to stop immediately:

```bash
pnpm run halt
```

This will:
- Cancel all open orders
- Disable the strategy
- Prevent new trades

### Resume Trading

After resolving issues:

```bash
pnpm run resume
```

### Force Quit

If the halt command doesn't work:

```bash
# Find the process
ps aux | grep "tsx src/index"

# Kill it
kill -9 <PID>
```

## Step 8: Database Inspection

The SQLite database stores all trade data:

```bash
# Open database
sqlite3 data/tradebot.db

# View tables
.tables

# Check positions
SELECT * FROM positions WHERE size > 0;

# Check recent orders
SELECT * FROM orders ORDER BY created_at DESC LIMIT 10;

# Check daily PnL
SELECT * FROM daily_pnl ORDER BY date DESC LIMIT 7;

# Check alerts
SELECT * FROM alerts ORDER BY created_at DESC LIMIT 20;

# Check KRI snapshots
SELECT * FROM kri_snapshots ORDER BY timestamp DESC LIMIT 10;

# Exit
.exit
```

## Testing Checklist

Before going live, verify:

- [ ] All 561 tests pass (`pnpm test:run`)
- [ ] Paper mode runs for at least 1 hour without errors
- [ ] Status command works (`pnpm run status`)
- [ ] Halt/resume commands work
- [ ] Logs are being written to `logs/`
- [ ] Database is being populated
- [ ] Signals are being generated (check logs)
- [ ] Circuit breakers are tracking daily loss

## Common Issues

### "Configuration errors"

Check that all required env vars are set:
```bash
grep -E "^POLY_" .env
```

### "Bot was previously halted"

Run `pnpm run resume` to clear the halt state.

### "Failed to connect to CLOB WebSocket"

- Check internet connection
- Verify API credentials are correct
- Try again in a few minutes (rate limiting)

### "No binary markets found"

- Check STRATEGY_MARKETS tags match available markets
- Try changing to broader tags: `STRATEGY_MARKETS=crypto`

### Orders not executing (paper mode)

This is expected behavior. Paper mode simulates fills based on the order book depth. If depth is insufficient, orders won't fill.

## Directory Structure

```
polymarket-tradebot/
├── data/
│   └── tradebot.db      # SQLite database
├── logs/
│   └── tradebot.log     # Application logs
├── src/                 # Source code
├── tests/               # Test files
├── docs/                # Documentation
└── .env                 # Your configuration (do not commit!)
```

## Docker Deployment

For production deployment, use Docker for containerized operation.

### Build the Image

```bash
docker build -t polymarket-tradebot .
```

### Run with Docker

```bash
# Paper mode (safe)
docker run -d \
  --name tradebot-paper \
  -v ./data:/app/data \
  -v ./logs:/app/logs \
  --env-file .env \
  -e MODE=paper \
  polymarket-tradebot

# Check logs
docker logs -f tradebot-paper

# Check health
docker exec tradebot-paper node dist/cli/health.js

# Stop
docker stop tradebot-paper
```

### Run with Docker Compose (Recommended)

Docker Compose provides easier management:

```bash
# Start paper mode (default)
docker compose up -d

# View logs
docker compose logs -f

# Check health
docker compose exec tradebot node dist/cli/health.js --json

# Stop
docker compose down
```

To run in live mode (use with caution!):
```bash
docker compose --profile live up -d tradebot-live
```

### Docker Health Checks

The container includes automatic health checks every 30 seconds. View health status:

```bash
docker inspect --format='{{.State.Health.Status}}' polymarket-tradebot-paper
```

## Next Steps After Testing

1. **Run paper mode for 48+ hours** - Verify fill rate and strategy performance
2. **Monitor KRI metrics** - Check for threshold breaches
3. **Start with small limits** - $100-500 max position for live trading
4. **Deploy to VPS** - Use Docker for 24/7 operation
