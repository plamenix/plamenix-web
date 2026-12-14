/**
 * Serves the built SPA. It never serves the API token.
 *
 * Until this was changed, the index handler injected the API token into
 * the HTML. The security gate does not check tokens on paths outside
 * `/api/`, so any local process that sent a loopback `Host` header could
 * fetch `/` and read the token, which made the token useless against
 * other processes on the same machine.
 *
 * The token now reaches the SPA through the URL fragment. The server
 * prints a login URL at boot (see `main.ts`), the client reads
 * `#token=...` once, stores it in `sessionStorage`, and strips it from
 * the address bar. Fragments are never sent to the server, so the token
 * stays out of access logs, `Referer` headers and the served document.
 */

import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

export interface SpaRouteOptions {
  /** Directory holding the built client. */
  clientDist: string;
}

/**
 * Registers static asset serving plus an index handler.
 *
 * Assets are served from `/assets` and friends; anything else that is
 * not an API path falls through to `index.html` so client-side routing
 * works on a hard refresh.
 */
export function spaRoute(options: SpaRouteOptions) {
  return async function register(app: FastifyInstance): Promise<void> {
    const root = path.resolve(options.clientDist);
    const indexPath = path.join(root, 'index.html');

    await app.register(fastifyStatic, {
      root,
      // The index is served by the handler below so it is never cached
      // as a static file with a long lifetime.
      index: false,
      wildcard: false,
      // Hashed asset filenames are safe to cache hard; index.html is
      // not served from here at all.
      maxAge: '1y',
      immutable: true,
    });

    const serveIndex = async (): Promise<string> => fs.readFile(indexPath, 'utf8');

    app.get('/', async (_request, reply) => {
      reply.type('text/html; charset=utf-8').header('cache-control', 'no-store');
      return serveIndex();
    });

    // Client-side routes. API paths are excluded so a mistyped endpoint
    // returns a 404 from the API rather than a page that looks like it
    // worked.
    app.setNotFoundHandler(async (request, reply) => {
      if (request.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'not_found' });
      }
      reply.type('text/html; charset=utf-8').header('cache-control', 'no-store');
      return serveIndex();
    });
  };
}
