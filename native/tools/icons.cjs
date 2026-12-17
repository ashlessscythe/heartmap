// Renders the App Store icon (1024, square, no transparency: iOS rounds the corners) and the launch splash from the
// web app's own icon, ../public/icon.svg, so the app and the website look the same.
// Run from native/: node tools/icons.cjs   (needs Playwright + Chromium)
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const native = path.resolve(__dirname, '..');
const svg = fs.readFileSync(path.join(native, '..', 'public', 'icon.svg'), 'utf8');
const square = svg.replace(/ rx="\d+"/, '');
const BG = '#FFF7F4';
const assets = path.join(native, 'ios/App/App/Assets.xcassets');

(async () => {
  const browser = await chromium.launch();
  const shot = async (html, size, file) => {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<html><body style="margin:0;background:${BG}">${html}</body></html>`);
    await page.screenshot({ path: file, type: 'png' });
    await page.close();
  };
  await shot(square.replace('<svg ', '<svg width="1024" height="1024" style="display:block" '), 1024, path.join(assets, 'AppIcon.appiconset/AppIcon-512@2x.png'));
  // Splash: the rounded icon, centred on the app's cream background.
  const tile = `<div style="position:absolute;left:1166px;top:1166px;width:400px;height:400px">${svg.replace('<svg ', '<svg width="400" height="400" ')}</div>`;
  for (const f of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) await shot(tile, 2732, path.join(assets, 'Splash.imageset', f));
  await browser.close();
  console.log('icons written');
})();
