// One quiet, short note. Its nodes disconnect after playback; the context is reused.
export function playMessageTone(context, volume = 0.25) {
  const level = Math.min(1, Math.max(0, Number(volume) || 0));
  if (!level) return;
  const note = context.createOscillator();
  const envelope = context.createGain();
  const at = context.currentTime + 0.005;
  note.type = 'sine';
  note.frequency.setValueAtTime(880, at);
  note.frequency.exponentialRampToValueAtTime(660, at + 0.09);
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(level * 0.09, at + 0.006);
  envelope.gain.exponentialRampToValueAtTime(0.0001, at + 0.09);
  envelope.gain.linearRampToValueAtTime(0, at + 0.11);
  note.connect(envelope).connect(context.destination);
  note.onended = () => { note.disconnect(); envelope.disconnect(); };
  note.start(at);
  note.stop(at + 0.12);
}
