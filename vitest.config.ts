import { defineConfig } from 'vitest/config';

/**
 * Phase 1 verification harness.
 *
 * Tests run in the `node` environment and install their own browser shims
 * (`localStorage`, Web Locks) through `src/test/browserEnv.ts`, which keeps the
 * data-layer suite fast and free of a DOM dependency.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    restoreMocks: true,
    clearMocks: true,
  },
});
