import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getConfig } from '../config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Project root is two levels up from src/db/
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

let db: Database.Database | null = null;

export function getDatabase(): Database.Database {
  if (!db) {
    throw new Error('Database not initialized. Call initDatabase() first.');
  }
  return db;
}

export function initDatabase(): Database.Database {
  if (db) {
    return db;
  }

  const config = getConfig();

  // Handle special case of :memory: for in-memory SQLite database
  let dbPath: string;
  if (config.database.path === ':memory:') {
    dbPath = ':memory:';
  } else {
    // Resolve database path relative to project root for consistency
    dbPath = path.isAbsolute(config.database.path)
      ? config.database.path
      : path.resolve(PROJECT_ROOT, config.database.path);

    // Ensure directory exists (only for file-based databases)
    const dbDir = path.dirname(dbPath);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
  }

  db = new Database(dbPath);

  // Enable WAL mode for better concurrent access
  db.pragma('journal_mode = WAL');

  // Enable foreign keys
  db.pragma('foreign_keys = ON');

  // Run schema
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf-8');
  db.exec(schema);

  return db;
}

// Callback to clear prepared statements cache (set by queries.ts)
let onDatabaseClose: (() => void) | null = null;

export function setDatabaseCloseCallback(callback: () => void): void {
  onDatabaseClose = callback;
}

export function closeDatabase(): void {
  if (db) {
    db.close();
    db = null;
    // Clear prepared statements cache to prevent stale references
    if (onDatabaseClose) {
      onDatabaseClose();
    }
  }
}

// Transaction helper
export function transaction<T>(fn: () => T): T {
  const database = getDatabase();
  return database.transaction(fn)();
}
