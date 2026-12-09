// Unit tests for the GitHub updater against a local stand-in for the API and
// the release asset. No network and no Electron: the Electron `net` interface
// is modeled on Node's http, so a tiny http-based shim drives the same code.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const SYSTEM_TAR = join(process.env.SystemRoot || 'C:\Windows', 'System32', 'tar.exe');
const { createUpdater, parseVersion, isNewer } = require('../updater.cjs');

const netShim = { request: ({ url }) => http.request(url) };

function buildReleaseZip(version) {
  const work = mkdtempSync(join(tmpdir(), 'kino-rel-'));
  const folder = `Kino-${version}-win-x64`;
  const appDir = join(work, folder, 'resources', 'app');
  mkdirSync(appDir, { recursive: true });
  writeFileSync(join(work, folder, 'Kino.exe'), 'dummy-exe-' + version);
  writeFileSync(join(appDir, 'main.cjs'), '// new ' + version);
  const zipPath = join(work, folder + '.zip');
  execFileSync(SYSTEM_TAR, ['-a', '-c', '-f', zipPath, '-C', work, folder], { stdio: 'ignore' });
  const bytes = readFileSync(zipPath);
  return { work, zipPath, bytes, sha256: createHash('sha256').update(bytes).digest('hex'), folder };
}

const REPO = '0x7839332f/kino';

// Stands in for github.com: the releases/latest web redirect plus the asset CDN
// (manifest.json and the zip), the way the updater reads them — no REST API.
function startServer({ version, zipBytes, manifestSha256 }) {
  const tag = `v${version}`;
  const zipName = `Kino-${version}-win-x64.zip`;
  const server = http.createServer((request, response) => {
    if (request.url === `/${REPO}/releases/latest`) {
      response.statusCode = 302;
      response.setHeader('location', `/${REPO}/releases/tag/${tag}`);
      response.end();
    } else if (request.url === `/${REPO}/releases/download/${tag}/manifest.json`) {
      if (manifestSha256 === null) { response.statusCode = 404; response.end(); return; }
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ version, zip: zipName, sha256: manifestSha256, notes: `Kino ${version}\n\n- test notu` }));
    } else if (request.url === `/${REPO}/releases/download/${tag}/${zipName}`) {
      response.setHeader('content-length', String(zipBytes.length));
      response.end(zipBytes);
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

test('version comparison', () => {
  assert.deepEqual(parseVersion('v1.2.3'), [1, 2, 3]);
  assert.equal(isNewer('0.7.0', '0.6.0'), true);
  assert.equal(isNewer('0.6.0', '0.6.0'), false);
  assert.equal(isNewer('0.6.1', '0.10.0'), false);
  assert.equal(isNewer('1.0.0', '0.99.99'), true);
});

test('detects, verifies, downloads and extracts a newer release', async () => {
  const release = buildReleaseZip('9.9.9');
  const server = await startServer({ version: '9.9.9', zipBytes: release.bytes, manifestSha256: release.sha256 });
  const port = server.address().port;
  const install = mkdtempSync(join(tmpdir(), 'kino-install-'));
  const staging = mkdtempSync(join(tmpdir(), 'kino-staging-'));
  try {
    const updater = createUpdater({
      net: netShim,
      webBase: `http://127.0.0.1:${port}`,
      repo: '0x7839332f/kino',
      currentVersion: '0.6.0',
      installDir: install,
      stagingParent: staging,
    });
    const info = await updater.check();
    assert.equal(info.updateAvailable, true);
    assert.equal(info.version, '9.9.9');
    assert.equal(info.sha256, release.sha256);
    assert.match(info.notes, /test notu/);

    let progressed = false;
    const zipPath = await updater.download(info, () => { progressed = true; });
    assert.ok(existsSync(zipPath), 'zip written');
    assert.equal(createHash('sha256').update(readFileSync(zipPath)).digest('hex'), release.sha256);
    assert.ok(progressed, 'progress reported');

    const root = await updater.extract(zipPath);
    assert.ok(existsSync(join(root, 'Kino.exe')), 'extracted app has the exe');
    assert.equal(readFileSync(join(root, 'resources', 'app', 'main.cjs'), 'utf8'), '// new 9.9.9');

    const script = updater.writeApplyScript(root);
    const content = readFileSync(script, 'utf8');
    assert.match(content, /robocopy/);
    assert.match(content, /start "" ".*Kino\.exe"/);
    assert.ok(content.includes(install), 'script targets the install dir');
  } finally {
    server.close();
    rmSync(install, { recursive: true, force: true });
    rmSync(staging, { recursive: true, force: true });
    rmSync(release.work, { recursive: true, force: true });
  }
});

test('refuses an update whose hash does not match', async () => {
  const release = buildReleaseZip('9.9.9');
  const server = await startServer({ version: '9.9.9', zipBytes: release.bytes, manifestSha256: 'f'.repeat(64) });
  const port = server.address().port;
  const staging = mkdtempSync(join(tmpdir(), 'kino-staging-'));
  try {
    const updater = createUpdater({
      net: netShim,
      webBase: `http://127.0.0.1:${port}`,
      currentVersion: '0.6.0',
      installDir: staging,
      stagingParent: staging,
    });
    const info = await updater.check();
    assert.equal(info.sha256, 'f'.repeat(64));
    await assert.rejects(() => updater.download(info), /imzası eşleşmedi/);
  } finally {
    server.close();
    rmSync(staging, { recursive: true, force: true });
    rmSync(release.work, { recursive: true, force: true });
  }
});

test('does not offer an older or equal release', async () => {
  const release = buildReleaseZip('0.6.0');
  const server = await startServer({ version: '0.6.0', zipBytes: release.bytes, manifestSha256: release.sha256 });
  const port = server.address().port;
  try {
    const updater = createUpdater({
      net: netShim,
      webBase: `http://127.0.0.1:${port}`,
      currentVersion: '0.6.0',
      installDir: release.work,
      stagingParent: join(release.work, 's'),
    });
    const info = await updater.check();
    assert.equal(info.updateAvailable, false);
  } finally {
    server.close();
    rmSync(release.work, { recursive: true, force: true });
  }
});

// The apply step mirrors the new app over the install folder. This verifies the
// exact robocopy flags the generated script uses: the keyless update removes the
// old key baked into the install, adds the new files, and drops files that are
// gone — while the key kept in the user's data folder is untouched.
test('mirroring a keyless update replaces files and drops the baked-in key', () => {
  const base = mkdtempSync(join(tmpdir(), 'kino-mirror-'));
  const install = join(base, 'install');
  const staging = join(base, 'new');
  const userData = join(base, 'userData');
  mkdirSync(join(install, 'resources', 'engine'), { recursive: true });
  mkdirSync(join(staging, 'resources', 'engine'), { recursive: true });
  mkdirSync(userData, { recursive: true });
  // Installed keyed build: has the key and an old file.
  writeFileSync(join(install, 'Kino.exe'), 'old-exe');
  writeFileSync(join(install, 'old-only.txt'), 'remove me');
  writeFileSync(join(install, 'resources', 'engine', 'group.json'), '{"name":"seyir-x"}');
  // First run migrated the key into userData.
  writeFileSync(join(userData, 'friend-group-v2.json'), '{"name":"seyir-x"}');
  // Keyless update payload: new exe, a new file, and NO group.json.
  writeFileSync(join(staging, 'Kino.exe'), 'new-exe');
  writeFileSync(join(staging, 'added.txt'), 'added');
  writeFileSync(join(staging, 'resources', 'engine', 'easytier-core.exe'), 'bin');

  const robocopy = join(process.env.SystemRoot || 'C:\Windows', 'System32', 'robocopy.exe');
  try {
    execFileSync(robocopy, [staging, install, '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/R:2', '/W:1'], { stdio: 'ignore' });
  } catch (error) {
    // robocopy uses 0-7 for success; >=8 is a real failure.
    if ((error.status ?? 0) >= 8) throw error;
  }
  assert.equal(readFileSync(join(install, 'Kino.exe'), 'utf8'), 'new-exe', 'exe replaced');
  assert.ok(existsSync(join(install, 'added.txt')), 'new file added');
  assert.ok(!existsSync(join(install, 'old-only.txt')), 'stale file removed');
  assert.ok(!existsSync(join(install, 'resources', 'engine', 'group.json')), 'baked key removed from install');
  assert.ok(existsSync(join(userData, 'friend-group-v2.json')), 'key in user data survives');
  rmSync(base, { recursive: true, force: true });
});

// Electron's net emits a 'redirect' event in manual mode (unlike Node http,
// which delivers the 3xx as a 'response'). This simulates that path so the
// "Redirect was cancelled" regression cannot come back.
test('handles an Electron-style redirect event', async () => {
  const release = buildReleaseZip('9.9.9');
  const server = await startServer({ version: '9.9.9', zipBytes: release.bytes, manifestSha256: release.sha256 });
  const port = server.address().port;
  const { EventEmitter } = require('node:events');
  const electronNet = {
    request: ({ url, redirect }) => {
      if (redirect === 'manual') {
        const req = new EventEmitter();
        req.setHeader = () => {};
        req.abort = () => {};
        req.end = () => setImmediate(() =>
          req.emit('redirect', 302, 'GET', `http://127.0.0.1:${port}/0x7839332f/kino/releases/tag/v9.9.9`));
        return req;
      }
      return http.request(url);
    },
  };
  try {
    const updater = createUpdater({
      net: electronNet,
      webBase: `http://127.0.0.1:${port}`,
      repo: '0x7839332f/kino',
      currentVersion: '0.6.0',
      installDir: release.work,
      stagingParent: join(release.work, 's'),
    });
    const info = await updater.check();
    assert.equal(info.updateAvailable, true);
    assert.equal(info.version, '9.9.9');
    assert.equal(info.sha256, release.sha256);
  } finally {
    server.close();
    rmSync(release.work, { recursive: true, force: true });
  }
});
