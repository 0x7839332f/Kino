// Visual tour of the real Electron UI: captures each screen at normal and
// narrow window sizes into dist/qa/ui-tour. Run: node tests/ui-tour.cjs
const { _electron } = require('playwright');
const { mkdtemp, mkdir, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const project = resolve(__dirname, '..');
const output = join(project, 'dist', 'qa', 'ui-tour');
const apps = [];
const profiles = [];
const errors = [];
const longName = 'Çağlayan Şükrü Öztürkoğlu İğdırlı';
const longMessage = 'Şu an haritanın ortasındayız, ğüşiöç harfleriyle uzun bir mesaj yazıyorum ki satır kırılması ve taşma davranışı görülebilsin; bağlantı: https://ornek.example/çok/uzun/bir/yol/adı/olan/bağlantı';

async function launch(name) {
  const profile = await mkdtemp(join(tmpdir(), 'seyir-ui-'));
  profiles.push(profile);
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
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.locator('#home-link img').evaluate(image => image.decode());
  return { app, page, name };
}

async function size(session, width, height) {
  await session.app.evaluate(({ BrowserWindow }, [w, h]) => {
    const window = BrowserWindow.getAllWindows().find(item => item.title === 'Kino');
    window.setContentSize(w, h);
  }, [width, height]);
  await session.page.waitForTimeout(350);
}

async function shot(session, label) {
  for (const [w, h, tag] of [[1376, 885, 'wide'], [800, 650, 'narrow']]) {
    await size(session, w, h);
    await session.page.screenshot({ path: join(output, `${label}-${tag}.png`) });
  }
  await size(session, 1376, 885);
}

async function run() {
  await mkdir(output, { recursive: true });
  const host = await launch('host');
  await shot(host, '01-welcome');
  await host.page.locator('#welcome-name').fill(longName);
  await host.page.locator('#welcome-form button').click();
  await shot(host, '02-home');
  await host.page.locator('#lang-en').click();
  await shot(host, '02en-home-english');
  await host.page.locator('#lang-tr').click();
  await host.app.evaluate(async ({ BrowserWindow }) => {
    const fixture = new BrowserWindow({ title: 'Seyir Arayüz Testi', width: 960, height: 540, show: false });
    globalThis.uiFixture = fixture;
    await fixture.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<meta charset="utf-8"><title>Seyir Arayüz Testi</title><body style="margin:0;background:#3d5560;color:#fff;font:40px Segoe UI;display:grid;place-items:center;height:100vh">Oyun ekranı · 03:42</body>'));
    fixture.showInactive();
  });
  await host.page.locator('#prepare').click();
  await host.page.waitForTimeout(800);
  await shot(host, '03-preparation-empty');
  await host.page.locator('#broadcast-network').selectOption('local');
  await host.page.locator('#prep-source').selectOption({ label: 'Seyir Arayüz Testi' });
  await host.page.locator('#preview-source').click();
  await host.page.waitForTimeout(1200);
  await shot(host, '04-preparation-preview');
  await host.page.locator('#lang-en').click();
  await shot(host, '04en-preparation-english');
  await host.page.locator('#lang-tr').click();
  await host.page.locator('#start-broadcast').click();
  await host.page.locator('#live').waitFor({ state: 'visible' });
  await host.page.waitForTimeout(1500);
  await shot(host, '05-live-host-alone');

  const invite = await host.page.evaluate(() => document.getElementById('short-invite').value
    || document.getElementById('invite-network')?.value || '');
  await host.app.evaluate(({ clipboard }) => clipboard.clear());
  await host.page.locator('#copy-invite').click();
  const copied = await host.app.evaluate(({ clipboard }) => clipboard.readText());
  const viewer = await launch('viewer');
  await viewer.page.locator('#welcome-name').fill('İzleyici Ayşe');
  await viewer.page.locator('#welcome-form button').click();
  await viewer.page.locator('#invite').fill(copied || invite);
  await viewer.page.locator('#join-button').click();
  await viewer.page.locator('#live').waitFor({ state: 'visible' });
  await viewer.page.waitForTimeout(2500);
  for (const text of ['Selam!', longMessage, 'Ses geliyor mu?']) {
    await viewer.page.locator('#chat-message').fill(text);
    await viewer.page.locator('#chat-message').press('Enter');
    await viewer.page.waitForTimeout(150);
  }
  await host.page.locator('#chat-message').fill('Geliyor, iyi seyirler 🎮');
  await host.page.locator('#chat-message').press('Enter');
  await host.page.waitForTimeout(800);
  await shot(host, '06-live-host-chat');
  await host.page.locator('#lang-en').click();
  await shot(host, '06en-live-host-english');
  await host.page.locator('#lang-tr').click();
  await host.page.locator('#chat-preferences summary').click();
  await shot(host, '07-live-host-settings');
  await host.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await host.page.locator('#chat-preferences').evaluate(element => { element.scrollTop = element.scrollHeight; });
  await host.page.waitForTimeout(200);
  await host.page.screenshot({ path: join(output, '07b-live-host-settings-scrolled-wide.png') });
  const layout = await host.page.evaluate(() => {
    const box = id => document.getElementById(id).getBoundingClientRect();
    return { viewport: innerHeight, side: box('side'), chatForm: box('chat-form'), prefs: box('chat-preferences') };
  });
  console.log('side layout', JSON.stringify(layout));
  await host.page.evaluate(() => window.scrollTo(0, 0));
  await host.page.locator('#chat-preferences summary').click();
  await host.page.locator('#viewers-tab').click();
  await shot(host, '08-live-host-viewers');
  await host.page.locator('#chat-tab').click();
  await host.page.locator('#cinema').click();
  await host.page.waitForTimeout(400);
  await shot(host, '08c-host-cinema');
  await host.page.locator('#cinema').click();
  await host.page.waitForTimeout(300);
  await shot(viewer, '09-live-viewer');
  await viewer.page.locator('#cinema').click();
  await viewer.page.waitForTimeout(400);
  await shot(viewer, '10-viewer-cinema');
  await viewer.page.locator('#collapse-side').click();
  await shot(viewer, '11-viewer-cinema-collapsed');
  await host.page.locator('#profile-button').click();
  await shot(host, '12-profile-popover');
  console.log(JSON.stringify({ output, copied, errors }, null, 2));
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await Promise.allSettled(apps.map(app => app.close()));
  await Promise.allSettled(profiles.map(profile => rm(profile, { recursive: true, force: true })));
});
