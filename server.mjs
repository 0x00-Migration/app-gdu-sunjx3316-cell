import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import * as fs from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const base = path.dirname(fileURLToPath(import.meta.url));
const packaged = Boolean(process.env.ACDE_APP_ID);
const stateDir = path.resolve(process.env.GDU_DATA_DIR || process.env.ACDE_APP_DATA || path.join(base, '.acde', 'preview-data'));
const staticFiles = new Map([
  ['/', ['index.html', 'text/html']],
  ['/index.html', ['index.html', 'text/html']],
  ['/src/main.js', ['src/main.js', 'text/javascript']],
  ['/src/i18n.js', ['src/i18n.js', 'text/javascript']],
  ['/src/locales/en.js', ['src/locales/en.js', 'text/javascript']],
  ['/src/locales/zh.js', ['src/locales/zh.js', 'text/javascript']],
  ['/src/style.css', ['src/style.css', 'text/css']],
  ['/icon.svg', ['icon.svg', 'image/svg+xml']],
]);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function ensureDemo() {
  const demo = path.join(stateDir, 'demo');
  await fs.mkdir(stateDir, { recursive: true, mode: 0o700 });
  try {
    const stat = await fs.lstat(demo);
    if (!stat.isDirectory()) throw new Error('示例工作区需要一个真实目录。');
    return demo;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  // Publish the complete sample atomically. Deletions in an existing sample persist.
  const staging = await fs.mkdtemp(path.join(stateDir, 'demo-init-'));
  try {
    const files = [
      ['Media/Footage/interview.mov', 3584], ['Media/field-recording.wav', 1024],
      ['Design/Source/brand-assets.psd', 2816], ['Design/cover.png', 384],
      ['Archives/previous-release.zip', 1280], ['Documents/field-notes.pdf', 352],
      ['Documents/brief.md', 8], ['exports.zip', 704], ['notes.txt', 4],
    ];
    for (const [relative, kib] of files) {
      const target = path.join(staging, relative);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, Buffer.alloc(kib * 1024, 0x47));
    }
    try {
      await fs.rename(staging, demo);
    } catch (error) {
      // A second process may have finished initializing the same sample first.
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code) || !(await fs.lstat(demo)).isDirectory()) throw error;
    }
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
  return demo;
}

async function standardFolder(name, xdgName) {
  const home = os.homedir();
  let location = path.join(home, name);
  if (process.platform === 'linux') {
    try {
      const config = await fs.readFile(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'user-dirs.dirs'), 'utf8');
      const match = config.match(new RegExp('^XDG_' + xdgName + '_DIR="([^"\n]*)"$', 'm'));
      if (match) {
        location = match[1].replace(/^\$HOME(?=\/|$)/, () => home);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') return null;
    }
  } else if (process.platform === 'win32') {
    const knownValue = name === 'Documents' ? 'Personal' : '{374DE290-123F-4565-9164-39C4925E467B}';
    const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const key = 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders';
    // Known-folder settings can point at OneDrive or another redirected location.
    const script = '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); ' +
      "[Console]::Write([Microsoft.Win32.Registry]::GetValue('" + key + "','" + knownValue + "',$null))";
    try {
      const { stdout } = await run(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 4000 });
      if (stdout.trim()) location = stdout.trim();
    } catch { /* Standard installations also expose the default folder under the user profile. */ }
  }
  if (!path.isAbsolute(location)) return null;
  const fromFolderToHome = path.relative(location, home);
  if (!fromFolderToHome || (!fromFolderToHome.startsWith('..' + path.sep) && fromFolderToHome !== '..' && !path.isAbsolute(fromFolderToHome))) return null;
  return path.resolve(location);
}

async function availableRoots() {
  const roots = new Map();
  const add = async (id, label, dir, required = false) => {
    if (!dir) return;
    try {
      const stat = await fs.lstat(dir, { bigint: true });
      if (!stat.isDirectory()) throw new Error('目录不可用');
      const location = await fs.realpath(dir);
      await fs.access(location, constants.R_OK);
      roots.set(id, { id, label, location, dev: stat.dev, ino: stat.ino });
    } catch (error) {
      if (required) throw new Error(label + ' 无法打开：' + error.message);
    }
  };
  await add('demo', '示例工作区', await ensureDemo(), true);
  if (process.env.GDU_ROOT) {
    const chosen = path.resolve(process.env.GDU_ROOT);
    await add('local', path.basename(chosen) || chosen, chosen, true);
  } else {
    await add('documents', '文档', await standardFolder('Documents', 'DOCUMENTS'));
    await add('downloads', '下载', await standardFolder('Downloads', 'DOWNLOAD'));
  }
  return roots;
}

function partsOf(relative) {
  if (!relative) return [];
  const parts = relative.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || part.includes('\0') ||
        (process.platform === 'win32' && (/[\\<>:"|?*\x00-\x1f]|[. ]$/.test(part) || /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i.test(part)))) {
      throw new RequestError(400, '目录路径无效。');
    }
  }
  return parts;
}

async function checkedPath(root, parts) {
  let target = root.location;
  let stat = await fs.lstat(target, { bigint: true });
  checkRoot(root, stat);
  for (const part of parts) {
    target = path.join(target, part);
    stat = await fs.lstat(target);
    if (stat.isSymbolicLink()) throw new RequestError(403, '不能访问符号链接或目录联接。');
  }
  const physical = await fs.realpath(target);
  if (path.relative(target, physical) !== '') throw new RequestError(403, '路径已发生变化，请重新选择。');
  return { target, stat };
}

function checkRoot(root, stat) {
  if (!stat.isDirectory() || stat.dev !== root.dev || stat.ino !== root.ino) {
    throw new RequestError(409, '根目录已经改变，请重新打开应用。');
  }
}

function listEntry(parent, name) {
  return { name, path: parent ? parent + '/' + name : name };
}

async function findBinary() {
  if (process.env.GDU_BIN) return path.resolve(process.env.GDU_BIN);
  const name = process.platform === 'win32' ? 'gdu.exe' : 'gdu';
  for (const candidate of [path.join(base, 'vendor', name), path.join(base, '..', 'web', name)]) {
    try {
      await fs.access(candidate, constants.X_OK);
      return candidate;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return name;
}

let activeScans = 0;
async function scan(directory, relative, signal) {
  if (activeScans >= 2) throw new RequestError(429, '已有扫描正在进行，请稍后重试。');
  activeScans++;
  try {
    const files = await fs.readdir(directory, { withFileTypes: true });
    const types = new Map(files.filter(file => file.isFile() || file.isDirectory())
      .map(file => [file.name, file.isDirectory() ? 'directory' : 'file']));
    const bin = await findBinary();
    const args = ['--config-file', process.platform === 'win32' ? 'NUL' : '/dev/null',
      '--non-interactive', '--no-color', '--no-progress', '--no-delete', '--no-spawn-shell',
      ...(process.platform === 'linux' ? ['--no-cross'] : []),
      '--follow-symlinks=false', '--output-attrs=dsize,notreg', '--output-file', '-', '--', directory];
    let stdout;
    try {
      ({ stdout } = await run(bin, args, { signal, timeout: 300_000, maxBuffer: 96 * 1024 * 1024, windowsHide: true }));
    } catch (error) {
      if (error.code === 'ENOENT') throw new RequestError(503, '找不到 gdu 扫描程序。请安装 gdu 或设置 GDU_BIN 后重试。');
      if (error.code === 'EACCES') throw new RequestError(503, 'gdu 缺少执行权限。');
      if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new RequestError(413, '扫描结果过大，请选择一个子目录。');
      if (error.killed || error.name === 'AbortError') throw new RequestError(408, '扫描已中止或超时，请重新扫描或选择子目录。');
      throw new RequestError(502, 'gdu 扫描失败：' + (error.stderr?.trim().slice(0, 240) || '扫描程序提前退出。'));
    }
    let tree;
    try {
      const report = JSON.parse(stdout);
      if (report[2]?.progname !== 'gdu' || !Array.isArray(report[3]) || !report[3][0]) throw new Error();
      tree = report[3];
    } catch {
      throw new RequestError(502, '无法读取 gdu 扫描结果。');
    }
    const entries = [];
    const partial = /"read_error"\s*:\s*true/.test(stdout);
    for (const item of tree.slice(1)) {
      const directoryItem = Array.isArray(item);
      const row = directoryItem ? item[0] : item;
      const type = types.get(row.name);
      if (!type || row.notreg || type !== (directoryItem ? 'directory' : 'file')) continue;
      // gdu's export omits dsize on zero-byte regular files.
      const size = (directoryItem ? (row.gdu_dsize ?? row.dsize) : row.dsize) ?? 0;
      if (!Number.isSafeInteger(size) || size < 0) throw new RequestError(502, 'gdu 返回了无效的占用字节数。');
      entries.push({ ...listEntry(relative, row.name), type, size });
    }
    entries.sort((a, b) => b.size - a.size || a.name.localeCompare(b.name));
    return { path: relative, entries, total: entries.reduce((sum, entry) => sum + entry.size, 0), partial };
  } finally {
    activeScans--;
  }
}

async function deleteFile(root, parts) {
  if (!parts.length) throw new RequestError(400, '请选择一个文件。');
  const { target, stat } = await checkedPath(root, parts);
  if (!stat.isFile()) throw new RequestError(400, '只能删除普通文件。');
  if (process.platform !== 'linux') return fs.unlink(target);

  // Keep the Linux parent pinned during unlink, even if a directory is concurrently renamed.
  const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
  let parent = await fs.open(root.location, directoryFlags);
  try {
    checkRoot(root, await parent.stat({ bigint: true }));
    for (const part of parts.slice(0, -1)) {
      const next = await fs.open(path.join('/proc/self/fd', String(parent.fd), part), directoryFlags);
      await parent.close();
      parent = next;
    }
    const file = path.join('/proc/self/fd', String(parent.fd), parts.at(-1));
    const current = await fs.lstat(file);
    if (!current.isFile() || current.ino !== stat.ino || current.dev !== stat.dev) {
      throw new RequestError(409, '文件已经改变，请刷新后再删除。');
    }
    await fs.unlink(file);
  } finally {
    await parent.close();
  }
}

function checkOrigin(request) {
  const host = request.headers.host || '';
  const loopback = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/.test(host);
  const appHost = packaged && /^acde\.local(:\d{1,5})?$/.test(host);
  const origin = request.headers.origin;
  if ((!loopback && !appHost) || request.headers['sec-fetch-site'] === 'cross-site' ||
      (origin && origin !== 'http://' + host && !(packaged && origin === 'http://acde.local'))) {
    throw new RequestError(403, '只允许从本应用访问。');
  }
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

const roots = await availableRoots();
const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Frame-Options', 'SAMEORIGIN');
  try {
    checkOrigin(request);
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/api/roots' && request.method === 'GET') {
      return json(response, 200, { roots: [...roots.values()].map(({ id, label }) => ({ id, label })) });
    }
    if (staticFiles.has(url.pathname) && request.method === 'GET') {
      const [filename, mime] = staticFiles.get(url.pathname);
      const content = await fs.readFile(path.join(base, filename));
      response.writeHead(200, { 'Content-Type': mime + '; charset=utf-8', 'Cache-Control': 'no-cache' });
      return response.end(content);
    }
    const method = { '/api/directories': 'GET', '/api/scan': 'GET', '/api/file': 'DELETE' }[url.pathname];
    if (!method) throw new RequestError(404, '找不到该资源。');
    if (request.method !== method) throw new RequestError(405, '请求方法无效。');
    const root = roots.get(url.searchParams.get('root'));
    if (!root) throw new RequestError(404, '找不到所选根目录。');
    const relative = url.searchParams.get('path') || '';
    const parts = partsOf(relative);
    if (url.pathname === '/api/file') {
      await deleteFile(root, parts);
      return json(response, 200, { ok: true });
    }
    const { target, stat } = await checkedPath(root, parts);
    if (!stat.isDirectory()) throw new RequestError(400, '请选择一个目录。');
    if (url.pathname === '/api/directories') {
      const items = await fs.readdir(target, { withFileTypes: true });
      const directories = items.filter(item => item.isDirectory()).map(item => listEntry(relative, item.name));
      directories.sort((a, b) => a.name.localeCompare(b.name));
      return json(response, 200, { directories });
    }
    const abort = new AbortController();
    response.once('close', () => abort.abort());
    return json(response, 200, await scan(target, relative, abort.signal));
  } catch (error) {
    if (response.destroyed) return;
    if (error instanceof RequestError) return json(response, error.status, { error: error.message });
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return json(response, 404, { error: '文件或目录已不存在，请刷新。' });
    if (['EACCES', 'EPERM'].includes(error.code)) return json(response, 403, { error: '没有权限访问此文件或目录。' });
    console.error(error);
    return json(response, 500, { error: '文件系统操作失败，请重试。' });
  }
});

server.listen(Number(process.env.PORT || 4176), '127.0.0.1', () => {
  const address = server.address();
  if (address && typeof address === 'object') console.log('gdu ready http://127.0.0.1:' + address.port);
});
