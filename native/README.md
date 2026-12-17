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
- Not in this first build: notifications (web push doesn't run in the app; APNs comes next), Sign in with Apple, and
  opening invite links straight in the app (universal links). Invites still work: "I have an invite code".

## Build
```
cd native
npm ci
npm run sync           # build www/ and copy it into ios/
npx cap open ios       # Xcode (Mac only)
node tools/icons.cjs   # app icon and splash from ../public/icon.svg (Playwright)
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
4. For notifications later: the team's existing APNs key (.p8, the one Deadrop uses) works for every app on the team.
