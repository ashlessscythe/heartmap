# heartmap

**Heartmap** is a free shared log of time together: where you went, when, and what it was like, shown as a calendar,
a gallery and a map of every place you've been. This is the MVP from the planning doc (formerly "Ourbit"): two
people, each on their own phone, stored the flexible way (a person is not an account) so circles, long distance and
solo profiles can switch on later without a migration.

- Live: https://heartmap.tonysapps.info is the landing page (`public/index.html`, images in `public/welcome/`); the
  app itself is `/app` (`public/app.html`). Older app links (`/#/join/…`, `/#/home`) and anyone with Heartmap already
  in that browser go straight on to `/app` (`public/welcome/go.js`); `/?about` always shows the landing page. The
  iPhone app ships `app.html` as its `index.html` and leaves the landing page out.
- License: MIT (see `LICENSE`). Self-contained so it can move to its own repo.

## What works
- **Circles**: "A circle" at setup (or adding a third person in Settings) holds up to 25 people, a color each, with an
  invite per person. A moment can be "only who was there": others never get it in sync (it goes out as deleted if it
  was made private), nor its photos, comments, pushes or reminders, and it's left out of their export. Taps go to
  everyone or one person. People who haven't joined can be removed.
- **Profiles on one phone**: "Just me" at setup (a journal; shape `solo`), with optional profiles that live on the
  phone (`people.local`): headmates, companions, parts of you. Nobody is invited; the name at the top of Home switches
  who's writing, and writes carry `X-Heartmap-As` so moments, comments, photos and history show that profile.
- **App lock**: a passcode per device (salted PBKDF2 in localStorage, 600k rounds for new ones), asked on open and after a minute away. It keeps
  someone holding the phone out; it doesn't encrypt. "Forgot it?" signs the device out.
- **Letting a device in (trust model)**: invites and sign-in links only create a `join_requests` row; any device already in
  the space can approve it through the API. The 4-digit check number is compared by people, not by the server, so
  approval is only as strong as a member actually checking that both screens show the same number.
- **Limits** (`QUOTA` in `src/worker.js`): 20 new accounts per network per hour (network stored as a hash, rows kept an
  hour), 10 spaces per account, 20,000 moments and 5,000 photos / 2 GB per space, 1,000 new photos and 500 uncached
  place searches per account per hour. Imports past the moment cap are refused whole (the preview says so).
- **Photos are sniffed**: the bytes must be JPEG, PNG or WebP and are stored and served as what they are, with
  `nosniff` and a sandbox CSP; private-space photos are ciphertext, stored and served as `application/octet-stream`.
  Photos given as links in an import are fetched by the worker (`GET /api/spaces/<s>/photos/<id>/link`, `fetchLinkPhoto`:
  https on 443, host names only (no IPs or local names), each redirect re-checked, 4 hops, 10 MB, 8 s, sniffed image
  type, cached a day, 600 uncached per account per hour), so the other site never sees the phone. The web CSP no
  longer allows outside images.
- **Several spaces**: one person can be in up to 10 (a couple, a family, friends), each with its own people, moments and
  photos. Switch at the top of every tab; start one or join with a code any time from there or from Settings › You. The phone keeps
  each space's copy (`space:<id>` in IndexedDB) and a live socket per space; notifications name the space and open it.
  A sign-in link opens only the space of whoever approved it (`devices.scope`), never the person's other spaces.
  Each person can give a space **their own name** (`people.nick`, sealed), when joining or with the pencil in Settings: only
  they see it, in the switcher and their notifications; presenting shows the shared name.
- **One moment in several spaces** (`public/js/share.js`): someone in two spaces can share a moment from one into the
  other, picking its photos and whether the note goes along. Each space keeps its own row, people, note, photos, comments
  and reactions; rows with the same `moments.link` are the same moment (`photos.link` marks copied photos). Copying, and
  carrying later changes of the title, day, place, kind and sticker across, is done by that person's phone, since the
  server can't read private spaces: a change by someone in only one space stays there. Deleting is per space. The first
  space's history says it was shared, not where; only people in both (on a device that opens both) see the link.
  Moments only some people can see can't be shared. Picked while logging a moment, it goes through the outbox (`share`),
  so that works offline too.
- **Setup and pairing**: "Who is this for?" (just us two, my family, a circle, or just me), then an invite link/code (`#/join/<code>`, 14 days).
  No passwords: each device holds a random token (only its SHA-256 is stored). "Use Heartmap on another device" gives a
  one-time 10-minute code. Sign in with Apple (optional, `src/apple.js`) brings every space back on a new phone.
- **Journal entries** (`public/js/journal.js`): the kind `journal` turns Log a moment into a page to write on: words up
  to 20,000 characters, an optional title (else how it starts), a bar above the keyboard for photos, place, sticker and
  people, and a draft kept on the device as you type. New ones start as "Only me" (`moments.mine`): only whoever wrote it
  is ever sent it, it stays out of presenting, replays, widgets and other people's exports, keeps no edit history, and
  is erased when they leave. Sharing it later starts its history there. Apps from before it are told `happening`
  (they don't ask for `?journals=1` in sync). Formatting (`public/js/rich.js`: bold,
  italic, underline, crossed out, headings, lists, quotes) is saved as a little Markdown in `note`, so exports and import
  files keep it; pasted text keeps only that much.
- **Log a moment**: kind (date, happening, journal, trip, milestone, plan), title, place (search via Nominatim, "use where I am", or a name
  without a pin), day and time (trips get an end day), who was there, a sticker, photos (shrunk on the phone to 1600px
  plus a 480px thumbnail) and a note. Future days default to "plan".
- **Home**: countdown to the next time together, the next anniversary (within 60 days), "on this day" (or a past memory
  with a photo), Send a tap with your quick taps, recent moments, and search
  (`#/search`: title, place, note, people, comments, month).
- **Calendar**: month grid with a dot per kind, the chosen day's moments, coming up.
- **Map**: MapLibre with OpenFreeMap tiles, a pin per place (nearby moments share a pin), filters (all, favorites,
  trips, this year), counts, most visited, and "Find pins" for imported places without coordinates.
- **Videos** (`public/js/video.js`): short clips wherever photos go, up to a minute (a longer one asks which minute). The
  phone makes them ready with WebCodecs through vendored Mediabunny (MPL-2.0, loaded when first needed): 720p H.264/AAC
  MP4, no metadata, copied as it is when small enough. A video is a `photos` row whose pictures are a still from it, plus
  `video` (how many pieces) and `duration`; older apps show the still. Pieces of up to 4 MB go up first
  (`PUT …/photos/<id>/video/<i>`), then the photo; `video_parts` holds unfinished ones, erased after two days. In a
  private space each piece is encrypted on its own, bound to its video and place in it. The app fetches the pieces and
  plays them from a blob, since a `<video>` can't send the token. To rebuild the vendored file, bundle the names
  `video.js` uses from the `mediabunny` package with esbuild (`--bundle --minify --format=esm --legal-comments=inline`).
- **Gallery**: every photo by month, and albums (one per moment with photos, trips first, plus Favorites).
- **Send a tap**: live over the space's WebSocket (the heart or the note's words, big, with a vibration) and as a notification:
  Web Push in browsers, Apple's push in the iPhone app (`src/apns.js`; the words are encrypted for that phone, so Apple
  can't read them). Taps that arrive while the app is closed wait in a "While you were away" card on Home.
- **Settings** (`public/js/settings.js`): "This space" (`#/us`, "Our space" with only one) has the people, quick taps, theme,
  long distance, private, mute, import and export, and leaving; "You" (`#/you`) has what is the same everywhere: your page, spaces,
  notifications, devices, Apple, app lock, widgets, backups, signing out. Rows open pages of their own (`#/us/theme`).
- **Quick taps** (`#/taps`, `public/js/taps.js`): the buttons under Send a tap. Each person has their own list per space
  (`people.taps`, sealed, up to 12; NULL is the usual four), only ever sent back to them. "Same taps in my other spaces"
  writes the list to each space. An unchanged usual one goes out as `say`, so every app version knows it; your own go out as
  `icon` and `line`. In a private space the list and the words are encrypted on the phone: the server says "Yael sent you
  a tap" and passes `words` along (`notices.extra`) for the app to open.
- **Reminders**: hourly cron; at 8 am in each person's time zone, a push for anything (not milestones) on that day, and
  "Happy anniversary" for yearly milestones (milestones repeat every year by default; Feb 29 falls on Feb 28).
- **Long distance** (switch in Settings): each person's home city and time zone; Home shows both clocks, the distance or hour
  gap, the next trip as "Next visit", and when you're both awake (8 am to 10 pm) to call.
- **Sync and offline**: every change goes to an IndexedDB outbox first, then to the worker; phones pull "changes since
  rev N" and a SpaceHub Durable Object pokes the other phone within a second. The app shell works offline.
- **Little things and gift ideas** (`#/person/<id>`, tap someone in Settings): little things to remember about each person (coffee order, sizes, allergies, love language; a label plus text) that everyone in the space sees and edits, and a gift ideas jar per person that only its author ever sees. The worker never sends someone else's gift idea, not even as a deletion, pokes only the author's devices for it, leaves it out of other people's exports, and erases it when the author leaves or deletes their data.
- **Comments and history**: anyone in the space comments on any moment (only the author edits or deletes; the other person gets a push).
  Comments, on moments and on the wall (`public/js/comments.js`), take **replies and reactions**. `comments.parent_id` keeps
  what a reply answers however deep; the app draws three levels (`LEVELS`), and deeper replies line up on the third with
  "to Mum". Whoever wrote the comment hears of a reply. A deleted comment with replies stays as "Comment deleted".
  Holding a comment, right-clicking it or its dots opens a menu: react, reply, copy, select text, edit, report, delete.
  A comment's words can only be selected after **Select text**. Every save logs who changed what; a moment shows "Edited by …" and a History section that folds open.
- **13 and up** (`src/kids.js`, `public/js/kids.js`): `POST /api/account` needs `of_age: true`, which the app sends once
  someone ticks "I'm 13 or older". A kid is a person others write about (`people.kid`) with parents (`guardians`) who
  keep the page; they have no account, and a request made as one (`X-Heartmap-As`, apps up to 1.23) gets a 403. From 13,
  by their birthday or a parent saying so (`{kid: false, phone: true}`), a parent can invite them and they become an ordinary member. Moments can be "Parents only"
  (`moments.parents`), parents share gift ideas for a kid, and co-parents can't remove each other.
- **The wall** (`#/wall`, `public/js/wall.js`; only with two or more people): posts with up to 6 photos, comments, one
  reaction each from a set of six, a question of the day (`questions.js`, picked from the day and the space, so every
  phone agrees; others' answers show once yours is in), and On this day. It's a list; each thing opens on its own (`#/post/<id>`,
  `#/question/<day>`, `#/write`), with Next new post under it. A post can be saved as a moment. Made to end:
  no counts, no "seen by", no endless scroll, and each person can mute a space. Hide a person, report a post or comment
  (it goes to whoever runs the space, who keeps or removes it), and a small list of blocked words. In sync, wall photos
  and comments come as `post_photos` and `post_comments`, which older apps ignore. A post can go on **several walls**:
  picked under the post while writing, or later from the post by whoever wrote it. Each space gets its own row (same
  `posts.link`), photos, comments and reactions; edits go to the others if ticked, and deleting asks. Only the writer is
  told where else it is (`post_links` in sync); people who aren't in the
  other space see "Crosspost" on the wall and "posted this from another space" on the post (`crossed`, on copied moments
  too), never which one, and someone in both spaces is notified once.
- **New and seen**: what others added stands out until you open it, on the wall, Home and Calendar, and a new comment
  brings it back; the eye button leaves seen things out (a choice per device). Kept per person in `seen` (`PUT
  /api/spaces/<id>/seen`, `seen` in sync when asked for with `&seen=<last now>`), so it follows you across devices. Only you
  are ever sent it, and it bumps no `rev`. `allNews` in `store.js` works out what's new.
- **The bell** (`#/bell`, `public/js/bell.js`): the last 30 days' notifications (`GET /api/bell`; `PUT` says how far you've
  read). Settings isn't in the tab bar: it opens from your picture at the top of Home, Wall, Gallery and Notifications.
- **Profile pictures** (`public/js/picture.js`): dragged and zoomed into a circle, then stored as a photo with a
  `person_id`, one per person and space. Only you set yours; for someone who doesn't use Heartmap, whoever added them does
  (`people.added_by`; for a kid the parents too; if unknown or gone, whoever keeps their page: `mayPicture`). In sync they
  come as `person_photos`. Yours is the same in all your spaces: the phone copies it to those without it (`bringPicture`
  in `store.js`), except where `people.picture_own` says that space has its own or none. An admin can hide one
  (`people.picture_hidden`): then only its owner is sent it.
- **Themes**: 13 looks, each with its own colours and fonts (Blush, Lavender, Mint, Night, Neon, Mainframe, Arcade, Princess, Rainbow, Field trip, Spellbook, Apothecary, Gala), chosen per device, for every space or just one (each space can wear its own). Fonts are bundled (SIL OFL, licences in `public/fonts`), so they work offline.
- **Shared from other apps** (iPhone, `public/js/inbox.js`): Share, Heartmap in Photos, Safari, TikTok and so on opens
  the app with "Add to Heartmap": a wall post, a new moment, or the one being written, in any of your spaces. Nothing is
  posted until you tap Post or Save. Web links in posts, comments and notes can be tapped (`linked` in `util.js`).
- **Replay a year** (`#/replay/<year>`, from Gallery, Map, and Home in Dec/Jan): the map flies pin to pin through the
  year's moments with their photos, between the year in numbers and an end card that makes a 1080×1350 picture to share.
- **Sign back in**: in Settings, "Get a sign-in link" for a partner who signed out or got a new phone (once, 24 hours).
- **Codes**: device codes 8 letters (typed), invites and sign-in links 12; 20 wrong codes per network per 15 minutes.
- **Import and export**: `public/import-template.md` (LLM prompt, format, example). Import shows a preview (moments found,
  people matched, places to pin, rows with errors), skips duplicates (same day, place and people), and one tap undoes a
  whole import. Export writes the same format. Photos come along when picked with the JSON or packed in a .zip
  (`public/js/unzip.js`), matched by file name.

## Bindings
- `DB`: D1 `heartmap` (tables in `src/schema.js`; the worker creates them on first use and runs `MIGRATIONS`, which
  add later columns and ignore "duplicate column").
- `PHOTOS`: R2 `heartmap-photos`, keys `s/<space>/<photo>.jpg` and `-t.jpg`, and `-v0`, `-v1`… for a video's pieces.
- `HUB`: Durable Object `SpaceHub` (one per space, WebSockets only, stores nothing).
- Var `PUBLIC_ORIGIN`. Cron `0 * * * *` (reminders, and sealing data written before the key existed). The VAPID key pair is
  made on first use and kept in D1 `config`.
- Secret `HEARTMAP_DATA_KEY` (optional; 32 random bytes, base64): photos in R2 and free text in D1 are stored encrypted
  with it (`src/seal.js`). Keep a copy somewhere safe: without it that data can't be read. A different key is refused.
- Private spaces (end-to-end): `public/js/e2e.js` (Web Crypto only). Everyone who joined votes (`privacy_votes`); a
  phone makes the AES key and posts only a `key_check`; rows are sent as `e2e1:` blobs packed into the first field
  (moments `title`, comments `body`, notes `body`), photos as `HME2` bytes. The key moves to a new device wrapped for
  its P-256 key (join approval or `key_requests`), checked by a number both screens work out from the public key.
  Each phone re-saves what it can see with `reseal` (no history line). Apps without `x-heartmap-e2e: 1` get a 🔒 placeholder.

## Develop
```
npx wrangler dev                      # http://127.0.0.1:8787
node --test test/*.test.mjs # the real worker against node:sqlite and a fake R2
node test/playtest.mjs                # two-phone Playwright playtest against wrangler dev
node test/scroll-playtest.mjs         # scrolling: flicks, tab places, back to top
node test/circle-playtest.mjs         # five-person circle: a browser per person, private moments, taps, invites, sign-in links
node test/spaces-playtest.mjs         # two spaces: switching, offline changes, hearts and news across, joining a second one, leaving
node test/apple-playtest.mjs [out]    # Sign in with Apple, app and website, against a stand-in for Apple (no wrangler dev needed)
node test/picture-playtest.mjs        # profile pictures: cropping, who can set whose, two spaces, turning private
node test/taps-playtest.mjs           # quick taps: two phones, your own words, two spaces, then private
node test/widget-playtest.mjs         # Home Screen widgets: what the app hands them, locks, two spaces, taps, signing out
node test/inbox-playtest.mjs          # the iPhone share sheet: links, photos, a video and words into a post or moment, spaces, presenting, locked
node test/share-playtest.mjs          # one moment in several spaces: sharing, edits on both sides, a private space, taking it out; a wall post on two walls
node test/kids-playtest.mjs           # kids: their page, parents only, joining at 13, a phone left in 1.23's kid mode
node test/video-playtest.mjs          # short videos: trimming, watching, the wall, changing over to private (needs ffmpeg)
node test/wall-playtest.mjs           # the wall: posts, photos, reactions, question, report, hide, offline, private
node test/private-playtest.mjs        # private space: vote, setup, recovery key, key handed over, change-over, nothing plain left
```
The iPhone app (Capacitor, same `public/`) is in `native/`; see `native/README.md`.

## Not in the MVP yet
Capacitor iPhone shell, Sign in with Apple and APNs; touch together; a donation link.
