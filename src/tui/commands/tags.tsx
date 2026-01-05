/**
 * Tags Command
 *
 * List and search Polymarket tags for filtering markets.
 */

import React from 'react';
import { Text, Box } from 'ink';
import { colors } from '../utils/colors.js';
import { getGammaClient } from '../../clients/gamma.js';
import type { GammaTag } from '../../clients/types.js';

import type { CommandHandler } from './index.js';

// Popular/useful tags to highlight
const POPULAR_TAG_IDS = new Set([
  235,  // Bitcoin
  126,  // Trump
  24,   // USA Election
  131,  // Interest rates
  414,  // Health
  366,  // World affairs
]);

function formatTagRow(tag: GammaTag, isPopular: boolean): React.ReactNode {
  return (
    <Box key={tag.id}>
      <Text color={colors.textMuted}>  </Text>
      <Text color={isPopular ? colors.accent : colors.text}>
        {String(tag.id).padStart(6)}
      </Text>
      <Text color={colors.textMuted}>  </Text>
      <Text color={isPopular ? colors.accent : colors.text}>
        {tag.label.slice(0, 30).padEnd(30)}
      </Text>
      <Text color={colors.textDim}>  {tag.slug}</Text>
    </Box>
  );
}

export const tagsCommand: CommandHandler = async (args) => {
  const subcommand = args[0]?.toLowerCase();
  const query = args.slice(1).join(' ') || args[0];

  // /tags or /tags list - show popular tags
  if (!subcommand || subcommand === 'list') {
    try {
      const gammaClient = getGammaClient();
      const tags = await gammaClient.getTags();

      // Sort by ID and filter popular ones first
      const popularTags = tags.filter(t => POPULAR_TAG_IDS.has(t.id));
      const otherTags = tags
        .filter(t => !POPULAR_TAG_IDS.has(t.id))
        .sort((a, b) => a.label.localeCompare(b.label))
        .slice(0, 20); // Show first 20 non-popular tags

      return {
        output: (
          <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
            <Box marginBottom={1}>
              <Text bold color={colors.primary}>POLYMARKET TAGS</Text>
              <Text color={colors.textDim}>  (Total: {tags.length})</Text>
            </Box>

            <Text bold color={colors.accent}>POPULAR TAGS</Text>
            <Box marginBottom={1}>
              <Text color={colors.textMuted}>{'  ID'.padEnd(8)}</Text>
              <Text color={colors.textMuted}>{'Label'.padEnd(30)}</Text>
              <Text color={colors.textMuted}>  Slug</Text>
            </Box>
            {popularTags.map(tag => formatTagRow(tag, true))}

            <Box marginTop={1}>
              <Text bold color={colors.accent}>OTHER TAGS (first 20)</Text>
            </Box>
            {otherTags.map(tag => formatTagRow(tag, false))}

            <Box marginTop={1}>
              <Text color={colors.textDim}>
                Use /tags search &lt;query&gt; to find more tags
              </Text>
            </Box>
            <Box>
              <Text color={colors.textDim}>
                Set tag with: /config strategy.tagId &lt;id&gt;
              </Text>
            </Box>
          </Box>
        ),
      };
    } catch (error) {
      return {
        output: <Text color={colors.error}>Error fetching tags: {error instanceof Error ? error.message : 'Unknown'}</Text>,
        error: true,
      };
    }
  }

  // /tags search <query>
  if (subcommand === 'search' || subcommand === 's') {
    const searchQuery = args.slice(1).join(' ');
    if (!searchQuery) {
      return {
        output: <Text color={colors.warning}>Usage: /tags search &lt;query&gt;</Text>,
        error: true,
      };
    }

    try {
      const gammaClient = getGammaClient();
      const tags = await gammaClient.searchTags(searchQuery);

      if (tags.length === 0) {
        return {
          output: <Text color={colors.textMuted}>No tags found matching "{searchQuery}"</Text>,
        };
      }

      // Sort by label
      const sorted = tags.sort((a, b) => a.label.localeCompare(b.label)).slice(0, 30);

      return {
        output: (
          <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
            <Box marginBottom={1}>
              <Text bold color={colors.primary}>TAG SEARCH: "{searchQuery}"</Text>
              <Text color={colors.textDim}>  ({tags.length} results)</Text>
            </Box>

            <Box marginBottom={1}>
              <Text color={colors.textMuted}>{'  ID'.padEnd(8)}</Text>
              <Text color={colors.textMuted}>{'Label'.padEnd(30)}</Text>
              <Text color={colors.textMuted}>  Slug</Text>
            </Box>
            {sorted.map(tag => formatTagRow(tag, POPULAR_TAG_IDS.has(tag.id)))}

            <Box marginTop={1}>
              <Text color={colors.textDim}>
                Set tag with: /config strategy.tagId &lt;id&gt;
              </Text>
            </Box>
          </Box>
        ),
      };
    } catch (error) {
      return {
        output: <Text color={colors.error}>Error searching tags: {error instanceof Error ? error.message : 'Unknown'}</Text>,
        error: true,
      };
    }
  }

  // Unknown subcommand - treat as search
  if (query) {
    try {
      const gammaClient = getGammaClient();
      const tags = await gammaClient.searchTags(query);

      if (tags.length === 0) {
        return {
          output: <Text color={colors.textMuted}>No tags found matching "{query}"</Text>,
        };
      }

      const sorted = tags.sort((a, b) => a.label.localeCompare(b.label)).slice(0, 30);

      return {
        output: (
          <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
            <Box marginBottom={1}>
              <Text bold color={colors.primary}>TAG SEARCH: "{query}"</Text>
              <Text color={colors.textDim}>  ({tags.length} results)</Text>
            </Box>

            <Box marginBottom={1}>
              <Text color={colors.textMuted}>{'  ID'.padEnd(8)}</Text>
              <Text color={colors.textMuted}>{'Label'.padEnd(30)}</Text>
              <Text color={colors.textMuted}>  Slug</Text>
            </Box>
            {sorted.map(tag => formatTagRow(tag, POPULAR_TAG_IDS.has(tag.id)))}

            <Box marginTop={1}>
              <Text color={colors.textDim}>
                Set tag with: /config strategy.tagId &lt;id&gt;
              </Text>
            </Box>
          </Box>
        ),
      };
    } catch (error) {
      return {
        output: <Text color={colors.error}>Error searching tags: {error instanceof Error ? error.message : 'Unknown'}</Text>,
        error: true,
      };
    }
  }

  return {
    output: (
      <Box flexDirection="column">
        <Text bold color={colors.primary}>Tags Commands:</Text>
        <Text color={colors.textMuted}>  /tags           - List popular tags</Text>
        <Text color={colors.textMuted}>  /tags list      - List all tags</Text>
        <Text color={colors.textMuted}>  /tags search &lt;q&gt; - Search tags by name</Text>
        <Text color={colors.textMuted}>  /tags &lt;query&gt;   - Quick search</Text>
      </Box>
    ),
  };
};
