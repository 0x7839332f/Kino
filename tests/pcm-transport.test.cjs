const assert = require('node:assert/strict');
const test = require('node:test');

function fixture() {
  const { PcmTransport } = require('../pcm-transport.cjs');
  const timers = new Set();
  const sent = [];
  const transport = new PcmTransport(packet => sent.push(packet), {
    schedule(callback, milliseconds) {
      assert.equal(milliseconds, 20);
      timers.add(callback);
      return callback;
    },
    cancel(callback) { timers.delete(callback); },
  });
  return { transport, sent, timers, tick() { [...timers].forEach(callback => callback()); } };
}

function packet(value, frames = 960) {
  const bytes = Buffer.alloc(frames * 4);
  for (let index = 0; index < bytes.length; index += 2) bytes.writeInt16LE(value, index);
  return bytes;
}

test('twenty seconds of renderer stall keeps one outstanding message and recent bounded audio', () => {
  const { transport, sent, tick } = fixture();
  transport.push(packet(1)); tick();
  for (let index = 2; index <= 1000; index++) { transport.push(packet(index)); tick(); }
  assert.equal(sent.length, 1, 'The stalled renderer must receive no additional IPC messages');
  transport.acknowledge(sent[0].token); tick();
  assert.equal(sent.length, 2);
  const recent = Buffer.from(sent[1].bytes);
  assert.equal(recent.length, 15360);
  assert.equal(recent.readInt16LE(0), 997);
  assert.equal(recent.readInt16LE(recent.length - 2), 1000);
  tick(); tick();
  assert.equal(sent.length, 2, 'A second packet stays outstanding until its own ACK');
  transport.close();
});

test('ACK from a stopped source session cannot unblock the replacement source', () => {
  const old = fixture();
  old.transport.push(packet(1)); old.tick();
  const stale = old.sent[0].token;
  old.transport.close();
  const current = fixture();
  current.transport.push(packet(2)); current.tick();
  current.transport.push(packet(3));
  assert.notEqual(current.sent[0].token, stale);
  current.transport.acknowledge(stale); current.tick();
  assert.equal(current.sent.length, 1);
  current.transport.acknowledge(current.sent[0].token); current.tick();
  assert.equal(current.sent.length, 2);
  current.transport.close();
});

test('a huge native chunk is trimmed to aligned recent frames and preserves a split frame', () => {
  const { transport, sent, tick } = fixture();
  const bytes = packet(700, 48000 * 8);
  const tail = Buffer.from([1, 2, 3]);
  transport.push(Buffer.concat([bytes, tail])); tick();
  assert.equal(sent[0].bytes.length, 15360);
  assert.equal(Buffer.from(sent[0].bytes).readInt16LE(0), 700);
  transport.push(Buffer.from([4, 5, 6, 7, 8]));
  transport.acknowledge(sent[0].token); tick();
  assert.deepEqual([...sent[1].bytes], [1, 2, 3, 4, 5, 6, 7, 8]);
  transport.close();
});

test('closing a source cancels the pump and discards any queued or unaligned PCM', () => {
  const { transport, sent, timers, tick } = fixture();
  transport.push(Buffer.from([1, 2, 3]));
  transport.push(packet(100));
  transport.close(); transport.close();
  assert.equal(timers.size, 0);
  transport.push(packet(200)); tick();
  assert.equal(sent.length, 0);
});
