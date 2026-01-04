/**
 * TUI Color Theme
 *
 * Light background theme: black text with dark green accents
 */

export const colors = {
  // Primary colors
  primary: '#004400',       // Very dark green - main accent
  primaryBright: '#006600', // Dark green - highlights
  accent: '#004400',        // Green accent

  // Status colors
  success: '#004400',       // Very dark green
  warning: '#cc6600',       // Dark orange
  error: '#cc0000',         // Dark red
  info: '#666666',          // Medium gray

  // Text colors
  text: '#000000',          // Black text
  textMuted: '#444444',     // Dark gray for secondary text
  textDim: '#666666',       // Medium gray for hints

  // Background colors (not used much on light terminals)
  bg: '#ffffff',            // White background
  bgAlt: '#f0f0f0',         // Slightly darker white
  border: '#dddddd',        // Very light gray borders
  inputBg: '#f8f8f8',       // Very light gray input
  separator: '#e0e0e0',     // Almost white separator (subtle on white)

  // PnL colors
  profit: '#004400',        // Very dark green for profit
  loss: '#cc0000',          // Dark red for loss
  neutral: '#666666',       // Gray for zero

  // Mode indicators
  paper: '#cc6600',         // Dark orange for paper mode
  live: '#004400',          // Very dark green for live mode
  halted: '#cc0000',        // Dark red for halted
} as const;

/**
 * Get color for PnL value
 */
export function pnlColor(value: number): string {
  if (value > 0) return colors.profit;
  if (value < 0) return colors.loss;
  return colors.neutral;
}

/**
 * Get color for percentage change
 */
export function changeColor(value: number): string {
  if (value > 0) return colors.profit;
  if (value < 0) return colors.loss;
  return colors.neutral;
}
