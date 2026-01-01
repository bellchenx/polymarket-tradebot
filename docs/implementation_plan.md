# Polymarket Trade Bot – Implementation Plan

A focused 4-phase plan to ship a working arbitrage bot in 4-6 weeks.

**Status**: Phase 1-2 complete, Phase 3 in progress. KRI calculations and circuit breakers implemented.

---

## Project Structure (Current)

```
polymarket-tradebot/
├── src/
│   ├── index.ts                 # Entry point
│   ├── config.ts                # Zod-validated config ✅
│   ├── logger.ts                # Pino structured logging ✅
│   │
│   ├── clients/                 # Polymarket API clients
│   │   ├── index.ts             # Client exports
│   │   ├── clob-rest.ts         # REST API with rate limiting ✅
│   │   ├── clob-ws.ts           # WebSocket (market + user) ✅
│   │   ├── gamma.ts             # Market discovery ✅
│   │   ├── auth.ts              # L2 header generation (URL-safe base64) ✅
│   │   ├── order-builder.ts     # EIP-712 order signing ✅
│   │   ├── key-derivation.ts    # L1 → L2 credential derivation ✅
│   │   └── types.ts             # API types (comprehensive) ✅
│   │
│   ├── core/                    # Trading engine
│   │   ├── index.ts             # Core exports
│   │   ├── book.ts              # Order book state management ✅
│   │   ├── position.ts          # Position tracking ✅
│   │   ├── execution.ts         # Order validation + placement ✅
│   │   └── heartbeat.ts         # Heartbeat scheduler ✅
│   │
│   ├── strategy/                # Trading strategies
│   │   ├── index.ts             # Strategy exports
│   │   ├── types.ts             # Strategy interface ✅
│   │   └── dual-outcome.ts      # Arbitrage strategy ✅
│   │
│   ├── risk/                    # Risk management ✅ NEW
│   │   ├── index.ts             # Risk module exports ✅
│   │   ├── types.ts             # KRI and circuit breaker types ✅
│   │   ├── kri.ts               # Key Risk Indicator calculations ✅
│   │   └── circuit-breakers.ts  # Daily loss & consecutive losses ✅
│   │
│   ├── db/                      # Database
│   │   ├── index.ts             # Database initialization ✅
│   │   ├── migrations/          # Migration files ✅
│   │   └── queries.ts           # Prepared queries ✅
│   │
│   └── cli/                     # CLI commands
│       ├── status.ts            # Status command ✅
│       ├── halt.ts              # Kill switch ✅
│       └── resume.ts            # Resume trading ✅
│
├── tests/                       # Test files ✅
│   ├── setup.ts                 # Test environment setup
│   ├── unit/                    # Unit tests (212 tests)
│   │   ├── utils.test.ts        # Utility functions (50)
│   │   ├── auth.test.ts         # HMAC authentication (22)
│   │   ├── config.test.ts       # Configuration (25)
│   │   ├── constants.test.ts    # Constants validation (15)
│   │   ├── errors.test.ts       # Error handling (37)
│   │   ├── preflight.test.ts    # Preflight checks (13)
│   │   ├── order-builder.test.ts # EIP-712 signing (21)
│   │   └── risk.test.ts         # KRI & circuit breakers (29) ✅ NEW
│   └── integration/             # Integration tests (54 tests)
│       ├── book.test.ts         # Order book (30)
│       └── canary.test.ts       # Canary mode (24)
├── data/                        # SQLite database
├── logs/                        # Log files
├── docs/                        # Documentation
│   ├── prd.md                   # Product requirements ✅
│   └── implementation_plan.md   # This file ✅
├── scripts/                     # Utility scripts
├── package.json
├── tsconfig.json
├── vitest.config.ts             # Test configuration ✅
└── .env.example
```

---

## Phase 1: Core Engine (Week 1-2) ✅ COMPLETE

**Goal**: Connect to Polymarket, maintain order book state, generate signals in paper mode.

### 1.1 Project Setup ✅

- [x] Initialize Node.js/TypeScript project
  ```bash
  pnpm init
  pnpm add typescript @types/node ws better-sqlite3 zod pino dotenv ethers uuid
  pnpm add -D tsx vitest @types/better-sqlite3 @types/ws
  ```
- [x] Configure `tsconfig.json` (strict mode, ES2022 target)
- [x] Create `.env.example` with all required variables
- [x] Set up directory structure

### 1.2 Configuration ✅

- [x] Create `config.ts` with Zod schema validation
- [x] Load and validate environment variables on startup
- [x] Fail fast on invalid config
- [x] Support paper mode, dry-run mode, and live mode

### 1.3 Database Setup ✅

- [x] Create SQLite schema
  - markets, orders, fills, positions, alerts, events
- [x] Implement migration runner
- [x] Create prepared query functions
  - `insertOrder`, `updateOrderStatus`, `upsertPosition`, etc.

### 1.4 CLOB REST Client ✅

- [x] Implement base HTTP client with:
  - Configurable timeout
  - Automatic retry with exponential backoff
  - Rate limiting (token bucket) - 3 tiers: order, general, data
  - Request/response logging (redacted secrets)
- [x] Implement L2 authentication header generation
  - HMAC-SHA256 signature with URL-safe base64 encoding
  - Server time sync option (`GET /time`)
- [x] Implement comprehensive endpoints:
  - Order book: `getBook`, `getOrderBooks` (batch)
  - Pricing: `getMidpoint`, `getSpread`, `getPrice`, `getPricesHistory`
  - Market info: `getTickSize`, `getNegRisk`, `getFeeRateBps`, `getMarketInfo`
  - Orders: `createOrder`, `cancelOrder`, `cancelAllOrders`, `cancelMarketOrders`
  - Signed orders: `postSignedOrder`, `postSignedOrders`
  - RFQ: Full RFQ workflow for large trades
  - Balance: `getBalanceAllowance`, `getUsdcBalance`, `getTokenBalance`
  - Notifications: `getNotifications`, `dropNotifications`
  - Scoring: `isOrderScoring`, `areOrdersScoring`
  - Heartbeat: `postHeartbeat`

### 1.5 CLOB WebSocket Client ✅

- [x] Implement WebSocket connection manager
  - Auto-reconnect with exponential backoff
  - Connection state machine
- [x] Implement market channel subscription
  - Subscribe by asset IDs
  - Handle `book` snapshots
  - Handle `price_change` deltas (new schema with best_bid/ask/asset_id)
  - Handle `tick_size_change` events
  - Handle reconnection and resubscription
- [x] User channel authentication

### 1.6 Order Book Manager ✅

- [x] Maintain in-memory order book per market
  - Apply snapshots from `book` messages
  - Apply deltas from `price_change` messages
- [x] Calculate derived metrics:
  - Best bid/ask and spread
  - Combined price (p_yes + p_no)
  - Cumulative depth at price levels
- [x] Event emission on updates

### 1.7 Gamma API Client ✅

- [x] Implement market discovery
  - `getMarkets(tags, active)` with pagination
  - `getEvents()` for parent event data
- [x] Cache markets locally
- [x] Periodic refresh support

### 1.8 Dual-Outcome Strategy (Signals Only) ✅

- [x] Implement strategy interface
- [x] Implement signal generation:
  - Monitor combined best ask prices
  - Calculate cushion: `1 - p_yes - p_no - fees`
  - Generate BUY signal when cushion > threshold
- [x] Calculate position size based on depth
- [x] Signal logging

### 1.9 Paper Mode ✅

- [x] Track paper positions in memory/database
- [x] **Simulate fills using real order book** - walks the actual book to determine:
  - Volume-weighted average fill price across price levels
  - Actual fill size based on available liquidity
  - Partial fills when insufficient depth exists
- [x] Use real market fee rates from Polymarket API
- [x] Calculate accurate paper PnL (includes slippage + fees)
- [x] Log paper trades to database with `paper=1` flag
- [x] Only difference from live: no order actually placed

### Phase 1 Deliverable ✅

Bot connects to Polymarket, tracks order books, and logs arbitrage opportunities in paper mode.

---

## Phase 2: Live Trading + Risk (Week 3-4) ✅ MOSTLY COMPLETE

**Goal**: Execute real trades with full safety controls.

### 2.1 Order Execution ✅

- [x] Implement order placement
  - `createOrder(order)` → single order
  - `createOrders(orders[])` → batch (up to 15)
- [x] Implement order cancellation
  - `cancelOrder(orderId)`
  - `cancelAllOrders()`
  - `cancelMarketOrders(marketIds)` - cancel by market
- [x] Pre-trade validation:
  - Price tick compliance
  - Size ≥ min_order_size (dynamic from market info)
  - Position limit check
  - Depth availability check
  - Duplicate order prevention
- [x] EIP-712 order signing with `OrderBuilder`
  - Directional rounding (roundUp/roundDown per side)
  - Support for neg_risk markets
  - Proper fee rate handling

### 2.2 User WebSocket Channel ✅

- [x] Implement authenticated connection
- [x] Handle order status updates
  - `order_placed`, `order_filled`, `order_cancelled`
- [x] Handle trade notifications
- [x] Update local state from channel events

### 2.3 Position Tracking ✅

- [x] Track positions from fills
- [x] Calculate unrealized PnL (mark-to-market)
- [x] Calculate realized PnL (closed positions)
- [x] Persist to database
- [x] Support paper vs live positions

### 2.4 Circuit Breakers ✅ COMPLETE

- [x] Implement `max_position_notional` limit
  - Reject orders that would exceed
- [x] Implement order rate limiting
  - Token bucket rate limiter (3 tiers)
- [x] Implement `max_daily_loss` limit
  - Track daily realized + unrealized PnL
  - Halt trading when exceeded
  - Configurable via `RISK_MAX_DAILY_LOSS` (default: $200)
- [x] Implement `max_consecutive_losses`
  - Track consecutive losing trades
  - Alert and pause
  - Configurable via `RISK_MAX_CONSECUTIVE_LOSSES` (default: 5)
- [x] Circuit breaker integration with execution engine
  - Blocks orders when breakers are tripped
  - Emits events for monitoring
  - Cooldown period before auto-reset

### 2.5 Kill Switch ✅

- [x] Implement emergency halt command
  - Cancel all open orders via CLI
  - Disable strategy
- [x] Resume command to restart
- [x] Log kill switch activations

### 2.6 Heartbeat ✅

- [x] Implement heartbeat manager
  - 5 second interval (under 10s limit)
  - Auto-start when orders placed
  - Auto-stop when no orders
  - Max consecutive failure handling

### 2.7 Graceful Shutdown (Partial)

- [x] Handle SIGTERM/SIGINT
- [x] Cancel all open orders
- [ ] Wait for confirmations (with timeout)
- [x] Close database

### 2.8 CLI Commands ✅

- [x] `pnpm start` – start live trading
- [x] `pnpm start --paper` – paper mode
- [x] `pnpm start --dry-run` – validate but don't send orders
- [x] `pnpm run halt` – kill switch
- [x] `pnpm run resume` – resume after halt
- [x] `pnpm run status` – show current state

### Phase 2 Deliverable ✅

Bot executes real arbitrage trades with safety controls.

---

## Phase 3: Monitoring + Alerts (Week 5-6) ⏳ IN PROGRESS

**Goal**: Know when things go wrong and get notified.

### 3.1 Key Risk Indicators ✅ COMPLETE

- [x] Implement KRI calculations:
  - **Fill rate**: Filled / Total orders (rolling 24h)
  - **Partial fill rate**: Partial fills / Total fills
  - **Spread availability**: % time cushion > min threshold
  - **Avg slippage**: Executed vs quoted price difference
  - **Rolling Sharpe**: 7-day rolling Sharpe ratio
  - **Depth ratio**: Available depth / Position size
- [x] Store KRI snapshots periodically (kri_snapshots table)
- [x] Detect threshold breaches with configurable thresholds
- [x] Periodic KRI monitoring integrated into main bot loop (every 30s)

### 3.2 Alert Generation

- [ ] Define alert types and severities
  - Info: Trade executed, position opened
  - Warning: High slippage, low fill rate, API errors
  - Critical: Max loss hit, kill switch, connection lost
- [ ] Implement alert deduplication
  - Don't spam same alert repeatedly
- [ ] Store alerts in database

### 3.3 Discord Notifications

- [ ] Implement Discord webhook client
- [ ] Format alerts as Discord embeds
  - Color-coded by severity
  - Include relevant context
- [ ] Rate limit notifications
- [ ] Send critical alerts immediately

### 3.4 Strategy Dysfunction Detection

- [ ] Detect declining spread availability
- [ ] Detect increasing partial fills
- [ ] Detect performance drift
- [ ] Auto-pause on critical dysfunction

### 3.5 Health Checks

- [ ] Check WebSocket connection status
- [ ] Check database accessibility
- [ ] Check last successful trade time

### 3.6 Enhanced Logging ✅

- [x] Structured JSON logs with pino
- [x] Child loggers per module
- [ ] Log rotation (daily files)
- [ ] Include correlation IDs for request tracing

### Phase 3 Deliverable

Bot monitors its own health and alerts on issues.

---

## Phase 4: Polish + Hardening (Week 7+)

**Goal**: Production-ready reliability.

### 4.1 Testing ✅ COMPLETE

- [x] **Vitest configuration** with setup file
- [x] **266 tests passing** across 10 test files
- [x] Unit tests for core logic:
  - `utils.test.ts` (50 tests) - singleton, rounding, token conversions, retry, validation
  - `auth.test.ts` (22 tests) - HMAC signatures, L2 headers, WS credentials
  - `config.test.ts` (25 tests) - mode detection, credential validation
  - `constants.test.ts` (15 tests) - timing, API limits, rate limits
  - `errors.test.ts` (37 tests) - all error classes, sanitization, retry logic
  - `preflight.test.ts` (13 tests) - preflight checks, formatting, caching
  - `order-builder.test.ts` (21 tests) - EIP-712 signing, order creation
  - `risk.test.ts` (29 tests) - KRI calculations, circuit breakers, thresholds
- [x] Integration tests:
  - `book.test.ts` (30 tests) - order book snapshots, deltas, spread calculation
  - `canary.test.ts` (24 tests) - safety limits, mode detection, execution engine
- [ ] End-to-end test with paper mode

### 4.2 Backtest Mode

- [ ] Record order book snapshots to database
- [ ] Implement replay from historical data
- [ ] Calculate backtest PnL and metrics
- [ ] Compare backtest vs live performance

### 4.3 Multi-Strategy Support

- [ ] Strategy registry
- [ ] Load multiple strategies from config
- [ ] Independent enable/disable per strategy
- [ ] Per-strategy risk limits

### 4.4 Enhanced CLI

- [ ] `pnpm run positions` – show current positions
- [ ] `pnpm run trades --limit 20` – recent trades
- [ ] `pnpm run alerts` – view alert history
- [ ] `pnpm run backtest --from DATE --to DATE`
- [ ] Interactive status dashboard (blessed/ink)

### 4.5 Documentation

- [ ] README with setup instructions
- [ ] Configuration reference
- [ ] Strategy development guide
- [ ] Operational runbook
  - Deployment
  - Credential rotation
  - Incident response

### 4.6 Deployment

- [ ] Dockerfile for containerized deployment
- [ ] PM2 ecosystem file for process management
- [ ] Systemd service file (for VPS)
- [ ] Deploy to VPS or Railway
- [ ] Set up log aggregation (optional)

### Phase 4 Deliverable

Production-ready bot with testing, documentation, and deployment.

---

## Milestone Checklist

| Milestone | Deliverable | Status |
|-----------|-------------|--------|
| **M1** | Paper trading | ✅ Complete |
| **M2** | Live trading | ✅ Complete |
| **M3** | Monitoring | ⏳ In Progress |
| **M4** | Production | ⏳ In Progress (Testing complete) |

---

## Quick Start Commands

```bash
# Install dependencies
pnpm install

# Set up environment
cp .env.example .env
# Edit .env with your credentials

# Initialize database (auto on first run)
pnpm start --paper

# Start in paper mode (safe to run immediately)
pnpm start --paper

# Start in dry-run mode (validates but doesn't send orders)
pnpm start --dry-run

# Start live trading (after paper mode validation)
pnpm start

# Emergency halt
pnpm run halt

# Check status
pnpm run status

# Resume after halt
pnpm run resume

# Type check
pnpm run typecheck

# Run all tests
pnpm test

# Run tests in watch mode
pnpm test -- --watch

# Run tests with coverage
pnpm test -- --coverage
```

---

## Risk Checklist Before Going Live

- [ ] Paper traded for at least 48 hours
- [ ] Verified fill rate > 90% in paper mode
- [ ] Verified spread detection accuracy
- [ ] Configured conservative risk limits
- [x] Tested kill switch works
- [ ] Tested graceful shutdown
- [ ] Discord alerts are working
- [ ] Reconciliation runs without errors
- [ ] Have manual access to cancel orders (Polymarket UI)
- [ ] Start with small position limits ($100-500)

---

## Current Implementation Status

### Completed ✅
- Full CLOB REST client with 40+ endpoints
- Request parameter validation and encoding for token IDs and slugs
- CLOB WebSocket with market/user channels
- Gamma API for market discovery
- EIP-712 order signing with directional rounding
- L2 authentication with URL-safe base64
- Server time synchronization
- Heartbeat manager (5s interval)
- Order book manager with depth tracking
- Position tracking (paper + live)
- Execution engine with validation
- Database with migrations
- CLI commands (start, halt, resume, status)
- RFQ support for large trades
- Balance/allowance checking
- Notifications polling
- **Circuit breakers** (max daily loss, consecutive losses)
- **KRI calculations** (fill rate, slippage, Sharpe, depth ratio, spread availability)
- **KRI threshold breach detection**
- **Risk monitoring integrated into main bot loop**

### Remaining Work ⏳
- Discord webhook notifications
- Strategy dysfunction detection
- Reconciliation logic
- Log rotation
- End-to-end testing with paper mode
- Deployment configuration

---

## Cross-Validation with Official Polymarket Clients

Implementation has been cross-validated against:
- `@polymarket/clob-client` (TypeScript)
- `py-clob-client` (Python)
- `Polymarket/agents` (Python)

Key alignments:
- ✅ HMAC signing format (timestamp + method + path + body)
- ✅ URL-safe base64 encoding for signatures
- ✅ EIP-712 domain and type definitions
- ✅ Directional rounding for amount calculations
- ✅ Contract addresses for standard and neg-risk markets
