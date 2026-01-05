-- Polymarket Trade Bot Database Schema

-- Markets cache
CREATE TABLE IF NOT EXISTS markets (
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
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  market_id TEXT NOT NULL,
  polymarket_order_id TEXT,
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  outcome TEXT NOT NULL CHECK (outcome IN ('YES', 'NO')),
  price REAL NOT NULL CHECK (price >= 0 AND price <= 1),
  size REAL NOT NULL CHECK (size > 0),
  filled_size REAL DEFAULT 0,
  order_type TEXT DEFAULT 'GTC' CHECK (order_type IN ('GTC', 'FAK', 'FOK', 'GTD')),
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'open', 'partial', 'filled', 'cancelled', 'rejected')),
  strategy TEXT,
  hash TEXT,
  paper INTEGER DEFAULT 0,
  created_at INTEGER DEFAULT (unixepoch()),
  updated_at INTEGER DEFAULT (unixepoch()),
  FOREIGN KEY (market_id) REFERENCES markets(id)
);

-- Fills (individual executions)
CREATE TABLE IF NOT EXISTS fills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL,
  price REAL NOT NULL,
  size REAL NOT NULL,
  fee REAL DEFAULT 0,
  timestamp INTEGER DEFAULT (unixepoch()),
  FOREIGN KEY (order_id) REFERENCES orders(id)
);

-- Positions
CREATE TABLE IF NOT EXISTS positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  market_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('YES', 'NO')),
  size REAL NOT NULL,
  avg_entry_price REAL NOT NULL,
  realized_pnl REAL DEFAULT 0,
  paper INTEGER DEFAULT 0,
  updated_at INTEGER DEFAULT (unixepoch()),
  UNIQUE(market_id, outcome, paper)
);

-- Alerts
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  context TEXT, -- JSON
  strategy TEXT,
  acknowledged INTEGER DEFAULT 0,
  created_at INTEGER DEFAULT (unixepoch())
);

-- Event log (append-only audit trail)
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  payload TEXT, -- JSON
  created_at INTEGER DEFAULT (unixepoch())
);

-- Bot state (for halt/resume, reconciliation)
CREATE TABLE IF NOT EXISTS bot_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER DEFAULT (unixepoch())
);

-- Daily PnL tracking
CREATE TABLE IF NOT EXISTS daily_pnl (
  date TEXT NOT NULL, -- YYYY-MM-DD
  realized_pnl REAL DEFAULT 0,
  unrealized_pnl REAL DEFAULT 0,
  trades_count INTEGER DEFAULT 0,
  win_count INTEGER DEFAULT 0,
  loss_count INTEGER DEFAULT 0,
  paper INTEGER DEFAULT 0,
  created_at INTEGER DEFAULT (unixepoch()),
  updated_at INTEGER DEFAULT (unixepoch()),
  PRIMARY KEY (date, paper)
);

-- KRI snapshots for historical tracking
CREATE TABLE IF NOT EXISTS kri_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp INTEGER NOT NULL,
  fill_rate REAL NOT NULL,
  partial_fill_rate REAL NOT NULL,
  spread_availability REAL NOT NULL,
  avg_slippage REAL NOT NULL,
  sharpe_ratio_7d REAL NOT NULL,
  depth_ratio REAL NOT NULL,
  paper INTEGER DEFAULT 0
);

-- Runtime configuration (persisted settings, not env vars)
CREATE TABLE IF NOT EXISTS runtime_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  description TEXT,
  updated_at INTEGER DEFAULT (unixepoch())
);

-- Tracked markets (runtime managed market subscriptions)
CREATE TABLE IF NOT EXISTS tracked_markets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  market_id TEXT NOT NULL UNIQUE,
  condition_id TEXT NOT NULL,
  token_id_yes TEXT NOT NULL,
  token_id_no TEXT NOT NULL,
  slug TEXT,
  start_date INTEGER,  -- Unix timestamp when market started accepting orders
  end_date INTEGER,  -- Unix timestamp when market ends (for priority sorting)
  last_opportunity_at INTEGER,  -- Unix timestamp of last detected opportunity (for priority)
  has_liquidity INTEGER DEFAULT 0,  -- 1 if both YES and NO tokens have bids and asks
  added_at INTEGER DEFAULT (unixepoch()),
  active INTEGER DEFAULT 1
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_tracked_markets_active ON tracked_markets(active);
CREATE INDEX IF NOT EXISTS idx_orders_market ON orders(market_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_orders_paper_status ON orders(paper, status);
CREATE INDEX IF NOT EXISTS idx_fills_order ON fills(order_id);
CREATE INDEX IF NOT EXISTS idx_fills_timestamp ON fills(timestamp);
CREATE INDEX IF NOT EXISTS idx_positions_market ON positions(market_id);
CREATE INDEX IF NOT EXISTS idx_positions_paper ON positions(paper);
CREATE INDEX IF NOT EXISTS idx_alerts_severity ON alerts(severity, created_at);
CREATE INDEX IF NOT EXISTS idx_alerts_unack ON alerts(acknowledged, created_at);
CREATE INDEX IF NOT EXISTS idx_events_type ON events(event_type, created_at);
CREATE INDEX IF NOT EXISTS idx_events_entity ON events(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_kri_snapshots_timestamp ON kri_snapshots(timestamp);
CREATE INDEX IF NOT EXISTS idx_kri_snapshots_paper ON kri_snapshots(paper, timestamp);
CREATE INDEX IF NOT EXISTS idx_daily_pnl_paper ON daily_pnl(paper, date);
