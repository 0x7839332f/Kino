// Wraps a built portable Kino folder into a per-user NSIS setup .exe.
//
//   node scripts/make-setup.cjs [portable-folder]
//
// With no argument it uses the keyed folder for the current version
// (dist/Kino-<version>-win-x64-kurulum). Pass the keyless folder
// (dist/Kino-<version>-win-x64) to build a keyless setup.
const { execFileSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { join, resolve, basename } = require('node:path');

const root = resolve(__dirname, '..');
const version = require('../package.json').version;
const makensis = process.env.MAKENSIS
  || [
    'C:\\Program Files (x86)\\NSIS\\makensis.exe',
    'C:\\Program Files\\NSIS\\makensis.exe',
  ].find(existsSync);
if (!makensis) throw new Error('NSIS (makensis.exe) bulunamadı. winget install NSIS.NSIS ile kur.');

const src = resolve(process.argv[2] || join(root, 'dist', `Kino-${version}-win-x64-kurulum`));
if (!existsSync(join(src, 'Kino.exe'))) {
  throw new Error(`Portable klasör bulunamadı veya Kino.exe yok: ${src}. Önce npm run package çalıştır.`);
}
const keyed = basename(src).endsWith('-kurulum');
const out = join(root, 'dist', `Kino-${version}-Setup${keyed ? '-kurulum' : ''}.exe`);
const icon = join(root, 'assets', 'seyir.ico');

execFileSync(makensis, [
  '/V2',
  `/DVERSION=${version}`,
  `/DSRCDIR=${src}`,
  `/DOUTFILE=${out}`,
  `/DICON=${icon}`,
  join(root, 'scripts', 'installer.nsi'),
], { stdio: 'inherit' });

console.log(out);
console.log(keyed ? 'keyed setup — arkadaşına doğrudan ver' : 'keyless setup — yeni kurulumlar için (anahtar ayrıca gerekir)');
