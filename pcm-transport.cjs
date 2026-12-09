const { randomUUID } = require('node:crypto');

// 48 kHz, stereo, signed 16-bit PCM. A stalled renderer retains recent audio,
// rather than adding an IPC message for every native capture packet.
const capacity = 48000 * 4 * 80 / 1000;

class PcmTransport {
  constructor(send, { schedule = setInterval, cancel = clearInterval } = {}) {
    this.send = send;
    this.cancel = cancel;
    this.session = randomUUID();
    this.sequence = 0;
    this.pending = null;
    this.closed = false;
    this.buffer = Buffer.alloc(capacity);
    this.partial = Buffer.alloc(4);
    this.partialBytes = 0;
    this.read = 0;
    this.write = 0;
    this.size = 0;
    this.timer = schedule(() => this.pump(), 20);
    this.timer?.unref?.();
  }

  append(bytes) {
    if (!bytes.length) return;
    if (bytes.length >= capacity) {
      bytes.copy(this.buffer, 0, bytes.length - capacity);
      this.read = this.write = 0;
      this.size = capacity;
      return;
    }
    const discard = Math.max(0, this.size + bytes.length - capacity);
    this.read = (this.read + discard) % capacity;
    this.size -= discard;
    const first = Math.min(bytes.length, capacity - this.write);
    bytes.copy(this.buffer, this.write, 0, first);
    bytes.copy(this.buffer, 0, first);
    this.write = (this.write + bytes.length) % capacity;
    this.size += bytes.length;
  }

  push(bytes) {
    if (this.closed) return;
    let offset = 0;
    if (this.partialBytes) {
      const take = Math.min(4 - this.partialBytes, bytes.length);
      bytes.copy(this.partial, this.partialBytes, 0, take);
      this.partialBytes += take;
      offset = take;
      if (this.partialBytes < 4) return;
      this.append(this.partial);
      this.partialBytes = 0;
    }
    const end = bytes.length - (bytes.length - offset) % 4;
    this.append(bytes.subarray(offset, end));
    this.partialBytes = bytes.length - end;
    if (this.partialBytes) bytes.copy(this.partial, 0, end);
  }

  pump() {
    if (this.closed || this.pending || !this.size) return;
    const bytes = new Uint8Array(this.size);
    const first = Math.min(this.size, capacity - this.read);
    bytes.set(this.buffer.subarray(this.read, this.read + first));
    if (first < this.size) bytes.set(this.buffer.subarray(0, this.size - first), first);
    this.read = this.write;
    this.size = 0;
    this.pending = `${this.session}:${++this.sequence}`;
    try {
      this.send({ token: this.pending, bytes });
    } catch {
      // A destroyed renderer cannot acknowledge; release this source's timer.
      this.close();
    }
  }

  acknowledge(token) {
    if (!this.closed && token === this.pending) this.pending = null;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.cancel(this.timer);
    this.pending = null;
    this.size = this.partialBytes = 0;
    this.buffer = this.partial = null;
  }
}

module.exports = { PcmTransport };
