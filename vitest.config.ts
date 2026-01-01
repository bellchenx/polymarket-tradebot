import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    exclude: ['node_modules', 'dist'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      exclude: [
        'node_modules/**',
        'dist/**',
        'tests/**',
        '**/*.d.ts',
        'vitest.config.ts',
      ],
    },
    testTimeout: 10000,
    hookTimeout: 10000,
    // Run tests sequentially for integration tests that share state
    sequence: {
      shuffle: false,
    },
    // Isolate tests to prevent module state leakage
    isolate: true,
    // Setup file for test utilities
    setupFiles: ['./tests/setup.ts'],
  },
});
