/**
 * ConfigMenu Component
 *
 * Full-screen configuration menu with keyboard navigation and inline editing.
 */

import { useState, useCallback, useEffect } from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';
import { useTerminalSize } from '../hooks/useTerminalSize.js';
import { colors } from '../utils/colors.js';
import type { RuntimeConfig } from '../ipc/protocol.js';

// Default config values
const DEFAULT_CONFIG: RuntimeConfig = {
  'strategy.cushionMin': 0.005,
  'strategy.maxPosition': 1000,
  'strategy.depthUsageRatio': 0.8,
  'strategy.maxSharesPerTrade': 1000,
  'strategy.maxMarketsToTrack': 1000,
  'strategy.syncWithinDays': 365, // 1 year
  'strategy.monitorLimit': 1000, // Max markets to monitor via WebSocket
  'strategy.tagId': '', // All tags
  'strategy.marketFilterMode': 'all',
  'strategy.marketNewWithinMins': 10080, // 7 days
  'strategy.marketEndingSoonMins': 10080, // 7 days
  'priority.newMarketMins': 120, // 2 hours
  'priority.endingSoonMins': 600, // 10 hours
  'risk.maxDailyLoss': 200,
  'risk.maxOrderRate': 10,
  'risk.maxConsecutiveLosses': 5,
  'tui.refreshInterval': 1000,
};

// Config item definition with validation
interface ConfigItem {
  key: keyof RuntimeConfig;
  label: string;
  category: 'strategy' | 'priority' | 'risk' | 'tui';
  hint: string;
  validate: (value: string) => string | null; // Returns error message or null if valid
}

// Define all configurable items
const CONFIG_ITEMS: ConfigItem[] = [
  // Strategy
  {
    key: 'strategy.cushionMin',
    label: 'cushionMin',
    category: 'strategy',
    hint: '(0 - 0.1)',
    validate: (v) => {
      const n = parseFloat(v);
      if (isNaN(n)) return 'Must be a number';
      if (n < 0 || n > 0.1) return 'Must be between 0 and 0.1';
      return null;
    },
  },
  {
    key: 'strategy.maxPosition',
    label: 'maxPosition',
    category: 'strategy',
    hint: '(> 0)',
    validate: (v) => {
      const n = parseFloat(v);
      if (isNaN(n)) return 'Must be a number';
      if (n <= 0) return 'Must be > 0';
      return null;
    },
  },
  {
    key: 'strategy.depthUsageRatio',
    label: 'depthUsageRatio',
    category: 'strategy',
    hint: '(0.1 - 1.0)',
    validate: (v) => {
      const n = parseFloat(v);
      if (isNaN(n)) return 'Must be a number';
      if (n < 0.1 || n > 1.0) return 'Must be between 0.1 and 1.0';
      return null;
    },
  },
  {
    key: 'strategy.maxSharesPerTrade',
    label: 'maxSharesPerTrade',
    category: 'strategy',
    hint: '(> 0)',
    validate: (v) => {
      const n = parseFloat(v);
      if (isNaN(n)) return 'Must be a number';
      if (n <= 0) return 'Must be > 0';
      return null;
    },
  },
  {
    key: 'strategy.maxMarketsToTrack',
    label: 'maxMarketsToTrack',
    category: 'strategy',
    hint: '(> 0, applies on restart)',
    validate: (v) => {
      const n = parseInt(v, 10);
      if (isNaN(n)) return 'Must be a number';
      if (n <= 0) return 'Must be > 0';
      return null;
    },
  },
  {
    key: 'strategy.syncWithinDays',
    label: 'syncWithinDays',
    category: 'strategy',
    hint: '(days; 365=1yr, 30=1mo)',
    validate: (v) => {
      const n = parseInt(v, 10);
      if (isNaN(n)) return 'Must be a number';
      if (n <= 0) return 'Must be > 0';
      if (n > 3650) return 'Must be <= 3650 (10 years)';
      return null;
    },
  },
  {
    key: 'strategy.monitorLimit',
    label: 'monitorLimit',
    category: 'strategy',
    hint: '(> 0, WS subscriptions)',
    validate: (v) => {
      const n = parseInt(v, 10);
      if (isNaN(n)) return 'Must be a number';
      if (n <= 0) return 'Must be > 0';
      return null;
    },
  },
  {
    key: 'strategy.tagId',
    label: 'tagId',
    category: 'strategy',
    hint: '(tag ID: 235=Bitcoin, 126=Trump, 24=USA Election, empty=all)',
    validate: (v) => {
      if (v === '') return null; // Empty is valid (all tags)
      const n = parseInt(v, 10);
      if (isNaN(n) || n <= 0) return 'Must be empty or a positive integer tag ID';
      return null;
    },
  },
  {
    key: 'strategy.marketFilterMode',
    label: 'marketFilterMode',
    category: 'strategy',
    hint: '(all, new, ending, both)',
    validate: (v) => {
      if (!['all', 'new', 'ending', 'both'].includes(v)) return 'Must be: all, new, ending, or both';
      return null;
    },
  },
  {
    key: 'strategy.marketNewWithinMins',
    label: 'marketNewWithinMins',
    category: 'strategy',
    hint: '(mins; 10080=7d, 1440=1d)',
    validate: (v) => {
      const n = parseInt(v, 10);
      if (isNaN(n)) return 'Must be a number';
      if (n <= 0) return 'Must be > 0';
      return null;
    },
  },
  {
    key: 'strategy.marketEndingSoonMins',
    label: 'marketEndingSoonMins',
    category: 'strategy',
    hint: '(mins; 10080=7d, 1440=1d)',
    validate: (v) => {
      const n = parseInt(v, 10);
      if (isNaN(n)) return 'Must be a number';
      if (n <= 0) return 'Must be > 0';
      return null;
    },
  },
  // Priority thresholds (for market rotation)
  {
    key: 'priority.newMarketMins',
    label: 'newMarketMins',
    category: 'priority',
    hint: '(mins; markets added within this are "new")',
    validate: (v) => {
      const n = parseInt(v, 10);
      if (isNaN(n)) return 'Must be a number';
      if (n <= 0) return 'Must be > 0';
      return null;
    },
  },
  {
    key: 'priority.endingSoonMins',
    label: 'endingSoonMins',
    category: 'priority',
    hint: '(mins; markets ending within this are "ending soon")',
    validate: (v) => {
      const n = parseInt(v, 10);
      if (isNaN(n)) return 'Must be a number';
      if (n <= 0) return 'Must be > 0';
      return null;
    },
  },
  // Risk
  {
    key: 'risk.maxDailyLoss',
    label: 'maxDailyLoss',
    category: 'risk',
    hint: '(> 0)',
    validate: (v) => {
      const n = parseFloat(v);
      if (isNaN(n)) return 'Must be a number';
      if (n <= 0) return 'Must be > 0';
      return null;
    },
  },
  {
    key: 'risk.maxOrderRate',
    label: 'maxOrderRate',
    category: 'risk',
    hint: '(> 0)',
    validate: (v) => {
      const n = parseFloat(v);
      if (isNaN(n)) return 'Must be a number';
      if (n <= 0) return 'Must be > 0';
      return null;
    },
  },
  {
    key: 'risk.maxConsecutiveLosses',
    label: 'maxConsecutiveLosses',
    category: 'risk',
    hint: '(> 0)',
    validate: (v) => {
      const n = parseInt(v, 10);
      if (isNaN(n)) return 'Must be a number';
      if (n <= 0) return 'Must be > 0';
      return null;
    },
  },
  // TUI
  {
    key: 'tui.refreshInterval',
    label: 'refreshInterval',
    category: 'tui',
    hint: '(ms)',
    validate: (v) => {
      const n = parseInt(v, 10);
      if (isNaN(n)) return 'Must be a number';
      if (n <= 0) return 'Must be > 0';
      return null;
    },
  },
];

// Group items by category
const CATEGORIES = ['strategy', 'risk', 'tui'] as const;
const CATEGORY_LABELS: Record<typeof CATEGORIES[number], string> = {
  strategy: 'STRATEGY',
  risk: 'RISK',
  tui: 'TUI',
};

interface ConfigMenuProps {
  fetchConfig?: () => Promise<RuntimeConfig>;
  onSave: (key: keyof RuntimeConfig, value: string) => Promise<void>;
  onClose: () => void;
}

export function ConfigMenu({ fetchConfig, onSave, onClose }: ConfigMenuProps) {
  const { columns: termWidth, rows: termRows } = useTerminalSize();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [config, setConfig] = useState<RuntimeConfig>(DEFAULT_CONFIG);
  const [isLoading, setIsLoading] = useState(true);

  const selectedItem = CONFIG_ITEMS[selectedIndex];

  // Fetch config on mount
  useEffect(() => {
    if (fetchConfig) {
      fetchConfig()
        .then((fetchedConfig) => {
          setConfig(fetchedConfig);
          setIsLoading(false);
        })
        .catch(() => {
          // Use defaults if fetch fails
          setIsLoading(false);
        });
    } else {
      setIsLoading(false);
    }
  }, [fetchConfig]);

  // Handle keyboard input
  useInput((_input, key) => {
    if (isEditing) {
      // While editing, only handle Enter and Escape
      if (key.escape) {
        setIsEditing(false);
        setEditValue('');
        setError(null);
      }
      return;
    }

    // Navigation
    if (key.upArrow) {
      setSelectedIndex((prev) => Math.max(0, prev - 1));
      setError(null);
      setSaveMessage(null);
    } else if (key.downArrow) {
      setSelectedIndex((prev) => Math.min(CONFIG_ITEMS.length - 1, prev + 1));
      setError(null);
      setSaveMessage(null);
    } else if (key.return) {
      // Start editing
      setEditValue(String(config[selectedItem.key]));
      setIsEditing(true);
      setError(null);
      setSaveMessage(null);
    } else if (key.escape) {
      onClose();
    }
  });

  // Handle edit submission
  const handleEditSubmit = useCallback(async (value: string) => {
    const item = CONFIG_ITEMS[selectedIndex];
    const validationError = item.validate(value);

    if (validationError) {
      setError(validationError);
      return;
    }

    try {
      await onSave(item.key, value);
      // Update local config state with new value
      setConfig((prev) => ({
        ...prev,
        [item.key]: parseFloat(value),
      }));
      setIsEditing(false);
      setEditValue('');
      setError(null);
      setSaveMessage(`Saved ${item.label}`);
      // Clear save message after 2 seconds
      setTimeout(() => setSaveMessage(null), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save');
    }
  }, [selectedIndex, onSave]);

  // Render a config item row
  const renderItem = (item: ConfigItem, index: number) => {
    const isSelected = index === selectedIndex;
    const value = config[item.key];

    return (
      <Box key={item.key} flexDirection="row">
        <Text color={isSelected ? colors.primary : colors.textDim}>
          {isSelected ? ' > ' : '   '}
        </Text>
        <Box width={22}>
          <Text color={isSelected ? colors.text : colors.textMuted}>
            {item.label}
          </Text>
        </Box>
        <Box width={20}>
          {isEditing && isSelected ? (
            <Box>
              <Text color={colors.primary}>[</Text>
              <TextInput
                value={editValue}
                onChange={setEditValue}
                onSubmit={handleEditSubmit}
              />
              <Text color={colors.primary}>]</Text>
            </Box>
          ) : (
            <Text color={isSelected ? colors.primaryBright : colors.text}>
              {String(value)}
            </Text>
          )}
        </Box>
        <Text color={colors.textDim}>{item.hint}</Text>
      </Box>
    );
  };

  // Group items by category
  const itemsByCategory = CATEGORIES.reduce((acc, cat) => {
    acc[cat] = CONFIG_ITEMS.map((item, idx) => ({ item, idx }))
      .filter(({ item }) => item.category === cat);
    return acc;
  }, {} as Record<typeof CATEGORIES[number], { item: ConfigItem; idx: number }[]>);

  // Show loading state
  if (isLoading) {
    return (
      <Box flexDirection="column" height={termRows}>
        <Text color={colors.separator}>{'─'.repeat(termWidth)}</Text>
        <Box paddingX={1}>
          <Text bold color={colors.primary}>STQuant Configuration</Text>
        </Box>
        <Text color={colors.separator}>{'─'.repeat(termWidth)}</Text>
        <Box flexGrow={1} justifyContent="center" alignItems="center">
          <Text color={colors.textMuted}>Loading configuration...</Text>
        </Box>
      </Box>
    );
  }

  return (
    <Box flexDirection="column" height={termRows}>
      {/* Header */}
      <Text color={colors.separator}>{'─'.repeat(termWidth)}</Text>
      <Box paddingX={1}>
        <Text bold color={colors.primary}>STQuant Configuration</Text>
      </Box>
      <Text color={colors.separator}>{'─'.repeat(termWidth)}</Text>

      {/* Config items grouped by category */}
      <Box flexDirection="column" flexGrow={1} paddingX={1} paddingY={1}>
        {CATEGORIES.map((category) => (
          <Box key={category} flexDirection="column" marginBottom={1}>
            <Text bold color={colors.textMuted}> {CATEGORY_LABELS[category]}</Text>
            {itemsByCategory[category].map(({ item, idx }) => renderItem(item, idx))}
          </Box>
        ))}

        {/* Error or save message */}
        {error && (
          <Box marginTop={1}>
            <Text color={colors.error}>   Error: {error}</Text>
          </Box>
        )}
        {saveMessage && !error && (
          <Box marginTop={1}>
            <Text color={colors.success}>   {saveMessage}</Text>
          </Box>
        )}
      </Box>

      {/* Footer with keyboard hints */}
      <Text color={colors.separator}>{'─'.repeat(termWidth)}</Text>
      <Box paddingX={1}>
        {isEditing ? (
          <Text color={colors.textMuted}>
            Enter: Save  Esc: Cancel
          </Text>
        ) : (
          <Text color={colors.textMuted}>
            {'\u2191'}/{'\u2193'}: Navigate  Enter: Edit  Esc: Exit
          </Text>
        )}
      </Box>
      <Text color={colors.separator}>{'─'.repeat(termWidth)}</Text>
    </Box>
  );
}
