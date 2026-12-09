// In-app updates from public GitHub Releases.
//
// A release publishes a keyless portable ZIP (built with KINO_PUBLIC=1) named
//   Kino-<version>-win-x64.zip
// The friend group key is never in a release; it lives in the user's data
// folder, so applying an update never touches it.
//
// Integrity: the ZIP's sha256 must match either the GitHub asset `digest`
// field (sha256:...) or a `manifest.json` release asset { version, zip, sha256 }.
// An update whose hash cannot be verified is refused.
const { createHash } = require('node:crypto');
const { createWriteStream, existsSync, mkdirSync, rmSync, readFileSync, writeFileSync } = require('node:fs');
const { spawn, execFile } = require('node:child_process');
const { join, dirname, basename } = require('node:path');
const { tmpdir } = require('node:os');

const SYSTEM_TAR = join(process.env.SystemRoot || 'C:\Windows', 'System32', 'tar.exe');

const DEFAULT_REPO = '0x7839332f/kino';

// Returns [major, minor, patch] from "v1.2.3" / "1.2.3"; missing parts are 0.
function parseVersion(text) {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(String(text || ''));
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function isNewer(candidate, current) {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

function createUpdater({
  net,
  repo = process.env.KINO_UPDATE_REPO || DEFAULT_REPO,
  webBase = process.env.KINO_UPDATE_WEB || 'https://github.com',
  currentVersion,
  installDir,
  exeName = 'Kino.exe',
  stagingParent = join(tmpdir(), 'kino-update'),
} = {}) {
  // Reads a URL fully into a Buffer, following redirects, with a hard cap.
  function fetchBuffer(url, { headers = {}, limit = 220 * 1024 * 1024, onProgress } = {}) {
    return new Promise((resolve, reject) => {
      const request = net.request({ url, redirect: 'follow' });
      request.setHeader('User-Agent', 'Kino-Updater');
      for (const [key, value] of Object.entries(headers)) request.setHeader(key, value);
      request.on('response', response => {
        if (response.statusCode >= 400) {
          reject(new Error(`Sunucu ${response.statusCode} döndürdü.`));
          response.resume();
          return;
        }
        const total = Number(response.headers['content-length']) || 0;
        const chunks = [];
        let received = 0;
        response.on('data', chunk => {
          received += chunk.length;
          if (received > limit) {
            reject(new Error('İndirilen dosya beklenenden büyük.'));
            request.abort();
            return;
          }
          chunks.push(chunk);
          if (onProgress && total) onProgress(received / total);
        });
        response.on('end', () => resolve(Buffer.concat(chunks)));
        response.on('error', reject);
      });
      request.on('error', reject);
      request.end();
    });
  }

  // Reads where one redirect points without following it. Electron's net emits
  // a 'redirect' event in manual mode (and errors with "Redirect was cancelled"
  // if it is ignored); Node's http instead delivers the 3xx as a 'response'.
  // Handle both so the same code works in the app and in tests.
  function resolveLocation(url) {
    return new Promise((resolve, reject) => {
      const request = net.request({ url, redirect: 'manual' });
      request.setHeader('User-Agent', 'Kino-Updater');
      let settled = false;
      const finish = (status, location) => {
        if (settled) return;
        settled = true;
        try { request.abort(); } catch { /* already closing */ }
        resolve({ status, location });
      };
      request.on('redirect', (statusCode, _method, redirectUrl) => finish(statusCode, redirectUrl));
      request.on('response', response => {
        response.resume();
        const location = Array.isArray(response.headers.location) ? response.headers.location[0] : response.headers.location;
        finish(response.statusCode, location);
      });
      request.on('error', error => { if (!settled) reject(error); });
      request.end();
    });
  }

  // Finds the newest release tag via the releases/latest web redirect. This
  // avoids the GitHub REST API, whose unauthenticated limit (60/hour per IP)
  // can 403 a whole friend group; the web redirect and asset CDN do not.
  async function latestTag() {
    // Follow the chain (releases/latest → tag), and a repo-rename 301 in between
    // if the owner/repo was renamed, until a .../tag/<version> URL is reached.
    let url = `${webBase}/${repo}/releases/latest`;
    for (let hop = 0; hop < 6; hop++) {
      const { status, location } = await resolveLocation(url);
      if (status === 403 || status === 429) {
        throw new Error('GitHub şu an güncelleme sorgularını sınırladı. Birkaç dakika sonra tekrar dene.');
      }
      if (!location) break;
      const absolute = location.startsWith('http') ? location : new URL(location, url).href;
      const match = /\/tag\/([^/?#]+)/.exec(absolute);
      if (match) return decodeURIComponent(match[1]);
      url = absolute;
    }
    throw new Error('En son sürüm bilgisi alınamadı. İnternet bağlantını kontrol edip tekrar dene.');
  }

  // Decides whether the newest release is a usable update.
  async function check() {
    const tag = await latestTag();
    const version = tag.replace(/^v/i, '');
    if (!parseVersion(version) || !isNewer(version, currentVersion)) {
      return { updateAvailable: false, version, currentVersion };
    }
    // Assets live on the release's download CDN (no API, no rate limit).
    const base = `${webBase}/${repo}/releases/download/${encodeURIComponent(tag)}`;
    let sha256 = null;
    let zipName = `Kino-${version}-win-x64.zip`;
    let notes = '';
    try {
      const manifest = JSON.parse((await fetchBuffer(`${base}/manifest.json`, { limit: 1 << 20 })).toString('utf8'));
      if (manifest && typeof manifest.sha256 === 'string' && (!manifest.version || manifest.version === version)) {
        sha256 = manifest.sha256.toLowerCase();
        if (typeof manifest.zip === 'string') zipName = manifest.zip;
        if (typeof manifest.notes === 'string') notes = manifest.notes.slice(0, 2000);
      }
    } catch { /* no manifest → sha256 stays null and download() refuses it */ }
    return {
      updateAvailable: true,
      version,
      currentVersion,
      notes,
      zipName,
      zipUrl: `${base}/${encodeURIComponent(zipName)}`,
      sha256,
    };
  }

  // Downloads the ZIP, checks its hash, and returns the local path.
  async function download(info, onProgress) {
    if (!info?.zipUrl) throw new Error('Güncelleme paketi bulunamadı.');
    if (!info.sha256) throw new Error('Güncelleme doğrulanamadı (imza yok). Güvenlik için kurulmadı.');
    rmSync(stagingParent, { recursive: true, force: true });
    mkdirSync(stagingParent, { recursive: true });
    const zipPath = join(stagingParent, info.zipName || 'update.zip');
    const buffer = await fetchBuffer(info.zipUrl, { onProgress });
    const digest = createHash('sha256').update(buffer).digest('hex');
    if (digest !== info.sha256.toLowerCase()) {
      rmSync(stagingParent, { recursive: true, force: true });
      throw new Error('Güncelleme imzası eşleşmedi. Güvenlik için kurulmadı.');
    }
    writeFileSync(zipPath, buffer);
    return zipPath;
  }

  // Extracts the ZIP and returns the folder that holds the new app files.
  function extract(zipPath) {
    const extractDir = join(stagingParent, 'extract');
    rmSync(extractDir, { recursive: true, force: true });
    mkdirSync(extractDir, { recursive: true });
    return new Promise((resolve, reject) => {
      execFile(SYSTEM_TAR, ['-xf', zipPath, '-C', extractDir], { windowsHide: true }, error => {
        if (error) return reject(new Error('Güncelleme paketi açılamadı.'));
        const { readdirSync, statSync } = require('node:fs');
        const entries = readdirSync(extractDir).filter(name => statSync(join(extractDir, name)).isDirectory());
        // The ZIP wraps everything in a single Kino-<version>-win-x64 folder.
        const root = entries.length === 1 ? join(extractDir, entries[0]) : extractDir;
        if (!existsSync(join(root, exeName))) return reject(new Error('Güncelleme paketi beklenen uygulamayı içermiyor.'));
        resolve(root);
      });
    });
  }

  // Writes a script that mirrors the new files over the install folder,
  // relaunches, and cleans up. It does not poll for the app to exit: robocopy
  // retries the few files still locked while the app finishes quitting (up to
  // ~60 seconds), which avoids fragile tasklist/timeout loops under a detached
  // process with no console. Returns the script path.
  function writeApplyScript(stagingRoot) {
    const script = join(stagingParent, 'apply-update.cmd');
    const lines = [
      '@echo off',
      'setlocal',
      `robocopy "${stagingRoot}" "${installDir}" /MIR /NFL /NDL /NJH /NJS /NP /R:60 /W:1 >nul`,
      'if errorlevel 8 ( exit /b 1 )',
      `start "" "${join(installDir, exeName)}"`,
      `>nul 2>&1 rmdir /S /Q "${stagingParent}"`,
      'endlocal',
    ];
    writeFileSync(script, lines.join('\r\n') + '\r\n', 'utf8');
    return script;
  }

  return {
    check,
    download,
    extract,
    writeApplyScript,
    isNewer: candidate => isNewer(candidate, currentVersion),
    // Full apply: extract, write the script, launch it detached. The caller
    // quits the app right after so the script can replace the files.
    async apply(zipPath, { launch = true } = {}) {
      const stagingRoot = await extract(zipPath);
      const script = writeApplyScript(stagingRoot);
      if (launch) {
        const child = spawn('cmd.exe', ['/c', script], { detached: true, stdio: 'ignore', windowsHide: true });
        child.unref();
      }
      return { stagingRoot, script };
    },
    config: { repo, webBase, currentVersion, installDir, exeName, stagingParent },
  };
}

module.exports = { createUpdater, parseVersion, isNewer };
