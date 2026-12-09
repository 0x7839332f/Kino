export function captureLimits({ height, fps }) {
  const width = height === 720 ? 1280 : height === 1440 ? 2560 : 1920;
  return { width: { ideal: width, max: width }, height: { ideal: height, max: height }, frameRate: { ideal: fps, max: fps } };
}

export async function captureDesktop(source, format) {
  await window.seyir.selectDesktop(source);
  return navigator.mediaDevices.getDisplayMedia({ video: captureLimits(format), audio: false });
}

export class AudioMixer {
  constructor(onSourceEnded) {
    this.context = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    this.destination = this.context.createMediaStreamDestination();
    this.limiter = this.context.createDynamicsCompressor();
    this.limiter.threshold.value = -6;
    this.limiter.knee.value = 6;
    this.limiter.ratio.value = 8;
    this.limiter.connect(this.destination);
    this.inputs = new Map();
    this.closed = false;
    this.pcmModule = null;
    this.unsubscribe = [
      window.seyir.onPcm((pid, bytes) => {
        const port = this.inputs.get(pid)?.source.port;
        if (!port) return;
        const pcm = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
        port.postMessage(pcm, [pcm.buffer]);
      }),
      window.seyir.onAudioEnded((pid, diagnostic) => {
        this.remove(pid);
        onSourceEnded(pid, diagnostic);
      }),
    ];
  }

  get track() { return this.destination.stream.getAudioTracks()[0]; }

  connect(key, source, volume, stream) {
    const gain = this.context.createGain();
    gain.gain.value = volume;
    const meter = this.context.createAnalyser();
    meter.fftSize = 256;
    source.connect(gain).connect(meter).connect(this.limiter);
    this.inputs.set(key, { source, gain, meter, stream, samples: new Float32Array(meter.fftSize) });
  }

  async start(key, volume, onMicEnded) {
    if (this.closed || this.inputs.has(key)) return;
    await this.context.resume();
    if (key === 'mic') {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true }, video: false });
      if (this.closed) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.connect(key, this.context.createMediaStreamSource(stream), volume, stream);
      stream.getAudioTracks()[0].addEventListener('ended', () => {
        this.remove(key);
        onMicEnded();
      }, { once: true });
      return;
    }
    this.pcmModule ??= this.context.audioWorklet.addModule('./pcm.js').catch(error => {
      this.pcmModule = null;
      throw error;
    });
    await this.pcmModule;
    if (this.closed) return;
    const source = new AudioWorkletNode(this.context, 'seyir-pcm', {
      numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
    });
    this.connect(key, source, volume);
    try {
      await window.seyir.startAudio(key);
    } catch (error) {
      this.remove(key);
      throw error;
    }
  }

  remove(key) {
    const input = this.inputs.get(key);
    if (!input) return;
    this.inputs.delete(key);
    if (input.source.port) {
      input.source.port.postMessage({ type: 'stop' });
      input.source.port.close();
    }
    input.source.disconnect();
    input.gain.disconnect();
    input.meter.disconnect();
    input.stream?.getTracks().forEach(track => track.stop());
  }

  stop(key) {
    this.remove(key);
    if (key !== 'mic') return window.seyir.stopAudio(key);
  }

  volume(key, volume) {
    const input = this.inputs.get(key);
    input?.gain.gain.setTargetAtTime(volume, this.context.currentTime, 0.015);
  }

  level(key) {
    const input = this.inputs.get(key);
    if (!input) return 0;
    input.meter.getFloatTimeDomainData(input.samples);
    const squared = input.samples.reduce((sum, value) => sum + value * value, 0);
    return Math.min(100, Math.sqrt(squared / input.samples.length) * 210);
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    this.unsubscribe.forEach(fn => fn());
    await Promise.allSettled([...this.inputs.keys()].map(key => this.stop(key)));
    this.track.stop();
    await this.context.close();
  }
}

function iceInbox(peer) {
  const candidates = [];
  return async data => {
    if (peer.signalingState === 'closed') return;
    if (data.description) {
      await peer.setRemoteDescription(data.description);
      for (const candidate of candidates.splice(0)) await peer.addIceCandidate(candidate);
    } else if (peer.remoteDescription) {
      await peer.addIceCandidate(data.candidate);
    } else {
      candidates.push(data.candidate);
    }
  };
}

const totalVideoBudget = 24000000;

function videoFormat(format = {}) {
  const height = [720, 1080, 1440].includes(Number(format.height)) ? Number(format.height) : 1080;
  const fps = Number(format.fps) === 60 ? 60 : 30;
  const preset = ({ 720: 4000000, 1080: 8000000, 1440: 12000000 })[height] * (fps === 60 ? 1.5 : 1);
  const bitrate = Number.isFinite(Number(format.bitrate)) && Number(format.bitrate) > 0 ? Number(format.bitrate) : preset;
  return { height, fps, bitrate: Math.min(totalVideoBudget, Math.max(500000, bitrate)) };
}

function preferVideoCodec(connection) {
  const codecs = globalThis.RTCRtpSender?.getCapabilities?.('video')?.codecs;
  if (!codecs?.some(codec => codec.mimeType.toLowerCase() === 'video/h264')) return;
  const preferred = [
    ...codecs.filter(codec => codec.mimeType.toLowerCase() === 'video/h264'),
    ...codecs.filter(codec => codec.mimeType.toLowerCase() !== 'video/h264'),
  ];
  for (const transceiver of connection.getTransceivers()) {
    if (transceiver.sender.track?.kind === 'video') transceiver.setCodecPreferences?.(preferred);
  }
}

async function configureVideoSender(sender, format, viewers = 1) {
  if (!sender) return;
  const parameters = sender.getParameters();
  if (!parameters.encodings?.length) return;
  for (const encoding of parameters.encodings) {
    encoding.maxBitrate = Math.floor(Math.min(format.bitrate, totalVideoBudget / Math.max(1, viewers)));
    encoding.maxFramerate = format.fps;
  }
  parameters.degradationPreference = 'maintain-resolution';
  await sender.setParameters(parameters);
}

export function overlayCandidate(subnet) {
  const prefix = /^([0-9]+\.[0-9]+)\.0\.0\/16$/.exec(subnet)?.[1];
  return candidate => {
    const address = candidate?.split(/\s+/)[4];
    if (!prefix || !address || !address.startsWith(prefix + '.')) return false;
    const local = address.slice(prefix.length + 1);
    if (!/^\d{1,3}\.\d{1,3}$/.test(local)) return false;
    const [high, low] = local.split('.').map(Number);
    const host = high * 256 + low;
    return high < 256 && low < 256 && host > 0 && host < 65535;
  };
}

export function filterOverlayDescription(description, allowed) {
  if (!allowed) return description;
  const lines = description.sdp.split(/\r?\n/);
  return {
    type: description.type,
    sdp: lines.filter(line => !line.startsWith('a=candidate:') || allowed(line.slice(2))).join('\r\n'),
  };
}

export class RoomMedia {
  constructor({ config, stream, send, onStream, onStatus, subnet, format }) {
    this.config = config;
    this.stream = stream;
    this.send = send;
    this.onStream = onStream;
    this.onStatus = onStatus;
    this.allowed = subnet ? overlayCandidate(subnet) : null;
    this.peers = new Map();
    this.format = videoFormat(format);
  }

  peer(id) {
    if (this.peers.has(id)) return this.peers.get(id);
    const connection = new RTCPeerConnection(this.config);
    const peer = { connection, receive: iceInbox(connection), pending: Promise.resolve() };
    this.peers.set(id, peer);
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        const sender = connection.addTrack(track, this.stream);
        if (track.kind === 'video') peer.video = sender;
      }
      preferVideoCodec(connection);
    }
    connection.onicecandidate = ({ candidate }) => {
      if (candidate && (!this.allowed || this.allowed(candidate.candidate))) {
        this.send({ type: 'signal', to: id, data: { candidate: candidate.toJSON() } });
      }
    };
    connection.ontrack = event => this.onStream?.(event.streams[0]);
    connection.onconnectionstatechange = () => this.onStatus?.(connection.connectionState);
    return peer;
  }

  updateViewers(viewers) {
    if (!this.stream) return;
    const active = new Set(viewers.map(viewer => viewer.id));
    for (const [id, peer] of this.peers) {
      if (active.has(id)) continue;
      peer.connection.close();
      this.peers.delete(id);
    }
    for (const id of active) {
      if (this.peers.has(id)) continue;
      const peer = this.peer(id);
      this.queue(peer, async () => {
        await peer.connection.setLocalDescription(await peer.connection.createOffer());
        await configureVideoSender(peer.video, this.format, this.peers.size);
        this.send({ type: 'signal', to: id, data: {
          description: filterOverlayDescription(peer.connection.localDescription, this.allowed),
        } });
      });
    }
    this.configureVideo(this.format).catch(error => this.onStatus?.('failed', error));
  }

  async configureVideo(format) {
    this.format = videoFormat(format);
    await Promise.all([...this.peers.values()].map(peer => {
      this.queue(peer, () => configureVideoSender(peer.video, this.format, this.peers.size));
      return peer.pending;
    }));
  }

  async statistics() {
    const samples = await Promise.all([...this.peers].map(async ([id, peer]) => {
      if (peer.connection.signalingState === 'closed') return null;
      const report = await peer.connection.getStats();
      const video = [...report.values()].find(stat => stat.kind === 'video'
        && stat.type === (this.stream ? 'outbound-rtp' : 'inbound-rtp') && !stat.isRemote);
      if (!video) return { id, state: peer.connection.connectionState };
      const previous = peer.lastVideoStats;
      peer.lastVideoStats = video;
      const elapsed = previous && previous.id === video.id ? (video.timestamp - previous.timestamp) / 1000 : 0;
      const delta = field => elapsed > 0 ? Math.max(0, (video[field] || 0) - (previous[field] || 0)) : 0;
      const frames = this.stream ? 'framesEncoded' : 'framesDecoded';
      const bytes = this.stream ? 'bytesSent' : 'bytesReceived';
      const transport = report.get(video.transportId);
      const pair = report.get(transport?.selectedCandidatePairId);
      return {
        id, state: peer.connection.connectionState,
        width: video.frameWidth || 0, height: video.frameHeight || 0,
        fps: elapsed > 0 ? delta(frames) / elapsed : video.framesPerSecond || 0,
        bitrate: elapsed > 0 ? delta(bytes) * 8 / elapsed : 0,
        codec: report.get(video.codecId)?.mimeType?.replace(/^video\//i, '') || '',
        qualityLimitationReason: video.qualityLimitationReason || '',
        encoder: video.encoderImplementation || video.decoderImplementation || '',
        powerEfficient: video.powerEfficientEncoder ?? video.powerEfficientDecoder,
        processingMs: delta(frames) ? delta(this.stream ? 'totalEncodeTime' : 'totalDecodeTime') * 1000 / delta(frames) : 0,
        framesDropped: video.framesDropped || 0,
        packetsLost: video.packetsLost || 0,
        roundTripTime: pair?.currentRoundTripTime,
        availableOutgoingBitrate: pair?.availableOutgoingBitrate,
      };
    }));
    return samples.filter(Boolean);
  }

  queue(peer, work) {
    peer.pending = peer.pending.then(work).catch(error => {
      if (peer.connection.signalingState !== 'closed') this.onStatus?.('failed', error);
    });
  }

  receive({ from, data }) {
    if (this.allowed && data.candidate && !this.allowed(data.candidate.candidate)) return;
    if (data.description) data = { description: filterOverlayDescription(data.description, this.allowed) };
    const peer = this.stream ? this.peers.get(from) : this.peer(from);
    if (!peer) return;
    this.queue(peer, async () => {
      await peer.receive(data);
      if (data.description?.type !== 'offer') return;
      await peer.connection.setLocalDescription(await peer.connection.createAnswer());
      this.send({ type: 'signal', to: from, data: {
        description: filterOverlayDescription(peer.connection.localDescription, this.allowed),
      } });
    });
  }

  async replaceVideo(track, additionalSender) {
    const previous = this.stream.getVideoTracks()[0];
    this.stream.removeTrack(previous);
    this.stream.addTrack(track);
    const senders = [...this.peers.values()].map(peer => peer.video).filter(Boolean);
    if (additionalSender) senders.push(additionalSender);
    const applied = await Promise.allSettled(senders.map(sender => sender.replaceTrack(track)));
    const error = applied.find(result => result.status === 'rejected');
    if (!error) return;
    this.stream.removeTrack(track);
    this.stream.addTrack(previous);
    await Promise.allSettled(senders.map(sender => sender.replaceTrack(previous)));
    throw error.reason;
  }

  close() {
    for (const peer of this.peers.values()) peer.connection.close();
    this.peers.clear();
  }
}

export async function monitorBroadcast(stream, onStream, format) {
  const source = new RTCPeerConnection();
  const monitor = new RTCPeerConnection();
  const close = () => { source.close(); monitor.close(); };
  const toSource = iceInbox(source);
  const toMonitor = iceInbox(monitor);
  source.onicecandidate = ({ candidate }) => {
    if (candidate) toMonitor({ candidate }).catch(() => {});
  };
  monitor.onicecandidate = ({ candidate }) => {
    if (candidate) toSource({ candidate }).catch(() => {});
  };
  monitor.ontrack = event => onStream(event.streams[0]);
  let videoSender;
  for (const track of stream.getTracks()) {
    const sender = source.addTrack(track, stream);
    if (track.kind === 'video') videoSender = sender;
  }
  preferVideoCodec(source);
  let settings = videoFormat(format);
  const configureVideo = async format => {
    settings = videoFormat(format);
    await configureVideoSender(videoSender, settings);
  };
  try {
    await source.setLocalDescription(await source.createOffer());
    await toMonitor({ description: source.localDescription });
    await monitor.setLocalDescription(await monitor.createAnswer());
    await toSource({ description: monitor.localDescription });
    await configureVideoSender(videoSender, settings);
    return { videoSender, close, configureVideo };
  } catch (error) {
    close();
    throw error;
  }
}
