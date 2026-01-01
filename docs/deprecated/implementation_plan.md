# Polymarket Trade Bot - Implementation Plan

This document outlines the step-by-step implementation plan for the Polymarket Trade Bot as defined in the PRD.

---

## Phase 1: Project Foundation & Infrastructure

### 1.1 Repository Setup
- [ ] Initialize monorepo structure (recommended: Turborepo or Nx)
  - `/apps/dashboard` - Next.js dashboard (Vercel)
  - `/apps/worker` - Trading worker (Node.js/Python container)
  - `/packages/core` - Shared types, utils, constants
  - `/packages/db` - Database schema and queries (Drizzle/Prisma)
  - `/packages/polymarket-client` - Polymarket API wrapper
- [ ] Configure TypeScript, ESLint, Prettier
- [ ] Set up environment variable management (`.env.example`, validation with zod)
- [ ] Configure CI/CD pipeline (GitHub Actions)
  - Linting, type checking, tests
  - Preview deployments for dashboard
  - Container builds for worker

### 1.2 Database Setup (Neon Postgres)
- [ ] Create Neon project with production and development branches
- [ ] Design and implement core schema:
  ```
  - users (id, email, created_at, settings_json)
  - api_credentials (id, user_id, encrypted_api_key, encrypted_secret, encrypted_passphrase, created_at)
  - markets (id, condition_id, token_id_yes, token_id_no, slug, question, end_date, tags, neg_risk, tick_size, min_order_size, active)
  - strategies (id, user_id, name, type, params_json, status, created_at, updated_at)
  - orders (id, user_id, strategy_id, market_id, side, outcome, price, size, order_type, status, polymarket_order_id, hash, created_at, filled_at)
  - fills (id, order_id, price, size, fee, timestamp)
  - positions (id, user_id, market_id, outcome, size, avg_entry_price, realized_pnl, updated_at)
  - alerts (id, user_id, strategy_id, severity, code, title, body, context_json, acknowledged_at, created_at)
  - alert_deliveries (id, alert_id, channel, status, provider_message_id, sent_at, error)
  - notification_destinations (id, user_id, channel, address, verified, severity_threshold)
  - audit_logs (id, user_id, action, entity_type, entity_id, payload_json, ip_address, created_at)
  ```
- [ ] Set up migrations (Drizzle Kit or Prisma Migrate)
- [ ] Configure connection pooling (pooled vs unpooled URLs)

### 1.3 Secrets Management
- [ ] Document credential derivation process (L1 → L2)
- [ ] Implement secure credential storage (encrypted at rest)
- [ ] Set up Vercel environment variables structure
- [ ] Create worker environment configuration

---

## Phase 2: Polymarket API Integration Layer

### 2.1 CLOB REST Client
- [ ] Implement base HTTP client with:
  - Configurable rate limiting (token bucket)
  - Automatic retry with exponential backoff
  - Request/response logging (redacted)
  - Error classification and handling
- [ ] Implement L1 authentication (EIP-712 signing)
  - `deriveApiKey(privateKey)` function
- [ ] Implement L2 authentication (HMAC-SHA256 headers)
  - `createL2Headers(method, path, timestamp, body, credentials)`
- [ ] Implement order book endpoints:
  - `getBook(tokenId)` → best bid/ask, tick_size, neg_risk, min_order_size
  - `getBooks(tokenIds[])`
- [ ] Implement order management:
  - `createOrder(order)` → single order placement
  - `createOrders(orders[])` → batch orders (up to 15)
  - `cancelOrder(orderId)`
  - `cancelOrders(orderIds[])`
  - `cancelAll()`
- [ ] Implement trade/position queries:
  - `getTrades(params)` with pagination
  - `getOpenOrders()`

### 2.2 WebSocket Client (CLOB)
- [ ] Implement WebSocket connection manager:
  - Auto-reconnect with backoff
  - Heartbeat/ping-pong handling
  - Connection state machine
- [ ] Implement Market Channel:
  - Subscribe to markets by asset_id
  - Handle `book` snapshots (initial_dump)
  - Handle `price_change` deltas (new schema with best_bid/best_ask)
  - Handle `last_trade_price` updates
  - Handle `tick_size_change` events
  - Handle `market_resolved` events
- [ ] Implement User Channel (authenticated):
  - Order status updates
  - Trade execution notifications
- [ ] Build local order book state manager:
  - In-memory order book per market
  - Apply snapshots and deltas
  - Calculate derived metrics (spread, depth, imbalance)

### 2.3 RTDS Client (Real-Time Data Stream)
- [ ] Implement RTDS WebSocket client
- [ ] Support crypto price subscriptions:
  - Binance source (`crypto_prices` topic)
  - Chainlink source (`crypto_prices_chainlink` topic)
- [ ] Handle dynamic subscription management
- [ ] Store latest prices in memory for strategy use

### 2.4 Gamma API Client (Discovery)
- [ ] Implement market discovery:
  - `getMarkets(filters)` with pagination
  - `getMarketBySlug(slug)`
  - `getEvents()`
- [ ] Implement market filtering:
  - By tags (Crypto, Politics, Sports, etc.)
  - By liquidity threshold
  - By resolution date range
  - By active/closed status
- [ ] Build market catalog cache with periodic refresh

### 2.5 Data-API Client (Historical & Reconciliation)
- [ ] Implement trade history queries:
  - `getTrades(params)` with pagination (max 500, offset 1000)
  - `getActivity(params)`
- [ ] Build reconciliation utilities:
  - Compare local fills vs Data-API trades
  - Detect missing or mismatched records

---

## Phase 3: Trading Worker Core

### 3.1 Worker Application Structure
- [ ] Set up Node.js/TypeScript worker application
- [ ] Implement graceful startup/shutdown
- [ ] Configure process management (PM2 or systemd)
- [ ] Set up structured logging (pino or winston)
- [ ] Implement health check endpoint

### 3.2 Connection Management
- [ ] Initialize all WebSocket connections on startup:
  - CLOB market channel (subscribe to tracked markets)
  - CLOB user channel (authenticated)
  - RTDS crypto prices
- [ ] Implement connection health monitoring
- [ ] Handle reconnection scenarios

### 3.3 Order Book Manager
- [ ] Maintain in-memory order books for all tracked markets
- [ ] Calculate real-time metrics:
  - Best bid/ask and spread
  - Depth at N levels
  - Order imbalance
  - Combined price (p_yes + p_no)
- [ ] Emit events for strategy consumption

### 3.4 Position Tracker
- [ ] Maintain local position state per market
- [ ] Update positions from:
  - User channel trade notifications
  - Periodic Data-API reconciliation
- [ ] Calculate real-time PnL (unrealized + realized)

### 3.5 Order Execution Engine
- [ ] Implement order queue with priority
- [ ] Pre-trade validation:
  - Balance check (USDC available)
  - Price tick compliance
  - Size >= min_order_size
  - neg_risk market check
  - Slippage limit check
- [ ] Order placement with retry logic
- [ ] Track order lifecycle (submitted → open → partial → filled/cancelled)
- [ ] Implement FAK/FOK order handling

### 3.6 Risk Controls (Hard Limits)
- [ ] Implement circuit breakers:
  - `max_daily_loss` → halt trading
  - `max_position_notional` → reject new orders
  - `max_order_rate` → throttle
  - `max_open_orders` → queue
  - `max_consecutive_losses` → alert + pause
- [ ] Implement kill switch:
  - Cancel all open orders
  - Optionally flatten positions
  - Require manual reset with confirmation

---

## Phase 4: Strategy Framework

### 4.1 Strategy Abstraction
- [ ] Define strategy interface:
  ```typescript
  interface Strategy {
    id: string;
    name: string;
    params: StrategyParams;
    onMarketUpdate(market: MarketState): void;
    onOrderUpdate(order: Order): void;
    onTick(): Signal[];
    getState(): StrategyState;
  }
  ```
- [ ] Implement strategy lifecycle management:
  - Load, start, pause, stop
  - Parameter hot-reload
- [ ] Build strategy registry

### 4.2 Dual-Outcome Arbitrage Strategy
- [ ] Implement core logic:
  - Monitor combined price (p_yes + p_no)
  - Calculate cushion: `1 - p_yes - p_no - fees`
  - Entry condition: cushion > threshold
- [ ] Implement position sizing:
  - Based on available depth
  - Marginal cost optimization
- [ ] Implement order execution:
  - Simultaneous bid for Yes and No
  - Use FAK to minimize partial fill risk
- [ ] Track strategy-specific metrics:
  - Entry opportunities found
  - Successful entries
  - Partial fill rate
  - Average cushion captured

### 4.3 Strategy Configuration
- [ ] Define parameter schema per strategy type
- [ ] Implement parameter validation
- [ ] Support runtime parameter updates

---

## Phase 5: Paper Trading Environment

### 5.1 Order Book Emulator
- [ ] Implement simulated order book:
  - Initialize from real book snapshot
  - Apply real market deltas
  - Inject simulated orders
- [ ] Implement matching engine:
  - Price-time priority
  - Support limit, FAK, FOK
  - Calculate fees

### 5.2 Paper Trading Mode
- [ ] Implement paper account:
  - Virtual USDC balance
  - Simulated positions
- [ ] Route strategy signals to emulator instead of real API
- [ ] Track paper trades with same schema as real trades
- [ ] Calculate paper PnL

### 5.3 Historical Backtesting
- [ ] Build order book replay system:
  - Load historical snapshots from DB
  - Replay at configurable speed
- [ ] Implement backtest runner:
  - Initialize strategy with historical params
  - Replay market data
  - Record simulated trades
- [ ] Generate backtest reports:
  - PnL curve
  - Trade statistics
  - Risk metrics (Sharpe, max drawdown)

### 5.4 Experiment Management
- [ ] Implement experiment tracking:
  - Strategy version
  - Parameter set
  - Market selection
  - Date range
  - Results summary
- [ ] Support A/B comparison between experiments

---

## Phase 6: Strategy Dysfunction Detection

### 6.1 Key Risk Indicators (KRIs)
- [ ] Implement partial fill risk monitor:
  - Track fill rate per leg
  - Alert when partial fills exceed threshold
- [ ] Implement liquidity risk monitor:
  - Compare position size to available depth
  - Alert when depth ratio < threshold
- [ ] Implement spread/arbitrage opportunity monitor:
  - Track frequency of profitable spread occurrences
  - Detect declining opportunity rate
- [ ] Implement performance drift detection:
  - Rolling Sharpe ratio
  - Cumulative PnL vs expected
  - CUSUM/EWMA control charts

### 6.2 External Risk Monitors
- [ ] Implement volatility regime detection:
  - Calculate realized volatility from RTDS prices
  - Classify regimes (low/normal/high)
- [ ] Implement API change detection:
  - Monitor for schema changes (tick_size, neg_risk)
  - Parse Polymarket changelog (manual or automated)
- [ ] Implement oracle/resolution risk flags:
  - Detect markets with ambiguous resolution criteria
  - Flag markets approaching resolution

### 6.3 Alert Generation
- [ ] Define alert severity levels:
  - `info` → log only
  - `warning` → notify user
  - `critical` → halt trading + notify
- [ ] Implement alert deduplication and rate limiting
- [ ] Store alerts in database

---

## Phase 7: Dashboard (Vercel/Next.js)

### 7.1 Authentication
- [ ] Implement auth (NextAuth.js or Clerk)
- [ ] Support wallet-based authentication (optional)
- [ ] Implement role-based access (viewer, operator, admin)

### 7.2 Dashboard Pages
- [ ] **Overview**: Account summary, PnL chart, active strategies, recent alerts
- [ ] **Markets**: Browse active markets, filter by tags, view order books
- [ ] **Strategies**: List, create, edit, enable/disable strategies
- [ ] **Positions**: Current positions with live PnL
- [ ] **Orders**: Order history, open orders, cancel functionality
- [ ] **Alerts**: Alert history, acknowledge, mute
- [ ] **Paper Trading**: Configure paper mode, view paper results
- [ ] **Settings**: API credentials, notification preferences, risk limits

### 7.3 API Routes
- [ ] Implement control plane API (see PRD section 12):
  - `/api/v1/strategies/*`
  - `/api/v1/paper/*`
  - `/api/v1/alerts/*`
  - `/api/v1/health`
- [ ] Implement cron endpoints:
  - `/api/cron/reconcile`
  - `/api/cron/risk-snapshot`
- [ ] Secure cron endpoints with `CRON_SECRET`

### 7.4 Real-Time Updates
- [ ] Implement WebSocket or SSE for live updates:
  - Position changes
  - Order status updates
  - Alert notifications
- [ ] Alternative: Polling with SWR/React Query

---

## Phase 8: Notifications System

### 8.1 Notification Abstraction
- [ ] Define notification interface:
  ```typescript
  interface NotificationProvider {
    send(destination: string, message: Message): Promise<Result>;
  }
  ```
- [ ] Implement provider registry

### 8.2 Provider Implementations
- [ ] Email (SendGrid or Postmark):
  - Template-based emails
  - HTML + plain text
- [ ] SMS (Twilio):
  - Critical alerts only
  - Rate limiting
- [ ] Push (Firebase Cloud Messaging):
  - Web push support
  - Mobile push (if app exists)
- [ ] Slack/Discord webhooks (optional)

### 8.3 Notification Delivery
- [ ] Implement delivery queue (BullMQ or Postgres-based)
- [ ] Route alerts to appropriate channels based on severity
- [ ] Track delivery status
- [ ] Handle retries and failures

### 8.4 User Preferences
- [ ] Allow users to configure:
  - Notification channels
  - Severity thresholds per channel
  - Quiet hours
  - Muted strategies/markets

---

## Phase 9: Security Hardening

### 9.1 Credential Security
- [ ] Encrypt API credentials at rest (AES-256)
- [ ] Never log credentials or sensitive headers
- [ ] Implement credential rotation utilities
- [ ] Document secure credential handling procedures

### 9.2 Access Control
- [ ] Enforce RBAC on all API endpoints
- [ ] Require MFA for admin actions:
  - Resume trading after halt
  - Modify risk limits
  - Rotate credentials
- [ ] Implement API rate limiting

### 9.3 Audit Logging
- [ ] Log all significant actions:
  - Strategy changes
  - Order placements
  - Risk limit modifications
  - Login attempts
- [ ] Implement hash chaining for tamper evidence
- [ ] Set up log retention policy

### 9.4 Network Security
- [ ] Configure worker egress allowlist:
  - Polymarket endpoints
  - Neon database
  - Notification providers
- [ ] Enforce TLS everywhere
- [ ] Implement request signing/verification between dashboard and worker

### 9.5 Security Monitoring
- [ ] Track security KPIs:
  - Secret rotation age
  - Auth failure rate
  - Privileged config change frequency
- [ ] Alert on anomalies

---

## Phase 10: Observability & Operations

### 10.1 Metrics Collection
- [ ] Instrument worker with metrics:
  - WebSocket connection status
  - Message throughput
  - Order latency (submit → confirmed)
  - Strategy signals per minute
  - Error rates by type
- [ ] Expose Prometheus endpoint or use OpenTelemetry

### 10.2 Dashboards
- [ ] Create Grafana dashboards (or equivalent):
  - System health overview
  - Trading performance
  - API latency/errors
  - WebSocket connection status

### 10.3 Alerting
- [ ] Configure infrastructure alerts:
  - Worker down
  - WebSocket disconnected > N minutes
  - Database connection issues
  - High error rate

### 10.4 Runbooks
- [ ] Document operational procedures:
  - Worker restart
  - Credential rotation
  - Emergency trading halt
  - Database failover
  - Incident response

---

## Phase 11: Testing

### 11.1 Unit Tests
- [ ] Test Polymarket client functions
- [ ] Test order book calculations
- [ ] Test strategy logic
- [ ] Test risk limit enforcement
- [ ] Test notification routing

### 11.2 Integration Tests
- [ ] Test WebSocket connection handling
- [ ] Test order lifecycle (mock API)
- [ ] Test alert generation and delivery
- [ ] Test database operations

### 11.3 End-to-End Tests
- [ ] Test paper trading flow
- [ ] Test dashboard critical paths
- [ ] Test strategy enable/disable cycle

### 11.4 Load Testing
- [ ] Simulate high message throughput
- [ ] Test order book update performance
- [ ] Test concurrent strategy execution

---

## Phase 12: Documentation & Deployment

### 12.1 Documentation
- [ ] API documentation (OpenAPI/Swagger)
- [ ] Strategy development guide
- [ ] Deployment guide
- [ ] User manual (dashboard usage)
- [ ] Troubleshooting guide

### 12.2 Deployment
- [ ] Deploy Neon database (production branch)
- [ ] Deploy dashboard to Vercel
- [ ] Deploy worker to container platform (Railway, Render, or VPS)
- [ ] Configure environment variables
- [ ] Set up Vercel Cron jobs
- [ ] Configure DNS and SSL

### 12.3 Launch Checklist
- [ ] Verify all credentials are production values
- [ ] Confirm risk limits are set appropriately
- [ ] Test notification delivery
- [ ] Verify WebSocket connections are stable
- [ ] Run through emergency halt procedure
- [ ] Enable monitoring and alerting
- [ ] Start with paper trading mode
- [ ] Gradually enable live trading with small size

---

## Milestone Summary

| Milestone | Phases | Description |
|-----------|--------|-------------|
| M1: Foundation | 1-2 | Repo, DB, API clients ready |
| M2: Worker MVP | 3-4 | Worker running with basic arbitrage strategy |
| M3: Paper Trading | 5 | Full paper trading environment |
| M4: Risk Framework | 6 | Dysfunction detection and alerts |
| M5: Dashboard | 7 | User-facing dashboard deployed |
| M6: Notifications | 8 | Multi-channel alert delivery |
| M7: Production Ready | 9-12 | Security, testing, documentation, deployment |

---

## Recommended Technology Stack

| Component | Recommendation |
|-----------|----------------|
| Language | TypeScript (Node.js 20+) |
| Dashboard | Next.js 14+ (App Router) |
| Database | Neon Postgres + Drizzle ORM |
| Worker Runtime | Node.js with PM2 or Docker |
| Message Queue | BullMQ (Redis) or Postgres SKIP LOCKED |
| Monitoring | Prometheus + Grafana or Vercel Analytics |
| Notifications | Twilio (SMS), SendGrid (Email), FCM (Push) |
| Auth | NextAuth.js or Clerk |
| Testing | Vitest + Playwright |

---

## Risk Mitigation Notes

1. **Start with paper trading** - Never go live until paper results are validated
2. **Conservative risk limits** - Begin with tight limits, loosen as confidence grows
3. **Incremental rollout** - Enable one market/strategy at a time
4. **Manual oversight** - Require human approval for first N live trades
5. **Kill switch accessible** - Ensure emergency halt is always reachable
6. **Backup credentials** - Maintain ability to cancel all orders even if worker dies
