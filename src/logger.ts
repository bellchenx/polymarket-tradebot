import pino from 'pino';
import fs from 'fs';
import path from 'path';
import { getConfig } from './config.js';

let logger: pino.Logger | null = null;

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

  const targets: pino.TransportTargetOptions[] = [
    {
      target: 'pino-pretty',
      level: config.logging.level,
      options: {
        colorize: true,
        translateTime: 'SYS:standard',
        ignore: 'pid,hostname',
      },
    },
  ];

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

  logger = pino({
    level: config.logging.level,
    transport: {
      targets,
    },
    base: {
      app: 'polymarket-tradebot',
    },
  });

  return logger;
}

// Convenience methods for creating child loggers
export function createChildLogger(bindings: pino.Bindings): pino.Logger {
  return getLogger().child(bindings);
}
