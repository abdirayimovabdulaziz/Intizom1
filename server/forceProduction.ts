// Must be the FIRST import of vercelHandler.ts: server.ts reads NODE_ENV while it loads.
// The Vercel bundle is only ever deployed, so it must never fall back to development rules
// (random session secret, in-memory data). Setting NODE_ENV in the Vercel dashboard instead would
// also apply at install time, where npm then skips the devDependencies the build needs.
if (process.env.NODE_ENV !== 'test') {
  process.env.NODE_ENV = 'production';
}

export {};
