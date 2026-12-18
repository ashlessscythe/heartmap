// Checks that keep the iPhone app and the web app in step (no Capacitor, Xcode or network needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const here = path.join(import.meta.dirname, '..');
const pub = path.join(here, '..', 'public');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');

test('the app id and name match the iOS project', () => {
  const cfg = JSON.parse(read(here, 'capacitor.config.json'));
  assert.equal(cfg.appId, 'info.tonysapps.heartmap');
  assert.equal(cfg.appName, 'Heartmap');
  assert.equal(cfg.webDir, 'www');
  const pbx = read(here, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');
  assert.equal([...pbx.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/g)].filter((m) => m[1] !== cfg.appId).length, 0);
  assert.match(read(here, 'ios', 'App', 'App', 'Info.plist'), /<key>CFBundleDisplayName<\/key>\s*<string>Heartmap<\/string>/);
});

test('the web app reads the native API address for every request, socket, photo and link', () => {
  const store = read(pub, 'js', 'store.js');
  assert.match(store, /const API = globalThis\.HeartmapNative\?\.api \|\| '';/);
  assert.match(store, /fetch\(API \+ path,/);
  assert.match(store, /new WebSocket\(`\$\{wsBase\(\)\}\/api\/spaces/);
  const app = read(pub, 'js', 'app.js');
  assert.match(app, /HeartmapNative\?\.web \|\| location\.origin/);
  assert.match(app, /if \('serviceWorker' in navigator && !globalThis\.HeartmapNative\)/);
});

test('the worker lets the app origin call it', () => {
  const w = read(here, '..', 'src', 'worker.js');
  for (const o of ['capacitor://localhost', 'https://localhost']) assert.ok(w.includes(`'${o}'`), o);
});

test('every file the page loads is in public/', () => {
  const html = read(pub, 'index.html');
  for (const [, f] of html.matchAll(/(?:href|src)="\/([^"]+)"/g)) if (f !== 'manifest.json') assert.ok(fs.existsSync(path.join(pub, f)), f);
});

test('the keyboard pads the page and the open sheet so the focused field stays above it', () => {
  const entry = read(here, 'native-entry.js');
  assert.match(entry, /keyboardWillShow/);
  assert.match(entry, /setProperty\('--kb'/);
  assert.match(read(pub, 'style.css'), /\.sheet \.inner \{[^}]*var\(--kb, 0px\)/);
});

test('automatic backups land in a folder the Files app shows', () => {
  const plist = read(here, 'ios', 'App', 'App', 'Info.plist');
  assert.match(plist, /<key>UIFileSharingEnabled<\/key>\s*<true\/>/);
  assert.match(plist, /<key>LSSupportsOpeningDocumentsInPlace<\/key>\s*<true\/>/);
  const entry = read(here, 'native-entry.js');
  assert.match(entry, /directory: 'DOCUMENTS'/);
  assert.match(entry, /\n  backup,\n/);
});

test('the Keychain plugin is built into the app and is what the web app uses for private-space keys', () => {
  const pbx = read(here, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');
  assert.equal(pbx.match(/KeychainPlugin\.swift in Sources/g)?.length, 2, 'in the build phase and its file list');
  assert.match(read(here, 'ios', 'App', 'App', 'Base.lproj', 'Main.storyboard'), /customClass="MainViewController" customModule="App"/);
  const swift = read(here, 'ios', 'App', 'App', 'KeychainPlugin.swift');
  assert.match(swift, /jsName = "Keychain"/);
  assert.match(swift, /registerPluginInstance\(KeychainPlugin\(\)\)/);
  assert.match(swift, /kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly/);
  assert.match(read(here, 'native-entry.js'), /registerPlugin\('Keychain'\)/);
  assert.match(read(pub, 'js', 'store.js'), /HeartmapNative\?\.keychain/);
});
