// Builds www/ for Capacitor from ../public, the same files the web app serves: the iPhone app and the website share
// one source. The service worker, web manifest and Cloudflare files are left out (the files ship inside the app), and
// www/native.js (native-entry.js, bundled) loads before the app so it can point the API at the live worker.
// Run: node build-www.mjs   (then `npx cap sync ios`)
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const here = import.meta.dirname;
const src = path.join(here, '..', 'public');
const out = path.join(here, 'www');
// The website's landing page (public/index.html and public/welcome/) stays on the web: the app opens straight into
// the app page, public/app.html, which becomes www/index.html.
export const SKIP = new Set(['sw.js', 'manifest.json', '_headers', '_redirects', '.DS_Store']);
const WEB_ONLY = new Set(['index.html', 'welcome']);

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(src, out, { recursive: true, filter: (f) => !SKIP.has(path.basename(f)) && !(path.dirname(f) === src && WEB_ONLY.has(path.basename(f))) });
const index = path.join(out, 'index.html');
fs.renameSync(path.join(out, 'app.html'), index);
let html = fs.readFileSync(index, 'utf8');
const first = html.indexOf('<script');
if (first < 0) throw new Error('public/app.html: no <script> to load the native bridge before');
html = html.slice(0, first) + '<script src="/native.js"></script>\n' + html.slice(first);
html = html.replace(/<link rel="manifest"[^>]*>\n?/, '');
fs.writeFileSync(index, html);

await build({
  entryPoints: [path.join(here, 'native-entry.js')],
  outfile: path.join(out, 'native.js'),
  bundle: true, format: 'iife', target: ['safari15'], minify: true, legalComments: 'none',
});
console.log('www/ built from ../public');
