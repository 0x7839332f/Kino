// Real Windows capture/encode smoke benchmark. Run manually: node tests/media-performance.cjs
const assert = require('node:assert/strict');
const { _electron } = require('playwright');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve } = require('node:path');

const project = resolve(__dirname, '..');
const height = Number(process.env.SEYIR_PERF_HEIGHT) || 1080;
const fps = Number(process.env.SEYIR_PERF_FPS) || 30;
const seconds = Math.max(4, Number(process.env.SEYIR_PERF_SECONDS) || 8);
const single = Number(process.env.SEYIR_PERF_MONITORS);
const stages = process.env.SEYIR_PERF_MONITORS !== undefined && [0, 1, 2, 3].includes(single) ? [single] : [0, 1, 3];

async function run() {
  const profile = await mkdtemp(join(tmpdir(), 'seyir-perf-'));
  let app;
  try {
    const executablePath = process.env.SEYIR_TEST_EXE;
    app = await _electron.launch({
      ...(executablePath ? { executablePath } : {}),
      args: executablePath ? [] : [project], env: { ...process.env, SEYIR_USER_DATA: profile, SEYIR_PORT: '0' },
    });
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    const rendererPid = await app.evaluate(async ({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows()[0];
      main.hide();
      const fixture = new BrowserWindow({
        width: 1920, height: 1080, x: 20, y: 20, show: false, skipTaskbar: true,
        webPreferences: { backgroundThrottling: false },
      });
      globalThis.seyirPerformanceFixture = fixture;
      await fixture.loadURL('data:text/html,' + encodeURIComponent(`
        <title>Seyir Performance Fixture</title>
        <style>body{margin:0}canvas{width:100vw;height:100vh}</style>
        <canvas width="1920" height="1080"></canvas><script>
        const canvas=document.querySelector('canvas'),context=canvas.getContext('2d');let frame=0;
        function draw(){frame++;context.fillStyle='#17252f';context.fillRect(0,0,1920,1080);
          for(let i=0;i<200;i++){context.fillStyle='hsl('+i*31%360+' 65% 55%)';
            context.fillRect((i*97+frame*5)%2000-80,(i*59)%1080,70,36);}
          context.font='24px monospace';context.fillStyle='white';
          for(let i=0;i<22;i++)context.fillText('Moving desktop — frame '+frame+' line '+i,120,60+i*43);
          requestAnimationFrame(draw);}draw();</script>`));
      fixture.showInactive();
      return main.webContents.getOSProcessId();
    });
    await page.evaluate(async format => {
      const media = await import('./media.js');
      const source = (await window.seyir.listDesktop()).find(item => item.name === 'Seyir Performance Fixture');
      if (!source) throw new Error('Native fixture not listed');
      const capture = await media.captureDesktop(source.id, format);
      capture.getVideoTracks()[0].contentHint = format.fps === 60 ? 'motion' : 'detail';
      const mixer = new media.AudioMixer(() => {});
      await mixer.context.resume();
      const stream = new MediaStream([capture.getVideoTracks()[0], mixer.track]);
      const video = document.createElement('video');
      video.muted = true; video.autoplay = true; video.srcObject = stream;
      document.body.append(video); await video.play();
      globalThis.seyirPerformance = { media, capture, mixer, stream, videos: [video], monitors: [], format };
    }, { height, fps });
    console.log('capture', await page.evaluate(() => seyirPerformance.capture.getVideoTracks()[0].getSettings()));
    const sampleStats = () => page.evaluate(async () => {
      const samples = [];
      for (const monitor of seyirPerformance.monitors) {
        const report = await monitor.videoSender.getStats();
        const video = [...report.values()].find(item => item.type === 'outbound-rtp' && item.kind === 'video');
        if (!video) throw new Error('No outbound video stats');
        samples.push({ ...video, codec: report.get(video.codecId)?.mimeType });
      }
      return samples;
    });
    for (const count of stages) {
      await page.evaluate(async count => {
        const state = seyirPerformance;
        if (count) state.videos[0].srcObject = null;
        while (state.monitors.length < count) {
          const video = document.createElement('video');
          video.muted = true; video.autoplay = true; document.body.append(video); state.videos.push(video);
          state.monitors.push(await state.media.monitorBroadcast(state.stream, stream => {
            video.srcObject = stream; video.play().catch(() => {});
          }, state.format));
        }
      }, count);
      await page.waitForTimeout(3000);
      const before = await sampleStats();
      await app.evaluate(({ app }) => app.getAppMetrics());
      const cpu = [];
      for (let second = 0; second < seconds; second++) {
        await page.waitForTimeout(1000);
        cpu.push(await app.evaluate(({ app }, rendererPid) => {
          const metrics = app.getAppMetrics();
          return { renderer: metrics.find(item => item.pid === rendererPid)?.cpu.percentCPUUsage || 0,
            total: metrics.reduce((sum, item) => sum + item.cpu.percentCPUUsage, 0),
            memoryMiB: metrics.reduce((sum, item) => sum + (item.memory?.workingSetSize || 0), 0) / 1024,
            rendererMiB: (metrics.find(item => item.pid === rendererPid)?.memory?.workingSetSize || 0) / 1024 };
        }, rendererPid));
        if ((second + 1) % 60 === 0) console.log(JSON.stringify({ monitors: count, elapsed: second + 1,
          sample: cpu.at(-1), heap: await page.evaluate(() => performance.memory?.usedJSHeapSize) }));
      }
      const after = await sampleStats();
      const average = field => cpu.reduce((sum, item) => sum + item[field], 0) / cpu.length;
      const video = after.map((stat, index) => {
        const previous = before[index];
        const elapsed = (stat.timestamp - previous.timestamp) / 1000;
        const frames = stat.framesEncoded - previous.framesEncoded;
        return { codec: stat.codec, encoder: stat.encoderImplementation, powerEfficient: stat.powerEfficientEncoder,
          width: stat.frameWidth, height: stat.frameHeight, fps: frames / elapsed,
          bitrate: (stat.bytesSent - previous.bytesSent) * 8 / elapsed,
          encodeMs: frames ? (stat.totalEncodeTime - previous.totalEncodeTime) * 1000 / frames : 0,
          limitation: stat.qualityLimitationReason };
      });
      console.log(JSON.stringify({ monitors: count, rendererCpuPercent: average('renderer'),
        totalCpuPercent: average('total'), memoryMiB: { start: cpu[0].memoryMiB, end: cpu.at(-1).memoryMiB,
          peak: Math.max(...cpu.map(sample => sample.memoryMiB)) },
        rendererMiB: { start: cpu[0].rendererMiB, end: cpu.at(-1).rendererMiB }, video }));
      for (const sample of video) assert.ok(sample.fps > 0, 'Real captured video must be encoded');
    }
    await page.evaluate(async () => {
      const state = seyirPerformance;
      state.monitors.forEach(monitor => monitor.close());
      state.capture.getTracks().forEach(track => track.stop());
      await state.mixer.close();
    });
  } finally {
    await app?.close();
    assert.equal(dirname(profile), resolve(tmpdir()));
    assert.match(basename(profile), /^seyir-perf-/);
    await rm(profile, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
