// Entry point bundled by vite.server.config.ts into api/_dist/handler.js (see api/index.js).
// Vercel's Node runtime calls the default export as a (req, res) handler.
import './forceProduction';
import type { IncomingMessage, ServerResponse } from 'http';
import { app } from '../server';

/** Must match the query parameter in the /api rewrite of vercel.json. */
export const PATH_PARAM = '__path';

/**
 * vercel.json rewrites /api/<path> to this single function. Express routes by req.url, so it needs
 * the ORIGINAL path. Depending on how the platform applies the rewrite, req.url is either the
 * original URL ("/api/health?__path=health") or the destination ("/api?__path=health").
 * Both are normalised to "/api/health" here; other query parameters are kept.
 */
export function restoreApiUrl(rawUrl: string | undefined): string {
  const url = new URL(rawUrl || '/', 'http://internal');
  const forwarded = url.searchParams.get(PATH_PARAM);
  if (forwarded === null) return rawUrl || '/';
  url.searchParams.delete(PATH_PARAM);
  const isDestination = /^\/api(\/index(\.js)?)?\/?$/.test(url.pathname);
  const pathname = isDestination && forwarded ? `/api/${forwarded.replace(/^\/+/, '')}` : url.pathname;
  return pathname + url.search;
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  req.url = restoreApiUrl(req.url);
  return (app as unknown as (req: IncomingMessage, res: ServerResponse) => void)(req, res);
}
