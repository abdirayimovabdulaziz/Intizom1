// Vercel serverless entry point.
// vercel.json routes every /api/* request here; Vercel serves the built SPA (dist/) itself.
// The API is pre-bundled by `npm run build:api` into ./_dist/handler.js (folders starting with
// "_" inside /api are not exposed as separate functions).
// On Cloud Run / any Node host use `npm start` instead (server.ts serves both API and SPA).
export { default } from './_dist/handler.js';
