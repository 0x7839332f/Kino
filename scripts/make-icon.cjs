// Renders assets/seyir-mark.svg into assets/seyir.png (512 px) and a
// multi-size assets/seyir.ico. Run: npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const assets = join(__dirname, '..', 'assets');
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];

function dib(size, rgba) {
  // 32-bit BGRA bottom-up DIB plus an all-zero AND mask (alpha is used instead).
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(size * size * 4, 20);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      const to = ((size - 1 - y) * size + x) * 4;
      pixels[to] = rgba[from + 2];
      pixels[to + 1] = rgba[from + 1];
      pixels[to + 2] = rgba[from];
      pixels[to + 3] = rgba[from + 3];
    }
  }
  const mask = Buffer.alloc(Math.ceil(size / 32) * 4 * size);
  return Buffer.concat([header, pixels, mask]);
}

function ico(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, index) => {
    const entry = 6 + index * 16;
    header.writeUInt8(size >= 256 ? 0 : size, entry);
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map(image => image.data)]);
}

app.whenReady().then(async () => {
  const svg = readFileSync(join(assets, 'seyir-mark.svg'), 'utf8');
  const window = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await window.loadURL('data:text/html,<meta charset=utf-8><body></body>');
  const result = await window.webContents.executeJavaScript(`(async () => {
    const image = new Image();
    image.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg).toString('base64'))};
    await image.decode();
    const render = size => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, size, size);
      return canvas;
    };
    const icons = ${JSON.stringify(sizes)}.map(size => {
      const data = render(size).getContext('2d').getImageData(0, 0, size, size).data;
      let binary = '';
      for (let i = 0; i < data.length; i++) binary += String.fromCharCode(data[i]);
      return { size, rgba: btoa(binary) };
    });
    return { icons, png: render(512).toDataURL('image/png') };
  })()`);
  const images = result.icons.map(({ size, rgba }) => {
    const pixels = Buffer.from(rgba, 'base64');
    if (size === 256) {
      // Windows expects PNG for the 256 px entry.
      return null;
    }
    return { size, data: dib(size, pixels) };
  }).filter(Boolean);
  const large = await window.webContents.executeJavaScript(`(async () => {
    const image = new Image();
    image.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg).toString('base64'))};
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    canvas.getContext('2d').drawImage(image, 0, 0, 256, 256);
    return canvas.toDataURL('image/png');
  })()`);
  images.push({ size: 256, data: Buffer.from(large.split(',')[1], 'base64') });
  writeFileSync(join(assets, 'seyir.ico'), ico(images));
  writeFileSync(join(assets, 'seyir.png'), Buffer.from(result.png.split(',')[1], 'base64'));
  console.log('seyir.ico sizes:', images.map(image => image.size).join(', '));
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
