// Native in-game overlay check against the controlled Direct3D 9 test scene.
// SEYIR_GO_MODE: "fullscreen" (default), "windowed"; SEYIR_GO_EX=1 for D3D9Ex;
// SEYIR_GO_FSO=0 launches the scene with fullscreen optimizations disabled for
// that process only (__COMPAT_LAYER), so Windows keeps a legacy exclusive flip.
const { spawn, execFileSync } = require('node:child_process');
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const assert = require('node:assert/strict');
const readline = require('node:readline');

const release = join(__dirname, '..', 'native', 'build', 'Release');
const output = join(__dirname, '..', 'dist', 'qa', 'game-overlay');
mkdirSync(output, { recursive: true });
const mode = process.env.SEYIR_GO_MODE || 'fullscreen';
const ex = process.env.SEYIR_GO_EX === '1';
const fso = process.env.SEYIR_GO_FSO !== '0';
const label = `${mode}${ex ? '-ex' : ''}${fso ? '' : '-nofso'}`;

function lines(child, onLine) {
  readline.createInterface({ input: child.stdout }).on('line', line => {
    try { onLine(JSON.parse(line)); } catch { /* ignore */ }
  });
}

function frame(width, height) {
  // Premultiplied BGRA: semi-transparent dark band with an opaque orange bar.
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (y > height * 0.35 && y < height * 0.65 && x > 12 && x < width - 12) {
        pixels[i] = 40; pixels[i + 1] = 170; pixels[i + 2] = 255; pixels[i + 3] = 255;
      } else {
        pixels[i] = 0; pixels[i + 1] = 0; pixels[i + 2] = 0; pixels[i + 3] = 110;
      }
    }
  }
  return pixels;
}

function command(type, a = 0, b = 0, payload) {
  const header = Buffer.alloc(12);
  header.writeUInt32LE(type, 0); header.writeUInt32LE(a, 4); header.writeUInt32LE(b, 8);
  return payload ? Buffer.concat([header, payload]) : header;
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const env = { ...process.env };
  if (!fso) env.__COMPAT_LAYER = 'DisableDXMaximizedWindowedMode';
  const args = ['--probe', '--seconds', process.env.SEYIR_GO_SECONDS || '24', '--novsync'];
  if (mode === 'fullscreen') args.push('--fullscreen');
  if (ex) args.push('--ex');
  const scene = spawn(join(release, 'seyir-d3d9-test.exe'), args, { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const stats = [];
  let ready;
  lines(scene, message => {
    if (message.type === 'ready') ready = message;
    if (message.type === 'stats') stats.push(message);
  });
  while (!ready) await wait(50);
  await wait(3000);

  const listed = JSON.parse(execFileSync(join(release, 'seyir-game-overlay.exe'), ['list'], { encoding: 'utf8' }));
  const entry = listed.find(item => item.pid === ready.pid);
  assert.ok(entry, 'test scene appears in Direct3D 9 list');

  const helper = spawn(join(release, 'seyir-game-overlay.exe'), ['serve'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const events = [];
  lines(helper, message => events.push(message));
  helper.stdin.write(command(1, ready.pid));
  const deadline = Date.now() + 8000;
  while (!events.some(item => item.type === 'attached' || item.type === 'error') && Date.now() < deadline) await wait(50);
  const attached = events.find(item => item.type === 'attached' || item.type === 'error');
  assert.equal(attached?.type, 'attached', JSON.stringify(attached));
  const baseline = stats.slice(-3);

  helper.stdin.write(command(3, 1, 0));
  helper.stdin.write(command(2, 520, 180, frame(520, 180)));
  await wait(4000);
  const shot = join(output, `${label}-top-left.png`);
  try { execFileSync(join(release, 'seyir-screen-shot.exe'), [shot, process.env.SEYIR_GO_OUTPUT || '0']); } catch (error) { console.warn('screenshot failed', error.message); }
  const withOverlay = stats.slice(-3);

  helper.stdin.write(command(3, 1, 3));
  await wait(2500);
  const moved = stats.at(-1);

  helper.stdin.write(command(2, 0, 0));
  await wait(2500);
  const cleared = stats.at(-1);

  helper.stdin.write(command(2, 520, 180, frame(520, 180)));
  helper.stdin.write(command(3, 0, 0));
  await wait(2500);
  const disabled = stats.at(-1);
  const status = events.filter(item => item.type === 'status').at(-1);

  helper.stdin.end();
  scene.kill();
  await wait(500);

  const average = list => list.reduce((sum, item) => sum + item.frameMs, 0) / Math.max(1, list.length);
  const result = {
    label,
    scene: ready,
    listed: entry,
    attached,
    status,
    frameMs: { before: average(baseline), withOverlay: average(withOverlay) },
    probe: { withOverlay: withOverlay.at(-1), bottomRight: moved, cleared, disabled },
    screenshot: shot,
  };
  console.log(JSON.stringify(result, null, 2));
  const last = withOverlay.at(-1);
  assert.ok(last.topLeft > 20000, 'overlay pixels are in the presented frame (top-left)');
  assert.equal(last.bottomRight, 0, 'nothing drawn in other corner');
  assert.ok(moved.bottomRight > 20000 && moved.topLeft === 0, 'position change moves the overlay');
  assert.equal(cleared.topLeft + cleared.bottomRight, 0, 'empty frame clears the overlay');
  assert.equal(disabled.topLeft + disabled.bottomRight, 0, 'disabled overlay draws nothing');
  if (mode === 'fullscreen') assert.equal(status.windowed, 0, 'game swap chain is exclusive fullscreen');
  console.log('PASS', label);
}

main().catch(error => { console.error(error); process.exit(1); });
