import * as fbclient from '@plamenix/native';
import { buildApp } from './app.js';
import { loadEnv, type Env } from './env.js';
import { resolveTokens, type ResolvedTokens } from './security/token.js';

const LOOPBACK_BIND = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * The address a browser on this machine should open. A wildcard bind is
 * reached through loopback, and an IPv6 literal needs brackets in a URL.
 */
function browserOrigin(env: Env): string {
  if (env.HOST === '0.0.0.0' || env.HOST === '::' || env.HOST === '') {
    return `http://127.0.0.1:${env.PORT}`;
  }
  const host = env.HOST.includes(':') ? `[${env.HOST}]` : env.HOST;
  return `http://${host}:${env.PORT}`;
}

/**
 * Prints the login URL to stderr. The token rides in the URL fragment,
 * which the browser keeps client-side, so it never reaches the server
 * or its logs. Printed only when the SPA is served, since that is the
 * only case where a person needs it.
 */
function printLoginUrl(env: Env, tokens: ResolvedTokens): void {
  if (env.CLIENT_DIST === undefined || env.CLIENT_DIST === '') return;
  const token = tokens.tokens[0]?.value ?? '';
  const url = `${browserOrigin(env)}/#token=${token}`;
  const note =
    tokens.source === 'generated'
      ? 'generated for this run; it changes on every restart'
      : 'from AUTH_TOKEN / AUTH_TOKENS';
  process.stderr.write(`plamenix-web: open this URL to sign in (${note}):\n  ${url}\n`);
}

async function main(): Promise<void> {
  const env = loadEnv();

  // Bootstrap the Rust-side tracing subscriber before any driver call so
  // the very first `connect`/`execute` produces structured spans. The
  // OTLP exporter only attaches when `OTEL_EXPORTER_OTLP_ENDPOINT` is
  // set in the environment.
  try {
    const status = fbclient.initTracing();
    process.stderr.write(`fbclient-node tracing: ${status}\n`);
  } catch (err) {
    process.stderr.write(`fbclient-node tracing init failed: ${String(err)}\n`);
  }

  // Resolved here rather than inside buildApp so the boot output can
  // show a generated token. Nothing else reads it from the log.
  const tokens = resolveTokens(env.AUTH_TOKENS, env.AUTH_TOKEN);
  const app = await buildApp(env, tokens);

  try {
    await app.listen({ host: env.HOST, port: env.PORT });
    printLoginUrl(env, tokens);
    // Said out loud at boot. Every /api route needs a token, but a
    // non-loopback bind still exposes the server to the whole network:
    // the token is the only barrier and it is not TLS-protected. The
    // operator should put TLS and an authenticating proxy in front.
    if (!LOOPBACK_BIND.has(env.HOST)) {
      app.log.warn(
        { host: env.HOST, port: env.PORT },
        'listening on a non-loopback address; the bearer token is sent in clear text over plain HTTP. Put TLS and an authenticating proxy in front of this.',
      );
    }
  } catch (err) {
    app.log.error({ err }, 'failed to start plamenix-web server');
    process.exit(1);
  }

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      app.log.info({ signal }, 'shutting down');
      void app.close().then(() => process.exit(0));
    });
  }
}

await main();
