import { configDefaults, defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    environment: 'jsdom',
    globals: true,
    // packages/* run their own test suites (e.g. pnpm mcp:test).
    exclude: [...configDefaults.exclude, 'packages/**'],
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
