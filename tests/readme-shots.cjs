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
  html,body{margin:0;height:100%;overflow:hidden;color:#eef0f3;font-family:'Segoe UI',system-ui,sans-serif;
    background:radial-gradient(135% 95% at 50% 36%,#1b2230,#0e1014 72%)}
  .wrap{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px}
  .play{width:122px;height:122px;border-radius:50%;background:#c6f432;display:grid;place-items:center;
    box-shadow:0 22px 70px #c6f43238}
  .play svg{width:46px;height:46px;margin-left:7px;fill:#141a04}
  .title{font-size:31px;font-weight:700;letter-spacing:-.5px}
  .sub{font-size:15px;color:#9aa0ab;margin-top:-12px}
  .bar{position:absolute;left:7%;right:7%;bottom:46px;display:flex;align-items:center;gap:16px;
    font-size:13px;color:#aab0ba;font-variant-numeric:tabular-nums}
  .track{flex:1;height:5px;border-radius:3px;background:#2a2f39;position:relative}
  .track i{position:absolute;left:0;top:0;bottom:0;width:65%;border-radius:3px;background:#c6f432}
  .track i::after{content:"";position:absolute;right:-7px;top:50%;transform:translateY(-50%);
    width:14px;height:14px;border-radius:50%;background:#c6f432;box-shadow:0 0 0 5px #c6f43233}
</style>
<div class="wrap">
  <div class="play"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></div>
  <div class="title">Movie Night</div>
  <div class="sub">Watching together</div>
</div>
<div class="bar"><span>1:24:07</span><div class="track"><i></i></div><span>2:08:40</span></div>`;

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
