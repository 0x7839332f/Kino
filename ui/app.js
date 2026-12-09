import { connectRoom, formatInvite, parseInvite } from './connection.js';
import { AudioMixer, captureDesktop, captureLimits, monitorBroadcast, RoomMedia } from './media.js';
import { playMessageTone } from './chat-tone.js';
import { t, getLang, setLang, onLangChange } from './i18n.js';

const $ = id => document.getElementById(id);
const bridge = window.seyir;
const storage = window.localStorage;
const pages = ['welcome', 'home', 'preparation', 'live'];
const nameKey = 'seyir.name';
let page = 'welcome';
let name = storage.getItem(nameKey) || '';
let config = {};
let room = null;
let capture = null;
let selected = '';
let selectedInfo;
let sources = [];
let applications = [];
let mixer = null;
let refreshing = false;
let transitioning = false;
let playbackMuted = true;
let chat = [];
let overlaySettings = {};
let cinema = false;
let cinemaBeforeFullscreen = false;
let messageAudio;
let healthPending = false;
let lastRoster = null;
let lastUpdateStatus = null;
const audioVolumes = new Map();
const audioPending = new Set();
const video = $('live-video');
function startText(text) { const span = $('start-broadcast').querySelector('span'); if (span) span.textContent = text; }
function setCopyLabel(text) { const span = $('copy-invite').querySelector('.label'); if (span) span.textContent = text; }
const preferVolume = Number(storage.getItem('seyir.volume') ?? 65);

try {
  overlaySettings = JSON.parse(storage.getItem('seyir.overlay')) || {};
} catch {
  overlaySettings = {};
}
$('overlay-position').value = overlaySettings.position || 'top-left';
$('overlay-font').value = overlaySettings.fontSize || 17;
$('overlay-duration').value = overlaySettings.duration || 12;
$('overlay-enabled').checked = Boolean(overlaySettings.enabled);
$('playback-volume').value = Number.isFinite(preferVolume) ? preferVolume : 65;
$('message-sound').checked = storage.getItem('seyir.message-sound') !== 'false';
const messageVolume = Number(storage.getItem('seyir.message-volume') ?? 25);
$('message-volume').value = Number.isFinite(messageVolume) ? messageVolume : 25;
try {
  const saved = JSON.parse(storage.getItem('seyir.format'));
  if ([720, 1080, 1440].includes(saved?.height)) $('resolution').value = saved.height;
  if ([30, 60].includes(saved?.fps)) $('fps').value = saved.fps;
} catch { /* Keep the balanced default for invalid or old preferences. */ }

function messageSound(force = false) {
  if (!force && !$('message-sound').checked) return;
  messageAudio ??= new AudioContext({ latencyHint: 'interactive' });
  messageAudio.resume().then(() => playMessageTone(messageAudio, Number($('message-volume').value) / 100)).catch(console.warn);
}

function notice(message, error = false) {
  $('notice-text').textContent = message;
  $('notice').dataset.error = String(error);
  $('notice').hidden = !message;
}

function show(next) {
  page = next;
  for (const section of pages) $(section).hidden = section !== next;
  $('navigation').hidden = !name;
  $('profile').hidden = !name;
  $('nav-host').setAttribute('aria-current', String(next === 'preparation' || room?.role === 'host'));
  $('nav-view').setAttribute('aria-current', String(room?.role === 'viewer'));
  $('nav-host').disabled = Boolean(room) || next === 'preparation';
  $('nav-view').disabled = Boolean(room);
}

function rename(value) {
  const next = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 32);
  if (!next) throw new Error(t('err.nameRequired'));
  name = next;
  storage.setItem(nameKey, name);
  $('profile-name').textContent = name;
  $('profile-avatar').textContent = Array.from(name)[0].toLocaleUpperCase('tr-TR');
  room?.client.send({ type: 'rename', name });
}

async function attempt(work, message) {
  try {
    return await work();
  } catch (error) {
    console.warn(error);
    notice(message ? `${message} ${error.message}` : error.message, true);
    return null;
  }
}

async function transition(button, work, message) {
  if (transitioning) return;
  transitioning = true;
  button.disabled = true;
  notice('');
  try {
    await attempt(work, message);
  } finally {
    transitioning = false;
    button.disabled = false;
  }
}

function updateDesktopOptions() {
  for (const id of ['prep-source', 'live-source']) {
    const select = $(id);
    const value = id === 'live-source' && room?.role === 'host' ? selected : select.value || selected;
    select.replaceChildren();
    for (const [type, title] of [['screen', t('opt.monitors')], ['window', t('opt.windows')]]) {
      const group = document.createElement('optgroup');
      group.label = title;
      sources.filter(source => source.type === type).forEach(source => group.append(new Option(source.name, source.id)));
      if (group.children.length) select.append(group);
    }
    if (id === 'live-source' && value && ![...select.options].some(option => option.value === value)) {
      const missing = new Option(selectedInfo?.name || t('source.missing'), value);
      missing.disabled = true;
      select.append(missing);
    }
    if ([...select.options].some(option => option.value === value)) select.value = value;
  }
}

async function refreshDesktop() {
  sources = await bridge.listDesktop();
  updateDesktopOptions();
  updateCaptureHint();
}

function format() {
  return { height: Number($('resolution').value), fps: Number($('fps').value) };
}

function syncQuality() {
  const { height, fps } = format();
  const preset = height === 1080 && fps === 30 ? 'balanced' : height === 1080 && fps === 60 ? 'game' : height === 720 && fps === 30 ? 'light' : 'custom';
  let custom = $('prep-quality').querySelector('[value=custom]');
  if (!custom) { custom = new Option(t('quality.custom'), 'custom'); $('prep-quality').append(custom); }
  custom.hidden = preset !== 'custom';
  custom.textContent = t('quality.customFmt', height, fps);
  $('prep-quality').value = preset;
}

async function applyFormat() {
  const settings = format();
  const track = capture?.getVideoTracks()[0];
  await track?.applyConstraints(captureLimits(settings));
  if (track) track.contentHint = settings.fps === 60 ? 'motion' : 'detail';
  await room?.media.configureVideo(settings);
  await room?.monitor?.configureVideo(settings);
  storage.setItem('seyir.format', JSON.stringify(settings));
  syncQuality();
  updateHealth();
}

function updateCaptureHint() {
  for (const [select, hint] of [['prep-source', 'prep-capture-hint'], ['live-source', 'live-capture-hint']]) {
    const source = sources.find(item => item.id === $(select).value)
      || (select === 'live-source' && $(select).value === selected ? selectedInfo : null);
    const entireScreen = source?.captureType === 'screen' || source?.type === 'screen';
    $(hint).textContent = entireScreen ? t('hint.entireScreen') : t('hint.pickMonitor');
    $(hint).hidden = select === 'live-source' && !entireScreen;
  }
}

function trackWindowEnd(stream) {
  stream.getVideoTracks()[0].addEventListener('ended', () => {
    if (capture !== stream) return;
    notice(t('err.sourceClosed'), true);
    const placeholder = page === 'preparation' ? $('prep-placeholder') : $('live-placeholder');
    placeholder.textContent = t('placeholder.sourceClosed');
    placeholder.hidden = false;
  });
}

async function selectCapture(id, live) {
  if (!id) throw new Error(t('err.pickSource'));
  const previous = capture;
  const activeRoom = room;
  const next = await captureDesktop(id, format());
  try {
    const track = next.getVideoTracks()[0];
    track.contentHint = format().fps === 60 ? 'motion' : 'detail';
    if (live && activeRoom === room) await activeRoom.media.replaceVideo(track, activeRoom.monitor?.videoSender);
  } catch (error) {
    next.getTracks().forEach(track => track.stop());
    throw error;
  }
  if (activeRoom !== room) {
    next.getTracks().forEach(track => track.stop());
    return;
  }
  capture = next;
  selected = id;
  selectedInfo = sources.find(source => source.id === id);
  trackWindowEnd(next);
  $('prep-source').value = id;
  $('live-source').value = id;
  updateCaptureHint();
  if (live) {
    $('live-placeholder').hidden = true;
    if (!activeRoom.monitor) attachStream(activeRoom.media.stream);
    updateOverlay();
  } else {
    $('prep-placeholder').hidden = true;
    $('prep-video').hidden = false;
    $('prep-video').srcObject = capture;
  }
  previous?.getTracks().forEach(track => track.stop());
}

function ensureMixer() {
  mixer ??= new AudioMixer((pid, diagnostic) => {
    setAudioState(pid, false);
    if (diagnostic && page !== 'home') notice(t('err.appAudioLost'), true);
  });
  return mixer;
}

function displayAudioName(source) {
  if (!source.name) return t('audio.appGeneric');
  if (source.name === 'msedge') return 'Microsoft Edge';
  return source.name[0].toLocaleUpperCase('tr-TR') + source.name.slice(1);
}

async function refreshAudio() {
  if (refreshing) return;
  refreshing = true;
  try {
    const opened = await bridge.listAudio();
    const active = applications.filter(source => mixer?.inputs.has(source.pid) && !opened.some(item => item.pid === source.pid));
    applications = [...opened, ...active].sort((a, b) => displayAudioName(a).localeCompare(displayAudioName(b), 'tr'));
    renderAudio();
  } finally {
    refreshing = false;
  }
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function audioRow(key, label) {
  const row = element('div', 'source-row');
  row.dataset.source = key;
  const title = element('span', 'source-name', label);
  title.title = label;
  const toggle = element('input');
  toggle.type = 'checkbox';
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-label', t('audio.toggleAria', label));
  toggle.checked = Boolean(mixer?.inputs.has(key));
  toggle.disabled = audioPending.has(key);
  toggle.addEventListener('change', () => toggleSource(key, toggle.checked, label));

  const range = element('input');
  range.type = 'range';
  range.min = 0;
  range.max = 100;
  range.value = audioVolumes.get(key) ?? 75;
  range.disabled = !toggle.checked;
  range.setAttribute('aria-label', t('audio.volumeAria', label));
  const value = element('span', 'source-value', range.value + '%');
  range.addEventListener('input', () => {
    audioVolumes.set(key, Number(range.value));
    value.textContent = range.value + '%';
    mixer?.volume(key, Number(range.value) / 100);
  });
  const meter = element('span', 'signal-meter');
  meter.setAttribute('aria-hidden', 'true');
  meter.append(element('i', 'signal-fill'));
  row.append(title, toggle, range, value, meter);
  return row;
}

function renderAudio() {
  for (const panel of [$('prep-mixer'), $('live-mixer')]) {
    const header = element('header', 'mixer-title');
    const refresh = element('button', 'btn-ico');
    refresh.type = 'button';
    refresh.title = t('refresh.audioTitle');
    refresh.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/></svg>';
    refresh.append(document.createTextNode(t('refresh')));
    refresh.addEventListener('click', () => attempt(refreshAudio, t('err.audioList')));
    header.append(element('h2', null, t('audio.title')), refresh);
    const list = element('div', 'source-list');
    for (const source of applications) list.append(audioRow(source.pid, displayAudioName(source)));
    panel.replaceChildren(header, list, audioRow('mic', t('mic')));
    if (applications.length === 0) {
      panel.append(element('p', 'empty-hint', t('audio.empty')));
    }
  }
}

function setAudioState(key, enabled) {
  for (const row of document.querySelectorAll(`.source-row[data-source="${key}"]`)) {
    const toggle = row.querySelector('[role=switch]');
    toggle.checked = enabled;
    toggle.disabled = audioPending.has(key);
    row.querySelector('[type=range]').disabled = !enabled;
  }
}

async function toggleSource(key, enabled, label) {
  if (audioPending.has(key)) return;
  audioPending.add(key);
  setAudioState(key, enabled);
  try {
    if (enabled) {
      const activeMixer = ensureMixer();
      await activeMixer.start(key, (audioVolumes.get(key) ?? 75) / 100, () => {
        setAudioState(key, false);
        notice(t('err.micLost'), true);
      });
    } else {
      await mixer?.stop(key);
    }
  } catch (error) {
    if (page === 'preparation' || page === 'live') notice(`${t('err.audioStart', label)} ${error.message}`, true);
  } finally {
    audioPending.delete(key);
    setAudioState(key, Boolean(mixer?.inputs.has(key)));
  }
}

function meters() {
  if (!document.hidden && !cinema && mixer && (page === 'preparation' || room?.role === 'host')) {
    const target = page === 'preparation' ? $('prep-mixer') : $('live-mixer');
    for (const row of target.querySelectorAll('.source-row')) {
      const key = row.dataset.source === 'mic' ? 'mic' : Number(row.dataset.source);
      row.querySelector('.signal-fill').style.width = mixer.level(key) + '%';
    }
  }
}

function stopCapture() {
  capture?.getTracks().forEach(track => track.stop());
  capture = null;
  selected = '';
  selectedInfo = null;
  const active = mixer;
  mixer = null;
  active?.close().catch(console.warn);
  $('prep-video').srcObject = null;
  $('prep-video').hidden = true;
  $('prep-placeholder').textContent = t('prep.placeholder');
  $('prep-placeholder').hidden = false;
}

async function setup() {
  show('preparation');
  syncQuality();
  notice('');
  renderAudio();
  await Promise.all([
    attempt(refreshDesktop, t('err.desktopList')),
    attempt(refreshAudio, t('err.audioList')),
  ]);
}

function overlayOptions() {
  return {
    enabled: $('overlay-enabled').checked,
    position: $('overlay-position').value,
    displayId: $('overlay-display').value,
    fontSize: Math.min(30, Math.max(12, Number($('overlay-font').value) || 17)),
    duration: Math.min(60, Math.max(3, Number($('overlay-duration').value) || 12)),
  };
}

function updateOverlay() {
  const options = overlayOptions();
  storage.setItem('seyir.overlay', JSON.stringify(options));
  if (room?.role !== 'host') return;
  const preview = $('overlay-preview');
  preview.style.justifyContent = options.position.endsWith('right') ? 'flex-end' : 'flex-start';
  preview.style.alignItems = options.position.startsWith('bottom') ? 'flex-end' : 'flex-start';
  preview.style.textAlign = options.position.endsWith('right') ? 'right' : 'left';
  preview.style.fontSize = Math.max(10, options.fontSize * 0.75) + 'px';
  const last = chat.at(-1);
  preview.textContent = last ? `${last.name}: ${last.text}` : t('overlay.previewEmpty');
  bridge.overlay({ ...options, messages: chat.slice(-5).map(item => ({ ...item, at: item.receivedAt ?? item.at })) })
    .catch(error => notice(error.message, true));
}

function renderChat() {
  const log = $('chat-log');
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  if (!chat.length) {
    log.replaceChildren(element('p', 'empty-hint', t('chat.empty')));
  } else {
    log.replaceChildren(...chat.map(item => {
      const line = element('p', 'chat-line');
      const author = element('span', 'chat-name' + (item.sender === room?.id ? ' self' : ''), item.name + ': ');
      line.append(author, document.createTextNode(item.text));
      return line;
    }));
  }
  if (nearBottom) log.scrollTop = log.scrollHeight;
}

function renderPresence(roster) {
  lastRoster = roster;
  $('viewer-count').textContent = roster.viewers.length;
  if (room.role === 'viewer') $('room-stat').textContent = roster.host.name;
  const list = $('viewers-view');
  list.replaceChildren();
  if (!roster.viewers.length) {
    list.append(element('p', 'empty-hint', t('viewers.empty')));
  } else {
    for (const viewer of roster.viewers) {
      const row = element('div', 'viewer-line');
      const avatar = element('span', 'avatar', Array.from(viewer.name)[0].toLocaleUpperCase('tr-TR'));
      avatar.setAttribute('aria-hidden', 'true');
      row.append(avatar, element('span', null, viewer.name + (viewer.id === room.id ? t('viewer.youSuffix') : '')));
      list.append(row);
    }
  }
  room.media.updateViewers(roster.viewers);
}

function setTab(chatActive) {
  $('chat-tab').setAttribute('aria-selected', String(chatActive));
  $('viewers-tab').setAttribute('aria-selected', String(!chatActive));
  $('chat-view').hidden = !chatActive;
  $('viewers-view').hidden = chatActive;
}

function setSidebar(open) {
  const hadFocus = $('side').contains(document.activeElement);
  $('side').hidden = !open;
  $('expand-side').hidden = open;
  $('live-layout').classList.toggle('sidebar-closed', !open);
  if (!open && hadFocus) $('live').focus({ preventScroll: true });
}

function setCinema(enabled) {
  cinema = Boolean(enabled);
  $('live').classList.toggle('cinema-mode', cinema);
  document.body.classList.toggle('viewing-cinema', cinema);
  $('cinema').setAttribute('aria-pressed', String(cinema));
  $('cinema').setAttribute('aria-label', cinema ? t('cinema.exit') : t('cinema'));
  $('cinema').title = cinema ? t('cinema.exitTitle') : t('cinema.title');
}

async function toggleCinema() {
  if (document.fullscreenElement) {
    cinemaBeforeFullscreen = false;
    await document.exitFullscreen();
    setCinema(false);
  } else setCinema(!cinema);
  $('live').focus({ preventScroll: true });
}

async function toggleFullscreen() {
  if (document.fullscreenElement) return document.exitFullscreen();
  cinemaBeforeFullscreen = cinema;
  setCinema(true);
  try { await $('live').requestFullscreen(); $('live').focus({ preventScroll: true }); }
  catch (error) { setCinema(cinemaBeforeFullscreen); throw error; }
}

function focusChat() {
  setSidebar(true);
  setTab(true);
  $('chat-message').focus();
}

async function updateHealth() {
  const active = room;
  if (!active || healthPending) return;
  healthPending = true;
  try {
    const samples = await active.media.statistics();
    if (room !== active) return;
    const outgoing = samples.filter(sample => sample.width > 0 && sample.state === 'connected');
    const health = $('stream-health');
    if (!outgoing.length) {
      health.textContent = active.role === 'host' ? t('health.waiting') : t('health.connecting');
      health.title = '';
      health.dataset.warning = 'false';
      return;
    }
    const slowest = outgoing.reduce((first, next) => next.fps < first.fps ? next : first);
    const bandwidth = outgoing.reduce((sum, sample) => sum + sample.bitrate, 0);
    const warning = outgoing.find(sample => ['cpu', 'bandwidth'].includes(sample.qualityLimitationReason));
    health.dataset.warning = String(Boolean(warning));
    const warningText = warning?.qualityLimitationReason === 'cpu' ? t('health.cpu') : warning ? t('health.bw') : '';
    health.textContent = `${slowest.width}×${slowest.height} · ${Math.round(slowest.fps)} FPS${bandwidth ? ` · ${(bandwidth / 1000000).toFixed(1)} ${t('unit.mbps')}` : ''}${warningText}`;
    health.title = outgoing.map(sample => `${sample.width}×${sample.height} / ${sample.fps.toFixed(1)} FPS / ${sample.codec} / ${(sample.bitrate / 1000000).toFixed(1)} ${t('unit.mbps')}`).join('\n')
      + (warning ? '\n' + t('health.tip') : '');
  } catch (error) { if (room === active) console.warn(error); }
  finally { healthPending = false; }
}

async function toggleMonitor() {
  const active = room;
  if (active?.role !== 'host') return;
  if (active.monitor) {
    active.monitor.close();
    active.monitor = null;
    attachStream(active.media.stream);
  } else {
    try {
      const monitor = await monitorBroadcast(active.media.stream, stream => {
        if (room === active) attachStream(stream);
      }, format());
      if (room !== active) { monitor.close(); return; }
      active.monitor = monitor;
    } catch (error) {
      if (room === active) attachStream(active.media.stream);
      throw error;
    }
  }
  $('monitor-test').setAttribute('aria-pressed', String(Boolean(active.monitor)));
  $('monitor-caption').textContent = active.monitor ? t('monitor.testCaption') : t('monitor.caption');
}

function playback() {
  const volume = Number($('playback-volume').value);
  video.volume = volume / 100;
  video.muted = playbackMuted;
  const muted = playbackMuted || volume === 0;
  $('playback-volume').dataset.muted = String(muted);
  $('mute').dataset.muted = String(muted);
  $('mute').setAttribute('aria-label', muted ? t('mute.on') : t('mute.off'));
  $('mute').title = $('mute').getAttribute('aria-label');
  $('playback-state').textContent = muted ? t('muted') : volume + '%';
}

function attachStream(stream) {
  if (!stream || !room) return;
  video.srcObject = stream;
  video.play().catch(error => {
    if (error.name !== 'AbortError' && room) {
      playbackMuted = true;
      playback();
      video.play().catch(console.warn);
    }
  });
}

function mediaStatus(status, error) {
  if (error) console.warn(error);
  if (room?.role !== 'viewer') return;
  if (status === 'failed' || status === 'disconnected') {
    $('live-placeholder').hidden = false;
    $('live-placeholder').textContent = status === 'failed' ? t('err.mediaFailed') : t('err.mediaDisconnected');
  } else if (status === 'connected' && video.videoWidth) {
    $('live-placeholder').hidden = true;
  }
}

function updateClock() {
  if (room?.role !== 'host') return;
  const seconds = Math.floor((Date.now() - room.since) / 1000);
  $('room-stat').textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}

function enterLive(host) {
  $('live').classList.toggle('viewer-mode', !host);
  $('host-actions').hidden = !host;
  $('short-invite').hidden = !room.shortInvite;
  $('short-invite').value = room.shortInvite || '';
  setCopyLabel(copyInviteLabel());
  $('live-source-controls').hidden = !host;
  $('live-mixer').hidden = !host;
  $('leave-broadcast').hidden = host;
  $('overlay-settings').hidden = !host;
  $('monitor-caption').hidden = !host;
  $('monitor-test').hidden = !host;
  $('monitor-test').setAttribute('aria-pressed', 'false');
  $('monitor-caption').textContent = t('monitor.caption');
  $('monitor-label').hidden = !host;
  $('live-placeholder').hidden = false;
  $('live-placeholder').textContent = t('live.connecting');
  playbackMuted = host;
  playback();
  setSidebar(true);
  setTab(true);
  show('live');
  if ($('message-sound').checked) {
    messageAudio ??= new AudioContext({ latencyHint: 'interactive' });
    messageAudio.resume().catch(console.warn);
  }
  updateHealth();
  updateClock();
  renderChat();
  updateOverlay();
}

function leaveRoom(message) {
  const previous = room;
  if (!previous) return;
  room = null;
  previous.client.close();
  previous.media.close();
  previous.monitor?.close();
  messageAudio?.suspend().catch(console.warn);
  cinemaBeforeFullscreen = false;
  setCinema(false);
  chat = [];
  video.pause();
  video.srcObject = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (previous.role === 'host') {
    if (previous.internet) bridge.stopInternet().catch(console.warn);
    bridge.overlay({ enabled: false }).catch(console.warn);
    stopCapture();
  }
  show('home');
  notice(message || '');
}

function onRoomEvent(event) {
  if (!room) return;
  switch (event.type) {
    case 'signal':
      room.media.receive(event);
      break;
    case 'presence':
      renderPresence(event);
      break;
    case 'chat':
      chat.push({ ...event, receivedAt: Date.now() });
      if (chat.length > 60) chat.shift();
      renderChat();
      updateOverlay();
      if (event.sender !== room.id) messageSound();
      break;
    case 'ended':
      leaveRoom(t('err.broadcastEnded'));
      break;
  }
}

async function openRoom(address, request, stream, share = [], internet = false) {
  const connection = await connectRoom(address, request, onRoomEvent, () => leaveRoom(t('err.roomClosed')));
  const { client, room: info } = connection;
  if (!client.connected) throw new Error(t('err.roomClosedRetry'));
  const shortInvite = request.type === 'create' && internet ? info.code : '';
  room = {
    id: info.id, role: info.role, code: info.code, client, share, internet, shortInvite,
    since: Date.now(), media: new RoomMedia({
      config: { iceServers: [] }, stream, subnet: internet ? config.subnet : '',
      format: format(),
      send: packet => client.send(packet),
      onStream: attachStream, onStatus: mediaStatus,
    }),
  };
  chat = info.history;
  enterLive(info.role === 'host');
  renderPresence(info.roster);
  return room;
}

async function startBroadcast() {
  const internet = $('broadcast-network').value === 'internet';
  if (internet && !config.subnet) throw new Error(t('err.noGroupZip'));
  const id = $('prep-source').value;
  if (!capture?.getVideoTracks().some(track => track.readyState === 'live') || selected !== id) {
    await selectCapture(id, false);
  }
  const audio = ensureMixer();
  await audio.context.resume();
  const outbound = new MediaStream([capture.getVideoTracks()[0], audio.track]);
  let liveRoom;
  let relay;
  try {
    if (internet) startText(t('start.preparingInternet'));
    relay = internet ? await bridge.internetRelay() : await bridge.hostRelay();
    liveRoom = await openRoom(relay.connect, { type: 'create', name, key: relay.key }, outbound, relay.share, internet);
  } catch (error) {
    if (internet) await bridge.stopInternet();
    throw error;
  } finally {
    startText(t('start'));
  }
  const network = $('invite-network');
  network.replaceChildren(...relay.share.map((url, index) => new Option(
    index === 0 ? t('network.primary') : new URL(url).hostname, url,
  )));
  network.hidden = relay.share.length <= 2;
  $('prep-video').srcObject = null;
  if (room === liveRoom) attachStream(outbound);
}

// Internet rooms share a six digit code; local rooms share a link.
function copyInviteLabel() {
  return room?.shortInvite ? t('copy.code') : t('copy.link');
}

function returnHome() {
  if (room || transitioning) return;
  if (page === 'preparation') stopCapture();
  show(name ? 'home' : 'welcome');
  notice('');
}

$('welcome-form').addEventListener('submit', event => {
  event.preventDefault();
  attempt(() => { rename($('welcome-name').value); show('home'); });
});
$('profile-button').addEventListener('click', () => {
  const popover = $('profile-edit');
  popover.hidden = !popover.hidden;
  $('profile-button').setAttribute('aria-expanded', String(!popover.hidden));
  if (!popover.hidden) {
    $('profile-input').value = name;
    $('profile-input').focus();
    $('profile-input').select();
  }
});
$('profile-edit').addEventListener('submit', event => {
  event.preventDefault();
  attempt(() => {
    rename($('profile-input').value);
    $('profile-edit').hidden = true;
    $('profile-button').setAttribute('aria-expanded', 'false');
    $('profile-button').focus();
  });
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || $('profile-edit').hidden) return;
  $('profile-edit').hidden = true;
  $('profile-button').setAttribute('aria-expanded', 'false');
  $('profile-button').focus();
});
$('home-link').addEventListener('click', returnHome);
$('prep-back').addEventListener('click', returnHome);
$('notice-close').addEventListener('click', () => notice(''));
$('prepare').addEventListener('click', () => transition($('prepare'), setup));
$('nav-host').addEventListener('click', () => transition($('nav-host'), setup));
$('nav-view').addEventListener('click', () => {
  returnHome();
  if (page === 'home') $('invite').focus();
});
$('refresh-desktop').addEventListener('click', () => attempt(refreshDesktop));
$('refresh-live-desktop').addEventListener('click', () => attempt(refreshDesktop));
$('prep-source').addEventListener('change', updateCaptureHint);
$('prep-quality').addEventListener('change', () => {
  const preset = $('prep-quality').value;
  if (preset === 'custom') return;
  $('resolution').value = preset === 'light' ? '720' : '1080';
  $('fps').value = preset === 'game' ? '60' : '30';
  attempt(applyFormat, t('err.formatApply'));
});
$('preview-source').addEventListener('click', () => transition($('preview-source'), () => selectCapture($('prep-source').value, false), t('err.previewOpen')));
$('start-broadcast').addEventListener('click', () => transition($('start-broadcast'), startBroadcast, t('err.broadcastStart')));
$('live-source').addEventListener('change', () => {
  if (transitioning) {
    $('live-source').value = selected;
    return;
  }
  const id = $('live-source').value;
  transition($('live-source'), async () => {
    try {
      await selectCapture(id, true);
    } finally {
      $('live-source').value = selected;
      updateCaptureHint();
    }
  }, t('err.sourceSwitch'));
});
for (const id of ['resolution', 'fps']) {
  $(id).addEventListener('change', () => attempt(applyFormat, t('err.formatApply')));
}
$('join-form').addEventListener('submit', event => {
  event.preventDefault();
  transition($('join-button'), async () => {
    const input = $('invite').value.trim();
    const internet = /^[0-9]{6}$/.test(input);
    try {
      const invite = internet ? await bridge.resolveInvite(input) : parseInvite(input);
      await openRoom(invite.address, { type: 'join', code: invite.code, name }, undefined, [], internet);
    } finally {
      $('join-button').textContent = t('join');
    }
  });
});
$('copy-invite').addEventListener('click', () => attempt(async () => {
  const relay = $('invite-network').value || room.share[0];
  await bridge.copy(room.shortInvite || formatInvite(relay, room.code));
  setCopyLabel(t('copy.done'));
  setTimeout(() => setCopyLabel(copyInviteLabel()), 1700);
}));
$('end-broadcast').addEventListener('click', () => leaveRoom(t('err.broadcastEnded')));
$('leave-broadcast').addEventListener('click', () => leaveRoom());
$('chat-tab').addEventListener('click', () => setTab(true));
$('viewers-tab').addEventListener('click', () => setTab(false));
$('collapse-side').addEventListener('click', () => setSidebar(false));
$('expand-side').addEventListener('click', () => setSidebar(true));
$('chat-form').addEventListener('submit', event => {
  event.preventDefault();
  const text = $('chat-message').value.trim();
  if (!text || !room) return;
  room.client.send({ type: 'chat', text });
  $('chat-message').value = '';
});
for (const id of ['overlay-enabled', 'overlay-display', 'overlay-position', 'overlay-font', 'overlay-duration']) {
  $(id).addEventListener('change', updateOverlay);
}
$('mute').addEventListener('click', () => {
  playbackMuted = !video.muted && video.volume > 0;
  if (!playbackMuted && Number($('playback-volume').value) === 0) $('playback-volume').value = 65;
  playback();
  if (!playbackMuted && video.srcObject) video.play().catch(console.warn);
});
$('playback-volume').addEventListener('input', () => {
  storage.setItem('seyir.volume', $('playback-volume').value);
  playback();
});
$('monitor-test').addEventListener('click', () => transition($('monitor-test'), toggleMonitor, t('err.monitorTest')));
$('cinema').addEventListener('click', () => attempt(toggleCinema));
$('fullscreen').addEventListener('click', () => attempt(toggleFullscreen));
document.addEventListener('fullscreenchange', () => {
  const fullscreen = Boolean(document.fullscreenElement);
  $('fullscreen').setAttribute('aria-label', fullscreen ? t('fullscreen.exit') : t('fullscreen'));
  $('fullscreen').title = fullscreen ? t('fullscreen.exitTitle') : t('fullscreen.title');
  if (!fullscreen) setCinema(room ? cinemaBeforeFullscreen : false);
});
document.addEventListener('keydown', event => {
  if (!room || event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
  const writing = event.target.closest('input, textarea, select, [contenteditable=true]');
  if (writing) {
    if (event.key === 'Escape' && event.target === $('chat-message')) {
      event.target.blur();
      if (cinema) setSidebar(false);
    }
    return;
  }
  if (event.key === 'Enter' && !event.target.closest('button, summary, a')) {
    event.preventDefault();
    focusChat();
  } else if (event.key.toLowerCase() === 't') {
    event.preventDefault(); attempt(toggleCinema);
  } else if (event.key.toLowerCase() === 'f') {
    event.preventDefault(); attempt(toggleFullscreen);
  }
});
for (const [id, key, event] of [['message-sound', 'seyir.message-sound', 'change'], ['message-volume', 'seyir.message-volume', 'input']]) {
  $(id).addEventListener(event, () => storage.setItem(key, id === 'message-sound' ? String($(id).checked) : $(id).value));
}
$('test-message-sound').addEventListener('click', () => messageSound(true));
video.addEventListener('playing', () => { $('live-placeholder').hidden = true; });

config = await bridge.config();
function updateDisplays(displays) {
  const value = $('overlay-display').value;
  config.displays = displays;
  $('overlay-display').replaceChildren(new Option(t('overlay.followShared'), ''));
  for (const display of displays) $('overlay-display').append(new Option(display.name, display.id));
  if (displays.some(display => display.id === value)) $('overlay-display').value = value;
}
updateDisplays(config.displays || []);
if ([...$('overlay-display').options].some(option => option.value === overlaySettings.displayId)) $('overlay-display').value = overlaySettings.displayId;
bridge.onDisplaysChanged(displays => {
  updateDisplays(displays);
  if (page === 'preparation' || room?.role === 'host') {
    attempt(refreshDesktop);
    updateOverlay();
  }
});
syncQuality();
bridge.onInternetProgress(phase => {
  const message = {
    permission: t('progress.permission'),
    connecting: t('progress.connecting'),
    finding: t('progress.finding'),
  }[phase];
  if (message) { if (page === 'preparation') startText(message); else $('join-button').textContent = message; }
});
bridge.onFriendNetworkClosed(() => {
  if (room?.internet) leaveRoom(t('err.easytierClosed'));
});

// Friend-group import (only needed when a build arrived without the key).
function setGroupHint(hasGroup) {
  $('group-hint').hidden = hasGroup !== false;
}
$('import-group').addEventListener('click', () => attempt(async () => {
  const result = await bridge.importGroup();
  if (result.imported) {
    setGroupHint(true);
    notice(t('group.imported'));
  }
}, t('err.groupImport')));

// In-app updates from GitHub Releases.
const updateBar = $('update-bar');
const updateText = $('update-text');
let updateChecking = false;
function renderUpdate(status) {
  lastUpdateStatus = status;
  const applyButton = $('update-apply');
  const dismissButton = $('update-dismiss');
  applyButton.hidden = false;
  dismissButton.hidden = false;
  applyButton.disabled = false;
  switch (status.state) {
    case 'available': {
      const summary = (status.notes || '').split('\n').map(line => line.trim()).find(line => line.startsWith('- '));
      updateText.textContent = t('update.available', status.version) + (summary ? ` · ${summary.slice(2)}` : '');
      updateText.title = status.notes || '';
      updateBar.hidden = false;
      updateBar.dataset.error = 'false';
      break;
    }
    case 'downloading':
      updateText.textContent = t('update.downloading', status.percent ?? 0);
      applyButton.disabled = true;
      dismissButton.hidden = true;
      updateBar.hidden = false;
      break;
    case 'installing':
      updateText.textContent = t('update.installing');
      applyButton.hidden = true;
      dismissButton.hidden = true;
      break;
    case 'relaunch':
      updateText.textContent = t('update.relaunch');
      applyButton.hidden = true;
      dismissButton.hidden = true;
      break;
    case 'error':
      updateChecking = false;
      if (!updateBar.hidden) {
        updateText.textContent = t('update.failed', status.message || t('update.unknownError'));
        updateBar.dataset.error = 'true';
        applyButton.disabled = false;
        applyButton.hidden = false;
        dismissButton.hidden = false;
      } else {
        notice(t('update.checkFailed', status.message || '').trim(), true);
      }
      break;
    case 'none':
      updateChecking = false;
      notice(t('update.upToDate'));
      break;
    case 'dev':
      updateChecking = false;
      notice(t('update.devOnly'));
      break;
    default:
      break;
  }
}
bridge.onUpdateStatus(renderUpdate);
$('update-apply').addEventListener('click', () => { bridge.startUpdate(); });
$('update-dismiss').addEventListener('click', () => { updateBar.hidden = true; });
$('check-update').addEventListener('click', () => {
  if (updateChecking) return;
  updateChecking = true;
  $('check-update').textContent = t('update.checking');
  bridge.checkUpdate().finally(() => {
    updateChecking = false;
    $('check-update').textContent = t('update.check');
  });
});
bridge.info().then(info => {
  if (!info) return;
  $('app-version').textContent = `Kino ${info.version}`;
  $('check-update').hidden = !info.canUpdate;
  setGroupHint(info.hasGroup);
}).catch(() => {});

// Language switcher
function syncLangButtons() {
  for (const id of ['lang-tr', 'lang-en']) $(id).setAttribute('aria-current', String($(id).dataset.lang === getLang()));
}
for (const id of ['lang-tr', 'lang-en']) $(id).addEventListener('click', () => setLang($(id).dataset.lang));
syncLangButtons();
bridge.setLang?.(getLang());
onLangChange(language => {
  syncLangButtons();
  bridge.setLang?.(language);
  if (name) { $('profile-name').textContent = name; $('profile-avatar').textContent = Array.from(name)[0].toLocaleUpperCase('tr-TR'); }
  syncQuality();
  renderAudio();
  renderChat();
  if (lastRoster) renderPresence(lastRoster);
  updateCaptureHint();
  playback();
  setCinema(cinema);
  setCopyLabel(copyInviteLabel());
  startText(t('start'));
  { const net = $('invite-network'); if (net.options.length) net.options[0].textContent = t('network.primary'); }
  if (lastUpdateStatus) renderUpdate(lastUpdateStatus);
  updateHealth();
});

if (name) rename(name);
show(name ? 'home' : 'welcome');
setInterval(updateClock, 1000);
setInterval(meters, 100);
setInterval(updateHealth, 3000);
