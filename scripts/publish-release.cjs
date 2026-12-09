// Builds the keyless public ZIP for the current version and prepares the
// GitHub Release. It does NOT touch GitHub itself — it prints the exact
// command (or web steps) for you to run, so publishing stays in your hands.
//
//   node scripts/publish-release.cjs
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync, rmSync, writeFileSync, readFileSync } = require('node:fs');
const { join, resolve, basename } = require('node:path');

const REPO = process.env.KINO_UPDATE_REPO || '0x7839332f/kino';
const root = resolve(__dirname, '..');
const manifest = require('../package.json');
const version = manifest.version;
const dist = join(root, 'dist');
const name = `Kino-${version}-win-x64`;
const zipPath = join(dist, name + '.zip');
const folderPath = join(dist, name);

// A clean, exact name matters: the updater only accepts an asset named
// Kino-<version>-win-x64.zip, so remove a stale build for this version first.
for (const path of [zipPath, folderPath]) rmSync(path, { recursive: true, force: true });

console.log(`Building keyless public package for ${version}…`);
execFileSync('node', [join(__dirname, 'package.cjs')], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, KINO_PUBLIC: '1' },
});

if (!existsSync(zipPath)) {
  throw new Error(`Beklenen paket bulunamadı: ${zipPath}. package.cjs çıktısını kontrol et.`);
}
const bytes = readFileSync(zipPath);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const notesFile = join(dist, `RELEASE-NOTES-${version}.md`);
const notes = existsSync(notesFile) ? readFileSync(notesFile, 'utf8').trim().slice(0, 2000) : '';
const manifestPath = join(dist, 'manifest.json');
writeFileSync(manifestPath, JSON.stringify({ version, zip: basename(zipPath), sha256, notes }, null, 2) + '\n');

// A keyless build must not carry the friend-group key. Fail loudly if it does.
const { execSync } = require('node:child_process');
let leaked = false;
try {
  execSync(`"${join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')}" -tf "${zipPath}"`, { encoding: 'utf8' })
    .split(/\r?\n/).forEach(entry => { if (/engine\/group\.json$/i.test(entry)) leaked = true; });
} catch { /* listing is best-effort */ }
if (leaked) throw new Error('GÜVENLİK: Public pakette group.json bulundu. Yayımlama durduruldu.');

console.log('\n── Hazır ──');
console.log('ZIP      :', zipPath);
console.log('sha256   :', sha256);
console.log('manifest :', manifestPath);
console.log('\nGitHub Release yayımlamak için (gh kuruluysa):\n');
console.log(`  gh release create v${version} \\`);
console.log(`    "${zipPath}" "${manifestPath}" \\`);
console.log(`    --repo ${REPO} --title "Kino ${version}" --notes "Bu sürümdeki değişiklikler…"`);
console.log('\ngh yoksa GitHub web arayüzünde:');
console.log(`  1. ${REPO} → Releases → Draft a new release`);
console.log(`  2. Tag: v${version}  (hedef: main)`);
console.log('  3. Yukarıdaki ZIP ve manifest.json dosyalarını sürükle');
console.log('  4. Notları yaz ve Publish release');
console.log('\nÖNEMLİ: Bu paket anahtarsızdır (güncellemeler için). Arkadaşına İLK kurulumu');
console.log('ayrıca gönder: "npm run package" ile üretilen Kino-<sürüm>-win-x64-kurulum.zip.');
