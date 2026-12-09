const assert = require('node:assert/strict');
const { spawn, execFile } = require('node:child_process');
const { mkdtemp, rm, rmdir, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');

const execute = promisify(execFile);
const native = join(__dirname, '..', 'native', 'build', 'Release', 'seyir-audio.exe');
const rate = 48000;

function wav(hz) {
  const data = Buffer.alloc(44 + rate * 2);
  data.write('RIFF');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(rate * 2, 40);
  for (let i = 0; i < rate; i++) data.writeInt16LE(Math.round(480 * Math.sin(i * hz * 2 * Math.PI / rate)), 44 + 2 * i);
  return data;
}

function power(pcm, hz) {
  let real = 0;
  let imaginary = 0;
  const frames = pcm.length / 4;
  for (let i = 0; i < frames; i++) {
    const value = pcm.readInt16LE(i * 4);
    const angle = i * hz * 2 * Math.PI / rate;
    real += value * Math.cos(angle);
    imaginary += value * Math.sin(angle);
  }
  return Math.hypot(real, imaginary) / frames;
}

async function record(pid) {
  const child = spawn(native, ['capture', String(pid)], { windowsHide: true });
  const chunks = [];
  let errorText = '';
  child.stdout.on('data', chunk => chunks.push(chunk));
  child.stderr.on('data', chunk => { errorText += chunk; });
  await delay(1800);
  child.kill();
  const data = Buffer.concat(chunks);
  assert.match(errorText, /READY/);
  assert.ok(data.length > rate * 4, `Expected PCM packets, got ${data.length} bytes`);
  return data.subarray(Math.floor(data.length / 4) * 4 - rate * 4);
}

async function main() {
  const temp = await mkdtemp(join(tmpdir(), 'seyir-audio-'));
  const children = [];
  try {
    for (const hz of [431, 773]) {
      const file = join(temp, hz + '.wav');
      await writeFile(file, wav(hz));
      children.push(spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        '$player = [System.Media.SoundPlayer]::new($env:SEYIR_TEST_WAVE); $player.PlayLooping(); Start-Sleep -Seconds 12'],
      { windowsHide: true, env: { ...process.env, SEYIR_TEST_WAVE: file } }));
    }
    await delay(2600);
    const { stdout } = await execute(native, ['list', String(process.pid)], { windowsHide: true });
    for (const player of children) assert.ok(stdout.includes(`${player.pid}\t`), 'The Windows session list contains the playing app');
    for (const [index, player] of children.entries()) {
      const samples = await record(player.pid);
      const selected = power(samples, index === 0 ? 431 : 773);
      const other = power(samples, index === 0 ? 773 : 431);
      assert.ok(selected > 20 && selected > other * 15, `Expected only the selected tone. Selected=${selected}, other=${other}`);
      console.log(`PID ${player.pid} isolated: selected=${selected.toFixed(2)} other=${other.toFixed(2)}`);
    }
  } finally {
    children.forEach(child => child.kill());
    await Promise.all([431, 773].map(hz => rm(join(temp, hz + '.wav'), { force: true }).catch(() => {})));
    await rmdir(temp).catch(() => {});
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });

module.exports = { wav };
