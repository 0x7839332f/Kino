const { once } = require('node:events');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { WebSocket } = require('ws');
const { listenRooms } = require('../rooms.cjs');

test('EasyTier discovery uses the local peer and other devices inside the packaged group only', () => {
  const { groupPeers } = require('../friend-network.cjs');
  assert.deepEqual(groupPeers([
    { ipv4: '10.196.19.2', cost: 'Local' },
    { ipv4: '10.196.19.3', cost: 'p2p' },
    { ipv4: '10.196.19.4', cost: '1' },
    { ipv4: '10.196.19.4', cost: 'p2p' },
    { ipv4: '10.196.0.0', cost: '1' },
    { ipv4: '10.1.2.3', cost: 'p2p' },
    { ipv4: '-', cost: '1' },
  ], '10.196.0.0/16'), { address: '10.196.19.2', others: ['10.196.19.3', '10.196.19.4'] });
});

function connect(t, address) {
  const socket = new WebSocket(address);
  t.after(() => socket.terminate());
  return once(socket, 'open').then(() => socket);
}

function request(socket, payload) {
  const next = once(socket, 'message').then(([data]) => JSON.parse(data));
  socket.send(JSON.stringify(payload));
  return next;
}

test('the six-digit code discovers the publisher over a group connection and ends with the room', { timeout: 5000 }, async t => {
  const { findInvite } = require('../friend-network.cjs');
  const service = await listenRooms({ host: '127.0.0.1', port: 0, groupCodes: true, createKey: 'owner', nextGroupCode: () => '034029' });
  t.after(() => service.close());
  const address = `ws://127.0.0.1:${service.port}/seyir`;
  const publisher = await connect(t, address);
  const roster = new Promise(resolve => publisher.on('message', raw => {
    if (JSON.parse(raw).type === 'presence') resolve();
  }));
  const created = await request(publisher, { type: 'create', key: 'owner', name: 'Deniz' });
  await roster;
  assert.equal(created.code, '034029');
  assert.equal(await findInvite(['127.0.0.1'], service.port, '999999'), null);
  assert.deepEqual(await findInvite(['127.0.0.1'], service.port, '034029'), { address, code: '034029' });
  const viewer = await connect(t, address);
  assert.equal((await request(viewer, { type: 'join', name: 'Ece', code: '034029' })).role, 'viewer');
  const ended = new Promise(resolve => viewer.on('message', raw => {
    if (JSON.parse(raw).type === 'ended') resolve();
  }));
  publisher.close();
  await ended;
  assert.equal(await findInvite(['127.0.0.1'], service.port, '034029'), null);
});

test('overlay ICE advertises and accepts only group addresses and keeps the SDP envelope', async () => {
  const { filterOverlayDescription, overlayCandidate } = await import('../ui/media.js');
  const isOverlay = overlayCandidate('10.196.0.0/16');
  const own = 'candidate:1 1 udp 10 10.196.19.8 52379 typ host';
  const foreign = 'candidate:2 1 udp 10 192.168.1.4 64300 typ host';
  assert.equal(isOverlay(own), true);
  assert.equal(isOverlay(foreign), false);
  assert.equal(isOverlay('candidate:3 1 udp 10 xyz.local 52379 typ host'), false);
  const sdp = ['v=0', 'a=' + own, 'a=' + foreign, 'a=end-of-candidates', ''].join('\r\n');
  assert.equal(filterOverlayDescription({ type: 'offer', sdp }, isOverlay).sdp,
    ['v=0', 'a=' + own, 'a=end-of-candidates', ''].join('\r\n'));
});
