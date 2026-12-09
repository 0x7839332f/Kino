const assert = require('node:assert/strict');
const { _electron } = require('playwright');
const { mkdtemp, mkdir, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve, dirname, basename } = require('node:path');
const { spawn } = require('node:child_process');

const project = resolve(__dirname, '..');
const apps = [];
const profiles = [];
const errors = [];
const captures = join(project, 'dist', 'qa');
let soundCapture;
async function recordAppAudio(pid) {
  const executable = process.env.SEYIR_TEST_EXE
    ? join(dirname(process.env.SEYIR_TEST_EXE), 'resources', 'seyir-audio.exe')
    : join(project, 'native', 'build', 'Release', 'seyir-audio.exe');
  const child = spawn(executable, ['capture', String(pid)], { windowsHide: true });
  soundCapture = child;
  const chunks = [];
  child.stdout.on('data', data => chunks.push(data));
  await new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error('Notification audio capture did not become ready')), 9500);
    child.stderr.on('data', data => {
      text += data;
      if (/^READY\r?$/m.test(text)) { clearTimeout(timer); resolve(); }
    });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', () => { clearTimeout(timer); reject(new Error(text)); });
  });
  return { peak() {
    const audio = Buffer.concat(chunks);
    let peak = 0;
    for (let offset = 0; offset + 1 < audio.length; offset += 2) peak = Math.max(peak, Math.abs(audio.readInt16LE(offset)));
    return peak;
  }, stop() { child.kill(); } };
}
async function launch(profile) {
  const executablePath = process.env.SEYIR_TEST_EXE;
  const app = await _electron.launch({
    ...(executablePath ? { executablePath } : {}),
    args: executablePath ? [] : [project],
    env: { ...process.env, SEYIR_USER_DATA: profile, SEYIR_PORT: '0' },
  });
  apps.push(app);
  const page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('#home-link img').evaluate(image => image.decode());
  return { app, page };
}
async function user(name) {
  const profile = await mkdtemp(join(tmpdir(), 'seyir-cinema-'));
  profiles.push(profile);
  const session = await launch(profile);
  await session.page.locator('#welcome-name').fill(name);
  await session.page.locator('#welcome-form button').click();
  return { ...session, profile };
}
async function run() {
  await mkdir(captures, { recursive: true });
  const host = await user('Deniz');
  await host.app.evaluate(async ({ BrowserWindow }) => {
    const fixture = new BrowserWindow({ title: 'Seyir Sinema Testi', width: 960, height: 540, show: false });
    globalThis.cinemaFixture = fixture;
    await fixture.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<meta charset="utf-8"><title>Seyir Sinema Testi</title><body style="margin:0;background:#436144;color:#fff;font:40px Segoe UI;display:grid;place-items:center;height:100vh">Takım hazır · 03:42</body>'));
    fixture.showInactive();
  });
  await host.page.locator('#prepare').click();
  await host.page.locator('#broadcast-network').selectOption('local');
  await host.page.locator('#prep-source').selectOption({ label: 'Seyir Sinema Testi' });
  await host.page.locator('#start-broadcast').click();
  await host.page.locator('#live').waitFor();
  assert.equal(await host.page.locator('#fps').inputValue(), '30');
  await host.page.locator('#monitor-test').click({ timeout: 2000 });
  await host.page.waitForFunction(() => document.getElementById('monitor-test').getAttribute('aria-pressed') === 'true');
  await host.page.locator('#monitor-test').click();
  await host.page.waitForFunction(() => document.getElementById('monitor-test').getAttribute('aria-pressed') === 'false');
  await host.page.locator('#copy-invite').click();
  const invite = await host.app.evaluate(({ clipboard }) => clipboard.readText());
  const viewer = await user('Arkadaşının Çok Uzun Görünen Adı');
  await viewer.page.locator('#invite').fill(invite);
  await viewer.page.locator('#join-button').click();
  await viewer.page.locator('#live').waitFor();
  await viewer.page.waitForFunction(() => document.getElementById('live-video').videoWidth > 0);
  await viewer.page.locator('#cinema').click();
  assert.equal(await viewer.page.locator('#live').evaluate(el => el.classList.contains('cinema-mode')), true);
  await viewer.page.locator('#collapse-side').click();
  await viewer.page.keyboard.press('Enter');
  await viewer.page.locator('#chat-message').waitFor({ state: 'visible' });
  assert.equal(await viewer.page.locator('#chat-message').evaluate(el => el === document.activeElement), true);
  const publisherPid = await host.app.evaluate(({ app }) => app.getAppMetrics().find(item => item.type === 'Browser').pid);
  const notification = await recordAppAudio(publisherPid);
  await host.page.locator('#chat-message').fill('Yayıncıdan bir mesaj.');
  await host.page.locator('#chat-message').press('Enter');
  await host.page.waitForTimeout(250);
  assert(notification.peak() <= 4, 'Own messages must not play a notification');
  await viewer.page.bringToFront();
  const long = 'Tam ekranda sohbet artık kolay. f t harfleri yazarken mod değişmesin! Şimdi sağdan geliyoruz, takım hazır mı?';
  await viewer.page.locator('#chat-message').fill(long);
  await viewer.page.locator('#chat-message').pressSequentially(' ft');
  await viewer.page.locator('#chat-message').press('Enter');
  await host.page.locator('#chat-log').getByText(long, { exact: false }).waitFor();
  await host.page.waitForTimeout(250);
  const peak = notification.peak();
  notification.stop();
  assert(peak > 10 && peak < 2500, `A remote message should play a quiet real notification, peak=${peak}`);
  assert.equal(await viewer.page.locator('#live').evaluate(el => el.classList.contains('cinema-mode')), true);
  await viewer.page.locator('#chat-message').press('Escape');
  await viewer.page.locator('#fullscreen').click();
  await viewer.page.waitForFunction(() => document.fullscreenElement?.id === 'live');
  await viewer.page.keyboard.press('Enter');
  await viewer.page.locator('#chat-message').fill('Gerçek tam ekrandan gönderildi.');
  await viewer.page.locator('#chat-message').press('Enter');
  await host.page.locator('#chat-log').getByText('Gerçek tam ekrandan gönderildi.', { exact: false }).waitFor();
  await host.page.waitForFunction(() => /FPS/.test(document.getElementById('stream-health').textContent));
  await viewer.page.screenshot({ path: join(captures, 'cinema-fullscreen.png') });
  await viewer.page.locator('#fullscreen').click();
  await viewer.page.waitForFunction(() => !document.fullscreenElement);
  await viewer.page.locator('#cinema').click();
  await viewer.page.locator('#chat-preferences').evaluate(el => { el.open = true; });
  await viewer.page.locator('#message-sound').uncheck();
  await viewer.page.locator('#message-volume').fill('18');
  const tone = await viewer.page.evaluate(async () => {
    const { playMessageTone } = await import('./chat-tone.js');
    const context = new OfflineAudioContext(1, 9600, 48000);
    playMessageTone(context, 0.25);
    const audio = await context.startRendering();
    const samples = audio.getChannelData(0);
    return { peak: Math.max(...samples.map(Math.abs)), tail: Math.max(...samples.slice(7200).map(Math.abs)) };
  });
  assert(tone.peak > 0.001 && tone.peak < 0.05, 'Notification should be short and quiet');
  assert(tone.tail < 0.0001, 'Notification should end before 150ms');
  await host.page.screenshot({ path: join(captures, 'graphite-publisher.png') });
  await viewer.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(800, 650));
  await viewer.page.screenshot({ path: join(captures, 'graphite-narrow.png') });
  assert.equal(await viewer.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const send = await viewer.page.locator('#chat-form button').boundingBox();
  assert(send.x + send.width <= 800 && send.width >= 30);
  await viewer.page.locator('#leave-broadcast').click();
  await viewer.app.close();
  const reopened = await launch(viewer.profile);
  await reopened.page.locator('#home').waitFor();
  assert.equal(await reopened.page.locator('#message-sound').isChecked(), false);
  assert.equal(await reopened.page.locator('#message-volume').inputValue(), '18');
  await host.page.locator('#end-broadcast').click();
  assert.deepEqual(errors, []);
  console.log('PASS: optional encoded preview, cinema, fullscreen Enter chat, quiet tone, narrow layout and persisted preferences.');
}
run().catch(async error => {
  console.error(error); process.exitCode = 1;
  for (const [index, app] of apps.entries()) {
    const pages = app.windows();
    if (pages.length && !pages[0].isClosed()) await pages[0].screenshot({ path: join(captures, `cinema-failure-${index}.png`), timeout: 1500 }).catch(() => {});
  }
}).finally(async () => {
  soundCapture?.kill();
  await Promise.allSettled(apps.map(app => app.close()));
  for (const profile of profiles) {
    assert.equal(dirname(resolve(profile)), resolve(tmpdir()));
    assert.match(basename(profile), /^seyir-cinema-/);
    await rm(profile, { recursive: true, force: true });
  }
});
