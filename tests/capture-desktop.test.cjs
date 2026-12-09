const assert = require('node:assert/strict');
const { test } = require('node:test');

const displays = [
  { id: 17, label: 'Ana ekran', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, physicalBounds: { x: 0, y: 0, width: 1920, height: 1080 } },
  { id: 29, label: 'Dikey ekran', bounds: { x: 1920, y: -560, width: 720, height: 1280 }, physicalBounds: { x: 1920, y: -840, width: 1080, height: 1920 } },
];
const native = {
  monitors: [
    { device: 'DISPLAY-A', bounds: displays[0].physicalBounds },
    { device: 'DISPLAY-B', bounds: displays[1].physicalBounds },
  ],
  windows: [{ hwnd: '98422', title: 'Team Fortress 2', monitor: 'DISPLAY-B', minimized: true }],
};
const screen = { id: 'screen:81:0', name: 'Screen 2', display_id: '29' };

test('a missing game window offers its real monitor source without inventing a Chromium window source', () => {
  const { buildDesktopCatalog } = require('../capture-desktop.cjs');
  const catalog = buildDesktopCatalog([screen], displays, native);
  const fallback = catalog.get('monitor-for:98422');
  assert.equal(fallback.source, screen);
  assert.deepEqual(fallback.choice, {
    id: 'monitor-for:98422',
    name: 'Team Fortress 2 — Dikey ekran · ekranın tamamı',
    type: 'window', displayId: '29', captureType: 'screen', fallback: true,
  });
});

test('ordinary window sources retain their identity and resolve their monitor in physical coordinates', () => {
  const { buildDesktopCatalog } = require('../capture-desktop.cjs');
  const window = { id: 'window:98422:0', name: 'Team Fortress 2', display_id: '' };
  const catalog = buildDesktopCatalog([screen, window], displays, native);
  assert.equal(catalog.get(window.id).source, window);
  assert.equal(catalog.get(window.id).choice.displayId, '29');
  assert.equal(catalog.get(window.id).choice.captureType, 'window');
  assert.equal(catalog.get(window.id).choice.fallback, false);
  assert.equal(catalog.has('monitor-for:98422'), false);
});

test('a missing monitor mapping never silently chooses the first screen', () => {
  const { buildDesktopCatalog } = require('../capture-desktop.cjs');
  const wrongScreen = { id: 'screen:9:0', name: 'Screen 1', display_id: '17' };
  const catalog = buildDesktopCatalog([wrongScreen], displays, native);
  assert.equal(catalog.has('monitor-for:98422'), false);
  assert.equal(catalog.get(wrongScreen.id).source, wrongScreen);
});

test('window matching does not confuse a reused title with a different HWND', () => {
  const { buildDesktopCatalog } = require('../capture-desktop.cjs');
  const other = { id: 'window:98423:0', name: 'Team Fortress 2', display_id: '' };
  const catalog = buildDesktopCatalog([screen, other], displays, native);
  assert.equal(catalog.get(other.id).choice.displayId, '');
  assert.equal(catalog.get('monitor-for:98422').source, screen);
});

test('overlay corners use the complete display including its taskbar region and negative origin', () => {
  const { overlayRectangle } = require('../capture-desktop.cjs');
  const display = { bounds: { x: 1920, y: -840, width: 1080, height: 1920 }, workArea: { x: 1920, y: -840, width: 1080, height: 1872 } };
  assert.deepEqual(overlayRectangle(display, 'bottom-right'), { x: 2540, y: 840, width: 440, height: 220 });
  assert.deepEqual(overlayRectangle(display, 'top-left'), { x: 1940, y: -820, width: 440, height: 220 });
});
