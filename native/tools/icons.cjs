// Renders the App Store icon (1024, square, no transparency: iOS rounds the corners), the launch splash and the
// website's PNG icons from the web app's own icon, ../public/icon.svg, so the app and the website look the same.
// Run from native/: node tools/icons.cjs   (needs Playwright + Chromium)
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const native = path.resolve(__dirname, '..');
const svg = fs.readFileSync(path.join(native, '..', 'public', 'icon.svg'), 'utf8');
// The square version loses the corners and the soft edge that sets the rounded tile off from a cream page.
const square = svg.replace(/<rect id="edge"[^>]*>/, '').replace(/ rx="\d+"/, '');
const BG = '#FFF7F4';
const assets = path.join(native, 'ios/App/App/Assets.xcassets');

(async () => {
  const browser = await chromium.launch();
  const shot = async (html, size, file, clear = false) => {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<html><body style="margin:0;background:${clear ? 'transparent' : BG}">${html}</body></html>`);
    await page.screenshot({ path: file, type: 'png', omitBackground: clear });
    await page.close();
  };
  const sized = (s, n) => s.replace('<svg ', `<svg width="${n}" height="${n}" style="display:block" `);
  await shot(sized(square, 1024), 1024, path.join(assets, 'AppIcon.appiconset/AppIcon-512@2x.png'));
  // Splash: the rounded icon, centred on the app's cream background.
  const tile = `<div style="position:absolute;left:1166px;top:1166px;width:400px;height:400px">${svg.replace('<svg ', '<svg width="400" height="400" ')}</div>`;
  for (const f of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) await shot(tile, 2732, path.join(assets, 'Splash.imageset', f));
  // Website: rounded with clear corners, except where the phone cuts the shape itself.
  const web = path.join(native, '..', 'public');
  for (const n of [192, 512]) await shot(sized(svg, n), n, path.join(web, `icon-${n}.png`), true);
  await shot(sized(square, 180), 180, path.join(web, 'icon-180.png'));
  await shot(sized(square, 512), 512, path.join(web, 'icon-maskable-512.png'));
  await browser.close();
  console.log('icons written');
})();
