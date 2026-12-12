import { defineConfig } from 'vite';

/**
 * Bundles the Express API (server.ts + server/* + the shared src/utils it imports) into ONE
 * plain ESM file for the Vercel function in api/index.js.
 *
 * Why: with "type": "module", Node cannot resolve this project's extensionless TypeScript
 * imports at runtime, so the raw sources cannot be loaded by a Vercel Node function.
 * npm packages stay external (Vercel installs and traces node_modules).
 */
export default defineConfig({
  publicDir: false,
  build: {
    ssr: 'server/vercelHandler.ts',
    outDir: 'api/_dist',
    emptyOutDir: true,
    target: 'node20',
    sourcemap: false,
    minify: false,
    rollupOptions: {
      output: {
        format: 'esm',
        entryFileNames: 'handler.js',
      },
    },
  },
});
