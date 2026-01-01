# Architecture Review: Polymarket Trade Bot

This document reviews the PRD and implementation plan against industry best practices, research findings, and real-world trading bot architectures.

---

## Executive Summary

The current PRD and implementation plan are **comprehensive but over-engineered** for an initial release. Based on research into successful trading bot architectures, prediction market integrations, and 2024-2025 industry trends, I recommend a **simplified modular monolith** approach that can be incrementally expanded.

### Key Findings

| Area | Current Plan | Recommendation | Rationale |
|------|--------------|----------------|-----------|
| Architecture | Distributed (Vercel + Worker + Neon) | Modular Monolith → Gradual separation | 61% of enterprises adopted microservices, but 29% returned to monoliths due to complexity |
| Language | TypeScript (Node.js) | TypeScript for MVP, Rust for latency-critical paths later | Rust shows 2x better latency, but Node.js enables faster iteration |
| Database | PostgreSQL + TimescaleDB | SQLite (dev) → PostgreSQL (prod) | Eliminate complexity until scale demands it |
| Phases | 12 phases, 200+ tasks | 4 phases, ~60 tasks | Ship arbitrage strategy in weeks, not months |

---

## 1. Architecture Critique

### 1.1 Over-Separation Problem

**Current design splits**:
- Dashboard (Vercel serverless)
- Trading Worker (Container)
- Database (Neon)
- Message Queue (Redis/BullMQ)

**Problem**: This introduces network latency, operational complexity, and multiple failure points before you've validated the core strategy works.

**Research evidence**:
> "Below 10 developers, monoliths perform better and Docker adds complexity without clear benefits." — [Foojay 2025](https://foojay.io/today/monolith-vs-microservices-2025/)

> "Shopify's modular monolith handles 30TB/minute during Black Friday, exemplifying scalability readiness." — [HackerNoon](https://hackernoon.com/modular-monoliths-the-future-of-efficient-software-architecture-in-fintech-payment-systems)

### 1.2 Vercel Limitations for Trading

Vercel is **not suitable** for the trading worker:

| Constraint | Vercel Limit | Trading Requirement |
|------------|--------------|---------------------|
| Function duration | 5-15 min max | 24/7 WebSocket connections |
| WebSocket | Not natively supported | Required for CLOB + RTDS |
| Cold starts | 50-500ms | Unacceptable for arbitrage |
| Scaling to zero | Automatic | Need persistent state |

> "Vercel scales your functions down to zero when there are no incoming requests." — [Vercel Docs](https://vercel.com/docs/functions/limitations)

**Recommendation**: Use Vercel only for the dashboard (if needed at all). The trading engine must run on a persistent server.

### 1.3 Recommended Architecture: Unified Process

```
┌─────────────────────────────────────────────────────────────┐
│                    SINGLE PROCESS (Node.js/Bun)             │
├─────────────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐  │
│  │   Modules   │  │   Modules   │  │      Modules        │  │
│  ├─────────────┤  ├─────────────┤  ├─────────────────────┤  │
│  │ API Clients │  │  Strategies │  │   Risk & Alerts     │  │
│  │ - CLOB REST │  │ - Arbitrage │  │ - Circuit Breakers  │  │
│  │ - CLOB WSS  │  │ - Market    │  │ - KRI Monitoring    │  │
│  │ - RTDS      │  │   Making    │  │ - Notifications     │  │
│  │ - Gamma     │  │ - Custom    │  │                     │  │
│  └─────────────┘  └─────────────┘  └─────────────────────┘  │
│                                                             │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐  │
│  │  Execution  │  │   State     │  │   Admin API         │  │
│  │   Engine    │  │  Manager    │  │  (Optional HTTP)    │  │
│  │ - Order Mgr │  │ - Positions │  │ - /health           │  │
│  │ - Throttler │  │ - Orders    │  │ - /strategies       │  │
│  │ - Validator │  │ - Books     │  │ - /halt             │  │
│  └─────────────┘  └─────────────┘  └─────────────────────┘  │
├─────────────────────────────────────────────────────────────┤
│                     SQLite / PostgreSQL                     │
└─────────────────────────────────────────────────────────────┘
```

**Benefits**:
- Zero network latency between components
- Single deployment unit
- Easier debugging and testing
- Can extract services later when needed

---

## 2. Technology Stack Reassessment

### 2.1 Language Choice

| Factor | Node.js/TypeScript | Rust | Python |
|--------|-------------------|------|--------|
| Development speed | ★★★★★ | ★★☆☆☆ | ★★★★☆ |
| Latency | ~3.2ms | ~1.5ms | ~5ms+ |
| GC pauses | Yes | No | Yes |
| Polymarket SDK | Official TS client | None | Official py-clob-client |
| Ecosystem | Excellent | Growing | Excellent |

**Recommendation**: Start with **TypeScript/Bun** for rapid iteration. The 1-2ms latency difference won't matter until you're competing with HFT firms. If latency becomes critical, rewrite hot paths in Rust using N-API bindings.

> "If you need maximum performance, memory safety, and concurrency, especially for CPU-bound tasks, Rust is your best bet." — [DEV Community](https://dev.to/hamzakhan/rust-vs-nodejs-vs-go-performance-comparison-for-backend-development-2g69)

### 2.2 Database Simplification

**Current plan**: PostgreSQL + TimescaleDB + Neon

**Problems**:
- TimescaleDB adds operational complexity
- Neon introduces network latency for every query
- Overkill for initial trading volumes

**Recommendation**:

| Phase | Database | Rationale |
|-------|----------|-----------|
| Development | SQLite (better-sqlite3) | Zero setup, synchronous, fast |
| Production (low volume) | SQLite | Good for <10K trades/day |
| Production (scale) | PostgreSQL (local or managed) | When you need concurrent writes |

SQLite handles millions of reads/sec and tens of thousands of writes/sec. You won't need more until you're printing money.

### 2.3 Remove Unnecessary Components

| Component | Current Plan | Recommendation |
|-----------|--------------|----------------|
| Message Queue (Redis/BullMQ) | Yes | Remove — use in-process queues |
| Vercel Dashboard | Yes | Remove — CLI + simple web UI is enough |
| TimescaleDB | Yes | Remove — regular tables with indexes |
| Prometheus/Grafana | Yes | Defer — use structured logs initially |
| Multiple notification providers | Twilio + FCM + SendGrid | Start with Discord/Slack webhook only |

---

## 3. Revised Implementation Plan

### Phase 1: Core Engine (Week 1-2)

**Goal**: Execute one arbitrage trade on paper

```
/src
  /clients
    clob-rest.ts      # HTTP client with rate limiting
    clob-ws.ts        # WebSocket for market + user channels
    gamma.ts          # Market discovery
  /core
    order-book.ts     # In-memory book management
    position.ts       # Position tracking
    execution.ts      # Order placement + validation
  /strategies
    dual-outcome.ts   # p_yes + p_no < 1 arbitrage
  /db
    schema.ts         # SQLite schema (markets, orders, positions)
    queries.ts        # Prepared statements
  index.ts            # Main entry point
  config.ts           # Environment + strategy params
```

**Deliverables**:
- [ ] Connect to CLOB WebSocket, maintain order book
- [ ] Implement dual-outcome arbitrage signal generation
- [ ] Paper trade execution (log trades, don't send)
- [ ] SQLite persistence of trades and positions

### Phase 2: Live Trading + Risk (Week 3-4)

**Goal**: Execute real trades with safety controls

**Deliverables**:
- [ ] L2 authentication and order placement
- [ ] Pre-trade validation (balance, tick size, min size)
- [ ] Circuit breakers (max loss, max position)
- [ ] Kill switch (cancel all, flatten)
- [ ] Basic CLI for monitoring and control

### Phase 3: Monitoring + Alerts (Week 5-6)

**Goal**: Know when things go wrong

**Deliverables**:
- [ ] KRI calculations (fill rate, spread availability, performance drift)
- [ ] Alert generation with severity levels
- [ ] Discord/Slack webhook notifications
- [ ] Structured logging (JSON) for debugging

### Phase 4: Polish + Scale (Week 7+)

**Goal**: Production hardening

**Deliverables**:
- [ ] Simple web dashboard (optional, can use CLI)
- [ ] Historical backtest mode
- [ ] Multi-strategy support
- [ ] PostgreSQL migration (if needed)
- [ ] Additional notification channels

---

## 4. Specific PRD Feedback

### 4.1 Remove or Defer

| PRD Section | Recommendation | Reason |
|-------------|----------------|--------|
| 3.1.1 RTDS integration | Defer | Only needed for crypto-price correlation strategies |
| 3.2 Paper environment | Simplify | Log trades locally instead of building order book emulator |
| 5 Non-functional (200ms latency) | Relax | 500ms is fine for spread arbitrage; don't over-optimize |
| 9 Deployment Architecture | Rewrite | Single process, not distributed |
| 10 Notifications | Simplify | One channel (Discord) is enough initially |
| 11 Security Controls | Keep | Critical for protecting capital |

### 4.2 Missing from PRD

| Gap | Importance | Recommendation |
|-----|------------|----------------|
| **Graceful shutdown** | Critical | Save state, cancel orders on SIGTERM |
| **Idempotency** | High | Prevent duplicate orders on restart |
| **Reconciliation on startup** | High | Sync local state with exchange on boot |
| **Strategy hot-reload** | Medium | Change params without restart |
| **Dry-run mode** | High | Validate orders without sending |

### 4.3 PRD Strengths (Keep)

- Mathematical framework (Section 4) — excellent risk modeling
- Risk indicators (Section 3.3) — comprehensive KRI coverage
- Security controls (Section 11) — appropriate paranoia for trading
- API format documentation (Section 8) — saves implementation time

---

## 5. Comparison with Industry

### 5.1 Official Polymarket Agents Architecture

The [official Polymarket/agents repo](https://github.com/Polymarket/agents) uses:
- **Single codebase** (Python)
- **Modular design** (APIs, Scripts, Application layers)
- **No microservices**
- **Pydantic models** for type safety

This validates the modular monolith approach.

### 5.2 Successful Trading Bot Patterns

From research on profitable Polymarket bots:

> "A proven system uses two main components: data collection and trading execution." — [Polymarket News](https://news.polymarket.com/p/automated-market-making-on-polymarket)

> "Academic research documented $40 million in arbitrage profits extracted from Polymarket between April 2024–April 2025." — [PolyTrack](https://www.polytrackhq.app/blog/polymarket-arbitrage-bot-guide)

The winning bots are **simple and fast**, not architecturally complex.

### 5.3 Event Sourcing Consideration

Event sourcing (mentioned in PRD) is valuable for:
- Audit trails
- Replay/backtest
- Debugging

But full CQRS is overkill. **Recommendation**: Use append-only event log (simple table) without separate read models.

> "CQRS can introduce significant complexity into the application design, specifically when combined with the Event Sourcing pattern." — [Microsoft Azure Docs](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs)

---

## 6. Revised Technology Stack

| Component | Choice | Rationale |
|-----------|--------|-----------|
| Runtime | **Bun** or Node.js 22+ | Faster startup, better perf than Node |
| Language | **TypeScript** | Type safety, official SDK support |
| Database | **SQLite** (better-sqlite3) → PostgreSQL | Start simple, migrate when needed |
| ORM | **Drizzle** or raw SQL | Lightweight, good DX |
| WebSocket | **ws** library | Battle-tested |
| HTTP Client | **ky** or native fetch | Simple, modern |
| Config | **zod** + env | Validated configuration |
| Logging | **pino** | Fast JSON logging |
| Notifications | **Discord webhook** | Zero infrastructure |
| Deployment | **Single VPS** (Hetzner/DigitalOcean) or **Railway** | $5-20/month, always-on |

---

## 7. Final Recommendations

### Do Now
1. **Collapse the architecture** — single process, single database
2. **Use official SDKs** — `@polymarket/clob-client` or `py-clob-client`
3. **Start with paper trading** — validate strategy before risking capital
4. **Implement kill switch first** — safety before features

### Do Later
1. Extract dashboard to separate service (when you need one)
2. Add PostgreSQL (when SQLite becomes bottleneck)
3. Add Rust hot paths (when latency matters)
4. Add mobile notifications (when Discord isn't enough)

### Don't Do
1. Don't build custom order book emulator — use real data in paper mode
2. Don't implement all notification channels — one is enough
3. Don't deploy to Vercel — it's wrong for this workload
4. Don't over-engineer security — encrypt secrets, validate inputs, done

---

## 8. Revised File Structure

```
polymarket-tradebot/
├── src/
│   ├── index.ts              # Entry point
│   ├── config.ts             # Validated env config
│   │
│   ├── clients/              # External API clients
│   │   ├── clob/
│   │   │   ├── rest.ts       # CLOB REST with rate limiting
│   │   │   ├── ws.ts         # CLOB WebSocket (market + user)
│   │   │   └── types.ts      # API response types
│   │   ├── gamma.ts          # Market discovery
│   │   └── index.ts          # Re-exports
│   │
│   ├── core/                 # Core trading logic
│   │   ├── book.ts           # Order book state
│   │   ├── position.ts       # Position tracking
│   │   ├── execution.ts      # Order validation + placement
│   │   └── risk.ts           # Circuit breakers + limits
│   │
│   ├── strategies/           # Trading strategies
│   │   ├── base.ts           # Strategy interface
│   │   ├── dual-outcome.ts   # Arbitrage strategy
│   │   └── index.ts
│   │
│   ├── alerts/               # Monitoring + notifications
│   │   ├── kri.ts            # Key risk indicators
│   │   ├── discord.ts        # Discord webhook
│   │   └── index.ts
│   │
│   ├── db/                   # Database layer
│   │   ├── schema.ts         # Table definitions
│   │   ├── migrations/       # SQL migrations
│   │   └── queries.ts        # Prepared queries
│   │
│   └── cli/                  # Command-line interface
│       ├── commands/
│       └── index.ts
│
├── tests/
├── data/                     # SQLite database files
├── logs/                     # Log output
├── package.json
├── tsconfig.json
└── .env.example
```

---

## Sources

- [Polymarket Automated Market Making](https://news.polymarket.com/p/automated-market-making-on-polymarket)
- [Polymarket Arbitrage Bot Guide](https://www.polytrackhq.app/blog/polymarket-arbitrage-bot-guide)
- [Polymarket API Guide](https://blog.polytrackhq.app/blog/polymarket-api-guide)
- [GitHub: Polymarket/agents](https://github.com/Polymarket/agents)
- [Microservices vs Monolith 2025](https://foojay.io/today/monolith-vs-microservices-2025/)
- [Modular Monoliths in Fintech](https://hackernoon.com/modular-monoliths-the-future-of-efficient-software-architecture-in-fintech-payment-systems)
- [Trading System Architecture 2026](https://www.tuvoc.com/blog/trading-system-architecture-microservices-agentic-mesh/)
- [Rust vs Node.js Performance](https://dev.to/hamzakhan/rust-vs-nodejs-vs-go-performance-comparison-for-backend-development-2g69)
- [Vercel Function Limitations](https://vercel.com/docs/functions/limitations)
- [CQRS Pattern - Microsoft](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs)
- [Event Sourcing in Trading Systems](https://touch-fire.com/en/cqrs-event-sourcing.html)
