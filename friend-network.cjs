const { mt } = require('./main-strings.cjs');
const { isIPv4 } = require('node:net');
const { WebSocket } = require('ws');

const friendPort = 47884;
const shortCode = /^[0-9]{6}$/;

function groupAddress(address, subnet) {
  if (typeof address !== 'string' || !isIPv4(address)) return false;
  const match = /^(10\.[0-9]{1,3})\.0\.0\/16$/.exec(subnet);
  if (!match) return false;
  const parts = address.split('.');
  const host = Number(parts[2]) * 256 + Number(parts[3]);
  return parts.slice(0, 2).join('.') === match[1] && host > 0 && host < 65535;
}

function groupPeers(peers, subnet) {
  const candidates = peers.filter(peer => groupAddress(peer?.ipv4, subnet));
  const address = candidates.find(peer => /^local$/i.test(peer.cost))?.ipv4;
  const conflicting = candidates.some(peer => !/^local$/i.test(peer.cost) && peer.ipv4 === address);
  const others = candidates.filter(peer => !/^local$/i.test(peer.cost) && peer.ipv4 !== address).map(peer => peer.ipv4);
  return { address, others: [...new Set(others)], ...(conflicting ? { conflicting } : {}) };
}

function probe(address, code, timeout) {
  return new Promise(resolve => {
    const socket = new WebSocket(address, { handshakeTimeout: timeout, maxPayload: 4096, perMessageDeflate: false });
    const finish = result => {
      clearTimeout(deadline);
      socket.terminate();
      resolve(result);
    };
    const deadline = setTimeout(() => finish(null), timeout);
    socket.once('open', () => socket.send(JSON.stringify({ type: 'lookup', code })));
    socket.once('error', () => finish(null));
    socket.once('close', () => finish(null));
    socket.once('message', data => {
      try {
        const reply = JSON.parse(data);
        finish(reply.type === 'found' && reply.code === code ? { address, code } : null);
      } catch {
        finish(null);
      }
    });
  });
}

async function findInvite(ips, port, code, timeout = 1100) {
  if (typeof code !== 'string' || !shortCode.test(code)) throw new Error(mt('codeSixDigits'));
  const addresses = [...new Set(ips.filter(ip => isIPv4(ip)))];
  let match = null;
  for (let offset = 0; offset < addresses.length; offset += 12) {
    const found = (await Promise.all(addresses.slice(offset, offset + 12)
      .map(ip => probe(`ws://${ip}:${port}/seyir`, code, timeout)))).filter(Boolean);
    if (found.length + Number(Boolean(match)) > 1) {
      throw new Error(mt('codeCollision'));
    }
    match ??= found[0] || null;
  }
  return match;
}

module.exports = { friendPort, shortCode, groupAddress, groupPeers, findInvite };
