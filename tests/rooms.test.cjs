const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { WebSocket } = require('ws');

test('room names and chat remain valid Unicode when an emoji crosses the server length limit', { timeout: 5000 }, async t => {
  const { listenRooms } = require('../rooms.cjs');
  const service = await listenRooms({ host: '127.0.0.1', port: 0, groupCodes: true });
  t.after(() => service.close());
  const address = `ws://127.0.0.1:${service.port}/seyir`;
  const host = connect(t, address);
  const viewer = connect(t, address);
  await Promise.all([host.ready, viewer.ready]);
  host.send({ type: 'create', name: 'a'.repeat(31) + '😀' });
  const room = await host.wait('room');
  assert.ok(room.roster.host.name.isWellFormed(), 'Foundation must receive a well-formed roster name');
  assert.ok(room.roster.host.name.length <= 32);
  host.send({ type: 'chat', text: 'b'.repeat(499) + '😀' });
  const chat = await host.wait('chat');
  assert.ok(chat.text.isWellFormed(), 'A truncated chat must not contain a lone surrogate');
  assert.ok(chat.text.length <= 500);
  viewer.send({ type: 'join', name: 'Viewer', code: room.code });
  const joined = await viewer.wait('room');
  assert.ok(joined.history[0].text.isWellFormed());
  host.send({ type: 'chat', text: '\ud800' });
  assert.equal((await viewer.wait('chat')).text, '\ufffd');
});

function connect(t, address) {
  const ws = new WebSocket(address);
  const messages = [];
  const pending = new Set();
  ws.on('message', data => {
    const message = JSON.parse(data);
    const waiter = [...pending].find(item => item.matches(message));
    if (waiter) {
      pending.delete(waiter);
      waiter.resolve(message);
    } else {
      messages.push(message);
    }
  });
  t.after(() => ws.terminate());
  return {
    ready: once(ws, 'open'),
    close: () => ws.close(),
    send: message => ws.send(JSON.stringify(message)),
    wait(type, predicate = () => true) {
      const matches = message => message.type === type && predicate(message);
      const index = messages.findIndex(matches);
      if (index >= 0) return Promise.resolve(messages.splice(index, 1)[0]);
      return new Promise(resolve => pending.add({ matches, resolve }));
    },
  };
}

test('private rooms maintain roster, chat, scoped signaling and cleanup', { timeout: 5000 }, async t => {
  const { listenRooms } = require('../rooms.cjs');
  const service = await listenRooms({ host: '127.0.0.1', port: 0 });
  const address = `ws://127.0.0.1:${service.port}/seyir`;
  const host = connect(t, address);
  const ece = connect(t, address);
  const mert = connect(t, address);
  const stranger = connect(t, address);
  t.after(() => service.close());
  await Promise.all([host.ready, ece.ready, mert.ready, stranger.ready]);

  host.send({ type: 'create', name: 'Deniz' });
  const created = await host.wait('room');
  assert.match(created.code, /^[A-Z2-9]{10}$/);
  stranger.send({ type: 'join', code: 'AAAAAAAAAA', name: 'Dışarıdan' });
  assert.equal((await stranger.wait('error')).code, 'room-not-found');

  ece.send({ type: 'join', code: created.code, name: 'Ece' });
  const eceRoom = await ece.wait('room');
  await host.wait('presence', event => event.viewers.length === 1);
  mert.send({ type: 'join', code: created.code, name: 'Mert' });
  const mertRoom = await mert.wait('room');
  const roster = await host.wait('presence', event => event.viewers.length === 2);
  assert.deepEqual(roster.viewers.map(viewer => viewer.name), ['Ece', 'Mert']);

  ece.send({ type: 'rename', name: ' Ecem ' });
  assert.equal((await host.wait('presence', event => event.viewers[0]?.name === 'Ecem')).viewers[0].id, eceRoom.id);
  ece.send({ type: 'chat', text: ' Selam! ' });
  const chat = await mert.wait('chat');
  assert.equal(chat.name, 'Ecem');
  assert.equal(chat.text, 'Selam!');

  ece.send({ type: 'signal', to: mertRoom.id, data: { candidate: {} } });
  assert.equal((await ece.wait('error')).code, 'invalid-peer');
  host.send({ type: 'signal', to: mertRoom.id, data: { description: { type: 'offer', sdp: 'v=0' } } });
  assert.equal((await mert.wait('signal')).from, created.id);

  mert.close();
  assert.deepEqual((await host.wait('presence', event => event.viewers.length === 1)).viewers.map(viewer => viewer.name), ['Ecem']);
  host.close();
  await ece.wait('ended');
  stranger.send({ type: 'join', code: created.code, name: 'Aslı' });
  assert.equal((await stranger.wait('error')).code, 'room-not-found');
});
