const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:net');
const { join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { groupPeers } = require('../friend-network.cjs');
const { verifyBinaries } = require('../easytier.cjs');

const exec = promisify(execFile);
const { version } = require('../package.json');
const directory = resolve(process.argv[2] || join(__dirname, '..', 'dist', `Seyir-${version}-friends-win-x64`, 'resources', 'engine'));
const group = 'seyir-smoke-' + randomBytes(16).toString('hex');
const secret = randomBytes(32).toString('hex');
const subnet = '10.193.0.0/16';
const nodes = [];

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function start(last) {
  const rpc = await freePort();
  const port = await freePort();
  const address = '10.193.91.' + last;
  const child = spawn(join(directory, 'easytier-core.exe'), [
    '--disable-env-parsing', '--no-tun', '--ipv4', address + '/16', '--network-name', group, '--network-secret', secret,
    '--rpc-portal', '127.0.0.1:' + rpc, '-l', 'tcp://127.0.0.1:' + port,
    '-p', 'tcp://225284.xyz:11010', '-p', 'tcp://dreamlife.indevs.in:11010',
  ], { cwd: directory, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const node = { rpc, child, address, diagnostics: '' };
  nodes.push(node);
  child.on('error', error => { node.diagnostics = error.code || error.message; });
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', raw => {
      node.diagnostics = (node.diagnostics + raw.toString()).slice(-2000);
    });
  }
  return node;
}

async function peers(node) {
  if (node.child.exitCode !== null) {
    throw new Error('EasyTier ended before testing (exit ' + node.child.exitCode + ').');
  }
  const response = await exec(join(directory, 'easytier-cli.exe'), [
    '-p', '127.0.0.1:' + node.rpc, '-o', 'json', 'peer', 'list',
  ], { cwd: directory, windowsHide: true, timeout: 3300 }).catch(() => null);
  return response ? groupPeers(JSON.parse(response.stdout), subnet) : null;
}

async function run() {
  await verifyBinaries(directory);
  const first = await start(11);
  const second = await start(12);
  const deadline = Date.now() + 23000;
  while (Date.now() < deadline) {
    const [a, b] = await Promise.all([peers(first), peers(second)]);
    if (a?.others.includes(second.address) && b?.others.includes(first.address)) {
      assert.equal(a.address, first.address);
      assert.equal(b.address, second.address);
      console.log('Bundled EasyTier: two non-TUN peers discovered each other via community nodes.');
      return;
    }
    await delay(450);
  }
  throw new Error('Both peers did not become visible within the test deadline.');
}

run().catch(error => {
  console.error(error.message);
  for (const { diagnostics } of nodes) {
    const safe = diagnostics.replaceAll(secret, '<secret>').replaceAll(group, '<group>');
    console.error(safe.split('\n').filter(line => /error|warn/i.test(line)).slice(-5).join('\n'));
  }
  process.exitCode = 1;
}).finally(() => {
  nodes.forEach(node => node.child.kill());
});
