import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * The web app's tests.
 *
 * These are Node tests, not browser ones: they import the route modules directly to check
 * that every endpoint is closed by default. There is no jsdom: the one React component
 * tested (the Case history's printed view) is rendered to static HTML on the server.
 *
 * The @/ alias has to be declared again because vitest does not read tsconfig paths.
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)),
    },
  },
  // The React 17+ JSX runtime, as Next.js compiles it: tsconfig says "preserve" (Next does
  // the compiling), which would otherwise leave esbuild emitting React.createElement calls
  // with no React in scope. Only the Case history's view is rendered here, to static HTML.
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    include: ['lib/**/*.test.ts', 'app/**/*.test.ts'],
  },
});
