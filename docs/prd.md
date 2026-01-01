# Polymarket Trade Bot – Product Requirements Document (PRD)

## 1 Overview

### 1.1 Background

Polymarket is a blockchain-based prediction market on Polygon where binary "Yes/No" contracts trade between $0-$1, with winning shares paying $1 at resolution. A hybrid CLOB matches trades off-chain for speed and settles on-chain for security.

Data shows only ~30% of Polymarket addresses are profitable, with a small cohort capturing most profits through high-frequency arbitrage, rapid execution, and disciplined risk controls. The dual-outcome arbitrage strategy (buying Yes + No when combined price < $1) has extracted $40M+ in profits (April 2024–April 2025).

### 1.2 Goals

Build a **Polymarket Trade Bot** that:

1. **Executes dual-outcome arbitrage** – detect when `p_yes + p_no + fees < $1` and capture the spread
2. **Operates with robust risk controls** – circuit breakers, position limits, and kill switch
3. **Alerts when strategy stops working** – monitor fill rates, spread availability, and performance drift
4. **Starts simple, scales when needed** – modular monolith architecture that can be extended

### 1.3 Out of Scope (Initial Release)

- Web dashboard UI (CLI is sufficient)
- Mobile app / push notifications
- Multi-platform arbitrage (Kalshi, etc.)
- High-frequency co-location infrastructure
- AI/ML-powered signal generation

---

## 2 Architecture

### 2.1 Design Principles

| Principle | Rationale |
|-----------|-----------|
| **Single process** | Zero network latency between components; easier debugging |
| **Modular monolith** | Clear boundaries without microservices overhead |
| **SQLite first** | Zero setup, fast, sufficient for <10K trades/day |
| **Official SDKs** | Use `@polymarket/clob-client` to reduce maintenance |
| **Extract later** | Can split into services when scale demands it |

### 2.2 System Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                     TRADING BOT (Single Process)                │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  ┌──────────────┐  ┌──────────────┐  ┌───────────────────────┐  │
│  │   CLIENTS    │  │  STRATEGIES  │  │    RISK & ALERTS      │  │
│  ├──────────────┤  ├──────────────┤  ├───────────────────────┤  │
│  │ CLOB REST    │  │ Dual-Outcome │  │ Circuit Breakers      │  │
│  │ CLOB WSS     │  │ Arbitrage    │  │ - Max daily loss      │  │
│  │ Gamma API    │  │              │  │ - Max position size   │  │
│  │              │  │ (Extensible) │  │ - Max order rate      │  │
│  └──────────────┘  └──────────────┘  │ Kill Switch           │  │
│                                      │ KRI Monitoring        │  │
│  ┌──────────────┐  ┌──────────────┐  │ Discord Alerts        │  │
│  │  EXECUTION   │  │    STATE     │  └───────────────────────┘  │
│  ├──────────────┤  ├──────────────┤                             │
│  │ Order Queue  │  │ Order Books  │  ┌───────────────────────┐  │
│  │ Validation   │  │ Positions    │  │       CLI / API       │  │
│  │ Throttling   │  │ Open Orders  │  ├───────────────────────┤  │
│  │ Placement    │  │ Trade History│  │ status, halt, resume  │  │
│  └──────────────┘  └──────────────┘  │ config, logs          │  │
│                                      └───────────────────────┘  │
├─────────────────────────────────────────────────────────────────┤
│                        SQLite Database                          │
│         (markets, orders, fills, positions, alerts)             │
└─────────────────────────────────────────────────────────────────┘
```

### 2.3 Technology Stack

| Component | Choice | Rationale |
|-----------|--------|-----------|
| Runtime | Node.js 22+ or Bun | Fast startup, TypeScript native |
| Language | TypeScript | Type safety, official SDK support |
| Database | SQLite (better-sqlite3) | Synchronous, zero setup, fast |
| WebSocket | ws | Battle-tested, reliable |
| HTTP | Native fetch or ky | Modern, simple |
| Config | zod + dotenv | Validated environment |
| Logging | pino | Fast JSON structured logs |
| Notifications | Discord webhook | Zero infrastructure |
| Deployment | VPS (Hetzner/DO) or Railway | $5-20/mo, always-on |

### 2.4 Why Not Microservices/Serverless?

| Approach | Problem for Trading Bots |
|----------|-------------------------|
| Vercel/Serverless | 5-15min timeout max; no persistent WebSockets; cold starts |
| Microservices | Network latency between components; operational complexity |
| Separate DB service | Every query adds network round-trip |

The bot requires 24/7 WebSocket connections and sub-second response times. A single persistent process is the correct architecture.

---

## 3 Functional Requirements

### 3.1 Market Data Ingestion

#### 3.1.1 CLOB WebSocket (Primary)

| Channel | Purpose | Requirements |
|---------|---------|--------------|
| Market | Order book updates, price changes | Subscribe to tracked markets; handle `book` snapshots and `price_change` deltas; maintain local book state |
| User | Order status, trade notifications | Authenticate with L2 credentials; track order lifecycle |

**Critical**: Handle the September 2025 schema change where `price_change` includes `best_bid`, `best_ask`, and `asset_id` inside each change object.

#### 3.1.2 CLOB REST API

| Endpoint | Use Case |
|----------|----------|
| `GET /book` | Order book snapshot |
| `GET /books` | Batch order books (multiple tokens) |
| `GET /tick-size` | Get tick size for token |
| `GET /neg-risk` | Get neg_risk status for token |
| `GET /fee-rate` | Get fee rate in basis points (authenticated) |
| `GET /time` | Server time for clock sync |
| `GET /midpoint` | Midpoint price for token |
| `GET /midpoints` | Batch midpoint prices |
| `GET /spread` | Bid-ask spread for token |
| `GET /spreads` | Batch spreads |
| `GET /price` | Price for side (BUY/SELL) |
| `GET /prices` | Batch prices |
| `GET /prices-history` | Historical price data |
| `GET /last-trade-price` | Last trade price |
| `GET /last-trades-prices` | Batch last trade prices |
| `POST /order` | Place single signed order |
| `POST /orders` | Batch orders (up to 15) |
| `DELETE /order` | Cancel order by ID |
| `DELETE /orders` | Cancel all orders |
| `DELETE /cancel-market-orders` | Cancel orders for specific markets |
| `GET /orders` | Open orders query |
| `GET /order-scoring` | Check if order is scoring for rewards |
| `GET /orders-scoring` | Batch order scoring check |
| `POST /heartbeat` | Keep-alive for order lifecycle |
| `GET /notifications` | Get pending notifications (fill tracking) |
| `DELETE /notifications` | Acknowledge notifications |
| `GET /balance-allowance` | Get balance and allowance for asset |
| `POST /balance-allowance` | Update allowance (approve spending) |
| `GET /data/trades` | User trade history |

**RFQ (Request for Quote) Endpoints** - For large trades:
| Endpoint | Use Case |
|----------|----------|
| `GET /rfq/config` | RFQ configuration (min/max size) |
| `POST /rfq/request` | Create RFQ request |
| `GET /rfq/data/requests` | Get user's RFQ requests |
| `POST /rfq/quote` | Submit quote (market makers) |
| `GET /rfq/data/quotes` | Get quotes for request |
| `GET /rfq/data/best-quote` | Get best quote |
| `POST /rfq/request/accept` | Accept quote (executes trade) |
| `POST /rfq/quote/approve` | Approve quote submission |

**Rate limits** (per Polymarket docs):
- Order operations: 3500 req/10s burst, 36000 req/10min sustained
- Book/price queries: 1500 req/10s
- Trade data: 200 req/10s

#### 3.1.3 Gamma API

Use for market discovery:
- Fetch active markets by tags (Crypto, Politics, Sports)
- Filter by liquidity, resolution date
- Cache locally with periodic refresh (every 5-15 min)

### 3.2 Authentication

#### L1 Authentication (Key Derivation)

Used once to derive API credentials from wallet private key:
- EIP-712 signature with `ClobAuthDomain`
- Endpoint: `POST /auth/derive-api-key`
- Returns: `apiKey`, `secret`, `passphrase`

**Security**: Never store private keys in database. Derive credentials locally, store only L2 credentials (encrypted).

#### L2 Authentication (Trading)

Required headers for all trading operations:
- `POLY-ADDRESS`: Wallet address
- `POLY-SIGNATURE`: HMAC-SHA256 signature (URL-safe base64 encoded)
- `POLY-TIMESTAMP`: Unix timestamp (seconds)
- `POLY-API-KEY`: API key
- `POLY-PASSPHRASE`: Passphrase

**Signature format**: `HMAC-SHA256(secret, timestamp + method + path + body)`
- Message is concatenated without separators
- Output is base64 encoded, then converted to URL-safe base64 (`+` → `-`, `/` → `_`)

**Clock sync**: Use `GET /time` to sync with server time. Timestamp skew causes auth failures.

#### EIP-712 Order Signing

Orders are signed using EIP-712 typed data:
- Domain: `{ name: "Polymarket CTF Exchange", version: "1", chainId: 137 }`
- Verifying contract depends on `neg_risk` status:
  - Standard: `0x4bFb41d5B3570DeFd03C39a9A4D8dE6Bd8B8982E`
  - Neg-risk: `0xC5d563A36AE78145C45a50134d48A1215220f80a`

**Amount calculation** (directional rounding per official spec):
- BUY: `takerAmount = roundDown(size)`, `makerAmount = roundUp(size × price)`
- SELL: `makerAmount = roundDown(size)`, `takerAmount = roundDown(size × price)`

#### Heartbeat

**Critical**: When orders are open, heartbeats must be sent every 10 seconds or orders will be auto-cancelled.

Implementation: Send `POST /heartbeat` every 5 seconds when active orders exist.

### 3.3 Order Management

#### 3.3.1 Order Types

| Type | Behavior | Use Case |
|------|----------|----------|
| GTC | Good-til-cancelled | Default for passive orders |
| FAK | Fill-and-kill (partial fills allowed) | Arbitrage execution |
| FOK | Fill-or-kill (all or nothing) | When partial fills unacceptable |

#### 3.3.2 Pre-Trade Validation

Before every order:
- [ ] Sufficient USDC balance
- [ ] Price conforms to `tick_size`
- [ ] Size ≥ `min_order_size`
- [ ] Market not `neg_risk` (unless strategy supports it)
- [ ] Within position limits
- [ ] Within order rate limits

#### 3.3.3 Execution Flow

```
Signal Generated
      ↓
Validation Checks → Reject if failed
      ↓
Check Circuit Breakers → Halt if triggered
      ↓
Queue Order (rate limited)
      ↓
Send to CLOB REST
      ↓
Confirm via User WSS Channel
      ↓
Update Local State + DB
```

### 3.4 Strategy: Dual-Outcome Arbitrage

#### 3.4.1 Core Logic

For binary market with outcomes Yes (U) and No (D):

**Entry condition**: `p_yes + p_no + fees < 1 - cushion_min`

Where:
- `p_yes` = best ask price for Yes outcome
- `p_no` = best ask price for No outcome
- `fees` = trading fee (typically 0-2%)
- `cushion_min` = minimum profit threshold (e.g., 0.5%)

**Execution**: Buy 1 share of Yes AND 1 share of No simultaneously using FAK orders.

**Profit**: At resolution, one side pays $1, guaranteeing profit of `1 - p_yes - p_no - fees`.

#### 3.4.2 Position Sizing

Size limited by:
1. Available depth at target prices
2. Maximum position notional limit
3. Available USDC balance
4. Marginal profitability: increase size until `p_yes_marginal + p_no_marginal ≥ 1/(1+fee_rate)`

#### 3.4.3 Partial Fill Risk

If only one leg fills, you have directional exposure (usually negative EV). Mitigate by:
- Using FAK orders sized within available depth
- Monitoring fill rates; pause if partial fills increase
- Setting tight position limits

### 3.5 Risk Controls

#### 3.5.1 Circuit Breakers (Hard Limits)

| Limit | Action | Reset |
|-------|--------|-------|
| `max_daily_loss` | Halt trading, cancel orders | Manual reset next day |
| `max_position_notional` | Reject new orders | Automatic when position reduces |
| `max_order_rate` | Throttle/queue orders | Automatic after cooldown |
| `max_consecutive_losses` | Alert + pause | Manual review |

#### 3.5.2 Kill Switch

Triggered manually or on critical alert:
1. Cancel all open orders
2. Optionally flatten all positions (market sell)
3. Disable strategy
4. Require manual confirmation to resume

#### 3.5.3 Key Risk Indicators (KRIs)

| KRI | Calculation | Threshold Action |
|-----|-------------|------------------|
| Fill Rate | Filled orders / Total orders | < 80% → Warning |
| Partial Fill Rate | Partial fills / Total fills | > 20% → Warning |
| Spread Availability | % of time cushion > min | < 10% → Strategy dysfunction |
| Slippage | Executed price vs. quoted | > 1% avg → Warning |
| Rolling Sharpe | 7-day rolling Sharpe ratio | < 0.5 → Review strategy |
| Depth Ratio | Available depth / Position size | < 3x → Reduce size |

### 3.6 Alerts & Notifications

#### 3.6.1 Severity Levels

| Level | Action | Examples |
|-------|--------|----------|
| Info | Log only | Trade executed, position opened |
| Warning | Log + Discord | High slippage, low fill rate |
| Critical | Log + Discord + Halt | Max loss hit, kill switch triggered |

#### 3.6.2 Discord Webhook

Single notification channel for MVP:
```json
{
  "embeds": [{
    "title": "🚨 Critical: Trading Halted",
    "description": "Max daily loss limit exceeded",
    "color": 15158332,
    "fields": [
      {"name": "Strategy", "value": "dual-outcome", "inline": true},
      {"name": "Loss", "value": "$150.00", "inline": true}
    ],
    "timestamp": "2025-01-15T10:30:00.000Z"
  }]
}
```

---

## 4 Data Model

### 4.1 Database Schema (SQLite)

```sql
-- Markets cache
CREATE TABLE markets (
  id TEXT PRIMARY KEY,
  condition_id TEXT NOT NULL,
  token_id_yes TEXT NOT NULL,
  token_id_no TEXT NOT NULL,
  slug TEXT,
  question TEXT,
  end_date INTEGER,
  tags TEXT, -- JSON array
  neg_risk INTEGER DEFAULT 0,
  tick_size REAL,
  min_order_size REAL,
  active INTEGER DEFAULT 1,
  updated_at INTEGER DEFAULT (unixepoch())
);

-- Orders
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  market_id TEXT NOT NULL,
  polymarket_order_id TEXT,
  side TEXT NOT NULL, -- BUY/SELL
  outcome TEXT NOT NULL, -- YES/NO
  price REAL NOT NULL,
  size REAL NOT NULL,
  filled_size REAL DEFAULT 0,
  order_type TEXT DEFAULT 'GTC',
  status TEXT DEFAULT 'pending', -- pending/open/partial/filled/cancelled
  strategy TEXT,
  hash TEXT,
  created_at INTEGER DEFAULT (unixepoch()),
  updated_at INTEGER DEFAULT (unixepoch())
);

-- Fills (individual executions)
CREATE TABLE fills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL,
  price REAL NOT NULL,
  size REAL NOT NULL,
  fee REAL DEFAULT 0,
  timestamp INTEGER DEFAULT (unixepoch()),
  FOREIGN KEY (order_id) REFERENCES orders(id)
);

-- Positions
CREATE TABLE positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  market_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  size REAL NOT NULL,
  avg_entry_price REAL NOT NULL,
  realized_pnl REAL DEFAULT 0,
  updated_at INTEGER DEFAULT (unixepoch()),
  UNIQUE(market_id, outcome)
);

-- Alerts
CREATE TABLE alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  severity TEXT NOT NULL, -- info/warning/critical
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  context TEXT, -- JSON
  strategy TEXT,
  acknowledged INTEGER DEFAULT 0,
  created_at INTEGER DEFAULT (unixepoch())
);

-- Event log (append-only audit trail)
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  payload TEXT, -- JSON
  created_at INTEGER DEFAULT (unixepoch())
);

-- Indexes
CREATE INDEX idx_orders_market ON orders(market_id);
CREATE INDEX idx_orders_status ON orders(status);
CREATE INDEX idx_fills_order ON fills(order_id);
CREATE INDEX idx_positions_market ON positions(market_id);
CREATE INDEX idx_alerts_severity ON alerts(severity, created_at);
CREATE INDEX idx_events_type ON events(event_type, created_at);
```

### 4.2 In-Memory State

Maintained in process memory (not persisted):
- Order books per tracked market
- Active WebSocket subscriptions
- Rate limiter token buckets
- Strategy signal state

---

## 5 Configuration

### 5.1 Environment Variables

```bash
# Polymarket credentials (encrypted at rest)
POLY_ADDRESS=0x...
POLY_PRIVATE_KEY=0x...           # For EIP-712 order signing
POLY_API_KEY=...
POLY_SECRET=...
POLY_PASSPHRASE=...

# Database
DATABASE_PATH=./data/tradebot.db

# Strategy parameters
STRATEGY_ENABLED=true
STRATEGY_CUSHION_MIN=0.005        # 0.5% minimum profit
STRATEGY_MAX_POSITION=1000        # Max $1000 per market
STRATEGY_MARKETS=crypto,politics  # Tags to track

# Risk limits
RISK_MAX_DAILY_LOSS=200           # Halt at $200 loss
RISK_MAX_ORDER_RATE=10            # Max 10 orders/minute
RISK_MAX_CONSECUTIVE_LOSSES=5

# Notifications
DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/...

# Logging
LOG_LEVEL=info
LOG_FILE=./logs/tradebot.log
```

### 5.2 Configuration Validation

Use Zod schema to validate all config at startup:

```typescript
const configSchema = z.object({
  poly: z.object({
    address: z.string().startsWith('0x'),
    apiKey: z.string().min(1),
    secret: z.string().min(1),
    passphrase: z.string().min(1),
  }),
  strategy: z.object({
    enabled: z.boolean().default(true),
    cushionMin: z.number().min(0).max(0.1).default(0.005),
    maxPosition: z.number().positive().default(1000),
    markets: z.array(z.string()).default(['crypto']),
  }),
  risk: z.object({
    maxDailyLoss: z.number().positive().default(200),
    maxOrderRate: z.number().positive().default(10),
    maxConsecutiveLosses: z.number().positive().default(5),
  }),
  discord: z.object({
    webhookUrl: z.string().url().optional(),
  }),
});
```

---

## 6 CLI Interface

### 6.1 Commands

```bash
# Start trading bot
pnpm start

# Start in paper mode (no real orders)
pnpm start --paper

# Start in dry-run mode (validate orders, don't send)
pnpm start --dry-run

# Show current status
pnpm run status

# Halt trading (kill switch)
pnpm run halt

# Resume trading (after halt)
pnpm run resume

# Show positions
pnpm run positions

# Show recent trades
pnpm run trades --limit 20

# Show alerts
pnpm run alerts --severity warning

# Tail logs
pnpm run logs --follow
```

### 6.2 Status Output

```
Polymarket Trade Bot v1.0.0
───────────────────────────────────────
Status:        RUNNING
Mode:          LIVE
Uptime:        2h 34m 12s
Strategy:      dual-outcome-arbitrage

Connections:
  CLOB WSS:    ✓ Connected (market + user)

Markets Tracked: 12
  - BTC > $100k by Jan:  spread 0.3%
  - ETH > $5k by Mar:    spread 0.8%
  ...

Positions: 3 open ($1,245.00 notional)
  YES BTC>100k:  500 @ $0.62  (unrealized: +$15.00)
  NO  BTC>100k:  500 @ $0.37  (unrealized: +$10.00)
  ...

Today's PnL:    +$45.23
Open Orders:    2
Fill Rate:      94.2%

Risk Status:
  Daily Loss:   $12.50 / $200.00 (6.25%)
  Order Rate:   4 / 10 per min
  ✓ All limits OK
```

---

## 7 Operational Requirements

### 7.1 Startup Sequence

1. Validate configuration
2. Initialize database (run migrations if needed)
3. Load API credentials
4. Connect to CLOB WebSocket (market channel)
5. Authenticate user channel
6. Fetch market catalog from Gamma API
7. Subscribe to tracked markets
8. Load open orders and positions from DB
9. **Reconcile** with exchange state (critical!)
10. Start strategy loop
11. Log "Bot started" + send Discord notification

### 7.2 Graceful Shutdown

On SIGTERM/SIGINT:
1. Stop accepting new signals
2. Cancel all open orders
3. Wait for pending order confirmations (timeout 10s)
4. Close WebSocket connections
5. Flush logs
6. Close database
7. Exit

### 7.3 Reconciliation

On startup and periodically (every 5 min):
- Compare local order state vs. exchange `GET /orders`
- Compare local positions vs. calculated from fills
- Log discrepancies as warnings
- Auto-correct if safe; alert if not

### 7.4 Logging

Structured JSON logs with pino:
```json
{
  "level": "info",
  "time": 1705312200000,
  "msg": "Order filled",
  "orderId": "ord_123",
  "market": "btc-100k-jan",
  "side": "BUY",
  "outcome": "YES",
  "price": 0.62,
  "size": 100,
  "fill": "full"
}
```

Log levels:
- `error`: Failures requiring attention
- `warn`: Anomalies, high slippage, API errors
- `info`: Orders, trades, strategy signals
- `debug`: WebSocket messages, state changes

---

## 8 Security

### 8.1 Credential Management

| Credential | Storage | Access |
|------------|---------|--------|
| Wallet private key | **Never stored** | Derive L2 creds locally, discard |
| L2 credentials | Encrypted in env or secrets manager | Bot process only |
| Discord webhook | Environment variable | Bot process only |

### 8.2 Required Controls

- [ ] Encrypt credentials at rest (use `dotenv-vault` or similar)
- [ ] Never log credentials or full request bodies
- [ ] Validate all config at startup
- [ ] Rate limit order placement
- [ ] Implement request signing for any admin API
- [ ] Audit log all trades and config changes

### 8.3 Network Security

For VPS deployment:
- [ ] SSH key auth only (no passwords)
- [ ] Firewall: allow only SSH + outbound HTTPS/WSS
- [ ] Keep system updated
- [ ] Monitor for unauthorized access

---

## 9 Future Enhancements

After MVP is stable and profitable:

| Enhancement | Trigger |
|-------------|---------|
| PostgreSQL migration | >10K trades/day or need concurrent access |
| Web dashboard | When CLI becomes limiting |
| Additional strategies | When arbitrage edge diminishes |
| Multi-channel notifications | When Discord isn't enough |
| RTDS integration | For crypto-correlated strategies |
| Rust hot paths | When latency becomes critical |
| Cross-platform arbitrage | When Kalshi/others have sufficient liquidity |

---

## 10 Success Metrics

| Metric | Target |
|--------|--------|
| Uptime | >99% (excluding planned maintenance) |
| Fill rate | >90% |
| Partial fill rate | <15% |
| Strategy Sharpe | >1.0 (annualized) |
| Max drawdown | <20% of capital |
| Alert response time | <5 min for critical |

---

## Appendix A: Polymarket API Quick Reference

### CLOB Endpoints

```
Base URL: https://clob.polymarket.com

# Market Data (Public)
GET /time                           # Server time
GET /book?token_id={id}             # Order book
GET /books?token_ids={id1}&token_ids={id2}  # Batch books
GET /tick-size?token_id={id}        # Tick size
GET /neg-risk?token_id={id}         # Neg-risk status
GET /midpoint?token_id={id}         # Midpoint price
GET /spread?token_id={id}           # Bid-ask spread
GET /price?token_id={id}&side=BUY   # Price for side
GET /prices-history?token_id={id}   # Historical prices
GET /last-trade-price?token_id={id} # Last trade

# Orders (Authenticated)
POST /order                         # Place signed order
POST /orders                        # Batch (up to 15)
DELETE /order                       # Cancel by order_id in body
DELETE /orders                      # Cancel all
DELETE /cancel-market-orders        # Cancel by market_ids
GET /orders?open=true               # Query open orders
POST /heartbeat                     # Keep-alive (required!)

# Balance & Notifications
GET /balance-allowance?asset_type=COLLATERAL   # USDC balance
GET /balance-allowance?asset_type=CONDITIONAL&token_id={id}  # Token balance
GET /notifications                  # Pending notifications
DELETE /notifications?ids={ids}     # Acknowledge

# RFQ (Large Trades)
GET /rfq/config                     # Configuration
POST /rfq/request                   # Create request
POST /rfq/request/accept            # Accept quote

# Auth
POST /auth/derive-api-key           # Derive L2 credentials
```

### WebSocket

```
URL: wss://ws-subscriptions-clob.polymarket.com/ws/market
     wss://ws-subscriptions-clob.polymarket.com/ws/user

# Subscribe to market
{"type": "subscribe", "channel": "market", "assets_ids": ["token1", "token2"]}

# Message types
- book: Full order book snapshot
- price_change: Incremental updates (includes best_bid, best_ask, asset_id)
- last_trade_price: Trade prints
- tick_size_change: When price crosses 0.04/0.96 threshold

# User channel (authenticated)
{"type": "subscribe", "channel": "user", "markets": ["condition_id"], "auth": {...}}
- order_placed, order_filled, order_cancelled
```

### L2 Headers

```
POLY-ADDRESS: 0x...
POLY-SIGNATURE: HMAC-SHA256(secret, timestamp + method + path + body)
                → base64 → URL-safe base64 (+ → -, / → _)
POLY-TIMESTAMP: Unix timestamp (seconds)
POLY-API-KEY: API key
POLY-PASSPHRASE: Passphrase
```

### EIP-712 Order Structure

```typescript
{
  salt: string;           // Random uint256
  maker: string;          // Wallet address
  signer: string;         // Signing address
  taker: string;          // 0x0 (anyone can fill)
  tokenId: string;        // Token ID (uint256)
  makerAmount: string;    // Amount in 6 decimals
  takerAmount: string;    // Amount in 6 decimals
  expiration: string;     // Unix timestamp
  nonce: string;          // Timestamp-based
  feeRateBps: string;     // Fee in basis points
  side: number;           // 0 = BUY, 1 = SELL
  signatureType: number;  // 0 = EOA, 1 = POLY_PROXY, 2 = POLY_GNOSIS_SAFE
  signature: string;      // EIP-712 signature
}
```
