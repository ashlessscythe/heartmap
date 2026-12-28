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
  assert.equal([...pbx.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/g)].filter((m) => ![cfg.appId, `${cfg.appId}.notify`, `${cfg.appId}.widgets`, `${cfg.appId}.share`].includes(m[1])).length, 0);
  assert.equal(new Set([...pbx.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map((m) => m[1])).size, 1, 'the app and its extensions share a version');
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
  const html = read(pub, 'app.html');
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

// Runs build-www.mjs, which bundles with esbuild: the iOS workflow (after npm ci) runs it; the repo-wide check skips it.
const built = fs.existsSync(path.join(here, 'node_modules', 'esbuild'));
test('the app opens into the app page, not the website\'s landing page', { skip: !built && 'needs npm ci in native/' }, async () => {
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, [path.join(here, 'build-www.mjs')], { cwd: here, stdio: 'pipe' });
  const www = path.join(here, 'www');
  const html = read(www, 'index.html');
  assert.match(html, /<script src="\/native.js"><\/script>\n<script type="module" src="\/js\/app.js">/);
  assert.ok(!fs.existsSync(path.join(www, 'app.html')), 'app.html is renamed to index.html');
  assert.ok(!fs.existsSync(path.join(www, 'welcome')), 'landing page files stay on the web');
  assert.ok(!fs.existsSync(path.join(www, 'sw.js')));
});

test('Face ID unlock: the permission text is in Info.plist and the plugin is built and registered', () => {
  const plist = read(here, 'ios', 'App', 'App', 'Info.plist');
  assert.match(plist, /<key>NSFaceIDUsageDescription<\/key>\s*<string>[^<]+<\/string>/);
  const pbx = read(here, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');
  assert.equal(pbx.match(/BiometricPlugin\.swift in Sources/g)?.length, 2, 'in the build phase and its file list');
  assert.match(read(here, 'ios', 'App', 'App', 'KeychainPlugin.swift'), /registerPluginInstance\(BiometricPlugin\(\)\)/);
  assert.match(read(here, 'ios', 'App', 'App', 'BiometricPlugin.swift'), /deviceOwnerAuthenticationWithBiometrics/);
  assert.match(read(here, 'native-entry.js'), /registerPlugin\('Biometric'\)/);
  assert.match(read(pub, 'js', 'lock.js'), /HeartmapNative\?\.biometric/);
  assert.match(read(here, 'ios', 'App', 'App', 'BiometricPlugin.swift'), /\.deviceOwnerAuthentication :/, 'the iPhone passcode can stand in when there is no Heartmap passcode');
});

test('notifications: the extension is embedded and both sides agree on the Keychain group, key name and payload field', () => {
  const ios = path.join(here, 'ios', 'App');
  const pbx = read(ios, 'App.xcodeproj', 'project.pbxproj');
  assert.equal(pbx.match(/NotifyExtension\.appex in Embed Foundation Extensions/g)?.length, 2);
  const ext = read(ios, 'NotifyExtension', 'NotificationService.swift'), kc = read(ios, 'App', 'KeychainPlugin.swift'), entry = read(here, 'native-entry.js');
  for (const s of [ext, kc]) assert.ok(s.includes('"info.tonysapps.heartmap.shared"') && s.includes('"HeartmapSharedKeychain"'));
  for (const f of [['App', 'Info.plist'], ['NotifyExtension', 'Info.plist']]) assert.match(read(ios, ...f), /<key>HeartmapSharedKeychain<\/key>\s*<string>\$\(AppIdentifierPrefix\)info\.tonysapps\.heartmap\.shared<\/string>/);
  for (const f of [['App', 'App.entitlements'], ['NotifyExtension', 'NotifyExtension.entitlements']]) assert.ok(read(ios, ...f).includes('$(AppIdentifierPrefix)info.tonysapps.heartmap.shared'));
  // The app's own group stays first: new Keychain items (private spaces' keys) go to the first group listed.
  assert.match(read(ios, 'App', 'App.entitlements'), /<array>\s*<string>\$\(AppIdentifierPrefix\)info\.tonysapps\.heartmap<\/string>/);
  assert.match(read(ios, 'App', 'App.entitlements'), /aps-environment/);
  assert.match(ext, /userInfo\["e"\]/);
  assert.match(ext, /kSecAttrAccount as String: "push"/);
  assert.match(entry, /setShared\(\{ key: 'push'/);
  assert.match(read(ios, 'App', 'AppDelegate.swift'), /capacitorDidRegisterForRemoteNotifications/);
});

test('widgets: embedded, reading the same Keychain group the app writes, and their links open a moment', () => {
  const ios = path.join(here, 'ios', 'App');
  const pbx = read(ios, 'App.xcodeproj', 'project.pbxproj');
  assert.equal(pbx.match(/Widgets\.appex in Embed Foundation Extensions/g)?.length, 2);
  assert.equal(pbx.match(/WidgetStore\.swift in Sources/g)?.length, 4, 'built into the app and the widgets');
  assert.match(read(ios, 'App', 'KeychainPlugin.swift'), /registerPluginInstance\(WidgetPlugin\(\)\)/);
  assert.match(read(ios, 'App', 'WidgetPlugin.swift'), /jsName = "Widget"/);
  assert.match(read(ios, 'Widgets', 'Info.plist'), /<key>HeartmapSharedKeychain<\/key>\s*<string>\$\(AppIdentifierPrefix\)info\.tonysapps\.heartmap\.shared<\/string>/);
  assert.ok(read(ios, 'Widgets', 'Widgets.entitlements').includes('$(AppIdentifierPrefix)info.tonysapps.heartmap.shared'));
  assert.match(read(ios, 'Widgets', 'WidgetData.swift'), /heartmap:\/\/in\//);
  assert.match(read(here, 'native-entry.js'), /appUrlOpen/);
});

test('Sign in with Apple: allowed for the app, built, registered, asking for no name or email', () => {
  const app = path.join(here, 'ios', 'App', 'App');
  assert.match(read(app, 'App.entitlements'), /<key>com\.apple\.developer\.applesignin<\/key>\s*<array>\s*<string>Default<\/string>/);
  assert.equal(read(here, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj').match(/AppleSignInPlugin\.swift in Sources/g)?.length, 2, 'in the build phase and its file list');
  assert.match(read(app, 'KeychainPlugin.swift'), /registerPluginInstance\(AppleSignInPlugin\(\)\)/);
  const swift = read(app, 'AppleSignInPlugin.swift');
  assert.match(swift, /jsName = "AppleSignIn"/);
  assert.match(swift, /requestedScopes = \[\]/);
  assert.match(read(here, 'native-entry.js'), /registerPlugin\('AppleSignIn'\)/);
  assert.match(read(pub, 'js', 'apple.js'), /HeartmapNative\?\.apple/);
  assert.ok(read(here, '..', 'src', 'apple.js').includes("app: 'info.tonysapps.heartmap'"));
});

test('backups can go to a folder picked in Files, and the plugin for it is built and registered', () => {
  const pbx = read(here, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');
  assert.match(pbx, /BackupFolderPlugin\.swift in Sources \*\/,/);
  assert.match(read(here, 'ios', 'App', 'App', 'KeychainPlugin.swift'), /registerPluginInstance\(BackupFolderPlugin\(\)\)/);
  const swift = read(here, 'ios', 'App', 'App', 'BackupFolderPlugin.swift');
  assert.match(swift, /jsName = "BackupFolder"/);
  for (const m of ['pick', 'info', 'clear', 'write', 'finish', 'abort', 'list', 'remove', 'holdOn', 'letGo']) assert.match(swift, new RegExp(`@objc func ${m}\\(`), m);
  const entry = read(here, 'native-entry.js');
  assert.match(entry, /registerPlugin\('BackupFolder'\)/);
});

test('share sheet: the extension is embedded, writes the Keychain group the app reads, and opens the app at an address it knows', () => {
  const ios = path.join(here, 'ios', 'App');
  const pbx = read(ios, 'App.xcodeproj', 'project.pbxproj');
  assert.equal(pbx.match(/ShareExtension\.appex in Embed Foundation Extensions/g)?.length, 2);
  assert.equal(pbx.match(/ShareStore\.swift in Sources/g)?.length, 4, 'built into the app and the extension');
  assert.match(read(ios, 'App', 'KeychainPlugin.swift'), /registerPluginInstance\(ShareInboxPlugin\(\)\)/);
  assert.match(read(ios, 'App', 'ShareInboxPlugin.swift'), /jsName = "ShareInbox"/);
  const plist = read(ios, 'ShareExtension', 'Info.plist');
  assert.match(plist, /<key>HeartmapSharedKeychain<\/key>\s*<string>\$\(AppIdentifierPrefix\)info\.tonysapps\.heartmap\.shared<\/string>/);
  assert.match(plist, /com\.apple\.share-services/);
  assert.ok(read(ios, 'ShareExtension', 'ShareExtension.entitlements').includes('$(AppIdentifierPrefix)info.tonysapps.heartmap.shared'));
  assert.match(read(ios, 'App', 'Info.plist'), /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>heartmap<\/string>/);
  assert.ok(read(ios, 'ShareExtension', 'ShareViewController.swift').includes('"heartmap://share"'));
  for (const f of [['App', 'App.entitlements'], ['ShareExtension', 'ShareExtension.entitlements']]) assert.ok(read(ios, ...f).includes('<string>group.info.tonysapps.heartmap</string>'), 'videos wait in the App Group');
  const entry = read(here, 'native-entry.js');
  assert.match(entry, /registerPlugin\('ShareInbox'\)/);
  assert.match(entry, /'heartmap:shared'/);
  assert.match(read(pub, 'js', 'inbox.js'), /HeartmapNative\?\.shared/);
});
