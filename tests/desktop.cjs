const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtemp, mkdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve } = require('node:path');
const { _electron } = require('playwright');
const { wav } = require('./audio.cjs');

const project = resolve(__dirname, '..');
const screenshot = join(project, 'dist', 'qa');
const profiles = [];
const apps = [];
const windows = [];
const errors = [];
let tone;

async function start(name, x) {
  const profile = await mkdtemp(join(tmpdir(), 'seyir-test-'));
  profiles.push(profile);
  const executablePath = process.env.SEYIR_TEST_EXE;
  const app = await _electron.launch({
    ...(executablePath ? { executablePath } : {}),
    args: [...(executablePath ? [] : [project]), '--use-fake-device-for-media-stream'],
    env: { ...process.env, SEYIR_USER_DATA: profile, SEYIR_PORT: '0' },
  });
  apps.push(app);
  const page = await app.firstWindow();
  windows.push(page);
  page.setDefaultTimeout(10000);
  await page.locator('#home-link img').evaluate(icon => icon.decode());
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' || message.type() === 'warning') console.log(name, message.text());
  });
  await app.evaluate(async ({ BrowserWindow }, left) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.setPosition(left, 25);
  }, x);
  await page.locator('#welcome-name').fill(name);
  await page.locator('#welcome-form button').click();
  await page.locator('#home').waitFor();
  await page.locator('#lang-tr').click(); // deterministic language for Turkish-text assertions
  return { app, page };
}

async function choose(page, id, title) {
  await page.waitForFunction(({ id, title }) =>
    [...document.getElementById(id).options].some(option => option.text === title), { id, title });
  await page.locator('#' + id).selectOption({ label: title });
}

async function color(page, channel) {
  await page.waitForFunction(ch => {
    const video = document.getElementById('live-video');
    if (video.videoWidth === 0) return false;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0, 1, 1);
    const pixel = context.getImageData(0, 0, 1, 1).data;
    return pixel[ch] > 160 && pixel[(ch + 1) % 3] < 100;
  }, channel, { timeout: 15000 });
}

async function run() {
  await mkdir(screenshot, { recursive: true });
  const toneDir = await mkdtemp(join(tmpdir(), 'seyir-test-'));
  profiles.push(toneDir);
  const sample = join(toneDir, 'tone.wav');
  await writeFile(sample, wav(431));
  tone = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '$player = [System.Media.SoundPlayer]::new($env:SEYIR_TEST_WAVE); $player.PlayLooping(); Start-Sleep -Seconds 90'],
  { windowsHide: true, env: { ...process.env, SEYIR_TEST_WAVE: sample } });
  const host = await start('Deniz', 20);
  await host.app.evaluate(async ({ BrowserWindow }) => {
    globalThis.seyirTestWindows = [];
    for (const [title, color, x] of [['Seyir Test A', '#19e34b', 70], ['Seyir Test B', '#1b4de3', 475]]) {
      const fixture = new BrowserWindow({ x, y: 45, width: 360, height: 220, title, show: false });
      globalThis.seyirTestWindows.push(fixture);
      await fixture.loadURL('data:text/html,' + encodeURIComponent(`<title>${title}</title><body style="background:${color}">`));
      fixture.showInactive();
    }
  });
  await host.page.bringToFront();
  await host.page.locator('#prepare').click();
  await host.page.locator('#broadcast-network').selectOption('local');
  await choose(host.page, 'prep-source', 'Seyir Test A');
  await host.page.locator('#preview-source').click();
  await host.page.waitForFunction(() => document.getElementById('prep-video').videoWidth > 0);
  const mic = host.page.locator('#prep-mixer').locator('[data-source=mic] [role=switch]');
  await mic.check();
  await host.page.waitForFunction(() => {
    const control = document.querySelector('#prep-mixer [data-source=mic] [role=switch]');
    const level = parseFloat(document.querySelector('#prep-mixer [data-source=mic] .signal-fill').style.width);
    return control.checked && !control.disabled && level > 0;
  });
  await mic.uncheck();
  const source = host.page.locator(`#prep-mixer [data-source="${tone.pid}"] [role=switch]`);
  await source.check();
  await host.page.waitForFunction(pid => {
    const row = document.querySelector(`#prep-mixer [data-source="${pid}"]`);
    const toggle = row?.querySelector('[role=switch]');
    const level = row?.querySelector('.signal-fill');
    return toggle?.checked && !toggle.disabled && parseFloat(level?.style.width) > 0.25;
  }, tone.pid);
  await host.page.locator('#start-broadcast').click();
  await host.page.locator('#live').waitFor();
  await color(host.page, 1);
  assert.equal(await host.page.locator('#live-video').evaluate(video => video.muted), true);
  await host.page.locator('#copy-invite').click();
  await host.page.getByText('Davet Kopyalandı').waitFor();
  const invite = await host.app.evaluate(({ clipboard }) => clipboard.readText());
  assert.match(invite, /^ws:\/\/[^#]+#[A-Z2-9]{10}$/);
  console.log('Publisher captured a real window and displayed its muted source preview.');

  const ece = await start('Ece', 25);
  const mert = await start('Mert', 35);
  for (const viewer of [ece, mert]) {
    await viewer.page.locator('#invite').fill(invite);
    await viewer.page.locator('#join-button').click();
    await viewer.page.locator('#live').waitFor();
    await color(viewer.page, 1);
  }
  assert.equal(await host.page.locator('#viewer-count').textContent(), '2');
  assert.equal(await ece.page.locator('#live-video').evaluate(video => video.srcObject.getAudioTracks().length), 1);
  await ece.page.evaluate(async () => {
    const context = new AudioContext();
    const input = context.createMediaStreamSource(document.getElementById('live-video').srcObject);
    const meter = context.createAnalyser();
    meter.fftSize = 8192;
    input.connect(meter);
    globalThis.seyirAudioTest = { context, input, meter };
    await context.resume();
  });
  await ece.page.waitForFunction(() => {
    const { context, meter } = globalThis.seyirAudioTest;
    const signal = new Float32Array(meter.frequencyBinCount);
    meter.getFloatFrequencyData(signal);
    const bin = Math.round(431 * meter.fftSize / context.sampleRate);
    const peak = Math.max(...signal.slice(bin - 1, bin + 2));
    return peak > -75 && peak > signal[bin + 35] + 12;
  });
  await ece.page.evaluate(() => globalThis.seyirAudioTest.context.close());
  console.log('Two viewers decoded the live video; the selected native app tone arrived through WebRTC.');

  const outgoingVolume = host.page.locator(`#live-mixer [data-source="${tone.pid}"] [type=range]`);
  const mixerBefore = await outgoingVolume.inputValue();
  await host.page.locator('#mute').click();
  assert.equal(await host.page.locator('#live-video').evaluate(video => video.muted), false);
  await host.page.locator('#playback-volume').fill('20');
  assert.equal(await host.page.locator('#live-video').evaluate(video => video.volume), 0.2);
  assert.equal(await outgoingVolume.inputValue(), mixerBefore);
  assert.equal(await ece.page.locator('#live-video').evaluate(video => video.volume), 0.65);
  await host.page.locator('#mute').click();
  assert.equal(await host.page.locator('#live-video').evaluate(video => video.muted), true);

  await host.page.locator('#chat-preferences summary').click();
  const overlayWindow = host.app.waitForEvent('window');
  await host.page.locator('#overlay-enabled').check();
  const overlayPage = await overlayWindow;
  await overlayPage.waitForURL('**/overlay.html');
  await host.page.locator('#overlay-position').selectOption('bottom-right');
  await host.page.locator('#overlay-font').fill('22');
  await host.page.locator('#overlay-font').press('Tab');
  await ece.page.locator('#chat-message').fill('Görüntü geldi!');
  await ece.page.locator('#chat-form button').click();
  await host.page.locator('#chat-log').getByText('Görüntü geldi!', { exact: false }).waitFor();
  await mert.page.locator('#chat-log').getByText('Görüntü geldi!', { exact: false }).waitFor();
  await overlayPage.getByText('Görüntü geldi!', { exact: false }).waitFor();
  assert.equal(await overlayPage.locator('#messages').getAttribute('data-right'), 'true');
  assert.equal(await overlayPage.locator('#messages').getAttribute('data-bottom'), 'true');
  assert.equal(await overlayPage.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--size')), '22px');
  assert.equal(await host.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('overlay.html')).isContentProtected()), true);
  await ece.page.locator('#profile-button').click();
  await ece.page.locator('#profile-input').fill('Ecem');
  await ece.page.locator('#profile-edit button.primary').click();
  await host.page.locator('#viewers-tab').click();
  await host.page.locator('#viewers-view').getByText('Ecem', { exact: true }).waitFor();
  await host.page.locator('#chat-tab').click();
  console.log('Playback isolation, live chat, rename, presence and overlay verified.');

  const monitorSource = await host.page.locator('#live-source optgroup[label=Monitörler] option').first().getAttribute('value');
  await host.page.locator('#live-source').selectOption(monitorSource);
  await Promise.all([host.page, ece.page, mert.page].map(page => page.waitForFunction(() => {
    const video = document.getElementById('live-video');
    if (!video.videoWidth) return false;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0, 1, 1);
    const [, green, blue] = context.getImageData(0, 0, 1, 1).data;
    return green <= 160 || blue >= 100;
  }, null, { timeout: 15000 })));

  await choose(host.page, 'live-source', 'Seyir Test B');
  await Promise.all([host.page, ece.page, mert.page].map(page => color(page, 2)));
  await host.page.locator('#resolution').selectOption('720');
  await host.page.locator('#fps').selectOption('30');
  await host.app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('index.html'));
    window.setSize(1250, 840);
  });
  await host.page.screenshot({ path: join(screenshot, 'publisher.png'), fullPage: true });
  await ece.page.locator('#collapse-side').click();
  assert.equal(await ece.page.locator('#side').isHidden(), true);
  await ece.page.locator('#expand-side').click();
  await ece.page.screenshot({ path: join(screenshot, 'viewer.png'), fullPage: true });
  await ece.page.locator('#leave-broadcast').click();
  await host.page.waitForFunction(() => document.getElementById('viewer-count').textContent === '1');
  await host.page.locator('#end-broadcast').click();
  await mert.page.getByText('Yayın sona erdi.').waitFor();
  assert.deepEqual(errors, []);
  console.log('Windows and monitor capture, source replacement, panel layout and room shutdown verified.');
}

run().catch(async error => {
  console.error(error);
  for (const [index, page] of windows.entries()) {
    if (page.isClosed()) continue;
    console.log('Window', index, await page.locator('#notice-text').textContent().catch(() => 'closed'));
    await page.screenshot({ path: join(screenshot, `failure-${index}.png`), timeout: 1500 }).catch(() => {});
  }
  process.exitCode = 1;
}).finally(async () => {
  tone?.kill();
  await Promise.allSettled(apps.reverse().map(app => app.close()));
  await Promise.allSettled(profiles.map(profile => {
    assert.equal(dirname(resolve(profile)), resolve(tmpdir()));
    assert.match(basename(profile), /^seyir-test-/);
    return rm(profile, { recursive: true, force: true });
  }));
});
