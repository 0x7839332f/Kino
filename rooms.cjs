const { randomBytes, randomInt, randomUUID, timingSafeEqual } = require('node:crypto');
const { once } = require('node:events');
const { WebSocket, WebSocketServer } = require('ws');

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function createCode() {
  return [...randomBytes(10)].map(byte => alphabet[byte % alphabet.length]).join('');
}

function createGroupCode() {
  return String(randomInt(1000000)).padStart(6, '0');
}

function cleanText(value, limit) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit).toWellFormed();
}

function send(client, message) {
  if (client.socket.readyState === WebSocket.OPEN) client.socket.send(JSON.stringify(message));
}

function broadcast(room, message) {
  room.clients.forEach(client => send(client, message));
}

function presence(room) {
  return {
    type: 'presence',
    host: { id: room.host.id, name: room.host.name },
    viewers: [...room.clients.values()]
      .filter(client => client !== room.host)
      .map(client => ({ id: client.id, name: client.name })),
  };
}

function groupLookup(input, client, rooms, settings) {
  const code = typeof input === 'string' && /^[0-9]{6}$/.test(input) ? input : '';
  const now = Date.now();
  if (settings.lastPrune + 30000 <= now) {
    for (const [address, attempt] of settings.attempts) {
      if (attempt.until <= now) settings.attempts.delete(address);
    }
    settings.lastPrune = now;
  }
  const attempt = settings.attempts.get(client.address);
  if (attempt && attempt.until > now && attempt.count >= 12) return { error: 'too-many-codes' };
  const room = rooms.get(code);
  if (room) return { room };
  if (attempt && attempt.until > now) attempt.count++;
  else settings.attempts.set(client.address, { count: 1, until: now + 30000 });
  return { error: 'room-not-found' };
}

function detach(client, rooms) {
  const room = client.room;
  if (!room) return;
  client.room = null;
  room.clients.delete(client.id);
  if (room.host === client) {
    rooms.delete(room.code);
    broadcast(room, { type: 'ended' });
    room.clients.forEach(viewer => { viewer.room = null; });
    room.clients.clear();
  } else {
    broadcast(room, presence(room));
  }
}

function handleMessage(client, input, rooms, settings) {
  const fail = code => send(client, { type: 'error', code });
  if (!input || typeof input !== 'object') return fail('invalid-message');
  if (input.type === 'lookup' && settings.groupCodes) {
    if (client.room) return fail('already-in-room');
    const lookup = groupLookup(input.code, client, rooms, settings);
    if (lookup.room) send(client, { type: 'found', code: lookup.room.code });
    else fail(lookup.error);
    return;
  }
  if (input.type === 'create' || input.type === 'join') {
    if (client.socket.readyState !== WebSocket.OPEN) return;
    if (client.room) return fail('already-in-room');
    const name = cleanText(input.name, 32);
    if (!name) return fail('invalid-name');
    let room;
    const creating = input.type === 'create';
    if (creating && settings.createKey) {
      const given = Buffer.from(typeof input.key === 'string' ? input.key : '');
      if (given.length !== settings.createKey.length || !timingSafeEqual(given, settings.createKey)) {
        return fail('host-not-authorized');
      }
    }
    if (creating) {
      const generate = settings.groupCodes ? settings.nextGroupCode : createCode;
      let code = generate();
      for (let count = 0; count < 20 && rooms.has(code); count++) code = generate();
      if (rooms.has(code)) return fail('room-full');
      room = { code, host: client, clients: new Map(), history: [] };
      rooms.set(code, room);
    } else {
      const lookup = settings.groupCodes ? groupLookup(input.code, client, rooms, settings)
        : { room: rooms.get(cleanText(input.code, 32).toUpperCase()) };
      room = lookup.room;
      if (!room) return fail(lookup.error || 'room-not-found');
      if (room.clients.size >= 17) return fail('room-full');
    }
    client.room = room;
    client.name = name;
    room.clients.set(client.id, client);
    send(client, {
      type: 'room', id: client.id, code: room.code, history: room.history,
      role: client === room.host ? 'host' : 'viewer', roster: presence(room),
    });
    broadcast(room, presence(room));
    return;
  }
  const room = client.room;
  if (!room) return fail('not-in-room');
  switch (input.type) {
    case 'chat': {
      const text = cleanText(input.text, 500);
      if (!text) return;
      const message = { type: 'chat', id: randomUUID(), sender: client.id, name: client.name, text, at: Date.now() };
      room.history.push(message);
      if (room.history.length > 60) room.history.shift();
      broadcast(room, message);
      break;
    }
    case 'rename': {
      const name = cleanText(input.name, 32);
      if (!name) return fail('invalid-name');
      client.name = name;
      broadcast(room, presence(room));
      break;
    }
    case 'signal': {
      const target = room.clients.get(input.to);
      if (!target || target === client || (client !== room.host && target !== room.host)) {
        return fail('invalid-peer');
      }
      const data = input.data;
      if (!data || typeof data !== 'object') return fail('invalid-message');
      if (data.description) {
        const expected = client === room.host ? 'offer' : 'answer';
        if (data.description.type !== expected || typeof data.description.sdp !== 'string') return fail('invalid-message');
      } else if (!data.candidate || typeof data.candidate !== 'object') {
        return fail('invalid-message');
      }
      send(target, { type: 'signal', from: client.id, data });
      break;
    }
    case 'leave':
      detach(client, rooms);
      break;
    default:
      fail('invalid-message');
  }
}

async function listenRooms({ host = '0.0.0.0', port = 47880, createKey, groupCodes = false, nextGroupCode = createGroupCode } = {}) {
  const rooms = new Map();
  const settings = { createKey: createKey ? Buffer.from(createKey) : null, groupCodes, nextGroupCode, attempts: new Map(), lastPrune: 0 };
  const server = new WebSocketServer({ host, port, path: '/seyir', maxPayload: 65536, perMessageDeflate: false });
  await once(server, 'listening');
  const heartbeat = setInterval(() => {
    for (const socket of server.clients) {
      if (!socket.alive) {
        socket.terminate();
      } else {
        socket.alive = false;
        socket.ping();
      }
    }
  }, 25000);
  heartbeat.unref();
  server.once('close', () => clearInterval(heartbeat));
  server.on('connection', (socket, request) => {
    const client = { id: randomUUID(), socket, room: null, address: request.socket.remoteAddress };
    let windowStart = Date.now();
    let count = 0;
    socket.alive = true;
    socket.on('pong', () => { socket.alive = true; });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => detach(client, rooms));
    socket.on('message', (raw, binary) => {
      const now = Date.now();
      if (now - windowStart >= 10000) {
        windowStart = now;
        count = 0;
      }
      if (++count > 200) return socket.close(1008, 'Rate limit');
      if (binary) return;
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return send(client, { type: 'error', code: 'invalid-message' });
      }
      handleMessage(client, message, rooms, settings);
    });
  });
  return {
    port: server.address().port,
    close: ({ graceful = false } = {}) => new Promise(resolve => {
      let deadline;
      server.close(() => {
        clearTimeout(deadline);
        resolve();
      });
      if (graceful) {
        for (const room of rooms.values()) detach(room.host, rooms);
        for (const socket of server.clients) socket.close(1001, 'Kino room closed');
        deadline = setTimeout(() => {
          for (const socket of server.clients) socket.terminate();
        }, 2000);
      } else {
        for (const socket of server.clients) socket.terminate();
      }
    }),
  };
}

module.exports = { createGroupCode, listenRooms };
