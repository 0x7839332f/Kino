const roomCode = /^[A-HJ-NP-Z2-9]{10}$/i;

function relayUrl(value) {
  const url = new URL(value);
  if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password) throw new Error('Sunucu adresi geçersiz.');
  if (url.pathname === '/') url.pathname = '/seyir';
  url.hash = '';
  return url.href;
}

export function parseInvite(input) {
  const value = input.trim();
  if (roomCode.test(value)) {
    return { code: value.toUpperCase(), address: 'ws://127.0.0.1:47880/seyir' };
  }
  try {
    const url = new URL(value);
    const code = url.hash.slice(1);
    if (roomCode.test(code)) return { address: relayUrl(url.href), code: code.toUpperCase() };
  } catch {
    // Report invalid codes and invalid addresses the same way.
  }
  throw new Error('Altı haneli davet kodu veya yerel ağ davet bağlantısı gir.');
}

export function formatInvite(address, code) {
  return `${relayUrl(address)}#${code}`;
}

const messages = {
  'room-not-found': 'Yayın bulunamadı. Daveti kontrol et veya yayıncıdan yeni davet iste.',
  'room-full': 'Bu yayın odası dolu.',
  'invalid-name': 'Geçerli bir görünen ad gir.',
  'host-not-authorized': 'Bu sunucuda yayın açma yetkisi bulunamadı.',
  'too-many-codes': 'Çok fazla davet kodu denendi. Biraz bekleyip tekrar dene.',
};

export function connectRoom(address, request, receive, disconnected) {
  const ws = new WebSocket(address);
  let joined = false;
  let requestedClose = false;
  const client = {
    get connected() { return ws.readyState === WebSocket.OPEN; },
    send(message) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
    },
    close() {
      requestedClose = true;
      client.send({ type: 'leave' });
      ws.close();
    },
  };
  const ready = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      client.close();
      reject(new Error('Sunucu zamanında yanıt vermedi.'));
    }, 14000);
    ws.addEventListener('open', () => client.send(request), { once: true });
    ws.addEventListener('message', event => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!message || typeof message !== 'object') return;
      if (joined) {
        receive(message);
      } else if (message.type === 'room') {
        joined = true;
        clearTimeout(timeout);
        resolve({ client, room: message });
      } else if (message.type === 'error') {
        clearTimeout(timeout);
        client.close();
        reject(new Error(messages[message.code] || 'Yayın odası açılamadı.'));
      }
    });
    ws.addEventListener('close', () => {
      clearTimeout(timeout);
      if (!joined) reject(new Error('Yayın sunucusuna bağlanılamadı.'));
      else if (!requestedClose) disconnected();
    }, { once: true });
  });
  return ready;
}
