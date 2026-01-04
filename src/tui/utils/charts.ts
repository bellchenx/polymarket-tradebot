/**
 * ASCII Chart Utilities
 *
 * Wrappers around asciichart for terminal visualization.
 */

import * as asciichart from 'asciichart';

export interface ChartOptions {
  height?: number;
  colors?: string[];
  padding?: string;
  min?: number;
  max?: number;
}

/**
 * Create a simple line chart
 */
export function lineChart(data: number[], options: ChartOptions = {}): string {
  if (data.length === 0) return '';

  return asciichart.plot(data, {
    height: options.height ?? 8,
    padding: options.padding ?? '  ',
    min: options.min,
    max: options.max,
  });
}

/**
 * Create a multi-line chart
 */
export function multiLineChart(
  series: number[][],
  options: ChartOptions = {}
): string {
  if (series.length === 0 || series[0].length === 0) return '';

  return asciichart.plot(series, {
    height: options.height ?? 8,
    padding: options.padding ?? '  ',
    colors: options.colors?.map((c) => colorToAnsi(c)),
  });
}

/**
 * Create a sparkline (minimal inline chart)
 */
export function sparkline(data: number[]): string {
  if (data.length === 0) return '';

  const bars = ['\u2581', '\u2582', '\u2583', '\u2584', '\u2585', '\u2586', '\u2587', '\u2588'];
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;

  return data
    .map((v) => {
      const index = Math.min(
        Math.floor(((v - min) / range) * (bars.length - 1)),
        bars.length - 1
      );
      return bars[index];
    })
    .join('');
}

/**
 * Create a horizontal bar
 */
export function horizontalBar(
  value: number,
  max: number,
  width: number = 20
): string {
  const filled = Math.round((value / max) * width);
  const empty = width - filled;
  const bar = '\u2588'.repeat(Math.max(0, filled)) + '\u2591'.repeat(Math.max(0, empty));
  return bar;
}

/**
 * Create a progress bar with percentage
 */
export function progressBar(
  value: number,
  max: number,
  width: number = 20
): string {
  const percent = Math.min(100, Math.max(0, (value / max) * 100));
  const bar = horizontalBar(value, max, width);
  return `${bar} ${percent.toFixed(0)}%`;
}

/**
 * Convert hex color to ANSI code
 */
function colorToAnsi(hex: string): number {
  // Simple mapping - in reality would use proper color conversion
  const colorMap: Record<string, number> = {
    '#32CD32': asciichart.green,
    '#FF4444': asciichart.red,
    '#00BFFF': asciichart.cyan,
    '#FFD700': asciichart.yellow,
    '#9370DB': asciichart.magenta,
  };
  return colorMap[hex] ?? asciichart.default;
}

/**
 * Create an ASCII histogram
 */
export function histogram(
  values: number[],
  buckets: number = 10,
  width: number = 40
): string {
  if (values.length === 0) return '';

  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const bucketSize = range / buckets;

  // Count values in each bucket
  const counts = new Array(buckets).fill(0);
  for (const v of values) {
    const bucket = Math.min(
      Math.floor((v - min) / bucketSize),
      buckets - 1
    );
    counts[bucket]++;
  }

  const maxCount = Math.max(...counts);
  const lines: string[] = [];

  for (let i = 0; i < buckets; i++) {
    const label = (min + i * bucketSize).toFixed(1).padStart(6);
    const bar = horizontalBar(counts[i], maxCount, width - 8);
    lines.push(`${label} ${bar}`);
  }

  return lines.join('\n');
}
