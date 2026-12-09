const { execFileSync } = require('node:child_process');
const { randomBytes, randomInt } = require('node:crypto');
const { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const { Data, NtExecutable, NtExecutableResource, Resource } = require('resedit');
const manifest = require('../package.json');
const { validateGroup } = require('../easytier.cjs');

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('The Kino portable package uses Windows x64.');
}

const root = resolve(__dirname, '..');
const native = join(root, 'native', 'build', 'Release', 'seyir-audio.exe');
const network = join(root, 'native', 'build', 'Release', 'seyir-network.exe');
const windows = join(root, 'native', 'build', 'Release', 'seyir-windows.exe');
if (!existsSync(native) || !existsSync(network) || !existsSync(windows)) throw new Error('Run npm run build:native before packaging.');
const piko = resolve(process.env.SEYIR_PIKO_PATH || join(root, '..', '..', 'hamachi-project'));
const pikoBundle = join(piko, 'artifacts', 'Nexora-0.5.2-win-x64');
const engineFiles = ['easytier-core.exe', 'easytier-cli.exe', 'wintun.dll', 'Packet.dll'];
for (const file of engineFiles) {
  if (!existsSync(join(pikoBundle, 'engine', file))) throw new Error('Missing Piko EasyTier binary: ' + file);
}
// KINO_PUBLIC=1 builds the keyless ZIP published to GitHub Releases: it carries
// no friend-group key, so it is safe in a public repo and is used for updates.
// The default build bakes the key in and is the one you hand a friend directly.
const isPublic = process.env.KINO_PUBLIC === '1';
let group = null;
if (!isPublic) {
  const groupFile = resolve(process.env.SEYIR_GROUP_FILE || join(process.env.LOCALAPPDATA, 'Seyir', 'friend-group-v2.json'));
  if (!existsSync(groupFile)) {
    mkdirSync(dirname(groupFile), { recursive: true });
    const fresh = {
      name: 'seyir-' + randomBytes(16).toString('hex'),
      secret: randomBytes(32).toString('hex'),
      subnet: `10.${randomInt(128, 224)}.0.0/16`,
    };
    try {
      writeFileSync(groupFile, JSON.stringify(fresh), { flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  group = validateGroup(JSON.parse(readFileSync(groupFile, 'utf8')));
}
const electron = require('electron');
const output = join(root, 'dist');
mkdirSync(output, { recursive: true });
const base = isPublic ? `Kino-${manifest.version}-win-x64` : `Kino-${manifest.version}-win-x64-kurulum`;
let name = base;
let next = 2;
while (existsSync(join(output, name)) || existsSync(join(output, name + '.zip'))) name = base + '-' + next++;
const target = join(output, name);
cpSync(dirname(electron), target, { recursive: true, force: false, errorOnExist: true });
const executable = join(target, 'Kino.exe');
renameSync(join(target, 'electron.exe'), executable);

const image = Data.IconFile.from(readFileSync(join(root, 'assets', 'seyir.ico')));
const program = NtExecutable.from(readFileSync(executable), { ignoreCert: true });
const programResources = NtExecutableResource.from(program);
const iconGroup = programResources.entries.find(entry => entry.type === 14);
Resource.IconGroupEntry.replaceIconsForResource(
  programResources.entries, iconGroup?.id ?? 1, iconGroup?.lang ?? 1033, image.icons.map(item => item.data),
);
programResources.outputResource(program);
writeFileSync(executable, Buffer.from(program.generate()));

const resources = join(target, 'resources');
rmSync(join(resources, 'default_app.asar'), { force: true });
const packagedApp = join(resources, 'app');
mkdirSync(join(packagedApp, 'node_modules'), { recursive: true });
for (const file of ['package.json', 'main.cjs', 'capture-desktop.cjs', 'pcm-transport.cjs', 'preload.cjs', 'overlay-preload.cjs', 'rooms.cjs', 'easytier.cjs', 'friend-network.cjs', 'updater.cjs', 'main-strings.cjs']) {
  copyFileSync(join(root, file), join(packagedApp, file));
}
cpSync(join(root, 'ui'), join(packagedApp, 'ui'), { recursive: true });
cpSync(join(root, 'assets'), join(packagedApp, 'assets'), { recursive: true });
cpSync(join(root, 'node_modules', 'ws'), join(packagedApp, 'node_modules', 'ws'), { recursive: true });
copyFileSync(native, join(resources, 'seyir-audio.exe'));
copyFileSync(windows, join(resources, 'seyir-windows.exe'));
const engine = join(resources, 'engine');
mkdirSync(engine);
for (const file of engineFiles) copyFileSync(join(pikoBundle, 'engine', file), join(engine, file));
copyFileSync(network, join(engine, 'seyir-network.exe'));
if (!isPublic) writeFileSync(join(engine, 'group.json'), JSON.stringify(group));

const notices = join(target, 'network-licenses');
mkdirSync(notices);
for (const file of ['EasyTier-LGPL-3.0.txt', 'GPL-3.0.txt', 'WinPcap-LICENSE.txt', 'WinPcap-Packet32-BSD.txt', 'Wintun-prebuilt-binaries.txt']) {
  copyFileSync(join(piko, 'vendor', 'licenses', file), join(notices, file));
}
for (const file of ['EasyTier-v2.6.4-source.zip', 'WpcapSrc_4_1_3.zip', 'WinPcap-PROVENANCE.md']) {
  copyFileSync(join(pikoBundle, 'sources', file), join(notices, file));
}
copyFileSync(join(root, 'network-notices.md'), join(notices, 'README.md'));
copyFileSync(join(root, 'README.md'), join(target, 'README.md'));
console.log(join(target, 'Kino.exe'));

const systemTar = join(process.env.SystemRoot || 'C:\Windows', 'System32', 'tar.exe');
execFileSync(systemTar, ['-a', '-c', '-f', join(output, name + '.zip'), '-C', output, name], { stdio: 'inherit' });
const zipPath = join(output, name + '.zip');
const { createHash } = require('node:crypto');
const sha256 = createHash('sha256').update(readFileSync(zipPath)).digest('hex');
console.log(zipPath);
console.log('sha256 ' + sha256);
console.log(isPublic ? 'public (keyless) build for GitHub Releases' : 'keyed build to hand a friend directly');
