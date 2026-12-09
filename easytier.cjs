const { execFile } = require('node:child_process');
const { createHash, randomBytes, randomInt } = require('node:crypto');
const { once } = require('node:events');
const { createReadStream, readFileSync } = require('node:fs');
const { createServer, isIPv4 } = require('node:net');
const { networkInterfaces } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { groupPeers } = require('./friend-network.cjs');
const { mt } = require('./main-strings.cjs');

const execute = promisify(execFile);
const pinned = {
  'easytier-core.exe': 'da7eb2d24b5416f3d3407636949e964a0750e3f9dc53a828cb6799a57ead445d',
  'easytier-cli.exe': 'd8783e851e944b44a9b71b39fd02f227ec0a2a82b3165c55ead5dd32dcde53a1',
  'Packet.dll': 'ab3cce674f5216895fd26a073771f82b05d4c8b214a89f0f288a59774a06b14b',
  'wintun.dll': 'e5da8447dc2c320edc0fc52fa01885c103de8c118481f683643cacc3220dafce',
};

function validateGroup(group) {
  const ip = typeof group?.subnet === 'string' ? group.subnet.split('/') : [];
  if (!group || !/^seyir-[a-f0-9]{32}$/.test(group.name)
      || !/^[a-f0-9]{64}$/.test(group.secret)
      || ip.length !== 2 || !isIPv4(ip[0]) || !ip[0].startsWith('10.')
      || !ip[0].endsWith('.0.0') || ip[1] !== '16') {
    throw new Error(mt('groupInvalid'));
  }
  return group;
}

function readGroup(directory) {
  try {
    return validateGroup(JSON.parse(readFileSync(join(directory, 'group.json'), 'utf8')));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function verifyBinaries(directory) {
  await Promise.all(Object.entries(pinned).map(async ([file, expected]) => {
    const hash = createHash('sha256');
    for await (const bytes of createReadStream(join(directory, file))) hash.update(bytes);
    if (hash.digest('hex') !== expected) throw new Error(mt('binVerifyFail', file));
  }));
}

async function freePort() {
  const server = createServer();
  server.listen({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

function launchElevated(directory, session) {
  const file = join(directory, 'seyir-network.exe').replace(/'/g, "''");
  const script = `$ErrorActionPreference = 'Stop'\nStart-Process -FilePath '${file}' -ArgumentList @('${process.pid}', '${session}') -Verb RunAs -WindowStyle Hidden\n`;
  const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return execute(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    windowsHide: true, timeout: 95000, maxBuffer: 16384,
  });
}

function controlSession(directory, group, rpc, onExit) {
  const session = randomBytes(16).toString('hex');
  const host = randomInt(1, 65535);
  const address = group.subnet.split('.').slice(0, 2).join('.') + '.' + (host >>> 8) + '.' + (host & 255);
  let socket;
  let stopped = false;
  let failure;
  let deadline;
  let attachDeadline;
  let forceClose;
  const server = createServer();
  const stop = () => {
    stopped = true;
    clearTimeout(deadline);
    clearTimeout(attachDeadline);
    if (server.listening) server.close();
    if (socket && !socket.destroyed) {
      socket.end('x');
      forceClose ??= setTimeout(() => socket.destroy(), 3000);
      forceClose.unref();
    }
  };

  const started = new Promise((resolve, reject) => {
    deadline = setTimeout(() => reject(new Error(mt('netPermTimeout'))), 90000);
    deadline.unref();
    server.once('error', reject);
    server.on('connection', peer => {
      if (stopped || socket) return peer.destroy();
      clearTimeout(attachDeadline);
      socket = peer;
      const settings = [group.name, group.secret, group.subnet, address, String(rpc)].join('\n') + '\n\n';
      socket.write(settings);
      let events = '';
      socket.on('data', bytes => {
        events = (events + bytes.toString()).slice(-2048);
        if (/^started\r?$/m.test(events)) {
          clearTimeout(deadline);
          resolve();
        }
        const error = /^error:([a-z0-9-]+)\r?$/im.exec(events)?.[1];
        if (error) {
          failure = new Error(mt('easytierStartFail', error));
          reject(failure);
          if (!stopped) onExit();
        }
      });
      socket.once('error', () => socket.destroy());
      socket.once('close', () => {
        clearTimeout(forceClose);
        failure ??= new Error(mt('easytierClosed'));
        reject(failure);
        if (!stopped) onExit();
      });
    });
    server.listen('\\\\.\\pipe\\seyir-network-' + session, () => {
      launchElevated(directory, session).then(() => {
        if (socket || stopped) return;
        attachDeadline = setTimeout(() => reject(new Error(mt('netAttachFail'))), 7500);
        attachDeadline.unref();
      }).catch(() => {
        reject(new Error(mt('netAdminDenied')));
      });
    });
  });
  return { started, stop, rpc, get failure() { return failure; } };
}

function createFriendEngine(directory, group, { onStatus = () => {}, onExit = () => {} } = {}) {
  let owned;
  let starting;
  let closing = false;

  async function readPeers(session) {
    const { stdout } = await execute(join(directory, 'easytier-cli.exe'), [
      '-p', `127.0.0.1:${session.rpc}`, '-o', 'json', 'peer', 'list',
    ], { cwd: directory, windowsHide: true, timeout: 3500, maxBuffer: 262144 });
    const peers = JSON.parse(stdout);
    if (!Array.isArray(peers)) throw new Error(mt('peerListFail'));
    return groupPeers(peers, group.subnet);
  }

  async function start() {
    if (!group) throw new Error(mt('noGroupLoaded'));
    onStatus('permission');
    await verifyBinaries(directory);
    const rpc = await freePort();
    if (closing) throw new Error(mt('closing'));
    const session = controlSession(directory, group, rpc, () => {
      if (owned !== session) return;
      owned = null;
      session.stop();
      onExit();
    });
    owned = session;
    try {
      await session.started;
      onStatus('connecting');
      const deadline = Date.now() + 22000;
      while (Date.now() < deadline && owned === session && !closing) {
        const network = await readPeers(session).catch(() => null);
        if (network?.conflicting) throw new Error(mt('addressConflict'));
        const assigned = Object.values(networkInterfaces()).flat().some(item => item.address === network?.address);
        if (assigned) return network;
        await delay(350);
      }
      throw session.failure || new Error(mt('noAddress'));
    } catch (error) {
      if (owned === session) owned = null;
      session.stop();
      throw error;
    }
  }

  return {
    async ensure() {
      if (starting) return starting;
      if (owned) {
        const network = await readPeers(owned).catch(() => null);
        if (network?.address && !network.conflicting) return network;
        if (network?.conflicting) {
          owned.stop();
          owned = null;
          throw new Error(mt('addressConflict'));
        }
        throw new Error(mt('reconnecting'));
      }
      starting = start().finally(() => { starting = null; });
      return starting;
    },
    peers() {
      if (!owned) throw new Error(mt('easytierNetClosed'));
      return readPeers(owned);
    },
    stop() {
      closing = true;
      owned?.stop();
      owned = null;
    },
  };
}

module.exports = { createFriendEngine, readGroup, validateGroup, verifyBinaries };
