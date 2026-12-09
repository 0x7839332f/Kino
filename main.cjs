const { app, BrowserWindow, clipboard, desktopCapturer, dialog, ipcMain, Menu, net, protocol, screen, session } = require('electron');
const { execFile, spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { networkInterfaces } = require('node:os');
const { dirname, join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { pathToFileURL } = require('node:url');
const { promisify } = require('node:util');
const { createGroupCode, listenRooms } = require('./rooms.cjs');
const { createFriendEngine, readGroup, validateGroup } = require('./easytier.cjs');
const { createUpdater } = require('./updater.cjs');
const { findInvite, friendPort, shortCode } = require('./friend-network.cjs');
const { buildDesktopCatalog, displayName, overlayRectangle } = require('./capture-desktop.cjs');
const { PcmTransport } = require('./pcm-transport.cjs');
const { mt, setLang: setMainLang } = require('./main-strings.cjs');

const execute = promisify(execFile);
const audioProcesses = new Map();
const allowedAudio = new Set();
let mainWindow;
let overlay;
let overlayLoading;
let overlayState;
let selectedSource;
let activeSource;
let sourceDisplay;
let desktopSources = new Map();
let overlayTracking;
let overlayRepositioning = false;
let relayPromise;
let internetPending;
let internetRoom;
let internetClosing;
const engineDirectory = app.isPackaged ? join(process.resourcesPath, 'engine') : join(__dirname, 'native', 'build', 'engine');
let friendGroup;
let friendEngine;
let updater;
let updateInfo;
let updating = false;

// The friend group key lives in the user's data folder, never inside the app
// folder, so a keyless update can replace the app without removing the key.
function groupFile() {
  return join(app.getPath('userData'), 'friend-group-v2.json');
}

function resolveFriendGroup() {
  const userFile = groupFile();
  if (existsSync(userFile)) {
    try { return validateGroup(JSON.parse(readFileSync(userFile, 'utf8'))); }
    catch { /* A corrupt user key falls back to a key baked into this build. */ }
  }
  // A keyed build you hand a friend directly carries the key in the package;
  // copy it into the data folder once so later keyless updates keep it.
  const packaged = readGroup(engineDirectory);
  if (packaged) {
    try {
      mkdirSync(dirname(userFile), { recursive: true });
      copyFileSync(join(engineDirectory, 'group.json'), userFile);
    } catch { /* best effort; the engine copy still works this run */ }
    return packaged;
  }
  return null;
}

function buildFriendEngine() {
  return createFriendEngine(engineDirectory, friendGroup, {
    onStatus: status => sendMain('room:internet-progress', status),
    onExit: () => {
      stopInternet(true);
      sendMain('room:friend-network-closed');
    },
  });
}

async function importGroup() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: mt('pickGroup'),
    filters: [{ name: mt('groupFilter'), extensions: ['json'] }],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths[0]) return { imported: false, hasGroup: Boolean(friendGroup) };
  let group;
  try {
    group = validateGroup(JSON.parse(readFileSync(result.filePaths[0], 'utf8')));
  } catch {
    throw new Error(mt('invalidGroupFile'));
  }
  mkdirSync(dirname(groupFile()), { recursive: true });
  writeFileSync(groupFile(), JSON.stringify(group));
  friendGroup = group;
  friendEngine?.stop();
  friendEngine = buildFriendEngine();
  return { imported: true, hasGroup: true };
}

async function checkUpdate(manual) {
  if (!updater) {
    if (manual) sendMain('update:status', { state: 'dev' });
    return;
  }
  try {
    const info = await updater.check();
    if (info.updateAvailable) {
      updateInfo = info;
      sendMain('update:status', { state: 'available', version: info.version, notes: info.notes });
    } else {
      sendMain('update:status', { state: manual ? 'none' : 'idle', version: info.version });
    }
  } catch (error) {
    sendMain('update:status', { state: manual ? 'error' : 'idle', message: error.message });
  }
}

async function startUpdate() {
  if (!updater || !updateInfo || updating) return;
  updating = true;
  try {
    sendMain('update:status', { state: 'downloading', percent: 0 });
    const zip = await updater.download(updateInfo, fraction =>
      sendMain('update:status', { state: 'downloading', percent: Math.round(fraction * 100) }));
    sendMain('update:status', { state: 'installing' });
    await updater.apply(zip);
    sendMain('update:status', { state: 'relaunch' });
    setTimeout(() => app.quit(), 1500);
  } catch (error) {
    updating = false;
    sendMain('update:status', { state: 'error', message: error.message });
  }
}

if (process.env.SEYIR_USER_DATA) app.setPath('userData', process.env.SEYIR_USER_DATA);
app.setAppUserModelId('dev.seyir.desktop');
friendGroup = resolveFriendGroup();
friendEngine = buildFriendEngine();
updater = app.isPackaged ? createUpdater({
  net,
  currentVersion: app.getVersion(),
  installDir: dirname(app.getPath('exe')),
}) : null;
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
protocol.registerSchemesAsPrivileged([{
  scheme: 'seyir-app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}]);

function audioExecutable() {
  return app.isPackaged
    ? join(process.resourcesPath, 'seyir-audio.exe')
    : join(__dirname, 'native', 'build', 'Release', 'seyir-audio.exe');
}

function windowsExecutable() {
  return app.isPackaged
    ? join(process.resourcesPath, 'seyir-windows.exe')
    : join(__dirname, 'native', 'build', 'Release', 'seyir-windows.exe');
}

function desktopDisplays() {
  return screen.getAllDisplays().map(display => ({
    ...display,
    physicalBounds: process.platform === 'win32' ? screen.dipToScreenRect(null, display.bounds) : display.bounds,
  }));
}

function displayChoices() {
  return desktopDisplays().map((display, index) => ({
    id: String(display.id),
    name: `${displayName(display, index)} · ${display.physicalBounds.width} × ${display.physicalBounds.height}`,
  }));
}

async function nativeWindowInventory() {
  if (process.platform !== 'win32' || !existsSync(windowsExecutable())) return {};
  try {
    const { stdout } = await execute(windowsExecutable(), [String(process.pid)], { windowsHide: true, timeout: 3000, maxBuffer: 2 * 1024 * 1024 });
    return JSON.parse(stdout);
  } catch {
    // Ordinary Electron window and monitor capture remains available if metadata cannot be read.
    return {};
  }
}

async function listDesktopSources() {
  const [captured, native] = await Promise.all([
    desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } }),
    nativeWindowInventory(),
  ]);
  desktopSources = buildDesktopCatalog(captured, desktopDisplays(), native);
  return [...desktopSources.values()].map(entry => entry.choice);
}

function mainSender(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents
      || event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error(mt('mainWindowOnly'));
  }
}

function handler(channel, callback) {
  ipcMain.handle(channel, (event, ...args) => {
    mainSender(event);
    return callback(...args);
  });
}

function sendMain(channel, ...args) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args);
}

function startApplicationAudio(pid) {
  if (!allowedAudio.has(pid)) throw new Error(mt('audioGone'));
  if (audioProcesses.has(pid)) return audioProcesses.get(pid).ready;
  const child = spawn(audioExecutable(), ['capture', String(pid)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const capture = {
    child,
    transport: new PcmTransport(({ bytes, token }) => sendMain('audio:pcm', pid, bytes, token)),
  };
  audioProcesses.set(pid, capture);
  capture.ready = new Promise((resolve, reject) => {
    let diagnostics = '';
    let started = false;
    const timer = setTimeout(() => {
      reject(new Error(mt('audioTimeout')));
      capture.transport.close();
      child.kill();
    }, 9500);
    timer.unref();
    child.stdout.on('data', bytes => {
      if (audioProcesses.get(pid) !== capture) return;
      capture.transport.push(bytes);
    });
    child.stderr.on('data', bytes => {
      diagnostics = (diagnostics + bytes.toString()).slice(-4000);
      if (started || !/^READY\r?$/m.test(diagnostics)) return;
      started = true;
      clearTimeout(timer);
      resolve(true);
    });
    child.on('error', error => {
      capture.transport.close();
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', code => {
      capture.transport.close();
      clearTimeout(timer);
      if (!started) reject(new Error(diagnostics.trim() || mt('audioOpenFail', code)));
      if (audioProcesses.get(pid) !== capture) return;
      audioProcesses.delete(pid);
      if (started) sendMain('audio:ended', pid, diagnostics.replace('READY', '').trim());
    });
  });
  return capture.ready;
}

function stopApplicationAudio(pid) {
  const source = audioProcesses.get(pid);
  audioProcesses.delete(pid);
  source?.transport.close();
  source?.child.kill();
}

function serverAddresses(port) {
  const alternatives = [];
  for (const [name, entries] of Object.entries(networkInterfaces())) {
    for (const address of entries) {
      if (address.internal || address.family !== 'IPv4' || address.address.startsWith('169.254.')) continue;
      const priority = /ethernet|wi-fi|wlan/i.test(name) ? 0 : 1;
      alternatives.push({ url: `ws://${address.address}:${port}/seyir`, priority });
    }
  }
  alternatives.sort((a, b) => a.priority - b.priority);
  return alternatives.map(item => item.url);
}

async function startRelay() {
  relayPromise ??= listenRooms({ port: Number(process.env.SEYIR_PORT || 47880) })
    .catch(error => {
      if (error.code === 'EADDRINUSE') return listenRooms({ port: 0 });
      throw error;
    }).catch(error => {
      relayPromise = null;
      throw error;
    });
  const relay = await relayPromise;
  const local = `ws://127.0.0.1:${relay.port}/seyir`;
  return { connect: local, share: [...new Set([...serverAddresses(relay.port), local])] };
}

function stopInternet(immediate = false) {
  const active = internetRoom;
  internetRoom = null;
  if (!active) return internetClosing;
  internetClosing = active.relay.close({ graceful: !immediate })
    .finally(() => { internetClosing = null; });
  return internetClosing;
}

async function openInternetRelay() {
  if (internetRoom) return internetRoom.connection;
  if (internetPending) return internetPending;
  internetPending = (async () => {
    await internetClosing;
    const network = await friendEngine.ensure();
    const key = randomBytes(32).toString('base64url');
    let code;
    for (let attempt = 0; attempt < 4; attempt++) {
      const candidate = createGroupCode();
      if (!await findInvite(network.others, friendPort, candidate)) {
        code = candidate;
        break;
      }
    }
    if (!code) throw new Error(mt('noFreeCode'));
    const relay = await listenRooms({
      host: network.address, port: friendPort, createKey: key, groupCodes: true, nextGroupCode: () => code,
    });
    const address = `ws://${network.address}:${relay.port}/seyir`;
    const connection = { connect: address, share: [address], key };
    internetRoom = { relay, connection };
    return connection;
  })().finally(() => { internetPending = null; });
  return internetPending;
}

async function resolveGroupInvite(code) {
  if (typeof code !== 'string' || !shortCode.test(code)) throw new Error(mt('codeSixDigits'));
  let network = await friendEngine.ensure();
  sendMain('room:internet-progress', 'finding');
  const deadline = Date.now() + 13000;
  const probed = new Map();
  while (Date.now() < deadline) {
    const now = Date.now();
    const fresh = network.others.filter(address => {
      const attempt = probed.get(address);
      return !attempt || (attempt.count < 3 && attempt.next <= now);
    });
    const invite = await findInvite(fresh, friendPort, code);
    if (invite) return invite;
    fresh.forEach(address => probed.set(address, { count: (probed.get(address)?.count || 0) + 1, next: now + 2600 }));
    await delay(850);
    network = await friendEngine.peers();
  }
  throw new Error(mt('noBroadcastForCode'));
}

function overlayBounds(position, displayId = overlayState?.displayId) {
  const displays = screen.getAllDisplays();
  const display = displays.find(item => String(item.id) === displayId)
    || displays.find(item => String(item.id) === sourceDisplay)
    || screen.getDisplayMatching(mainWindow.getBounds());
  return overlayRectangle(display, position);
}

async function repositionOverlay() {
  if (!overlayState || !overlay || overlay.isDestroyed() || overlayRepositioning) return;
  overlayRepositioning = true;
  try {
    const target = activeSource;
    if (!overlayState.displayId && target?.choice.captureType === 'window') {
      const native = await nativeWindowInventory();
      if (target !== activeSource) return;
      const current = buildDesktopCatalog([target.source], desktopDisplays(), native).get(target.source.id);
      if (current?.choice.displayId) sourceDisplay = current.choice.displayId;
    }
    if (overlayState && overlay && !overlay.isDestroyed()) {
      overlay.setBounds(overlayBounds(overlayState.position));
      // Reassert z-order without taking keyboard focus from a borderless game.
      overlay.moveTop();
    }
  } finally {
    overlayRepositioning = false;
  }
}

async function updateOverlay(options) {
  const enabled = Boolean(options?.enabled);
  if (!enabled) {
    overlayState = null;
    clearInterval(overlayTracking);
    overlayTracking = null;
    overlay?.hide();
    return;
  }
  const position = ['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(options.position)
    ? options.position : 'top-left';
  overlayState = {
    position,
    displayId: typeof options.displayId === 'string' && screen.getAllDisplays().some(display => String(display.id) === options.displayId)
      ? options.displayId : '',
    fontSize: Math.min(30, Math.max(12, Number(options.fontSize) || 17)),
    duration: Math.min(60, Math.max(3, Number(options.duration) || 12)),
    messages: Array.isArray(options.messages) ? options.messages.slice(-5).map(message => ({
      name: String(message.name).slice(0, 32),
      text: String(message.text).slice(0, 500),
      at: Number(message.at) || Date.now(),
    })) : [],
  };
  if (!overlay || overlay.isDestroyed()) {
    overlay = new BrowserWindow({
      ...overlayBounds(position),
      transparent: true,
      frame: false,
      focusable: false,
      skipTaskbar: true,
      show: false,
      resizable: false,
      hasShadow: false,
      alwaysOnTop: true,
      webPreferences: { preload: join(__dirname, 'overlay-preload.cjs'), backgroundThrottling: false },
    });
    overlay.setIgnoreMouseEvents(true);
    overlay.setContentProtection(true);
    overlay.setAlwaysOnTop(true, 'screen-saver');
    overlayLoading = overlay.loadURL('seyir-app://desktop/overlay.html');
  }
  await overlayLoading;
  if (!overlayState || !overlay || overlay.isDestroyed()) return;
  overlay.setBounds(overlayBounds(overlayState.position));
  overlay.webContents.send('overlay:state', overlayState);
  overlay.showInactive();
  if (!overlayTracking) {
    overlayTracking = setInterval(() => { repositionOverlay().catch(() => {}); }, 2000);
    overlayTracking.unref();
  }
  await repositionOverlay();
}

function setupHandlers() {
  handler('desktop:list', listDesktopSources);
  handler('desktop:select', async id => {
    await listDesktopSources();
    selectedSource = desktopSources.get(id);
    if (!selectedSource) throw new Error(mt('sourceGone'));
  });
  handler('audio:list', async () => {
    if (!existsSync(audioExecutable())) throw new Error(mt('audioComponentMissing'));
    const { stdout } = await execute(audioExecutable(), ['list', String(process.pid)], { windowsHide: true, timeout: 7500 });
    const sources = stdout.trim().split(/\r?\n/).filter(Boolean).map(line => {
      const [pid, name] = line.split('\t');
      return { pid: Number(pid), name: name.replace(/\.exe$/i, '') };
    });
    allowedAudio.clear();
    for (const source of sources) allowedAudio.add(source.pid);
    return sources;
  });
  handler('audio:start', startApplicationAudio);
  handler('audio:stop', stopApplicationAudio);
  ipcMain.on('audio:ack', (event, pid, token) => {
    try { mainSender(event); } catch { return; }
    audioProcesses.get(pid)?.transport.acknowledge(token);
  });
  handler('room:host', startRelay);
  handler('room:host-internet', openInternetRelay);
  handler('room:close-internet', () => stopInternet());
  handler('invite:resolve', resolveGroupInvite);
  handler('room:config', () => ({ subnet: friendGroup?.subnet || '', displays: displayChoices() }));
  handler('overlay:show', updateOverlay);
  handler('clipboard:write', value => {
    if (typeof value === 'string' && value.length < 4096) clipboard.writeText(value);
  });
  handler('app:info', () => ({ version: app.getVersion(), hasGroup: Boolean(friendGroup), canUpdate: Boolean(updater) }));
  handler('app:set-lang', language => setMainLang(language));
  handler('group:import', importGroup);
  handler('update:check', () => checkUpdate(true));
  handler('update:start', startUpdate);
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  const pages = new Set(['index.html', 'style.css', 'app.js', 'media.js', 'connection.js', 'pcm.js', 'chat-tone.js', 'i18n.js', 'overlay.html', 'overlay.js', 'overlay.css', 'seyir.png', 'seyir-mark.svg']);
  protocol.handle('seyir-app', request => {
    const url = new URL(request.url);
    const file = url.pathname.slice(1);
    if (url.hostname !== 'desktop' || !pages.has(file)) return new Response('', { status: 404 });
    return net.fetch(pathToFileURL(join(__dirname, ['seyir.png', 'seyir-mark.svg'].includes(file) ? 'assets' : 'ui', file)).href);
  });
  setupHandlers();
  session.defaultSession.setPermissionCheckHandler((contents, permission) =>
    contents === mainWindow?.webContents && ['media', 'display-capture', 'fullscreen'].includes(permission));
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const media = permission === 'media' && details.mediaTypes?.every(type => type === 'audio');
    callback(contents === mainWindow?.webContents && (media || ['display-capture', 'fullscreen'].includes(permission)));
  });
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const source = selectedSource;
    selectedSource = null;
    if (!source || request.frame !== mainWindow?.webContents.mainFrame || request.audioRequested) return callback(null);
    activeSource = source;
    sourceDisplay = source.choice.displayId;
    callback({ video: source.source });
  });
  mainWindow = new BrowserWindow({
    title: 'Kino',
    icon: join(__dirname, 'assets', 'seyir.ico'),
    width: 1376,
    height: 885,
    minWidth: 790,
    minHeight: 600,
    backgroundColor: '#0f100f',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0f100f', symbolColor: '#ecede7', height: 48 },
    webPreferences: { preload: join(__dirname, 'preload.cjs'), backgroundThrottling: false },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  mainWindow.on('closed', () => app.quit());
  mainWindow.loadURL('seyir-app://desktop/index.html');
  mainWindow.webContents.once('did-finish-load', () => setTimeout(() => checkUpdate(false), 4000));
  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(event, () => {
      sendMain('desktop:displays-changed', displayChoices());
      repositionOverlay().catch(() => {});
    });
  }
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  clearInterval(overlayTracking);
  stopInternet(true);
  friendEngine.stop();
  for (const pid of audioProcesses.keys()) stopApplicationAudio(pid);
  relayPromise?.then(relay => relay.close()).catch(() => {});
});
