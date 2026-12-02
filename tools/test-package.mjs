import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants } from 'node:fs';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const backend = fileURLToPath(new URL('../.acde/backend/server.js', import.meta.url));
const gdu = fileURLToPath(new URL('../.acde/web/gdu', import.meta.url));
await access(backend, constants.R_OK);
await access(gdu, constants.X_OK);
const version = execFileSync(gdu, ['--version'], { encoding: 'utf8', timeout: 5000 });
assert.match(version, /Version:\s+v5\.39\.0\b/);

async function ready(stream) {
  const lines = createInterface({ input: stream });
  const timeout = setTimeout(() => lines.close(), 15000);
  try {
    for await (const line of lines) {
      const match = /^gdu ready (http:\/\/127\.0\.0\.1:\d+)$/.exec(line);
      if (match) return match[1];
    }
    throw new Error('Packaged backend did not announce its loopback port within 15 seconds');
  } finally {
    clearTimeout(timeout);
    lines.close();
  }
}

async function verifyApi(origin, folder) {
  async function request(route, params = {}, method = 'GET') {
    const url = new URL('/api/' + route, origin);
    url.search = new URLSearchParams(params).toString();
    const response = await fetch(url, {
      method, headers: { Origin: origin }, signal: AbortSignal.timeout(10000),
    });
    const body = await response.text();
    assert.equal(response.status, 200, method + ' ' + url.pathname + ' ' + body);
    return JSON.parse(body);
  }

  const { roots } = await request('roots');
  assert.ok(Array.isArray(roots), 'GET /api/roots must return a roots array');
  const chosen = roots.find(root => root.label === path.basename(folder));
  assert.ok(chosen?.id, 'Configured synthetic root was not offered');
  const root = chosen.id;
  const { directories } = await request('directories', { root });
  assert.deepEqual(directories, [{ name: 'nested', path: 'nested' }]);

  const before = await request('scan', { root });
  assert.deepEqual(before.entries.map(row => [row.path, row.type]), [
    ['large.bin', 'file'], ['nested', 'directory'], ['small.bin', 'file'],
  ]);
  const sizes = before.entries.map(row => row.size);
  assert.ok(sizes[0] > sizes[1] && sizes[1] > sizes[2] && sizes[2] > 0);
  assert.equal(before.total, sizes.reduce((a, b) => a + b, 0));
  const nested = await request('scan', { root, path: 'nested' });
  assert.deepEqual(nested.entries.map(row => [row.path, row.type]), [['nested/scratch.bin', 'file']]);
  const removed = nested.entries[0].size;
  assert.ok(removed > 0);
  assert.equal(nested.total, removed);

  assert.deepEqual(await request('file', { root, path: 'nested/scratch.bin' }, 'DELETE'), { ok: true });
  await assert.rejects(access(path.join(folder, 'nested', 'scratch.bin')), { code: 'ENOENT' });
  const emptied = await request('scan', { root, path: 'nested' });
  assert.deepEqual(emptied.entries, []);
  assert.equal(emptied.total, 0);
  const after = await request('scan', { root });
  assert.equal(before.total - after.total, removed);
  assert.deepEqual(after.entries.map(row => row.name).sort(), ['large.bin', 'nested', 'small.bin']);
}

const work = await mkdtemp(path.join(tmpdir(), 'gdu-package-'));
try {
  const folder = path.join(work, 'fixture');
  await mkdir(path.join(folder, 'nested'), { recursive: true });
  await writeFile(path.join(folder, 'large.bin'), Buffer.alloc(1024 * 1024, 0x33));
  await writeFile(path.join(folder, 'nested', 'scratch.bin'), Buffer.alloc(64 * 1024, 0x55));
  await writeFile(path.join(folder, 'small.bin'), Buffer.alloc(8 * 1024, 0x77));
  const env = { ...process.env, PORT: '0', GDU_ROOT: folder, GDU_DATA_DIR: path.join(work, 'data'), ACDE_APP_ID: 'gdu' };
  // An executable override or a developer's PATH must not mask a missing packaged scanner.
  delete env.GDU_BIN;
  env.PATH = '';
  const server = spawn(process.execPath, [backend], { cwd: work, env, stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = once(server, 'close');
  try {
    await Promise.race([
      ready(server.stdout).then(origin => verifyApi(origin, folder)),
      closed.then(([code, signal]) => { throw new Error('Packaged backend exited early: ' + (signal || code)); }),
    ]);
  } finally {
    server.kill('SIGKILL');
    await closed;
  }
} finally {
  await rm(work, { recursive: true, force: true });
}
console.log('Packaged gdu v5.39.0 passed root selection, sorted scans, drill-down and deletion.');
