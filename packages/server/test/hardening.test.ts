/**
 * Regression coverage for the token and input-trust fixes:
 *
 * - `GET /` never carries the API token.
 * - `/api/test-connection` gets the same config rules as `/api/connect`,
 *   so a client cannot name the fbclient library.
 * - `/api/plugins/load` only loads bundles inside the plugins directory.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildAuthedApp, TEST_TOKEN } from './helpers/authed.js';
import type { App } from '../src/app.js';
import * as native from '@plamenix/native';

// Only the call under test is replaced. Everything else keeps the real
// binding, so the rest of the app still boots as it would in production.
vi.mock('@plamenix/native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@plamenix/native')>();
  return {
    ...actual,
    testConnection: vi.fn(async () => ({ ok: true, engineVersion: 'test' })),
  };
});

const validBody = {
  host: 'db.example',
  port: 3050,
  database: '/data/app.fdb',
  user: 'SYSDBA',
  password: 'masterkey',
};

describe('SPA index never carries the token', () => {
  let workDir: string;
  let clientDist: string;
  let app: App;

  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), 'hardening-spa-'));
    clientDist = join(workDir, 'dist');
    mkdirSync(clientDist, { recursive: true });
    writeFileSync(
      join(clientDist, 'index.html'),
      '<html><meta name="plamenix-api-token" content="__PLAMENIX_API_TOKEN__"></html>',
    );
    app = await buildAuthedApp({
      CLIENT_DIST: clientDist,
      PLUGINS_PATH: join(workDir, 'plugins'),
      PLUGIN_DATA_ROOT: join(workDir, 'plugin-data'),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    rmSync(workDir, { recursive: true, force: true });
  });

  it('serves index.html without the token in the document', async () => {
    // `/` is outside `/api/`, so the gate does not ask for a token here.
    // That is exactly why the page itself must not hand one out.
    const res = await app.inject({
      method: 'GET',
      url: '/',
      headers: { host: 'localhost:3000' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(TEST_TOKEN);
    expect(res.body).toContain('__PLAMENIX_API_TOKEN__');
  });

  it('serves the same unmodified page for a client-side route', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/some/client/route',
      headers: { host: 'localhost:3000' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(TEST_TOKEN);
  });
});

describe('POST /api/test-connection', () => {
  let workDir: string;
  let app: App;

  // The operator's configured library. The server is allowed to pass this
  // on; the client's value must never reach the driver.
  const OPERATOR_FBCLIENT = '/operator/configured/libfbclient.so';

  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), 'hardening-tc-'));
    app = await buildAuthedApp({
      FBCLIENT_PATH: OPERATOR_FBCLIENT,
      PLUGINS_PATH: join(workDir, 'plugins'),
      PLUGIN_DATA_ROOT: join(workDir, 'plugin-data'),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    rmSync(workDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    vi.mocked(native.testConnection).mockClear();
  });

  it('drops a client-supplied fbclientPath and uses the operator configuration', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/test-connection',
      payload: { ...validBody, fbclientPath: '/tmp/evil.so' },
    });
    expect(res.statusCode).toBe(200);
    const config = vi.mocked(native.testConnection).mock.calls[0]?.[0];
    expect(config).toBeDefined();
    expect(config?.fbclientPath).toBe(OPERATOR_FBCLIENT);
    expect(JSON.stringify(config)).not.toContain('evil');
  });

  it('rejects a body that fails the connect schema, without calling the driver', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/test-connection',
      payload: { host: '', user: 'SYSDBA' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('invalid_body');
    expect(native.testConnection).not.toHaveBeenCalled();
  });
});

describe('POST /api/plugins/load', () => {
  let workDir: string;
  let pluginsDir: string;
  let app: App;

  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), 'hardening-plugins-'));
    pluginsDir = join(workDir, 'plugins');
    mkdirSync(join(pluginsDir, 'inside'), { recursive: true });
    writeFileSync(join(pluginsDir, 'inside', 'manifest.toml'), '');

    const outside = join(workDir, 'outside');
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'manifest.toml'), '');

    app = await buildAuthedApp({
      PLUGINS_PATH: pluginsDir,
      PLUGIN_DATA_ROOT: join(workDir, 'plugin-data'),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    rmSync(workDir, { recursive: true, force: true });
  });

  it('refuses a bundle outside the plugins directory', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/plugins/load',
      payload: { bundlePath: join(workDir, 'outside') },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('bundle_outside_plugins_dir');
  });

  it('refuses a path that climbs out of the plugins directory', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/plugins/load',
      payload: { bundlePath: join(pluginsDir, '..', 'outside') },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('bundle_outside_plugins_dir');
  });

  it('refuses the plugins directory itself', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/plugins/load',
      payload: { bundlePath: pluginsDir },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('bundle_outside_plugins_dir');
  });
});
