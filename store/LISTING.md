# Heartmap App Store listing

Draft for App Store Connect (app record: bundle `info.tonysapps.heartmap`). Character counts are App Store limits.
Screenshots: `node store/shots.mjs` against `wrangler dev`, or the **Heartmap store screenshots** workflow (needs the
internet for the map). Output: `store/out/iphone-63` (1206×2622, the "iPhone with Dynamic Island (medium display)" tab).

App Store Connect tabs (Dec 2026): iPhone set → **iPhone with Dynamic Island (medium display)**. The app is
iPhone-only (no iPad set). **iPhone Duo** (outer 1398×2034, inner 2007×2853) is optional for now; reported to become
required from April 2027.

## App information

| Field | Value |
| --- | --- |
| Name (30) | **Heartmap: Our Story** (19) |
| Subtitle (30) | **Map your time together** (22) |
| Primary category | Lifestyle |
| Secondary category | Travel |
| Content rights | No third-party content (map tiles are OpenStreetMap data, credited in the app) |
| Privacy policy URL | https://heartmap.tonysapps.info/privacy/ |
| Support URL | https://heartmap.tonysapps.info/support/ |
| Marketing URL | https://heartmap.tonysapps.info |
| Price | Free, no in-app purchases |
| Copyright | 2026 Tony's Apps |

## Promotional text (170)

A shared diary for couples, families and friends: every date, trip and milestone on a calendar, a map and your own
wall. Private spaces are end-to-end encrypted.

(161. Can be changed any time without a new build.)

## Keywords (100)

```
couple,relationship,anniversary,date night,memories,journal,diary,family,long distance,widget,love
```

(98. Words already in the name and subtitle, like heart, map, story, time, together, are indexed anyway, so they're
left out. No spaces after commas.)

## Description (4000)

Heartmap is a shared log of your time together: where you went, when, and what it was like. Every date, trip and
milestone lands on a calendar, in a gallery, and as a pin on a map of every place you've been. For a couple, a
family, a circle of friends, or just you.

YOUR STORY, TOGETHER
• Log a moment in seconds: a date, a trip, a happening, a milestone or a plan, with the place, who was there, a
  sticker, photos, short videos and a note.
• Each of you uses your own phone. Changes show up on everyone's phone within a second.
• Comment on each other's moments, reply to a reply, and react with an emoji. See who changed what.
• Share photos, videos, links and words into Heartmap straight from other apps.

A WALL FOR YOUR PEOPLE
• Post news, photos and videos to the people in your space, and answer the question of the day.
• New posts and new comments stand out in bold; what you've seen fades back.
• Put one post on more than one wall, like your family's and your friends'.
• A bell keeps your notifications in one place, and notifications on your iPhone tell you when something's new.

EVERY PLACE YOU'VE BEEN
• A map with a pin for every moment, with filters for favorites, trips and this year.
• Replay a year: fly pin to pin through everything you did, then save a picture of your year to share.

COUNT DOWN TO THE NEXT ONE
• Home shows the next time you're together, birthdays, anniversaries and "on this day" memories.
• Home Screen widgets count down to the next plan and bring back a memory.
• Photos show right on the calendar days they belong to.
• Mark plans done or postponed. Gentle 8 am reminders for plans and anniversaries.
• Send a tap: a heart, a "miss you" or your own quick words, straight to their phone.

WRITE IT DOWN
• Journal entries with headings, bold, lists and quotes. They start as just for you; share one when you're ready.

REMEMBER THE LITTLE THINGS
• Each person has a page for the little things: their coffee order, favorite flowers, sizes, allergies.
• Keep gift ideas there too. Only you can see your own gift ideas.

CLOSE, EVEN WHEN APART
• Long distance mode shows both clocks, how far apart you are, the next visit and a good time to call.

FOR RELATIONSHIPS OF ANY SHAPE
• Just the two of you, your family, a circle of friends or partners (up to 25 people in a space), or just you.
• Be in as many spaces as you like and switch between them; a moment can go into more than one.
• Families get labels like Mom, Grandpa or Cousin, birthdays, and people who help run the space.
• Put your kids in the story: their birthdays, photos and firsts, written by you, seen by the parents you choose.
• In a circle, a moment can be for everyone or only for who was there.

PRIVATE BY DESIGN
• No ads, no tracking, no analytics, no passwords and no email address. Sign in with Apple is there if you want it.
• Only people you invite, and let in, can see your space. Hide or report anything on the wall.
• Photos and words are stored encrypted. Want more? Make a space private: everything personal is end-to-end
  encrypted on your phones, so not even Heartmap can see it.
• Hide moments and photos when you're showing your phone to someone else.
• Lock the app with Face ID or a passcode.
• Automatic backups to Files on your iPhone (locked for private spaces), and export everything at any time.
  Heartmap is open source.

MAKE IT YOURS
• 13 themes, from soft Blush and Lavender to Neon, Spellbook and Gala, and a different one for each space.
• Bring old memories in: turn notes, texts or a spreadsheet into moments with the import template.

Heartmap is for ages 13 and up, and it's free.

## What's New

None: no version has been released yet (1.4 was pulled from review), so App Store Connect doesn't ask for it.

## App Review information

- Sign-in required: **No**. Notes for the reviewer:
  > No account or password is needed. Open the app, choose "Just us two" (or "My family"), enter any names, tick
  > "I'm 13 or older" and tap "Start our story". Heartmap is for ages 13 and up.
  >
  > To see it with data, choose "Just me", then tap your picture (Settings), Our space, Import and export, Import, with any file
  > from https://heartmap.tonysapps.info/import-template.md.
  >
  > Everything shared (moments, the wall, comments, reactions) is only seen by people the creator invited and let in;
  > there are no public profiles and no way to find strangers. Invites need a second device: open the invite link
  > there and tap "Let in" on the first device when the numbers match. On the wall, anyone can hide a person or report
  > a post or comment; reports go to whoever runs the space, and "Ask to remove" in a person's page removes someone.
  >
  > Sign in with Apple is optional and only for getting back in on a new phone; it asks for no name or email.
  > Settings, You, "Delete my data" deletes the account and revokes the Apple token. Notifications, Face ID, the
  > camera, the microphone (for videos) and location are only asked for when you use them. Private spaces (Settings, Our
  > space, Private space) work with one person, too. Widgets and the share sheet work once a space has moments.
- Contact: Tony's name, phone and email (fill in App Store Connect; not stored here).

## Age rating answers

Every content question (violence, sexual content or nudity, profanity, horror, alcohol/tobacco/drugs, gambling,
contests, medical, mature or suggestive themes): **None**.

| Question | Answer | Why |
| --- | --- | --- |
| Unrestricted web access | No | Links open outside the app |
| User-generated content | Yes | Moments, photos, short videos and comments, shared only inside a private, invite-only space |
| Messaging and chat | Yes | Comments and taps between people in the same space |
| Advertising | No | |
| Dating and relationships | No | No matching with strangers and no AI companion; spaces are invite-only for people who already know each other |
| Parental controls | No | Heartmap is for ages 13 and up; kids don't use it (1.23 on TestFlight had them, 1.24 took them out) |
| Age assurance | No | People tick "I'm 13 or older" when they start; nothing checks it |

App Store Connect calculates **4+** from these answers, but the privacy policy sets a minimum age of 13, so set it higher by hand: App Information, Age Rating, **Override to Higher Age Rating**, **13+** ([Apple's steps](https://developer.apple.com/help/app-store-connect/manage-app-information/set-an-app-age-rating)). Don't pick "Made for Kids": nobody under 13 uses Heartmap.

## App privacy ("nutrition label")

Tracking: **No**. Data used to track you: **none**.

Data linked to you, all for **App Functionality** only:

| Apple data type | Collected | What it is in Heartmap |
| --- | --- | --- |
| Contact Info → Name | Yes | Display names for you and your people |
| Location → Precise Location | Yes | Pins on moments you log (and home cities for long distance), only when you add them |
| User Content → Photos or Videos | Yes | Photos and short videos added to moments and the wall |
| User Content → Other User Content | Yes | Moment titles, notes, journal entries, wall posts, comments, reactions, reports, edit history, little things, gift ideas, family labels and birthdays |
| Usage Data → Product Interaction | Yes | Which posts and moments you've opened, kept so new ones stand out on all your devices (only ever sent back to you) |
| Identifiers → User ID | Yes | Random account ID per person; Apple's ID for them (hashed) if they link Sign in with Apple |

In a private space (end-to-end encrypted) photos and words can't be read by Heartmap, which Apple counts as not
collected; the label above still lists them because Standard, the default, can be read by the server.

The iPhone's notification token is kept to deliver notifications; Apple doesn't count it as Device ID. Sign in with
Apple shares no name or email.

Not collected: email, phone, address, contacts, health, financial, browsing or search history, purchases, device ID,
advertising data, other usage data, diagnostics (no analytics or crash reporting; Cloudflare's short-lived server logs are
operational, described in the privacy policy), sensitive info.

## Encryption (export compliance)

`ITSAppUsesNonExemptEncryption` is `false` in `native/ios/App/App/Info.plist`, so App Store Connect doesn't ask about
encryption on each build. That's correct for Heartmap: it uses HTTPS, and Private spaces use AES-GCM and ECDH through
Web Crypto, which is the encryption built into iOS (WebKit), not encryption bundled with the app. Storage encryption
happens on the server, which isn't part of the app. If App Store Connect ever asks (App Information → App Encryption
Documentation, or "Missing Compliance" on a build): uses encryption **Yes**, type **None of the algorithms mentioned
above** (only Apple's operating system encryption). No documents to upload; no French declaration needed.

## Before submitting

1. Done: **Delete my data** in Settings, under You (Guideline 5.1.1(v)).
2. Done: iPhone-only (`TARGETED_DEVICE_FAMILY = 1`); it still runs on iPad in compatibility mode.
3. Done: `native/ios/App/App/PrivacyInfo.xcprivacy`, matching the privacy label above (1.50 added Product
   Interaction and the file-timestamp reason C617.1 for clearing old shared videos).

## Changes for the 1.50 submission (Dec 28)

In App Store Connect, besides the text above and the 10 new screenshots:
1. Pick build **1.50** for the version.
2. Age rating: **Override to Higher Age Rating → 13+** if it still says 4+ (the answers above are unchanged).
3. App Privacy: add **Usage Data → Product Interaction** (App Functionality, linked, no tracking). Everything else is
   unchanged; Other User Content already covers the wall, journal, reactions, labels and birthdays.
4. Encryption: unchanged (`ITSAppUsesNonExemptEncryption` false).
