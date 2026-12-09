// End-to-end update against a real packaged build and a local stand-in for
// GitHub. Builds a keyless 0.7.1 public package, presents it as a release to a
// 0.7.0 "install", and drives the real updater through download → verify →
// extract → mirror → relaunch. Asserts the install becomes 0.7.1, the baked-in
// key is gone from the install, and the key in the data folder survives.
//
//   node tests/update-e2e.cjs
const http = require('node:http');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { cpSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { createUpdater } = require('../updater.cjs');

const root = resolve(__dirname, '..');
const dist = join(root, 'dist');
const netShim = { request: ({ url }) => http.request(url) };
const wait = ms => new Promise(r => setTimeout(r, ms));
const packageJson = join(root, 'package.json');
const lockJson = join(root, 'package-lock.json');

function buildPublic(version) {
  const savedPackage = readFileSync(packageJson, 'utf8');
  const savedLock = readFileSync(lockJson, 'utf8');
  try {
    writeFileSync(packageJson, savedPackage.replace(/"version": "[^"]+"/, `"version": "${version}"`));
    writeFileSync(lockJson, savedLock.replace(/"version": "[^"]+"/, `"version": "${version}"`));
    rmSync(join(dist, `Kino-${version}-win-x64`), { recursive: true, force: true });
    rmSync(join(dist, `Kino-${version}-win-x64.zip`), { force: true });
    execFileSync('node', [join(root, 'scripts', 'package.cjs')], {
      cwd: root, stdio: 'inherit', env: { ...process.env, KINO_PUBLIC: '1' },
    });
  } finally {
    writeFileSync(packageJson, savedPackage);
    writeFileSync(lockJson, savedLock);
  }
  const zipPath = join(dist, `Kino-${version}-win-x64.zip`);
  if (!existsSync(zipPath)) throw new Error('public build missing: ' + zipPath);
  return zipPath;
}

async function main() {
  const releaseVersion = '0.7.1';
  console.log('Building keyless public package', releaseVersion, '…');
  const zipPath = buildPublic(releaseVersion);
  const zipBytes = readFileSync(zipPath);
  const sha256 = createHash('sha256').update(zipBytes).digest('hex');

  const base = mkdtempSync(join(tmpdir(), 'kino-e2e-'));
  const install = join(base, 'install');
  const userData = join(base, 'userData');
  mkdirSync(userData, { recursive: true });
  // The install starts as a keyed 0.7.0 build: copy the 0.7.1 app, roll its
  // version back, and give it a baked-in key plus a migrated data-folder key.
  cpSync(join(dist, `Kino-${releaseVersion}-win-x64`), install, { recursive: true });
  const installPackage = join(install, 'resources', 'app', 'package.json');
  writeFileSync(installPackage, readFileSync(installPackage, 'utf8').replace(/"version": "[^"]+"/, '"version": "0.7.0"'));
  mkdirSync(join(install, 'resources', 'engine'), { recursive: true });
  writeFileSync(join(install, 'resources', 'engine', 'group.json'), '{"name":"seyir-e2e"}');
  writeFileSync(join(userData, 'friend-group-v2.json'), '{"name":"seyir-e2e"}');

  const repo = '0x7839332f/kino';
  const tag = `v${releaseVersion}`;
  const zipName = `Kino-${releaseVersion}-win-x64.zip`;
  const server = http.createServer((request, response) => {
    if (request.url === `/${repo}/releases/latest`) {
      response.statusCode = 302;
      response.setHeader('location', `/${repo}/releases/tag/${tag}`);
      response.end();
    } else if (request.url === `/${repo}/releases/download/${tag}/manifest.json`) {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ version: releaseVersion, zip: zipName, sha256 }));
    } else if (request.url === `/${repo}/releases/download/${tag}/${zipName}`) {
      response.setHeader('content-length', String(zipBytes.length));
      response.end(zipBytes);
    } else { response.statusCode = 404; response.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  const staging = join(base, 'staging');
  const updater = createUpdater({
    net: netShim, webBase: `http://127.0.0.1:${port}`, repo: '0x7839332f/kino', currentVersion: '0.7.0',
    installDir: install, stagingParent: staging,
  });

  let passed = false;
  try {
    // Run the real installed app so its exe is locked, exactly as in production
    // when the user clicks "Güncelle" and the app is still open.
    const running = spawn(join(install, 'Kino.exe'), [], {
      env: { ...process.env, SEYIR_USER_DATA: userData, SEYIR_PORT: '0', KINO_UPDATE_WEB: `http://127.0.0.1:${port}` },
      stdio: 'ignore', detached: true,
    });
    running.unref();
    await wait(3500);

    const info = await updater.check();
    assert.equal(info.updateAvailable, true, 'release detected');
    assert.equal(info.version, releaseVersion);
    console.log('Update detected:', info.version);
    const zip = await updater.download(info, f => process.stdout.write(`\rdownload ${Math.round(f * 100)}%  `));
    console.log('\ndownloaded & verified; applying…');
    await updater.apply(zip);
    // Production quits the app here; robocopy is already retrying the locked exe.
    await wait(1500);
    execFileSync('taskkill', ['/F', '/IM', 'Kino.exe', '/T'], { stdio: 'ignore' });

    // Wait for the detached script to mirror the new files in once unlocked.
    const deadline = Date.now() + 50000;
    let version = '0.7.0';
    while (Date.now() < deadline) {
      await wait(700);
      try { version = JSON.parse(readFileSync(installPackage, 'utf8')).version; } catch { /* mid-copy */ }
      if (version === releaseVersion && !existsSync(join(install, 'resources', 'engine', 'group.json'))) break;
    }
    assert.equal(version, releaseVersion, 'install upgraded to the release version');
    assert.ok(!existsSync(join(install, 'resources', 'engine', 'group.json')), 'baked key removed from install');
    assert.ok(existsSync(join(userData, 'friend-group-v2.json')), 'data-folder key survives the update');
    assert.ok(existsSync(join(install, 'Kino.exe')), 'app exe present after update');
    passed = true;
    console.log('\nPASS: a running packaged 0.7.0 install updated itself to', releaseVersion, 'and kept its friend-group key.');
  } finally {
    server.close();
    // The script relaunches the real Kino.exe; close every test instance.
    for (let i = 0; i < 3; i++) {
      try { execFileSync('taskkill', ['/F', '/IM', 'Kino.exe', '/T'], { stdio: 'ignore' }); } catch { /* none running */ }
      await wait(800);
    }
    rmSync(base, { recursive: true, force: true });
  }
  if (!passed) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exit(1); });
