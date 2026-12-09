const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { createServer } = require('node:net');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { _electron } = require('playwright');
const { WebSocket } = require('ws');
const { findInvite, groupAddress } = require('../friend-network.cjs');
const { readGroup } = require('../easytier.cjs');
const { version } = require('../package.json');

const executable = resolve(process.argv[2] || join(__dirname, '..', 'dist', `Seyir-${version}-friends-win-x64`, 'Seyir.exe'));

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(done => server.close(done));
  return port;
}

async function request(socket, payload, type) {
  const response = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Oda isteği zamanında yanıt vermedi.')), 5000);
    const receive = raw => {
      const data = JSON.parse(raw);
      if (data.type === type) {
        clearTimeout(timer);
        socket.off('message', receive);
        resolve(data);
      }
    };
    socket.on('message', receive);
  });
  socket.send(JSON.stringify(payload));
  return response;
}

async function main() {
  const profile = await mkdtemp(join(tmpdir(), 'seyir-wintun-check-'));
  let app;
  let guest;
  let publisher;
  let viewer;
  let deadline;
  try {
    app = await _electron.launch({ executablePath: executable, env: { ...process.env, SEYIR_USER_DATA: profile } });
    const page = await app.firstWindow();
    await page.locator('#welcome').waitFor();
    console.log('Waiting for Windows administrator consent on the EasyTier helper.');
    const info = await Promise.race([
      page.evaluate(async () => ({ ...(await window.seyir.internetRelay()), ...(await window.seyir.config()) })),
      new Promise((_, reject) => {
        deadline = setTimeout(() => reject(new Error('The Windows permission or adapter did not become ready during the test window.')), 55000);
      }),
    ]);
    clearTimeout(deadline);
    const address = new URL(info.connect);
    assert.ok(groupAddress(address.hostname, info.subnet));
    publisher = new WebSocket(info.connect);
    await once(publisher, 'open');
    const room = await request(publisher, { type: 'create', name: 'Adapter test', key: info.key }, 'room');
    assert.match(room.code, /^[0-9]{6}$/);
    assert.deepEqual(await findInvite([address.hostname], Number(address.port), room.code), { address: info.connect, code: room.code });
    console.log('Real Windows EasyTier adapter and its six-digit room verified.');

    const hasOverlayCandidate = await page.evaluate(async subnet => {
      const { overlayCandidate } = await import('seyir-app://desktop/media.js');
      const allowed = overlayCandidate(subnet);
      const pc = new RTCPeerConnection();
      try {
        const found = new Promise(resolve => {
          pc.onicecandidate = ({ candidate }) => {
            if (!candidate || allowed(candidate.candidate)) resolve(Boolean(candidate));
          };
        });
        pc.createDataChannel('adapter-check');
        await pc.setLocalDescription(await pc.createOffer());
        return await Promise.race([found, new Promise(resolve => setTimeout(() => resolve(false), 8500))]);
      } finally {
        pc.close();
      }
    }, info.subnet);
    assert.equal(hasOverlayCandidate, true, 'Chromium advertised the actual adapter IPv4 candidate');
    console.log('Chromium advertised an actual EasyTier IPv4 candidate.');

    const directory = join(dirname(executable), 'resources', 'engine');
    const group = readGroup(directory);
    const forwarded = await freePort();
    const prefix = group.subnet.split('.').slice(0, 2).join('.');
    const guestAddress = prefix + (address.hostname === prefix + '.255.250' ? '.255.251' : '.255.250');
    const peerConfig = join(profile, 'peer.toml');
    await writeFile(peerConfig, [
      'dhcp = false',
      `ipv4 = "${guestAddress}/16"`,
      'listeners = ["tcp://0.0.0.0:0", "udp://0.0.0.0:0"]',
      '[network_identity]',
      `network_name = "${group.name}"`,
      `network_secret = "${group.secret}"`,
      '[[peer]]',
      'uri = "tcp://225284.xyz:11010"',
      '[[peer]]',
      'uri = "tcp://dreamlife.indevs.in:11010"',
      '',
    ].join('\n'));
    guest = spawn(join(directory, 'easytier-core.exe'), [
      '--disable-env-parsing', '--config-file', peerConfig, '--no-tun',
      '--port-forward', `tcp://127.0.0.1:${forwarded}/${address.host}`,
    ], { cwd: directory, windowsHide: true, stdio: 'ignore' });
    let found;
    const stop = Date.now() + 23000;
    while (!found && Date.now() < stop && guest.exitCode === null) {
      found = await findInvite(['127.0.0.1'], forwarded, room.code);
      if (!found) await delay(800);
    }
    assert.ok(found, 'A second real EasyTier peer resolved the code through the virtual network');
    viewer = new WebSocket(found.address);
    await once(viewer, 'open');
    assert.equal((await request(viewer, { type: 'join', name: 'EasyTier viewer', code: found.code }, 'room')).role, 'viewer');
    console.log('An external EasyTier peer found the code and joined through the virtual network.');
    await page.evaluate(() => window.seyir.stopInternet());
  } finally {
    clearTimeout(deadline);
    viewer?.terminate();
    publisher?.terminate();
    guest?.kill();
    if (app) await app.close();
    assert.equal(dirname(resolve(profile)), resolve(tmpdir()));
    assert.match(basename(profile), /^seyir-wintun-check-/);
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
