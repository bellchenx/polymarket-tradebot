# Rust Upgrade Plan for Latency-Sensitive Components

This document outlines the plan to port latency-sensitive components from TypeScript to Rust using N-API bindings.

## 1. Executive Summary

### Goals
- Reduce p99 latency of critical path operations by 3-5x
- Maintain TypeScript codebase for business logic
- Provide seamless fallback to pure JS when native module unavailable
- Establish measurable performance baselines and targets

### Scope
| Component | Current (TS) | Target (Rust) | Priority |
|-----------|--------------|---------------|----------|
| Order Book Data Structure | HashMap + linear search | BTreeMap | High |
| JSON Parsing | JSON.parse + Zod | serde_json | Medium |
| Fill Simulation | Sort + iterate | Pre-sorted + iterate | High |
| Message Validation | Runtime Zod | Compile-time types | Medium |

### Timeline
- **Phase 1** (1-2 weeks): Setup + Order Book core
- **Phase 2** (1 week): Integration + testing
- **Phase 3** (1 week): JSON parsing optimization
- **Phase 4** (ongoing): Monitoring + tuning

---

## 2. Current Performance Baselines

Run benchmarks to establish baselines:
```bash
pnpm perf:bench
```

### Baseline Measurements (Target Machine)

| Operation | p50 | p95 | p99 | p99.9 |
|-----------|-----|-----|-----|-------|
| `applySnapshot` (50 levels) | ~50us | ~100us | ~200us | ~500us |
| `applySnapshot` (200 levels) | ~150us | ~300us | ~500us | ~1ms |
| `applyDelta` (3 changes) | ~15us | ~30us | ~50us | ~100us |
| `calculateCombinedSpread` | ~2us | ~5us | ~10us | ~20us |
| `simulateFill` (500 shares) | ~30us | ~60us | ~100us | ~200us |
| `getCumulativeDepth` | ~5us | ~15us | ~25us | ~50us |
| `JSON.parse` (book message) | ~30us | ~60us | ~100us | ~200us |
| Full pipeline | ~80us | ~150us | ~200us | ~400us |

### Target Performance (with Rust)

| Operation | Current p99 | Target p99 | Improvement |
|-----------|-------------|------------|-------------|
| `applySnapshot` (50 levels) | ~200us | ~50us | 4x |
| `applyDelta` (3 changes) | ~50us | ~10us | 5x |
| `calculateCombinedSpread` | ~10us | ~2us | 5x |
| `simulateFill` | ~100us | ~20us | 5x |
| `JSON.parse` (book) | ~100us | ~25us | 4x |
| Full pipeline | ~200us | ~50us | 4x |

---

## 3. Technical Architecture

### Directory Structure

```
polymarket-tradebot/
├── native/                          # Rust N-API module
│   ├── Cargo.toml                   # Rust dependencies
│   ├── build.rs                     # Build configuration
│   ├── src/
│   │   ├── lib.rs                   # N-API exports
│   │   ├── orderbook/
│   │   │   ├── mod.rs               # Order book module
│   │   │   ├── book.rs              # Core BTreeMap-based book
│   │   │   └── spread.rs            # Spread calculations
│   │   ├── parser/
│   │   │   ├── mod.rs               # JSON parsing module
│   │   │   └── messages.rs          # WS message types
│   │   └── fill/
│   │       ├── mod.rs               # Fill simulation
│   │       └── simulator.rs         # Fill logic
│   ├── index.js                     # JS loader with fallback
│   └── index.d.ts                   # TypeScript declarations
├── src/
│   └── core/
│       ├── book.ts                  # Delegates to native or JS
│       └── book-js.ts               # Pure JS fallback
```

### Integration Pattern

```typescript
// src/core/book.ts

import type { OrderBookNative } from '../../native/index.js';

let nativeBook: OrderBookNative | null = null;

// Try to load native module
try {
  const native = await import('../../native/index.js');
  nativeBook = native.OrderBook;
  console.log('Using native Rust order book');
} catch (e) {
  console.log('Native module not available, using JS fallback');
}

export class OrderBookManager {
  private impl: NativeImpl | JSImpl;

  constructor() {
    this.impl = nativeBook
      ? new NativeOrderBookImpl(nativeBook)
      : new JSOrderBookImpl();
  }
}
```

---

## 4. Implementation Phases

### Phase 1: Setup and Core Order Book (Week 1-2)

#### 1.1 Environment Setup

```bash
# Install Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Install napi-rs CLI
npm install -g @napi-rs/cli

# Initialize native module
cd native && napi new
```

#### 1.2 Dependencies (Cargo.toml)

```toml
[package]
name = "polymarket-native"
version = "0.1.0"
edition = "2021"

[lib]
crate-type = ["cdylib"]

[dependencies]
napi = { version = "2", default-features = false, features = ["napi6"] }
napi-derive = "2"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
ordered-float = "4"

[build-dependencies]
napi-build = "2"

[profile.release]
lto = true
codegen-units = 1
```

#### 1.3 Order Book Implementation (Rust)

```rust
// native/src/orderbook/book.rs

use napi::bindgen_prelude::*;
use napi_derive::napi;
use std::collections::BTreeMap;
use ordered_float::OrderedFloat;

type Price = OrderedFloat<f64>;
type Size = f64;

#[napi]
pub struct OrderBook {
    asset_id: String,
    market_id: String,
    bids: BTreeMap<Price, Size>,  // Sorted descending
    asks: BTreeMap<Price, Size>,  // Sorted ascending
    timestamp: i64,
}

#[napi]
impl OrderBook {
    #[napi(constructor)]
    pub fn new(asset_id: String, market_id: String) -> Self {
        OrderBook {
            asset_id,
            market_id,
            bids: BTreeMap::new(),
            asks: BTreeMap::new(),
            timestamp: 0,
        }
    }

    /// Apply a full snapshot (clears existing data)
    #[napi]
    pub fn apply_snapshot(&mut self, bids: Vec<PriceLevel>, asks: Vec<PriceLevel>) {
        self.bids.clear();
        self.asks.clear();

        for level in bids {
            if level.size > 0.0 {
                self.bids.insert(OrderedFloat(level.price), level.size);
            }
        }

        for level in asks {
            if level.size > 0.0 {
                self.asks.insert(OrderedFloat(level.price), level.size);
            }
        }

        self.timestamp = chrono::Utc::now().timestamp_millis();
    }

    /// Get best bid (highest buy price)
    #[napi]
    pub fn best_bid(&self) -> Option<PriceLevel> {
        // BTreeMap is sorted ascending, so last() gives highest
        self.bids.iter().next_back().map(|(p, s)| PriceLevel {
            price: p.0,
            size: *s,
        })
    }

    /// Get best ask (lowest sell price)
    #[napi]
    pub fn best_ask(&self) -> Option<PriceLevel> {
        // First entry is lowest ask
        self.asks.iter().next().map(|(p, s)| PriceLevel {
            price: p.0,
            size: *s,
        })
    }

    /// Apply a delta update
    #[napi]
    pub fn apply_delta(&mut self, changes: Vec<PriceChange>) {
        for change in changes {
            let price = OrderedFloat(change.price);
            let map = if change.side == "BUY" {
                &mut self.bids
            } else {
                &mut self.asks
            };

            if change.size == 0.0 {
                map.remove(&price);
            } else {
                map.insert(price, change.size);
            }
        }

        self.timestamp = chrono::Utc::now().timestamp_millis();
    }

    /// Get cumulative depth up to a price
    #[napi]
    pub fn cumulative_depth(&self, target_price: f64, side: String) -> f64 {
        let target = OrderedFloat(target_price);

        if side == "ask" {
            self.asks
                .range(..=target)
                .map(|(_, s)| s)
                .sum()
        } else {
            self.bids
                .range(target..)
                .map(|(_, s)| s)
                .sum()
        }
    }
}

#[napi(object)]
pub struct PriceLevel {
    pub price: f64,
    pub size: f64,
}

#[napi(object)]
pub struct PriceChange {
    pub price: f64,
    pub size: f64,
    pub side: String,
}
```

#### 1.4 Build and Test

```bash
cd native
npm run build  # Compiles Rust to native module

# Run TypeScript tests
cd ..
pnpm test:bench
```

### Phase 2: Integration and Testing (Week 3)

#### 2.1 TypeScript Wrapper

```typescript
// native/index.d.ts

export interface PriceLevel {
  price: number;
  size: number;
}

export interface PriceChange {
  price: number;
  size: number;
  side: 'BUY' | 'SELL';
}

export class OrderBook {
  constructor(assetId: string, marketId: string);
  applySnapshot(bids: PriceLevel[], asks: PriceLevel[]): void;
  applyDelta(changes: PriceChange[]): void;
  bestBid(): PriceLevel | null;
  bestAsk(): PriceLevel | null;
  cumulativeDepth(targetPrice: number, side: 'ask' | 'bid'): number;
}
```

#### 2.2 Comparison Testing

Create tests that run identical operations on both implementations:

```typescript
// tests/perf/native-comparison.test.ts

describe('Native vs JS Comparison', () => {
  it('should produce identical results', () => {
    const jsBook = new JSOrderBook();
    const nativeBook = new NativeOrderBook();

    const snapshot = generateSnapshot(100);

    jsBook.applySnapshot(snapshot);
    nativeBook.applySnapshot(snapshot);

    expect(nativeBook.bestBid()).toEqual(jsBook.bestBid());
    expect(nativeBook.bestAsk()).toEqual(jsBook.bestAsk());
  });

  it('should be faster in native', () => {
    // Run same operations, compare times
  });
});
```

### Phase 3: JSON Parsing (Week 4)

#### 3.1 Serde-based Parser

```rust
// native/src/parser/messages.rs

use serde::Deserialize;

#[derive(Deserialize)]
pub struct BookMessage {
    #[serde(rename = "type")]
    pub msg_type: String,
    pub asset_id: String,
    pub market: String,
    pub timestamp: String,
    pub hash: String,
    pub bids: Vec<Level>,
    pub asks: Vec<Level>,
}

#[derive(Deserialize)]
pub struct Level {
    pub price: String,
    pub size: String,
}

#[napi]
pub fn parse_book_message(json: String) -> Result<BookMessage, Error> {
    serde_json::from_str(&json)
        .map_err(|e| Error::new(Status::InvalidArg, e.to_string()))
}
```

### Phase 4: Monitoring and Tuning (Ongoing)

#### 4.1 A/B Metrics

Track both implementations side-by-side:

```typescript
// In production, randomly assign some operations to each impl
const useNative = Math.random() < 0.5;

if (useNative) {
  metrics.histogram('book.native.apply_snapshot').recordDuration(start);
} else {
  metrics.histogram('book.js.apply_snapshot').recordDuration(start);
}
```

#### 4.2 Rollout Strategy

1. **Dev**: Test native module in development
2. **Canary**: Enable for 10% of operations
3. **Gradual**: Increase to 50%, then 100%
4. **Fallback**: Auto-fallback to JS on native errors

---

## 5. Risk Mitigation

### Risks and Mitigations

| Risk | Mitigation |
|------|------------|
| Build failures on different platforms | Pre-built binaries for linux, macos, windows |
| Memory leaks in native code | Automated memory profiling in CI |
| Data corruption | Extensive comparison tests |
| Performance regression | Continuous benchmarking in CI |

### Fallback Strategy

```typescript
// Automatic fallback on any native error
try {
  nativeBook.applySnapshot(snapshot);
} catch (e) {
  logger.warn('Native book error, falling back to JS', { error: e });
  jsBook.applySnapshot(snapshot);
  metrics.inc('native.fallback');
}
```

---

## 6. Success Criteria

### Performance Targets

- [ ] p99 latency reduced by 3x for all instrumented operations
- [ ] No increase in memory usage
- [ ] Zero data correctness issues in production

### Quality Targets

- [ ] 100% test coverage for native module
- [ ] Identical results between JS and Rust implementations
- [ ] CI/CD builds for all target platforms

---

## 7. Commands Reference

```bash
# Run current benchmarks (TypeScript baseline)
pnpm perf:bench

# View available metrics
pnpm perf names

# Export metrics to JSON
pnpm perf export ./data/baseline.json

# Build native module (after setup)
cd native && npm run build

# Run comparison tests
pnpm test:run tests/perf/native-comparison.test.ts

# Type check everything
pnpm typecheck
```

---

## 8. References

- [napi-rs Documentation](https://napi.rs/)
- [Rust Book](https://doc.rust-lang.org/book/)
- [serde_json](https://docs.rs/serde_json/)
- [BTreeMap](https://doc.rust-lang.org/std/collections/struct.BTreeMap.html)
- [ordered-float](https://docs.rs/ordered-float/)

---

## Appendix: Performance Metrics Available

The following metrics are collected by the instrumentation:

### Histograms (Latency)
- `book.apply_snapshot` - Time to apply full order book snapshot
- `book.apply_delta` - Time to apply incremental updates
- `book.calculate_spread` - Time to calculate combined YES/NO spread
- `book.simulate_fill` - Time to simulate a fill against the book
- `ws.message_parse` - Time to parse JSON from WebSocket
- `ws.message_handle` - Total time to handle a WebSocket message
- `strategy.evaluate` - Time to evaluate strategy across all markets

### Counters
- `book.snapshots_received` - Number of book snapshots received
- `book.deltas_received` - Number of delta updates received
- `ws.messages_received` - Total WebSocket messages received
- `ws.messages_invalid` - Messages that failed validation
- `strategy.signals_generated` - Trading signals generated

### Gauges
- `book.tracked_markets` - Number of markets currently tracked
