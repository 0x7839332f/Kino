const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile, mkdir } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve } = require('node:path');
const { _electron } = require('playwright');

const root = resolve(__dirname, '..');
const title = 'Seyir capture monitor fixture';
const opened = [];
let temporary;

async function run() {
  temporary = await mkdtemp(join(tmpdir(), 'seyir-capture-'));
  const entry = join(temporary, 'fixture.cjs');
  await writeFile(entry, `const { app, BrowserWindow, screen } = require('electron');
app.whenReady().then(async () => {
  const displays = screen.getAllDisplays();
  const display = displays.find(item => item.id !== screen.getPrimaryDisplay().id) || displays[0];
  globalThis.fixture = new BrowserWindow({ ...display.bounds, frame: false, show: false, focusable: false, backgroundColor: '#c02450' });
  await fixture.loadURL('data:text/html,' + encodeURIComponent('<title>${title}</title><body style="margin:0;background:#c02450">'));
  fixture.showInactive();
});
app.on('window-all-closed', () => app.quit());`);
  const fixture = await _electron.launch({ args: [entry] });
  opened.push(fixture);
  await (await fixture.firstWindow()).waitForFunction(expected => document.title === expected, title);
  const executablePath = process.env.SEYIR_TEST_EXE;
  const host = await _electron.launch({ ...(executablePath ? { executablePath } : {}),
    args: executablePath ? [] : [root], env: { ...process.env, SEYIR_USER_DATA: join(temporary, 'host'), SEYIR_PORT: '0' } });
  opened.push(host);
  const page = await host.firstWindow();
  await page.waitForFunction(() => Boolean(window.seyir));
  const target = await fixture.evaluate(({ screen }) => {
    const displays = screen.getAllDisplays();
    const display = displays.find(item => item.id !== screen.getPrimaryDisplay().id) || displays[0];
    return { id: String(display.id), bounds: display.bounds };
  });
  const choices = await page.evaluate(() => window.seyir.listDesktop());
  const normal = choices.find(source => source.name === title && !source.fallback);
  assert.ok(normal, 'The visible external fixture must be a normal window source.');
  assert.equal(normal.displayId, target.id);
  await page.evaluate(id => window.seyir.selectDesktop(id), normal.id);
  await page.evaluate(() => {
    const button = document.createElement('button');
    button.id = 'capture-fixture-button';
    button.textContent = 'Capture fixture';
    button.style.cssText = 'position:fixed;z-index:99999;top:55px;left:5px';
    button.onclick = async () => {
      try {
        globalThis.fixtureStream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 10 }, audio: false });
        globalThis.fixtureCaptured = true;
      } catch (error) { globalThis.fixtureCaptureError = error.message; }
    };
    document.body.append(button);
  });
  await page.locator('#capture-fixture-button').click();
  await page.waitForFunction(() => globalThis.fixtureCaptured || globalThis.fixtureCaptureError);
  assert.equal(await page.evaluate(() => globalThis.fixtureCaptureError), undefined);
  const overlayEvent = host.waitForEvent('window');
  await page.evaluate(() => window.seyir.overlay({ enabled: true, position: 'bottom-right', duration: 60,
    messages: [{ name: 'Test', text: 'İkinci monitörde sohbet', at: Date.now() }] }));
  const overlay = await overlayEvent;
  await overlay.getByText('İkinci monitörde sohbet', { exact: false }).waitFor();
  const automatic = await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/overlay.html')).getBounds());
  assert.equal(automatic.x, target.bounds.x + target.bounds.width - automatic.width - 20);
  assert.equal(automatic.y, target.bounds.y + target.bounds.height - automatic.height - 20);
  const primary = await host.evaluate(({ screen }) => ({ id: String(screen.getPrimaryDisplay().id), bounds: screen.getPrimaryDisplay().bounds }));
  await page.evaluate(id => window.seyir.overlay({ enabled: true, displayId: id, position: 'top-left', duration: 60,
    messages: [{ name: 'Test', text: 'Seçilen monitörde sohbet', at: Date.now() }] }), primary.id);
  const manual = await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/overlay.html')).getBounds());
  assert.equal(manual.x, primary.bounds.x + 20);
  assert.equal(manual.y, primary.bounds.y + 20);
  await page.evaluate(() => { globalThis.fixtureStream.getTracks().forEach(track => track.stop()); globalThis.fixtureCaptured = false; });
  await fixture.evaluate(() => globalThis.fixture.minimize());
  const missing = (await page.evaluate(() => window.seyir.listDesktop())).find(source => source.name.startsWith(title) && source.fallback);
  assert.ok(missing, 'The minimized fixture must offer an explicitly labelled whole-monitor fallback.');
  assert.equal(missing.displayId, target.id);
  assert.equal(missing.captureType, 'screen');
  assert.match(missing.name, /ekranın tamamı/);
  await page.evaluate(id => window.seyir.selectDesktop(id), missing.id);
  await page.locator('#capture-fixture-button').click();
  await page.waitForFunction(() => globalThis.fixtureCaptured || globalThis.fixtureCaptureError);
  assert.equal(await page.evaluate(() => globalThis.fixtureCaptureError), undefined);
  await fixture.evaluate(() => { globalThis.fixture.restore(); globalThis.fixture.showInactive(); });
  await page.evaluate(async () => {
    const video = document.createElement('video');
    video.id = 'capture-fixture-video';
    video.muted = true;
    video.srcObject = globalThis.fixtureStream;
    document.body.append(video);
    await video.play();
  });
  await page.waitForFunction(() => {
    const video = document.getElementById('capture-fixture-video');
    if (!video.videoWidth) return false;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return r > 150 && g < 75 && b > 50 && b < 115;
  }, undefined, { timeout: 15000 });
  const settings = await page.evaluate(() => globalThis.fixtureStream.getVideoTracks()[0].getSettings());
  assert.equal(settings.displaySurface, 'monitor');
  await mkdir(join(root, 'dist', 'qa'), { recursive: true });
  await overlay.screenshot({ path: join(root, 'dist', 'qa', 'capture-monitor-overlay.png') });
  console.log(JSON.stringify({ verified: ['native window to monitor matching', 'automatic overlay monitor', 'manual overlay monitor', 'minimized window fallback', 'real monitor video pixels'], displays: (await page.evaluate(() => window.seyir.config())).displays, settings }));
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  for (const app of opened.reverse()) await app.close().catch(() => {});
  if (temporary && dirname(resolve(temporary)) === resolve(tmpdir()) && basename(temporary).startsWith('seyir-capture-'))
    await rm(temporary, { recursive: true, force: true });
});
