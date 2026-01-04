#!/usr/bin/env node
/**
 * Performance Metrics CLI
 *
 * View and export performance metrics from a running bot or run benchmarks.
 *
 * Usage:
 *   pnpm run perf              - Show current metrics (from IPC file if available)
 *   pnpm run perf live         - Watch live metrics (updates every 2s)
 *   pnpm run perf:bench        - Run benchmarks
 *   pnpm run perf export       - Export metrics to JSON
 */

import { config as dotenvConfig } from 'dotenv';
dotenvConfig();

import fs from 'fs';
import path from 'path';
import { metrics, METRIC_NAMES, readMetricsFromFile, type MetricsSnapshot } from '../perf/index.js';

// Default IPC file path (can be overridden with METRICS_IPC_PATH env var)
const DEFAULT_IPC_PATH = './data/metrics-live.json';
const IPC_PATH = process.env.METRICS_IPC_PATH || DEFAULT_IPC_PATH;

const args = process.argv.slice(2);
const command = args[0] || 'show';

/**
 * Format a metrics snapshot for display
 */
function formatSnapshot(snapshot: MetricsSnapshot): string {
  const lines: string[] = ['=== Performance Metrics ===', ''];

  const age = Date.now() - snapshot.timestamp;
  lines.push(`Last updated: ${new Date(snapshot.timestamp).toISOString()} (${(age / 1000).toFixed(1)}s ago)`);
  lines.push('');

  // Histograms
  const histogramNames = Object.keys(snapshot.histograms);
  if (histogramNames.length > 0) {
    lines.push('--- Latency Histograms ---');
    for (const name of histogramNames) {
      const stats = snapshot.histograms[name];
      lines.push(`${name} (n=${stats.count})`);
      lines.push(`  min: ${stats.min.toFixed(2)}us`);
      lines.push(`  max: ${stats.max.toFixed(2)}us`);
      lines.push(`  mean: ${stats.mean.toFixed(2)}us`);
      lines.push(`  p50: ${stats.p50.toFixed(2)}us`);
      lines.push(`  p95: ${stats.p95.toFixed(2)}us`);
      lines.push(`  p99: ${stats.p99.toFixed(2)}us`);
      lines.push('');
    }
  }

  // Counters
  const counterNames = Object.keys(snapshot.counters);
  if (counterNames.length > 0) {
    lines.push('--- Counters ---');
    for (const name of counterNames) {
      lines.push(`  ${name}: ${snapshot.counters[name]}`);
    }
    lines.push('');
  }

  // Gauges
  const gaugeNames = Object.keys(snapshot.gauges);
  if (gaugeNames.length > 0) {
    lines.push('--- Gauges ---');
    for (const name of gaugeNames) {
      lines.push(`  ${name}: ${snapshot.gauges[name]}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

async function showMetrics(): Promise<void> {
  // Try to read from IPC file first (live bot metrics)
  const liveSnapshot = readMetricsFromFile(IPC_PATH);

  if (liveSnapshot) {
    console.log('Reading from live bot metrics...\n');
    console.log(formatSnapshot(liveSnapshot));
  } else {
    console.log('No live bot metrics found. Showing current process metrics...\n');
    console.log(metrics.formatAll());
  }

  // Also show the metric names available
  const names = metrics.getMetricNames();
  console.log('=== Registered Metrics ===\n');
  console.log('Histograms:');
  names.histograms.forEach(n => console.log(`  - ${n}`));
  console.log('\nCounters:');
  names.counters.forEach(n => console.log(`  - ${n}`));
  console.log('\nGauges:');
  names.gauges.forEach(n => console.log(`  - ${n}`));
}

/**
 * Watch live metrics with periodic refresh
 */
async function watchLiveMetrics(): Promise<void> {
  console.log(`Watching live metrics from ${IPC_PATH}`);
  console.log('Press Ctrl+C to exit\n');

  const refresh = (): void => {
    // Clear screen
    console.clear();

    const snapshot = readMetricsFromFile(IPC_PATH);

    if (snapshot) {
      console.log(formatSnapshot(snapshot));
    } else {
      console.log('No live bot metrics found.');
      console.log(`Waiting for metrics at: ${IPC_PATH}`);
      console.log('\nMake sure the bot is running with IPC export enabled.');
    }

    console.log('\n(Refreshing every 2s - Press Ctrl+C to exit)');
  };

  refresh();
  setInterval(refresh, 2000);

  // Keep process alive
  await new Promise(() => {});
}

async function exportMetrics(): Promise<void> {
  const snapshot = metrics.getSnapshot();

  const outputPath = args[1] || `./data/metrics-${Date.now()}.json`;
  const dir = path.dirname(outputPath);

  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(outputPath, JSON.stringify(snapshot, null, 2));
  console.log(`Metrics exported to: ${outputPath}`);
}

async function showAvailableMetrics(): Promise<void> {
  console.log('=== Available Metric Names ===\n');
  console.log('These are the pre-defined metric names used by the bot:\n');

  const categories = {
    'Order Book': [
      'BOOK_APPLY_SNAPSHOT',
      'BOOK_APPLY_DELTA',
      'BOOK_FIND_BEST_LEVEL',
      'BOOK_CALCULATE_SPREAD',
      'BOOK_SIMULATE_FILL',
      'BOOK_GET_CUMULATIVE_DEPTH',
    ],
    'WebSocket': [
      'WS_MESSAGE_PARSE',
      'WS_MESSAGE_HANDLE',
      'WS_BOOK_MESSAGE',
      'WS_PRICE_CHANGE_MESSAGE',
    ],
    'Strategy': [
      'STRATEGY_EVALUATE',
      'STRATEGY_CALCULATE_SIZE',
    ],
    'Execution': [
      'EXECUTION_VALIDATE_ORDER',
      'EXECUTION_PLACE_ORDER',
    ],
    'Counters': [
      'BOOK_SNAPSHOTS_RECEIVED',
      'BOOK_DELTAS_RECEIVED',
      'WS_MESSAGES_RECEIVED',
      'WS_MESSAGES_INVALID',
      'SIGNALS_GENERATED',
      'ORDERS_PLACED',
    ],
    'Gauges': [
      'TRACKED_MARKETS',
      'OPEN_ORDERS',
    ],
  };

  for (const [category, metricNames] of Object.entries(categories)) {
    console.log(`${category}:`);
    for (const name of metricNames) {
      const value = METRIC_NAMES[name as keyof typeof METRIC_NAMES];
      console.log(`  ${name.padEnd(30)} -> ${value}`);
    }
    console.log('');
  }
}

async function runBenchmarks(): Promise<void> {
  console.log('Running performance benchmarks...\n');
  console.log('Use: pnpm test:run tests/perf/benchmark.test.ts\n');
  console.log('Or run with verbose output:');
  console.log('  pnpm test:run tests/perf/benchmark.test.ts --reporter=verbose\n');
}

function printUsage(): void {
  console.log(`
Performance Metrics CLI

Usage:
  pnpm run perf [command]

Commands:
  show        Show current metrics (default) - reads from live bot if available
  live        Watch live metrics with auto-refresh every 2s
  names       List available metric names
  export      Export metrics to JSON file
  bench       Run performance benchmarks (runs test suite)
  help        Show this help message

Examples:
  pnpm run perf                    # Show current metrics (from live bot if running)
  pnpm run perf live               # Watch live metrics with auto-refresh
  pnpm run perf names              # List available metric names
  pnpm run perf export             # Export to ./data/metrics-<timestamp>.json
  pnpm run perf export ./out.json  # Export to specific file
  pnpm run perf:bench              # Run benchmark tests

Environment Variables:
  METRICS_IPC_PATH   Path to metrics IPC file (default: ./data/metrics-live.json)

To enable IPC export in your bot, add:
  metrics.startIpcExport('./data/metrics-live.json');
`);
}

async function main(): Promise<void> {
  try {
    switch (command) {
      case 'show':
        await showMetrics();
        break;
      case 'live':
      case 'watch':
        await watchLiveMetrics();
        break;
      case 'names':
        await showAvailableMetrics();
        break;
      case 'export':
        await exportMetrics();
        break;
      case 'bench':
      case 'benchmark':
        await runBenchmarks();
        break;
      case 'help':
      case '--help':
      case '-h':
        printUsage();
        break;
      default:
        console.error(`Unknown command: ${command}`);
        printUsage();
        process.exit(1);
    }
  } catch (error) {
    console.error('Error:', error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

main();
