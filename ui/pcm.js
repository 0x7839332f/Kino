class PcmInput extends AudioWorkletProcessor {
  constructor() {
    super();
    this.capacity = Math.round(sampleRate * 0.08);
    this.preroll = Math.round(sampleRate * 0.02);
    this.left = new Float32Array(this.capacity);
    this.right = new Float32Array(this.capacity);
    this.read = 0;
    this.write = 0;
    this.count = 0;
    this.playing = false;
    this.stopped = false;
    this.port.onmessage = event => {
      if (event.data?.type === 'stop') {
        this.stopped = true;
        this.count = 0;
        this.port.close();
      } else if (!this.stopped) {
        this.enqueue(event.data);
      }
    };
  }

  enqueue(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const frames = Math.floor(view.byteLength / 4);
    const start = Math.max(0, frames - this.capacity);
    const incoming = frames - start;
    const discard = Math.max(0, this.count + incoming - this.capacity);
    this.read = (this.read + discard) % this.capacity;
    this.count -= discard;
    for (let i = start * 4; i + 3 < view.byteLength; i += 4) {
      this.left[this.write] = view.getInt16(i, true) / 32768;
      this.right[this.write] = view.getInt16(i + 2, true) / 32768;
      this.write = (this.write + 1) % this.capacity;
      this.count++;
    }
  }

  process(_inputs, outputs) {
    if (this.stopped) return false;
    const [left, right] = outputs[0];
    if (this.count >= this.preroll) this.playing = true;
    if (!this.playing) return true;
    for (let i = 0; i < left.length && this.count; i++) {
      left[i] = this.left[this.read];
      right[i] = this.right[this.read];
      this.read = (this.read + 1) % this.capacity;
      this.count--;
    }
    if (this.count === 0) this.playing = false;
    return true;
  }
}

registerProcessor('seyir-pcm', PcmInput);
