# =============================================================================
# Polymarket Trade Bot - Docker Build
# =============================================================================
# Multi-stage build for optimized production image
#
# Usage:
#   docker build -t polymarket-tradebot .
#   docker run -v ./data:/app/data -v ./logs:/app/logs --env-file .env polymarket-tradebot
# =============================================================================

# -----------------------------------------------------------------------------
# Stage 1: Build dependencies
# -----------------------------------------------------------------------------
FROM node:22-alpine AS builder

# Install build dependencies for native modules (better-sqlite3)
RUN apk add --no-cache python3 make g++ git

WORKDIR /app

# Install pnpm
RUN corepack enable && corepack prepare pnpm@10.12.1 --activate

# Copy package files first for better layer caching
COPY package.json pnpm-lock.yaml ./

# Install all dependencies (including devDependencies for build)
RUN pnpm install --frozen-lockfile

# Copy source code
COPY tsconfig.json ./
COPY src ./src

# Type check
RUN pnpm run typecheck

# Build TypeScript to JavaScript
RUN pnpm run build

# -----------------------------------------------------------------------------
# Stage 2: Production runtime
# -----------------------------------------------------------------------------
FROM node:22-alpine AS runtime

# Install runtime dependencies for better-sqlite3
RUN apk add --no-cache python3 make g++

WORKDIR /app

# Install pnpm
RUN corepack enable && corepack prepare pnpm@10.12.1 --activate

# Copy package files
COPY package.json pnpm-lock.yaml ./

# Install production dependencies only
RUN pnpm install --frozen-lockfile --prod

# Rebuild better-sqlite3 for the target architecture
RUN pnpm rebuild better-sqlite3

# Copy built JavaScript from builder stage
COPY --from=builder /app/dist ./dist

# Copy database schema and migrations
COPY src/db/schema.sql ./dist/db/
COPY src/db/migrations ./dist/db/migrations

# Create directories for data and logs
RUN mkdir -p /app/data /app/logs

# Set default environment variables
ENV NODE_ENV=production
ENV DATABASE_PATH=/app/data/tradebot.db
ENV LOG_FILE=/app/logs/tradebot.log
ENV LOG_LEVEL=info
ENV MODE=paper

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
  CMD node dist/cli/health.js --json || exit 1

# Run as non-root user for security
RUN addgroup -g 1001 -S tradebot && \
    adduser -S -D -H -u 1001 -G tradebot tradebot && \
    chown -R tradebot:tradebot /app

USER tradebot

# Default command: start in paper mode
CMD ["node", "dist/index.js", "--paper"]
