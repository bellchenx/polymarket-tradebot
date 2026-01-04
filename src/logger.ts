import pino from 'pino';
import fs from 'fs';
import path from 'path';
import { getConfig } from './config.js';

let logger: pino.Logger | null = null;
let silentConsole: boolean = false;

/**
 * Set silent console mode (for TUI)
 * Must be called before initLogger()
 */
export function setSilentConsole(silent: boolean): void {
  silentConsole = silent;
}

export function getLogger(): pino.Logger {
  if (!logger) {
    throw new Error('Logger not initialized. Call initLogger() first.');
  }
  return logger;
}

export function initLogger(): pino.Logger {
  if (logger) {
    return logger;
  }

  const config = getConfig();

  const targets: pino.TransportTargetOptions[] = [];

  // Add console transport only if not in silent mode (e.g., TUI running)
  if (!silentConsole) {
    targets.push({
      target: 'pino-pretty',
      level: config.logging.level,
      options: {
        colorize: true,
        translateTime: 'SYS:standard',
        ignore: 'pid,hostname',
      },
    });
  }

  // Add file transport if configured
  if (config.logging.file) {
    const logDir = path.dirname(config.logging.file);
    if (!fs.existsSync(logDir)) {
      fs.mkdirSync(logDir, { recursive: true });
    }

    targets.push({
      target: 'pino/file',
      level: config.logging.level,
      options: {
        destination: config.logging.file,
      },
    });
  }

  // If no targets (silent mode without file logging), create silent logger
  if (targets.length === 0) {
    logger = pino({
      level: 'silent',
      base: {
        app: 'polymarket-tradebot',
      },
    });
  } else {
    logger = pino({
      level: config.logging.level,
      transport: {
        targets,
      },
      base: {
        app: 'polymarket-tradebot',
      },
    });
  }

  return logger;
}

// Convenience methods for creating child loggers
// Auto-initializes logger if not already initialized
export function createChildLogger(bindings: pino.Bindings): pino.Logger {
  if (!logger) {
    initLogger();
  }
  return logger!.child(bindings);
}
