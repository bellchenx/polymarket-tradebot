# Polymarket Trade Bot – Product Requirements Document (PRD)

## 1 Overview

### 1.1 Background
Polymarket is a blockchain‑based prediction market built on the Polygon network.  By December 2025 the platform was re‑admitted to the U.S. via a CFTC‑approved intermediated model that requires U.S. customers to trade through registered brokerages.  Markets are structured around binary “Yes/No” contracts whose share prices range from US $0 to US $1 and the combined value of a **Yes** and **No** share always equals US $1.  Resolving markets pay US $1 per winning share, while losing shares expire worthless.  A hybrid central limit order book (CLOB) matches trades off‑chain for speed and settles them on‑chain for security.  Trading is denominated in USDC and gas fees are minimized via Polygon proxy wallets.

Prediction‑market trading is fast‑moving and high‑risk.  Data from DefiOasis and Polymarket Analytics show that only ~30 % of Polymarket addresses are profitable and a small cohort of traders capture the majority of profits.  Leading strategies involve high‑frequency arbitrage, rapid order execution and disciplined risk controls.  New API features introduced in 2025—such as batch orders, *Fill‑and‑Kill* (FAK) order types, enhanced `get‑book` metadata (min‑order size, neg‑risk, tick‑size), increased rate limits and real‑time data sockets (RTDS)—expand the toolkit available to algorithmic traders.  These developments create an opportunity to build a professional trading bot capable of executing spreads and arbitrage strategies, experimenting safely in paper mode, and detecting when strategies stop working.

### 1.2 Goals
This PRD defines a **Polymarket Trade Bot** that will:

1. **Complete data engine and API for real trades** – provide a robust, low‑latency data and execution layer that ingests market data from multiple Polymarket endpoints (CLOB REST API, WebSocket, Gamma API, Data‑API and RTDS), manages credentials, places, modifies and cancels orders (including batch and FAK types), and monitors positions and trades.
2. **Paper‑money environment & strategy experimentation** – implement a sandbox that replicates the Polymarket order book using historical data and real‑time feeds, allowing users to backtest and run strategies with simulated capital before risking real USDC.
3. **Strategy dysfunction detection & warning framework** – continuously analyse the strategy’s expected profitability, slippage, fill rates, liquidity conditions, cross‑market arbitrage signals and regulatory/oracle risks.  Trigger warnings or automatically pause trading when statistical or structural indicators suggest the strategy has stopped working.

### 1.3 Out‑of‑Scope
- Manual discretionary trading UI; this project focuses on automated programmatic trading and monitoring.
- Non‑Polymarket platforms; cross‑platform arbitrage (e.g., Kalshi) may be considered in the future but is not part of the initial scope.
- High‑frequency co‑location infrastructure.  Low‑latency network optimisation is assumed but not engineered within this project.

## 2 Definitions & Acronyms
- **CLOB** – Central Limit Order Book used by Polymarket for off‑chain matching.
- **Gamma API** – Polymarket’s discovery API for markets, events, tags and profiles.
- **Data‑API** – API providing user data and on‑chain activities such as trades and positions; includes `/trades` and `/activity` endpoints.
- **RTDS (Real‑Time Data Socket)** – WebSocket service streaming real‑time crypto prices and comment events; supports dynamic subscriptions and uses JSON message structure.
- **FAK Order** – *Fill and Kill* order type that fills as many shares as possible immediately and cancels the remainder.
- **Negative Risk (neg‑risk)** – markets labelled as “neg_risk” allow traders to post bids or asks without needing collateral for the full loss; requires additional risk controls.

## 3 Functional Requirements

### 3.1 Data Engine & Real‑Trades API

**3.1.1 Market Data Ingestion**

The engine must integrate multiple Polymarket data sources:

| Source | Description | Requirements |
|-------|------------|-------------|
| **CLOB REST API** | Provides order book (`/books`), order management (`/orders`, `/order`), trades, and historical timeseries endpoints.  A new `get-book` schema (Sept 2025) adds `min_order_size`, `neg_risk` and `tick_size` fields.  The `/trades` and `/activity` endpoints reduce maximum `limit` to 500 and `offset` to 1 000.  API rate limits were increased in May 2025 (e.g., `POST /order` 500 requests per 10 s burst and 3 000 per 10 min). | Implement HTTP clients with configurable rate‑limit handling (automatic throttling and exponential back‑off).  Use `get-book` to collect best bid/ask, `tick_size` and `neg_risk` flags; `min_order_size` must inform order sizing logic.  Support FOK/FAK/limit orders and new batch‑order endpoint (up to 15 trades). |
| **WebSocket (WSS) Channels** | Polymarket’s CLOB provides `user` and `market` channels delivering near‑real‑time updates for orders, trades and price changes.  A September 2025 migration changed the price‑change schema to include best bid/ask and moved `asset_id` inside each price change object. | Subscribe to market channels for all tracked assets; handle `initial_dump` messages (enabled by default from May 28 2025).  Parse the new price‑change message and update local order book state.  Re‑authenticate on reconnect and respect unlimited subscription token counts. |
| **Gamma API** | Used for discovery of markets and events.  Supports fetching markets by slug, tag or event with pagination (`order=id`, `limit`, `offset`, `closed=false`). | Implement functions to periodically fetch and cache active markets by tags (e.g., “Crypto,” “Politics”) and filter by liquidity or resolution date.  Use the events endpoint to discover new markets and maintain a local catalogue. |
| **Data‑API** | Exposes user and market data, including trades and activities.  The `Get Trades` endpoint returns trades across markets or users with fields such as side, asset, size, price, timestamp and title. | Use the Data‑API to query historical trades for backtesting and to monitor user trades when replicating strategies (e.g., copy trading).  Support pagination and abide by lowered limit/offset values (Aug 2025 update). |
| **RTDS** | Streams real‑time crypto prices and comment events; supports dynamic subscription management and requires CLOB or Gamma authentication. | Provide a WebSocket client for RTDS.  Use this feed for up‑to‑the‑second price baselines (e.g., Bitcoin and Ethereum) to measure slippage between Polymarket and external markets. |

**3.1.2 Credentials & Authentication**

- **API Key Derivation:**  Users must derive API keys from their wallet’s private key by exporting the private key and sending a request to `{clob-endpoint}/auth/derive-api-key` with their address and nonce; the endpoint returns an API key, secret and passphrase.  Provide tooling (command‑line and web UI) to derive keys securely and store them in encrypted configuration files or secure key vaults.  Emphasize that private keys should *never* be committed to source control.
- **Proxy Wallet & Funding:**  The engine must create or import a Polygon proxy wallet and ensure USDC is funded before placing orders.  Include helper functions to check balances, deposit/withdraw and request allowances.  For U.S. users, integrate with QCEX’s intermediated model.
- **Authentication for WSS/RTDS:**  Manage API credentials to sign WebSocket subscribe messages; re‑authenticate on connection drops.  For RTDS, support both CLOB and Gamma authentication types.

**3.1.3 Order Management & Execution**

- **Order Types:**  Support limit orders, market orders (via crossing the spread), FAK and FOK.  Implement a wrapper to submit batch orders (up to 15 orders per request) as per the Aug 21 2025 update.
- **Risk Checks:**  Before sending an order, verify: (a) sufficient USDC balance; (b) price does not violate `tick_size` increments; (c) size ≥ `min_order_size`; (d) market not flagged as `neg_risk` unless the strategy explicitly supports negative risk.  Implement pre‑trade margin checks and slippage limits.
- **Position & Trade Tracking:**  Maintain a local ledger of open positions and completed trades.  Use the user WebSocket channel for immediate updates on order status and the Data‑API for reconciliation.  Provide functions to query positions grouped by market, expiry and outcome.
- **Batch Execution & Throttling:**  Consolidate multiple trades into a batch request to reduce latency.  Respect API rate limits; throttle requests and queue orders when necessary.

**3.1.4 Data Persistence & Logging**

- **Database Schema:**  Design a database (e.g., PostgreSQL or MongoDB) to store: market metadata (IDs, resolution date, tags), order book snapshots, trades, positions, strategy parameters and performance metrics.  For high‑frequency data such as tick updates, use time‑series storage (e.g., TimescaleDB, InfluxDB) with retention policies.
- **Audit Logs:**  Record all API requests/responses and trading actions for compliance and debugging.  Include hashed versions of orders (Polymarket messages include `hash` fields).
- **Monitoring:**  Expose metrics (latency, message throughput, error rates) via Prometheus or OpenTelemetry.  Integrate with Grafana and alert on anomalies.

### 3.2 Paper Money & Strategy Experimentation Environment

**3.2.1 Simulation Modes**

- **Historical backtest:** replay a time series of order book snapshots and trades to test strategies.  Use Data‑API, historical timeseries endpoints and recorded WebSocket feeds.
- **Live paper trading:** subscribe to real‑time market data (WSS and RTDS) but place simulated orders and update positions locally.
- **Hybrid mode:** place real orders with a small allocation while simulating larger size to estimate slippage and fill probability.

**3.2.2 Order Book Emulator**

- Maintain an in‑memory order book identical in structure to Polymarket’s aggregated book.
- Support matching logic for limit orders, FAK and marketable limit orders.
- Model transaction costs and fees.

**3.2.3 Experiment Management**

- Version strategies and parameters; store experiment metadata and results.
- Support A/B testing of strategy variants on the same market.

### 3.3 Strategy Dysfunction Detection & Warning Framework

**3.3.1 Key Risk Indicators (KRIs)**

Monitor the following KRIs in real time:

1. **Partial Fill Risk:**
   - When executing the “both legs under $1” arbitrage, calculate the probability that both sides fill.  If partial fills increase beyond a threshold, signal that market liquidity is insufficient; partial fills can create negative expected value.

2. **Liquidity Risk:**
   - Measure order book depth at top N price levels; compare to open position size.  If available depth falls below a multiple of our position (e.g., 3× open position), warn or reduce size.

3. **Spread/Arbitrage Risk:**
   - For dual‑outcome arbitrage, track the frequency that `p_U + p_D < threshold`; if occurrences decline significantly, the strategy may be arbitraged away.

4. **Volatility Regimes:**
   - Monitor short‑term realised volatility (`σ_t`) of underlying assets (e.g., BTC) via RTDS or external price feeds.  Use regression or thresholds to estimate the relationship between volatility and mispricing.

5. **Regulatory & Resolution Risk:**
   - Track changes to market rules, resolution criteria or CLOB schema; integrate with Polymarket’s changelog to detect breaking changes.  When a breaking change is announced, the system should pause trading until updated.
   - Monitor oracles and resolution statuses.  Delay entering markets with ambiguous resolution.

6. **Performance Drift:**
   - Calculate rolling Sharpe ratio and cumulative PnL for each strategy.  If performance degrades below a predetermined threshold or diverges significantly from backtest statistics, trigger an alert.

**3.3.2 Alerting & Safety Actions**

- **Alert Types:**  Info (log only), Warning (notify user), Critical (halt trading).  Notifications can be delivered via email, Slack/Discord or mobile push.
- **Automated Safeguards:**  On critical alerts, automatically cancel open orders, close positions at market, and switch to paper mode.  Require manual confirmation to resume live trading.
- **Circuit Breakers:**  Implement max daily loss, max consecutive losses and max position size limits.  Exceeding a limit triggers a trading halt.

## 4 Mathematical Framework & Risk Analysis

### 4.1 Deterministic Profit Model

For a binary market with outcomes **U** (Up) and **D** (Down), let the executed prices be \(\tilde p_U\) and \(\tilde p_D\).  Buying one share of each yields cost \(C = \tilde p_U + \tilde p_D + f\) (where \(f\) is the per‑share fee) and deterministic payoff \(1\) at resolution (assuming outcomes are exhaustive).  The per‑share **profit** is
\[ g = 1 - \tilde p_U - \tilde p_D - f. \]
To be profitable \(g>0\), the combined price plus fees must be < 1.  The **return on capital** per bundle is \(g / (\tilde p_U + \tilde p_D + f)\).

### 4.2 Position Sizing & Order‑Book Depth

Because order books have finite depth, average execution price functions \(P_U(q)\), \(P_D(q)\) depend on size \(q\).  Total cost is \(C(q)=q (P_U(q) + P_D(q)) + F(q)\).  For fee rate \(\alpha\), \(F(q)=\alpha q (P_U(q)+P_D(q))\).  The strategy should increase \(q\) until marginal cost satisfies
\[p_U^{\text{marg}}(q) + p_D^{\text{marg}}(q) \ge \frac{1}{1+\alpha}.\]
This ensures the last share added has non‑negative expected profit.

### 4.3 Execution & Slippage Risk

Execution risk arises from slippage \(\Delta\) such that \(\tilde p_U + \tilde p_D = s_0 + \Delta\), where \(s_0\) is the quoted combined price.  Expected profit becomes \(1 - s_0 - f - \mathbb{E}[\Delta]\).  If slippage distribution \(\Delta\) has mean \(\mu_\Delta\) and standard deviation \(\sigma_\Delta\), the probability of loss when targeting cushion \(c = 1 - s_0 - f\) is \(\Pr(\Delta > c)\).  The strategy must choose threshold \(s_0\) such that \(c\) is several standard deviations above \(\mu_\Delta\).

### 4.4 Partial Fill Risk

If the strategy attempts to buy \(q\) shares on both sides but only one side fills (due to low liquidity or FOK), it is left with directional exposure.  Let \(I_U\) and \(I_D\) indicate whether U or D filled.  Four scenarios exist:
- **Both filled (\(I_U=I_D=1\))**: deterministic profit as above.
- **Only U filled**: PnL is \(q (X_U - \tilde p_U) - F\).  If the true probability \(\pi\approx\tilde p_U\), expected value ≈ –\(f\); partial fills are usually negative EV because you become the liquidity provider someone else picks off.
- **Only D filled**: similar negative EV.
- **Neither filled**: no trade.

The bot should minimise partial fill risk using FAK orders and by sizing orders within available depth.

### 4.5 Settlement & Oracles

Outcomes pay \(1\) only if the market resolves unambiguously; if a tie or invalid resolution occurs with probability \(\rho\) and refund rate \(r'\), expected payoff per bundle is \((1-\rho) + \rho r'\).  The strategy must subtract \(\rho (1-r')\) from the cushion.

### 4.6 Additional Risks

- **Smart Contract Risk:**  Polymarket uses smart contracts on Polygon; vulnerabilities could lead to loss of funds.
- **Regulatory Risk:**  Regulatory enforcement may impact market availability and platform operations; U.S. traders must trade via intermediaries and abide by KYC.
- **Oracle Failure:**  Incorrect or delayed resolution can cause mis‑payouts.
- **Liquidity Crunch:**  Thin markets lead to wide spreads and high slippage; dual‑outcome arbitrage relies on the existence of spreads and may disappear as markets become efficient.
- **Binary Volatility:**  Unpredictable events can cause sudden price jumps, increasing slippage and adverse selection.
- **Capital Lock‑Up:**  Funds are locked until market resolution; trading many long‑dated markets reduces liquidity for new opportunities.
- **Stablecoin Risk:**  USDC de‑pegging or bridge risk may affect capital.

## 5 Non‑Functional Requirements

- **Performance & Latency:**  The data engine should process order‑book updates and send orders within < 200 ms round‑trip to capitalise on high‑frequency opportunities.  Use asynchronous I/O and WebSockets for concurrency.
- **Scalability:**  Design modular connectors for new data feeds.  Support horizontal scaling across multiple markets and strategies.
- **Security:**  Encrypt all stored credentials; use hardware security modules where possible.  Implement rate limiting and input validation.
- **Compliance:**  Ensure the bot respects geographic restrictions.  Incorporate KYC/AML checks when required and maintain audit logs.
- **Usability:**  Provide clear documentation and configuration examples.  Warnings and strategy‑state explanations should be understandable to non‑technical traders.

## 6 Future Enhancements

- **Cross‑Market Arbitrage:**  Integrate additional prediction platforms (Kalshi, Betfair) to exploit price discrepancies.
- **AI‑Powered Trading:**  Adopt AI agents (e.g., RAG‑based analysis of news and social sentiment) to generate predictive signals and allocate capital across markets.
- **On‑chain Risk Transfer:**  Use derivatives or hedging instruments to mitigate directional risk in partial fills.
- **Mobile Interface & Notifications:**  Provide a mobile app or push notifications to keep users updated on strategy status and risk alerts.
- **Community Strategies Marketplace:**  Allow traders to share and monetise their strategies, similar to copy trading bots.

## 7 Conclusion

This PRD defines a comprehensive architecture for a Polymarket trading bot that integrates official APIs, provides a sophisticated simulation environment, and incorporates real‑time risk monitoring.  By combining deterministic arbitrage logic with dynamic market data and robust risk analysis, the platform aims to capture the narrow spreads available in prediction markets while protecting capital through discipline and transparency.  The success of the bot will depend on continuous monitoring of liquidity, regulatory updates and technology changes.  Implementation should proceed iteratively—beginning with core data ingestion and order execution, expanding into simulation and experimentation, and culminating in sophisticated strategy‑health diagnostics and alerts.


## 8 Technical Reference: Polymarket API Formats (CLOB, WSS, RTDS, Gamma, Data-API)

> This section is a *developer-facing* appendix that captures practical request/response formats and message schemas you’ll need to implement the bot. Prefer using Polymarket’s official TypeScript/Python clients where possible; use these formats when you need to go “raw HTTP” or validate what the clients are doing.

### 8.1 CLOB Base URLs and High-Level Endpoints

Polymarket documentation generally expresses endpoints as:

- REST: `https://<clob-endpoint>/<path>`
- Example host used across docs: `https://clob.polymarket.com`
- Websocket (CLOB): `wss://<clob-wss-endpoint>` (see WSS Overview in docs)
- RTDS (Real-Time Data Stream): a separate WebSocket service (see RTDS Overview in docs)

Core REST paths you will use (representative, not exhaustive):

- Auth / API key management  
  - `POST {clob-endpoint}/auth/api-key` (create API credentials)  
  - `GET  {clob-endpoint}/auth/derive-api-key` (derive API credentials)

- Orders  
  - `POST {clob-endpoint}/order` (place single order)  
  - `POST {clob-endpoint}/orders` (place multiple orders — up to 15 per request)  
  - `DELETE {clob-endpoint}/order` or `DELETE {clob-endpoint}/orders` (cancel, depending on client method)

- Market data (commonly via client “public methods” or REST)  
  - Order book snapshots (`getBook`, `getBooks`)  
  - Trades (`getTrades`, `getTradesPaginated`)  
  - Market metadata / status endpoints

Practical note: many teams implement **REST for actions** (place/cancel orders) and **WSS for state** (order/trade/book deltas).

### 8.2 Authentication Headers (L1 and L2)

#### L1 (private-key / EIP-712) headers
Used to create/derive API keys and for certain signing flows.

Required headers (L1 REST):
- `POLY_ADDRESS`: Polygon signer address
- `POLY_SIGNATURE`: EIP-712 signature
- `POLY_TIMESTAMP`: current UNIX timestamp
- `POLY_NONCE`: nonce (default `0`)

EIP-712 typed data (conceptual):
- Domain: `ClobAuthDomain`, version `1`, chainId `137` (Polygon)
- Message: `{ address, timestamp, nonce, message }` with message string:
  `"This message attests that I control the given wallet"`

Implementation references:
- Official Polymarket TypeScript client (`@polymarket/clob-client`)
- Official Polymarket Python client (`py-clob-client`)

Operational pitfall:
- **Clock skew** can cause intermittent `Unauthorized/Invalid api key` errors if your `POLY_TIMESTAMP` drifts. Ensure NTP sync on all worker hosts.

#### L2 (API-key / HMAC-SHA256) headers
Used for trading and order management.

Required headers (L2 REST):
- `POLY_ADDRESS`: Polygon signer address
- `POLY_SIGNATURE`: HMAC-SHA256 signature for the request
- `POLY_TIMESTAMP`: current UNIX timestamp
- `POLY_API_KEY`: user’s API key (`apiKey`)
- `POLY_PASSPHRASE`: user’s passphrase (`passphrase`)

`POLY_SIGNATURE` is an HMAC-SHA256 computed using the user’s `secret` and a canonical representation of `(method, requestPath, timestamp, body)` (the exact canonicalization is implemented in the official clients).

Implementation references:
- `createL2Headers()` in `@polymarket/clob-client`
- `Polymarket/clob-client-l2-auth` repo (standalone example that builds headers and calls a REST endpoint)

### 8.3 Order Placement: Request Body Shape (POST /order)

Docs describe “all orders are limit orders,” and “market orders” are implemented by placing a marketable limit order.

Representative request body fields for `POST /<clob-endpoint>/order`:

```json
{
  "order": {
    "salt": "0x...",
    "maker": "0x...",
    "signer": "0x...",
    "taker": "0x0000000000000000000000000000000000000000",
    "tokenId": "7132104...92563",
    "makerAmount": "1000000000",
    "takerAmount": "500000000",
    "expiration": "0",
    "nonce": "0",
    "feeRateBps": "0",
    "side": "BUY"
  },
  "owner": "0x...",
  "orderType": "GTC"
}
```

Notes:
- The `order` struct is *signed* locally by the user wallet/signer (clients do this).
- `tokenId` corresponds to the outcome asset.
- `orderType` is commonly `GTC` (good-til-cancelled); docs also describe Fill-and-Kill behavior (FAK) at the client level.
- For batch orders: `POST /orders` with up to 15 orders.

### 8.4 Market Channel (WSS): Order Book and Price Deltas

You will rely heavily on the **market channel** to avoid polling.

Key message types:
- `book`: full snapshot of aggregated top levels (bids/asks arrays of `{price,size}`), emitted on first subscribe and when trades affect the book
- `price_change`: incremental update when orders are placed/cancelled  
  - **Breaking change (Sept 15, 2025):** `price_change` includes `best_bid` and `best_ask` per change; `asset_id` is included inside each PriceChange object
- `best_bid_ask`: best bid/ask + spread (behind `custom_feature_enabled`)
- `last_trade_price`: prints last match price/size/side
- `tick_size_change`: tick size changes when price approaches extremes
- `new_market`, `market_resolved`: lifecycle events

Representative `price_change` payload:

```json
{
  "event_type": "price_change",
  "market": "0x...",
  "timestamp": "1757908892351",
  "price_changes": [
    {
      "asset_id": "7132104...92563",
      "price": "0.5",
      "size": "200",
      "side": "BUY",
      "hash": "56621a...",
      "best_bid": "0.5",
      "best_ask": "1"
    }
  ]
}
```

### 8.5 User Channel (WSS): Order and Trade State

Only the `user` channel requires auth. It uses the same trio of credentials:
- `apikey`, `secret`, `passphrase`

This channel provides:
- order status changes (open/partial/filled/cancelled)
- trade execution notifications

Design rule:
- **WSS user channel is your source of truth for “what actually happened”**, while REST/Data-API are for reconciliation and backfill.

### 8.6 RTDS Crypto Prices: Subscription and Message Format

RTDS is a separate WebSocket service that can stream crypto prices.

Two relevant topics:
- Binance source: `topic="crypto_prices"`, `type="update"`, optional `filters="solusdt,btcusdt,ethusdt"`
- Chainlink source: `topic="crypto_prices_chainlink"`, `type="*"`, optional JSON filters like `{"symbol":"eth/usd"}`

Subscribe message (Binance source):

```json
{
  "action": "subscribe",
  "subscriptions": [
    { "topic": "crypto_prices", "type": "update", "filters": "btcusdt,ethusdt" }
  ]
}
```

Update message:

```json
{
  "topic": "crypto_prices",
  "type": "update",
  "timestamp": 1753314064237,
  "payload": {
    "symbol": "btcusdt",
    "timestamp": 1753314088395,
    "value": 67234.5
  }
}
```

### 8.7 Gamma API and Data-API (Discovery + Historical/Account Data)

**Gamma API** is used for market discovery:
- Pull “active markets,” filter by tags, liquidity, close-time, etc.
- Use paginated `limit/offset` query patterns.

**Data-API** is used for:
- trades & activity history
- reconciliation of fills vs local ledger
- builder-program analytics (optional)

PRD implication:
- treat Gamma as *catalog*, CLOB WSS as *real-time microstructure*, Data-API as *historical & reconciliation*.

---

## 9 Deployment Architecture: Vercel + Neon (Recommended Production Shape)

### 9.1 Why split “Dashboard/API” from “Trading Worker”
Vercel serverless/edge is great for:
- Dashboard UI
- authenticated API gateway endpoints
- cron-driven periodic jobs (PnL snapshots, nightly reports, health checks)

But the trading engine needs:
- long-lived WebSockets (CLOB market/user, RTDS)
- continuous event processing
- consistent low-latency execution loops

**Recommendation:** run the trading engine as a separate always-on worker (container/VM). Vercel hosts the product UI and control plane.

### 9.2 Reference System Topology

**Vercel (Next.js)**
- `/app` Dashboard (strategy config, positions, alerts)
- `/api/*` Control plane endpoints
- Vercel Cron → hits `/api/cron/*` tasks
- Webhooks receiver endpoints (optional)

**Neon (Postgres)**
- Core relational data: users, strategies, orders, fills, alerts
- Time series tables for derived metrics (minute bars, spread stats)
- Use branching for preview/dev vs prod

**Trading Worker (Node/Python container)**
- Connect to CLOB WSS (market + user) and RTDS
- Maintain in-memory orderbooks and strategy state
- Place/cancel orders via CLOB REST
- Write event-sourced records to Neon
- Emits alerts/notifications via notification service

**Message/Job Layer (optional but recommended)**
- Redis (BullMQ) / Cloud queues / Postgres-based queue
- Decouple “alert generation” from “delivery”
- Rate-limit notification sending

### 9.3 Neon connection strategy (serverless-safe)
Use **pooled** connection strings for serverless request bursts, and keep an **unpooled** connection string for migrations/long transactions.

Suggested env layout:
- `DATABASE_URL` → pooled connection (app runtime)
- `DATABASE_URL_UNPOOLED` → direct connection (migrations)

Implementation notes:
- Enable TLS (`sslmode=require`).
- Avoid creating too many concurrent connections from serverless routes; pool aggressively.
- In the trading worker, you can keep a small fixed pool (e.g., 5–20 connections) for write-heavy ingest.

### 9.4 Vercel Cron jobs (for supervision and reporting)
Use Vercel Cron for:
- periodic risk snapshots
- “strategy dysfunction” statistical tests
- stale WebSocket detection (worker heartbeat)
- nightly reconciliation vs Data-API

Security:
- protect cron endpoints with a shared secret header (e.g., `CRON_SECRET`) and reject unauthenticated calls.

---

## 10 Notifications: Phone, Push, and Escalation

The system should support **multi-channel alert delivery** with a single internal abstraction:

- **Email** (baseline): SendGrid/Postmark
- **SMS** (critical only): Twilio
- **Push Notifications**:
  - Firebase Cloud Messaging (Android + web push)
  - Apple APNs (iOS) — directly or via Expo
  - Expo Push (simplifies cross-platform RN apps)

### 10.1 Twilio SMS (critical alerts)
Representative API:
- `POST /2010-04-01/Accounts/{AccountSid}/Messages.json`
- Params: `To`, `From`, `Body` (+ optional `StatusCallback`)

Policy:
- Use SMS only for `Critical` (trading halted, max loss hit, auth failure, exchange outage)
- Rate limit and dedupe (no alert storms)

### 10.2 FCM (Firebase Cloud Messaging) HTTP v1
Representative call:
- `POST https://fcm.googleapis.com/v1/projects/{projectId}/messages:send`
- Body: `message` with `token` or `topic`, and `notification` + `data`

Example structure:

```json
{
  "message": {
    "token": "<device-token>",
    "notification": { "title": "Trading Halted", "body": "Max daily loss exceeded." },
    "data": { "strategyId": "strat_123", "severity": "critical" }
  }
}
```

Auth:
- OAuth2 service account (server-to-server).

### 10.3 Expo Push (fastest path to iOS+Android notifications)
If you plan a React Native app quickly, Expo push is often the highest-leverage option:
- The client registers an Expo push token with your backend.
- Your server sends JSON payloads to Expo’s push endpoint.

### 10.4 Notification data model (Neon)
Minimum tables:
- `notification_destinations` (user_id, channel, address/token, verified_at, muted, severity_threshold)
- `alerts` (id, strategy_id, severity, code, title, body, context_json, created_at)
- `alert_deliveries` (alert_id, destination_id, provider_message_id, status, sent_at, error)

---

## 11 Security Controls and “Security Measurements” (What we measure and enforce)

### 11.1 Threat model (practical, trading-bot specific)

Key assets:
- Wallet private key (L1 signing)
- CLOB API credentials (L2: apiKey/secret/passphrase)
- Strategy parameters (edge, thresholds)
- Order placement authority (execution endpoints)
- User PII (phone/email) for notifications

Typical threats:
- Secrets leakage (repo, logs, env dumps)
- Worker compromise (RCE → credential exfil)
- Credential replay / timestamp manipulation
- Malicious config changes (disable risk limits, raise size)
- Data poisoning (fake markets, incorrect mapping)

### 11.2 Non-negotiable controls
1. **Never store L1 private keys in the database.**  
   - Best: local signing (user machine) + remote execution via signed intents, *or* HSM/KMS-backed signing.
   - If you must store a key (not recommended), encrypt with KMS, restrict decryption to a single service identity, and require manual “unlock” to trade.

2. **Separate “control plane” and “execution plane”.**  
   - Vercel APIs can configure strategies, but cannot directly sign/submit orders.
   - The trading worker holds execution capability and enforces hard risk limits (cannot be overridden by UI).

3. **Immutable risk limits (kill switch).**  
   - Hard caps: `max_daily_loss`, `max_position_notional`, `max_order_rate`, `max_open_orders`
   - If breached: auto-cancel, de-risk, and require manual reset with MFA.

4. **Secrets hygiene**
   - Vercel: Environment variables only, never in client bundle.
   - Rotate L2 secrets on a schedule; rotate notification provider keys (Twilio, FCM) as well.

5. **Request validation + replay protection**
   - Validate timestamps (e.g., reject if > N seconds skew).
   - Use idempotency keys for order placement where possible (your side), and store request hashes.

### 11.3 Security measurements (KPIs you track continuously)
You can’t manage what you don’t measure. Track at least:

- **Secret Rotation Age**: days since each credential was rotated (L2, Twilio, FCM, DB)
- **Auth Failure Rate**: % of REST/WSS calls failing auth (spikes can indicate clock skew or credential compromise)
- **Privileged Config Changes**: count of strategy parameter changes; alert on unusual frequency or after-hours changes
- **Order Rate Anomalies**: z-score of orders/minute vs baseline
- **Kill-Switch Activations**: count + root cause tags
- **Data Integrity Checks**: % of events that fail schema validation (can indicate breaking API changes)
- **Notification Delivery SLO**: p95 time-to-deliver for critical alerts

### 11.4 Secure-by-default engineering checklist
- Enforce RBAC: `viewer`, `operator`, `admin`
- MFA for admin actions (rotate keys, resume trading after halt)
- Audit log append-only table with hash chaining (tamper-evident)
- No secrets in logs; redact headers and request bodies by default
- Dependency scanning + lockfiles + renovate; signed commits recommended
- Network egress allowlist on the worker (only Polymarket endpoints, Neon, notification providers)
- Rate limiting on public APIs and strict CORS

---

## 12 PRD Addendum: Internal API Endpoint Formats (Control Plane)

This is the suggested internal REST surface for your bot project (Next.js API routes). It is intentionally boring.

### 12.1 Auth + user
- `POST /api/v1/auth/login` (session creation)
- `POST /api/v1/auth/logout`
- `GET  /api/v1/me`

### 12.2 Strategy management
- `POST /api/v1/strategies` (create)
- `GET  /api/v1/strategies`
- `GET  /api/v1/strategies/:id`
- `PATCH /api/v1/strategies/:id` (update params)
- `POST /api/v1/strategies/:id/enable`
- `POST /api/v1/strategies/:id/disable`

### 12.3 Paper environment
- `POST /api/v1/paper/run` (start sim session)
- `POST /api/v1/paper/stop`
- `GET  /api/v1/paper/results?sessionId=...`

### 12.4 Execution (admin only; usually worker-internal)
- `POST /api/v1/exec/order` (enqueue placement intent)
- `POST /api/v1/exec/cancel`
- `POST /api/v1/exec/flatten` (close positions)

### 12.5 Alerts
- `GET  /api/v1/alerts?strategyId=...`
- `POST /api/v1/alerts/ack`
- `POST /api/v1/alerts/mute`

### 12.6 Health + supervision
- `GET  /api/v1/health`
- `POST /api/v1/worker/heartbeat`
- `POST /api/cron/reconcile` (cron-protected)
- `POST /api/cron/risk-snapshot` (cron-protected)

---

## 13 Implementation Notes: Where strategy-risk math meets engineering

### 13.1 “Volatility compression” entry timing
The screenshot strategy narrative you shared depends on *microstructure regimes*:
- spreads widen when market makers are absent and retail guesses direction
- spreads compress as liquidity returns or as volatility changes

Engineering implication:
- compute spread and depth features in real time:
  - spread = best_ask - best_bid
  - depth@k = cumulative size within k ticks
  - imbalance = (bidDepth - askDepth) / (bidDepth + askDepth)

Trigger “enter both legs” only when:
- combined best prices give cushion: `p_yes + p_no + fees < 1 - cushion_min`
- depth@k is sufficient for your desired size
- partial-fill probability estimate is low (based on recent fill stats)

### 13.2 “Strategy dysfunction” is mostly about detecting a regime shift
Implement as layered detection:
- **hard rules** (halt if spreads disappear, if fill rate drops, if slippage spikes)
- **statistical drift** (CUSUM / EWMA control charts on edge, slippage, fill latency)
- **structural changes** (API schema change, tick size change, neg-risk markets)

---

### References (implementation-oriented)
- Official `@polymarket/clob-client` (TypeScript) and `py-clob-client` (Python)
- Polymarket `real-time-data-client` (TypeScript) for RTDS topic/type schemas
- Polymarket `clob-client-l2-auth` for standalone L2 header generation example
- Third-party TypeScript SDKs exist (evaluate carefully; prefer official clients)
- Notification providers: Twilio SMS, Firebase Cloud Messaging, Apple APNs, Expo Push

