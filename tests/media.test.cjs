const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { MessageChannel } = require('node:worker_threads');

function pcm() {
  let Processor;
  vm.runInNewContext(readFileSync(require.resolve('../ui/pcm.js'), 'utf8'), {
    sampleRate: 48000,
    AudioWorkletProcessor: class { constructor() { this.port = { onmessage: null, close() {} }; } },
    registerProcessor: (_name, implementation) => { Processor = implementation; },
  });
  return new Processor();
}

test('removed PCM source stops processing instead of remaining an active source forever', () => {
  const processor = pcm();
  processor.port.onmessage({ data: { type: 'stop' } });
  assert.equal(processor.process([], [[new Float32Array(128), new Float32Array(128)]]), false);
});

test('a delayed PCM burst keeps recent audio within 80 milliseconds', () => {
  const processor = pcm();
  const bytes = new Uint8Array(48000 * 4);
  const view = new DataView(bytes.buffer);
  for (let frame = 0; frame < 48000; frame++) {
    view.setInt16(frame * 4, frame < 44160 ? 1000 : 12000, true);
    view.setInt16(frame * 4 + 2, -12000, true);
  }
  processor.port.onmessage({ data: bytes });
  assert.ok(processor.count <= 3840, `queued ${processor.count} frames after a one-second burst`);
  const channels = [new Float32Array(128), new Float32Array(128)];
  processor.process([], [channels]);
  assert.equal(channels[0][0], 12000 / 32768);
  assert.equal(channels[1][0], -12000 / 32768);
});

test('PCM resumes after temporary underflow without ending its source', () => {
  const processor = pcm();
  const channels = [new Float32Array(128), new Float32Array(128)];
  assert.equal(processor.process([], [channels]), true);
  const bytes = new Uint8Array(960 * 4);
  new DataView(bytes.buffer).setInt16(0, 16384, true);
  processor.port.onmessage({ data: bytes });
  assert.equal(processor.process([], [channels]), true);
  assert.equal(channels[0][0], 0.5);
});

test('removing a mixer input delivers termination before closing its message port', async () => {
  const { AudioMixer } = await import('../ui/media.js');
  const { port1, port2 } = new MessageChannel();
  const message = new Promise(resolve => port2.once('message', resolve));
  let disconnected = 0;
  const mixer = Object.create(AudioMixer.prototype);
  mixer.inputs = new Map([[42, {
    source: { port: port1, disconnect() { disconnected++; } },
    gain: { disconnect() { disconnected++; } },
    meter: { disconnect() { disconnected++; } },
  }]]);
  mixer.remove(42);
  assert.deepEqual(await message, { type: 'stop' });
  assert.equal(mixer.inputs.size, 0);
  assert.equal(disconnected, 3);
  port2.close();
});

class FakePeerConnection {
  constructor() { this.signalingState = 'stable'; this.senders = []; this.transceivers = []; this.report = new Map(); }
  addTrack(track) {
    const sender = {
      track,
      parameters: { encodings: [{}] },
      getParameters() { return structuredClone(this.parameters); },
      async setParameters(parameters) { this.parameters = structuredClone(parameters); },
      async replaceTrack(next) { this.track = next; },
    };
    this.senders.push(sender);
    this.transceivers.push({ sender, setCodecPreferences(codecs) { this.codecs = codecs; } });
    return sender;
  }
  getTransceivers() { return this.transceivers; }
  async createOffer() { return { type: 'offer', sdp: '' }; }
  async setLocalDescription(description) { this.localDescription = description; }
  async getStats() { return this.report; }
  close() { this.signalingState = 'closed'; }
}

test('viewer senders share the upload ceiling and reconfigure when a viewer leaves', async () => {
  const { RoomMedia } = await import('../ui/media.js');
  global.RTCPeerConnection = FakePeerConnection;
  global.RTCRtpSender = { getCapabilities: () => ({ codecs: [{ mimeType: 'video/VP8' }, { mimeType: 'video/H264' }] }) };
  const stream = { getTracks: () => [{ kind: 'video' }] };
  const room = new RoomMedia({ config: {}, stream, format: { height: 1440, fps: 60 }, send() {} });
  room.updateViewers(['a', 'b', 'c'].map(id => ({ id })));
  await Promise.all([...room.peers.values()].map(peer => peer.pending));
  const senders = [...room.peers.values()].map(peer => peer.video);
  assert.equal(senders.reduce((sum, sender) => sum + sender.parameters.encodings[0].maxBitrate, 0), 24000000);
  assert.equal(senders[0].parameters.encodings[0].maxFramerate, 60);
  assert.equal(senders[0].parameters.degradationPreference, 'maintain-resolution');
  assert.equal(room.peers.get('a').connection.transceivers[0].codecs[0].mimeType, 'video/H264');
  room.updateViewers([{ id: 'a' }]);
  await room.configureVideo({ height: 1080, fps: 30 });
  assert.equal(senders[0].parameters.encodings[0].maxBitrate, 8000000);
  assert.equal(senders[0].parameters.encodings[0].maxFramerate, 30);
  room.close();
});

test('media statistics report interval bitrate and actual received dimensions', async () => {
  const { RoomMedia } = await import('../ui/media.js');
  global.RTCPeerConnection = FakePeerConnection;
  const room = new RoomMedia({ config: {}, send() {} });
  const peer = room.peer('host');
  const report = (timestamp, bytesReceived, framesDecoded) => new Map([
    ['video', { id: 'video', type: 'inbound-rtp', kind: 'video', timestamp, bytesReceived, framesDecoded, frameWidth: 1920, frameHeight: 1080, codecId: 'codec' }],
    ['codec', { id: 'codec', type: 'codec', mimeType: 'video/H264' }],
  ]);
  peer.connection.report = report(1000, 1000000, 30);
  await room.statistics();
  peer.connection.report = report(4000, 4000000, 120);
  const [sample] = await room.statistics();
  assert.equal(sample.bitrate, 8000000);
  assert.equal(sample.fps, 30);
  assert.equal(sample.width, 1920);
  assert.equal(sample.height, 1080);
  assert.equal(sample.codec, 'H264');
  room.close();
});

test('a device without H264 keeps its available codec instead of rejecting the stream', async () => {
  const { RoomMedia } = await import('../ui/media.js');
  global.RTCPeerConnection = FakePeerConnection;
  global.RTCRtpSender = { getCapabilities: () => ({ codecs: [{ mimeType: 'video/VP8' }] }) };
  const room = new RoomMedia({ config: {}, stream: { getTracks: () => [{ kind: 'video' }] }, send() {} });
  room.updateViewers([{ id: 'a' }]);
  await room.peers.get('a').pending;
  assert.equal(room.peers.get('a').connection.localDescription.type, 'offer');
  assert.equal(room.peers.get('a').connection.transceivers[0].codecs, undefined);
  assert.equal(room.peers.get('a').video.parameters.encodings[0].maxFramerate, 30);
  room.close();
});
