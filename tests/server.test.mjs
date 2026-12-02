import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const entry = fileURLToPath(new URL('../server.mjs', import.meta.url));

async function start(fixture, extraEnv = {}) {
  const child = spawn(process.execPath, [entry], {
    env: { ...process.env, ACDE_APP_ID: '', PORT: '0', GDU_ROOT: path.join(fixture, 'chosen'),
      GDU_DATA_DIR: path.join(fixture, 'state'), ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const done = once(child, 'exit');
  const lines = createInterface({ input: child.stdout });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  const timeout = new AbortController();
  let ready;
  try {
    ready = await Promise.race([
      once(lines, 'line').then(([line]) => line),
      done.then(() => { throw new Error('Server exited: ' + errors); }),
      delay(15_000, null, { signal: timeout.signal }).then(() => { throw new Error('Server startup timed out.'); }),
    ]);
    assert.match(ready, /^gdu ready http:\/\/127\.0\.0\.1:\d+$/);
  } catch (error) {
    child.kill();
    throw error;
  } finally {
    timeout.abort();
    lines.close();
  }
  const base = ready.split(' ').at(-1);
  return {
    request(route, init) { return fetch(base + route, init); },
    async stop() {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await done;
    },
  };
}

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gdu-api-test-'));
  await fs.mkdir(path.join(dir, 'chosen'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('gdu measures real file changes and returns descending direct children', async t => {
  const dir = await fixture(t);
  const chosen = path.join(dir, 'chosen');
  await fs.mkdir(path.join(chosen, '子目录'));
  await fs.writeFile(path.join(chosen, '子目录', 'recording.bin'), Buffer.alloc(32768, 1));
  await fs.writeFile(path.join(chosen, 'a + b.txt'), Buffer.alloc(8192, 2));
  await fs.writeFile(path.join(chosen, 'empty.txt'), '');
  const server = await start(dir);
  try {
    const roots = await (await server.request('/api/roots')).json();
    assert.deepEqual(roots.roots.map(root => root.id), ['demo', 'local']);
    const list = await (await server.request('/api/directories?root=local')).json();
    assert.deepEqual(list.directories, [{ name: '子目录', path: '子目录' }]);
    const scan = async (relative = '') => {
      const res = await server.request('/api/scan?' + new URLSearchParams({ root: 'local', path: relative }));
      const result = await res.json();
      assert.equal(res.status, 200, result.error);
      return result;
    };
    const first = await scan();
    assert.deepEqual(first.entries.map(row => row.name), ['子目录', 'a + b.txt', 'empty.txt']);
    assert.ok(first.entries[0].size >= 32768);
    assert.equal(first.entries[0].type, 'directory');
    assert.equal(first.partial, false);
    assert.equal(first.total, first.entries.reduce((sum, row) => sum + row.size, 0));
    const nested = await scan('子目录');
    assert.equal(nested.entries[0].path, '子目录/recording.bin');
    assert.equal(nested.entries[0].type, 'file');
    const removeUrl = '/api/file?' + new URLSearchParams({ root: 'local', path: 'a + b.txt' });
    assert.deepEqual(await (await server.request(removeUrl, { method: 'DELETE' })).json(), { ok: true });
    await assert.rejects(fs.stat(path.join(chosen, 'a + b.txt')), { code: 'ENOENT' });
    const refreshed = await scan();
    assert.equal(refreshed.total, first.total - first.entries[1].size);
    assert.equal((await server.request(removeUrl, { method: 'DELETE' })).status, 404);
  } finally { await server.stop(); }
});

test('root and origin boundaries protect deletion and directory access', async t => {
  const dir = await fixture(t);
  const outside = path.join(dir, 'outside');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'keep'), 'unrelated');
  await fs.symlink(outside, path.join(dir, 'chosen', 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  await fs.writeFile(path.join(dir, 'chosen', 'keep'), 'chosen');
  const server = await start(dir);
  try {
    const remove = (relative, headers) => server.request('/api/file?' + new URLSearchParams({ root: 'local', path: relative }), { method: 'DELETE', headers });
    assert.equal((await remove('keep', { Origin: 'https://example.org' })).status, 403);
    assert.equal((await remove('keep', { Origin: 'null' })).status, 403);
    assert.equal((await remove('keep', { 'sec-fetch-site': 'cross-site' })).status, 403);
    // Node's fetch can normalize Host. Direct HTTP allows testing the actual wire value.
    const { request } = await import('node:http');
    const localUrl = (await server.request('/api/roots')).url;
    const hostStatus = await new Promise((resolve, reject) => {
      const req = request(localUrl, { headers: { Host: 'rebound.example' } }, res => { res.resume(); resolve(res.statusCode); });
      req.on('error', reject);
      req.end();
    });
    assert.equal(hostStatus, 403);
    assert.equal((await remove('../outside/keep')).status, 400);
    assert.equal((await remove('/outside/keep')).status, 400);
    assert.equal((await remove('')).status, 400);
    assert.equal((await remove('link/keep')).status, 403);
    assert.equal((await remove('link')).status, 403);
    assert.equal((await server.request('/api/directories?root=local&path=link')).status, 403);
    assert.equal((await server.request('/api/file?root=local&path=keep')).status, 405);
    assert.equal((await server.request('/api/scan?root=other')).status, 404);
    assert.equal(await fs.readFile(path.join(outside, 'keep'), 'utf8'), 'unrelated');
    assert.equal(await fs.readFile(path.join(dir, 'chosen', 'keep'), 'utf8'), 'chosen');
    assert.deepEqual(await (await server.request('/api/directories?root=local')).json(), { directories: [] });
  } finally { await server.stop(); }
});

test('deleted demo files stay deleted across restarts and missing gdu has an actionable error', async t => {
  const dir = await fixture(t);
  const options = { GDU_BIN: path.join(dir, 'missing-executable') };
  const first = await start(dir, options);
  const removeUrl = '/api/file?root=demo&path=notes.txt';
  try {
    assert.equal((await first.request('/api/scan?root=demo')).status, 503);
    assert.equal((await first.request('/api/file?root=demo&path=Design', { method: 'DELETE' })).status, 400);
    assert.equal((await first.request(removeUrl, { method: 'DELETE' })).status, 200);
  } finally { await first.stop(); }
  const next = await start(dir, options);
  try {
    assert.equal((await next.request(removeUrl, { method: 'DELETE' })).status, 404);
    const { directories } = await (await next.request('/api/directories?root=demo')).json();
    assert.ok(directories.some(row => row.path === 'Media'));
  } finally { await next.stop(); }
});
