const { mt } = require('./main-strings.cjs');
function sameBounds(first, second) {
  return first && second && ['x', 'y', 'width', 'height'].every(key =>
    Number.isFinite(first[key]) && Number.isFinite(second[key]) && Math.abs(first[key] - second[key]) <= 2);
}

function displayName(display, index) {
  return display.label || mt('monitorN', index + 1);
}

function buildDesktopCatalog(sources, displays, native = {}) {
  const displayIds = new Set(displays.map(display => String(display.id)));
  const monitors = new Map((native.monitors || []).flatMap(monitor => {
    const display = displays.find(item => sameBounds(item.physicalBounds, monitor.bounds));
    return display ? [[monitor.device, String(display.id)]] : [];
  }));
  const windows = new Map((native.windows || []).map(window => [String(window.hwnd), window]));
  const screenSources = new Map();
  const catalog = new Map();
  const capturedWindows = new Set();
  for (const source of sources) {
    const type = source.id.startsWith('screen:') ? 'screen' : 'window';
    const hwnd = type === 'window' ? /^window:(\d+):/.exec(source.id)?.[1] : null;
    if (hwnd) capturedWindows.add(hwnd);
    const nativeDisplay = monitors.get(windows.get(hwnd)?.monitor);
    const reportedDisplay = displayIds.has(String(source.display_id)) ? String(source.display_id) : '';
    const displayId = nativeDisplay || reportedDisplay;
    const displayIndex = displays.findIndex(display => String(display.id) === displayId);
    const display = displays[displayIndex];
    const name = type === 'screen' && display
      ? mt('entireScreen', displayName(display, displayIndex))
      : source.name;
    catalog.set(source.id, { source, choice: {
      id: source.id, name, type, displayId, captureType: type, fallback: false,
    } });
    if (type === 'screen' && displayId) screenSources.set(displayId, source);
  }
  for (const window of windows.values()) {
    if (capturedWindows.has(String(window.hwnd))) continue;
    const displayId = monitors.get(window.monitor);
    const source = screenSources.get(displayId);
    if (!source) continue;
    const displayIndex = displays.findIndex(display => String(display.id) === displayId);
    const id = `monitor-for:${window.hwnd}`;
    catalog.set(id, { source, choice: {
      id, name: mt('windowEntireScreen', window.title, displayName(displays[displayIndex], displayIndex)),
      type: 'window', displayId, captureType: 'screen', fallback: true,
    } });
  }
  return catalog;
}

function overlayRectangle(display, position) {
  const { x, y, width, height } = display.bounds;
  const margin = Math.min(20, Math.floor(Math.min(width, height) / 4));
  const overlayWidth = Math.max(1, Math.min(440, width - margin * 2));
  const overlayHeight = Math.max(1, Math.min(220, height - margin * 2));
  return {
    x: position.endsWith('right') ? x + width - overlayWidth - margin : x + margin,
    y: position.startsWith('bottom') ? y + height - overlayHeight - margin : y + margin,
    width: overlayWidth, height: overlayHeight,
  };
}

module.exports = { buildDesktopCatalog, displayName, overlayRectangle };
