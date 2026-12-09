// Generates the polished English screenshots used in README.md:
//   docs/screenshots/home.png, setup.png, live.png
// English UI + English display names + English chat + a tasteful "shared screen"
// (a generic synthwave scene, no copyrighted game art). Run: node tests/readme-shots.cjs
const { _electron } = require('playwright');
const { mkdtemp, mkdir, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const project = resolve(__dirname, '..');
const out = join(project, 'docs', 'screenshots');
const apps = [];
const profiles = [];
const WIDTH = 1376, HEIGHT = 885;

const SCENE = `<!doctype html><meta charset="utf-8"><title>Movie Night</title>
<style>
  html,body{margin:0;height:100%;overflow:hidden;background:#140a26;font-family:'Segoe UI',system-ui,sans-serif}
  .sky{position:absolute;inset:0;background:linear-gradient(180deg,#160f33 0%,#3a1c63 34%,#7c2f72 58%,#e85d9b 76%,#ffb36b 90%,#ffe0a3 100%)}
  .sun{position:absolute;left:50%;top:57%;transform:translate(-50%,-50%);width:260px;height:260px;border-radius:50%;
    background:radial-gradient(circle,#fff4d6,#ffd98a 58%,#ff9e5e);box-shadow:0 0 160px 50px #ff9e5e44}
  .sun::after{content:"";position:absolute;left:0;right:0;bottom:0;height:46%;
    background:repeating-linear-gradient(0deg,#160f33,#160f33 7px,transparent 7px,transparent 15px)}
  .mtn{position:absolute;left:0;right:0;bottom:34%;height:150px;background:#140a26;
    clip-path:polygon(0 100%,10% 46%,22% 82%,38% 24%,52% 72%,66% 32%,80% 78%,92% 40%,100% 60%,100% 100%)}
  .grid{position:absolute;left:-20%;right:-20%;bottom:0;height:34%;
    background:repeating-linear-gradient(90deg,transparent,transparent 44px,#19e3ff55 45px,#19e3ff55 46px),
    repeating-linear-gradient(0deg,transparent,transparent 36px,#19e3ff55 37px,#19e3ff55 38px);
    transform:perspective(340px) rotateX(74deg);transform-origin:bottom}
  .tag{position:absolute;top:22px;left:26px;color:#fff;font-weight:600;font-size:16px;letter-spacing:.2px;
    background:#00000055;padding:7px 14px;border-radius:9px}
  .dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#c6f432;margin-right:8px;vertical-align:1px}
</style>
<div class="sky"></div><div class="sun"></div><div class="mtn"></div><div class="grid"></div>
<div class="tag"><span class="dot"></span>Movie Night · 1:24:07</div>`;

async function launch(name) {
  const profile = await mkdtemp(join(tmpdir(), 'kino-shot-'));
  profiles.push(profile);
  const executablePath = process.env.SEYIR_TEST_EXE;
  const app = await _electron.launch({
    ...(executablePath ? { executablePath } : {}),
    args: executablePath ? [] : [project],
    env: { ...process.env, SEYIR_USER_DATA: profile, SEYIR_PORT: '0' },
  });
  apps.push(app);
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.locator('#home-link img').evaluate(image => image.decode());
  await size(app);
  await page.locator('#welcome-name').fill(name);
  await page.locator('#welcome-form button').click();
  await page.locator('#home').waitFor();
  await page.locator('#lang-en').click(); // English UI for the README
  return { app, page };
}

async function size(app) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const win = BrowserWindow.getAllWindows().find(item => item.title === 'Kino');
    win.setContentSize(w, h);
  }, [WIDTH, HEIGHT]);
}

const wait = ms => new Promise(r => setTimeout(r, ms));

async function run() {
  await mkdir(out, { recursive: true });
  const host = await launch('Alex');
  await wait(400);
  await host.page.screenshot({ path: join(out, 'home.png') });

  await host.app.evaluate(async ({ BrowserWindow }, scene) => {
    const fixture = new BrowserWindow({ title: 'Movie Night', width: 1280, height: 720, show: false });
    globalThis.kinoScene = fixture;
    await fixture.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(scene));
    fixture.showInactive();
  }, SCENE);

  await host.page.locator('#prepare').click();
  await host.page.locator('#broadcast-network').selectOption('local');
  await host.page.locator('#prep-source').selectOption({ label: 'Movie Night' });
  await host.page.locator('#preview-source').click();
  await host.page.waitForTimeout(1400);
  await host.page.screenshot({ path: join(out, 'setup.png') });

  await host.page.locator('#start-broadcast').click();
  await host.page.locator('#live').waitFor({ state: 'visible' });
  await host.page.waitForTimeout(1200);
  await host.app.evaluate(({ clipboard }) => clipboard.clear());
  await host.page.locator('#copy-invite').click();
  const invite = await host.app.evaluate(({ clipboard }) => clipboard.readText());

  const viewer = await launch('Mia');
  await viewer.page.locator('#invite').fill(invite);
  await viewer.page.locator('#join-button').click();
  await viewer.page.locator('#live').waitFor({ state: 'visible' });
  await viewer.page.waitForTimeout(2200);

  const lines = [
    [viewer, 'this looks great 👀'],
    [viewer, 'the audio is crystal clear'],
    [host, 'glad you made it — grab a seat 🍿'],
    [viewer, 'what are we watching after this?'],
  ];
  for (const [who, text] of lines) {
    await who.page.locator('#chat-message').fill(text);
    await who.page.locator('#chat-message').press('Enter');
    await who.page.waitForTimeout(220);
  }
  await host.page.waitForTimeout(700);
  await host.page.screenshot({ path: join(out, 'live.png') });
  console.log('wrote', out);
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await Promise.allSettled(apps.map(app => app.close()));
  await Promise.allSettled(profiles.map(profile => rm(profile, { recursive: true, force: true })));
});
