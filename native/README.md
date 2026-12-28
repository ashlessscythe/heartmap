# Heartmap iPhone app (and, later, Android)

A Capacitor shell around `../public`, the same files heartmap.tonysapps.info serves. There is one source for the
website, the public mirror and the store apps: change `public/` and every one of them picks it up.

- Bundle ID / Android application ID: `info.tonysapps.heartmap`. Home-screen name "Heartmap".
- `build-www.mjs` copies `public/` into `www/` without the service worker and web manifest, and loads `www/native.js`
  (`native-entry.js`, bundled) first.
- `native-entry.js` is the only code that talks to Capacitor. It sets `globalThis.HeartmapNative`:
  `api` (the worker's address; the app's own origin is `capacitor://localhost`) and `web` (for invite and sign-in
  links). It also maps `navigator.vibrate` to the Taptic Engine, hides the bar above the keyboard and syncs when the
  app comes back to the front.
- The worker allows `capacitor://localhost` (iPhone) and `https://localhost` (Android) by CORS. Sign-in is a bearer
  token, never a cookie.
- Notifications come from Apple (web push doesn't run in the app): the worker's `src/apns.js` sends them with the words
  encrypted for that phone, and `ios/App/NotifyExtension` (`info.tonysapps.heartmap.notify`) decrypts them there.
- Home Screen widgets (`ios/App/Widgets`, `info.tonysapps.heartmap.widgets`, iOS 17+): Countdown, On this day, and one
  with both. They never go online. `public/js/widget.js` works out what each of the next 45 days should say, per space,
  and `WidgetPlugin.swift` leaves that and a week of small photos in the shared Keychain group (`WidgetStore.swift`; no
  App Group to set up). Never included: anything hidden when presenting, moments only some people can see, and with an
  app lock on, titles and photos (unless switched on in Us). A tap opens `heartmap://in/<space>/moment/<id>`. `tools/widget-preview` draws them all to one picture on a Mac; CI does it on every build
  (artifact `heartmap-widgets`).
- The share sheet (`ios/App/ShareExtension`, `info.tonysapps.heartmap.share`) takes up to 10 photos, 5 videos, a web link or text. It
  goes online for nothing: photos are made into 1600 px JPEGs without their location, everything but
  videos is left in the shared Keychain group (`App/ShareStore.swift`), videos (up to 500 MB, as they are) in the App
  Group `group.info.tonysapps.heartmap`, and `heartmap://share` opens the app, which reads it through
  `ShareInboxPlugin.swift` and asks where it goes (`public/js/inbox.js`). Forgotten after a day if nobody picks it up.
  The App Group has to be registered by hand (CI can't): developer.apple.com, Identifiers, "+", App Groups; then App
  Groups ticked, with that group, on `info.tonysapps.heartmap` and `info.tonysapps.heartmap.share`. Signed runs drop
  provisioning profiles made before that (`workers/deadrop/native/tools/drop-stale-profiles.mjs`).
- Sign in with Apple (`AppleSignInPlugin.swift`, `../public/js/apple.js`, `../src/apple.js`) is an optional way back in on a
  new phone. The buttons show where `APPLE_SIGNIN` in `../wrangler.jsonc` says so (step 5 below).
- Not in the app yet: opening invite links straight in the app (universal links). Invites still work: "I have an invite code".

## Build
```
cd native
npm ci
npm run sync           # build www/ and copy it into ios/
npx cap open ios       # Xcode (Mac only)
node tools/icons.cjs   # app icon, splash and website PNGs from ../public/icon.svg (Playwright)
node --test test/*.test.mjs
```

## CI
- `.github/workflows/heartmap-ios.yml`: pull requests and pushes build an unsigned simulator app (no secrets).
  Actions, "Heartmap iPhone app", Run workflow, tick "upload" to send a build to TestFlight. Set the repository
  variable `HEARTMAP_TESTFLIGHT` to `on` to upload on every push to main that touches `public/` or `native/`.
  The build number is the run number. Signing uses the same App Store Connect key (Admin role) and `APPLE_TEAM_ID`
  secrets as Deadrop and Polyglot Path (`workers/deadrop/docs/NATIVE.md`); none of them live in this folder, which is
  mirrored publicly.
- `.github/workflows/heartmap-android.yml`: paused placeholder (see the top of that file).

## Apple setup (once)
1. developer.apple.com, Certificates, Identifiers & Profiles, Identifiers, "+", App IDs, App: description "Heartmap",
   explicit bundle ID `info.tonysapps.heartmap`. Tick **Push Notifications** and **Sign in with Apple** (used by later
   builds; ticking them now saves a trip).
2. appstoreconnect.apple.com, Apps, "+", New App: iOS, name "Heartmap" (if taken, "Heartmap: Our Story"), language
   English (U.S.), bundle ID `info.tonysapps.heartmap`, SKU `heartmap`, full access.
3. Run the workflow with "upload" ticked (or set `HEARTMAP_TESTFLIGHT` to `on`). The build shows in TestFlight after
   Apple processes it (about 15 minutes); add yourself as an internal tester.
4. Notifications: developer.apple.com, Keys, "+", tick Apple Push Notifications service (Sandbox & Production, team
   scoped) and download the .p8, or reuse the team's existing APNs key (the one Deadrop uses). Then add three secrets to
   the `heartmap` Worker (Cloudflare dashboard, Settings, Variables and Secrets, type Secret): `APNS_KEY` (everything in
   the .p8 file), `APNS_KEY_ID` and `APNS_TEAM_ID`. They take effect at once; no new app build is needed.
5. Sign in with Apple, at developer.apple.com, Certificates, Identifiers & Profiles:
   - Identifiers, `info.tonysapps.heartmap`: **Sign in with Apple** ticked, as a primary App ID. Under Edit, the
     server-to-server notification endpoint is `https://heartmap.tonysapps.info/api/apple/events` (optional: Apple says
     when someone stops using it).
   - Keys, the key from step 4, Edit: tick **Sign in with Apple**, Configure, primary App ID `info.tonysapps.heartmap`, Save.
     The secrets stay the same. (With a separate key instead, add it to the Worker as `APPLE_KEY` and `APPLE_KEY_ID`.)
   - For the website: Identifiers, "+", Services IDs, identifier `info.tonysapps.heartmap.web`; tick Sign in with Apple,
     Configure, primary App ID as above, domain `heartmap.tonysapps.info`, return URL `https://heartmap.tonysapps.info/app`.

   Then set `APPLE_SIGNIN` in `../wrangler.jsonc` to `app web` (or `app`) and deploy
   (`https://heartmap.tonysapps.info/api/apple` says where it's on).
