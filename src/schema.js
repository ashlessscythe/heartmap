// D1 schema. The worker runs these once per isolate (CREATE ... IF NOT EXISTS), so a new database needs no setup.
// Every synced row carries `rev` (the space's change counter when it was written) and `deleted`, so phones ask for
// "everything since rev N" and get edits and deletions alike.

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
-- One row per signed-in device. Only a SHA-256 of the device's bearer token is stored.
CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  label TEXT, push_endpoint TEXT, created_at INTEGER NOT NULL, last_used INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS devices_account ON devices(account_id);
-- Short-lived codes: "link another device" (kind link) and partner invites (kind invite).
CREATE TABLE IF NOT EXISTS codes (code TEXT PRIMARY KEY, kind TEXT NOT NULL, account_id TEXT, space_id TEXT, person_id TEXT,
  expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS spaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, shape TEXT NOT NULL DEFAULT 'two',
  rev INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
-- A person is not an account: account_id is empty for a partner who hasn't joined yet (or, later, a headmate or companion).
CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, space_id TEXT NOT NULL, display_name TEXT NOT NULL, color TEXT NOT NULL,
  account_id TEXT, timezone TEXT, rev INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS people_space ON people(space_id, rev);
CREATE INDEX IF NOT EXISTS people_account ON people(account_id);
-- kind: date, trip, milestone or plan. starts_at is local wall time: YYYY-MM-DD or YYYY-MM-DDTHH:MM.
CREATE TABLE IF NOT EXISTS moments (id TEXT PRIMARY KEY, space_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
  place_name TEXT, lat REAL, lng REAL, starts_at TEXT NOT NULL, ends_at TEXT, sticker TEXT, note TEXT,
  favorite INTEGER NOT NULL DEFAULT 0, written_by TEXT, import_batch TEXT,
  rev INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS moments_space ON moments(space_id, rev);
CREATE INDEX IF NOT EXISTS moments_start ON moments(starts_at);
-- Who was there.
CREATE TABLE IF NOT EXISTS moment_people (moment_id TEXT NOT NULL, person_id TEXT NOT NULL, PRIMARY KEY (moment_id, person_id));
-- Photos live in R2 at s/<space>/<id>.jpg (up to 1600px) and s/<space>/<id>-t.jpg (480px), or at an outside URL from an import.
CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, space_id TEXT NOT NULL, moment_id TEXT NOT NULL, r2_key TEXT, url TEXT,
  width INTEGER, height INTEGER, taken_at TEXT, rev INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS photos_space ON photos(space_id, rev);
-- Who changed what. changes is JSON: {"field": [old, new]} for edits, {} for "created"; action: created, edited, photo_added, photo_removed, photos_reordered, shared (into another space; which one isn't said).
CREATE TABLE IF NOT EXISTS moment_edits (id TEXT PRIMARY KEY, space_id TEXT NOT NULL, moment_id TEXT NOT NULL, person_id TEXT NOT NULL,
  action TEXT NOT NULL, changes TEXT, at INTEGER NOT NULL, rev INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS edits_space ON moment_edits(space_id, rev);
-- Comments on a moment by anyone in the space; only the author can change or delete one.
CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, space_id TEXT NOT NULL, moment_id TEXT NOT NULL, person_id TEXT NOT NULL,
  body TEXT NOT NULL, created_at INTEGER NOT NULL, edited INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS comments_space ON comments(space_id, rev);
CREATE TABLE IF NOT EXISTS import_batches (id TEXT PRIMARY KEY, space_id TEXT NOT NULL, account_id TEXT, created_at INTEGER NOT NULL,
  count INTEGER NOT NULL, undone INTEGER NOT NULL DEFAULT 0);
-- What a push notification says. Pushes carry no content; the service worker fetches these.
CREATE TABLE IF NOT EXISTS notices (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, space_id TEXT, kind TEXT NOT NULL,
  title TEXT NOT NULL, body TEXT, created_at INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS notices_account ON notices(account_id, seen);
-- Wrong codes, by network, to slow down guessing. Rows older than a day are cleared on the next miss.
CREATE TABLE IF NOT EXISTS code_misses (ip TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS code_misses_ip ON code_misses(ip, at);
-- Rate limits: one row per counted action, by bucket ('acct:<hashed network>', 'photo:<account>', 'geo:<account>').
-- Only the last day is kept, and a network is stored only as a hash.
CREATE TABLE IF NOT EXISTS hits (bucket TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS hits_bucket ON hits(bucket, at);
CREATE INDEX IF NOT EXISTS hits_at ON hits(at);
-- Votes to remove someone who joined a circle. A vote counts for 7 days.
CREATE TABLE IF NOT EXISTS removal_votes (space_id TEXT NOT NULL, target TEXT NOT NULL, voter TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (space_id, target, voter));
-- A device asking to sign in (with a sign-in link) or to join (with an invite). Nothing is shared until someone
-- already in the space approves it. secret_hash is what the waiting device polls with; check is a 4-digit number
-- both screens show, so the approver can tell it's the right device.
CREATE TABLE IF NOT EXISTS join_requests (id TEXT PRIMARY KEY, space_id TEXT NOT NULL, person_id TEXT NOT NULL, kind TEXT NOT NULL,
  account_id TEXT NOT NULL, secret_hash TEXT NOT NULL, label TEXT, check_code TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  decided_by TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS join_requests_space ON join_requests(space_id, status);
-- Notes about a person. kind 'thing': a little thing to remember (label "Coffee order", body "oat flat white"), seen and
-- edited by everyone in the space. kind 'gift': a gift idea, seen only by its author, never by who it's about.
-- done marks a gift idea as given.
CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, space_id TEXT NOT NULL, about TEXT NOT NULL, author TEXT NOT NULL, kind TEXT NOT NULL,
  label TEXT, body TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  rev INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS notes_space ON notes(space_id, rev);
-- Private spaces (end-to-end): a vote to turn it on or off needs everyone who joined, within 7 days.
CREATE TABLE IF NOT EXISTS privacy_votes (space_id TEXT NOT NULL, voter TEXT NOT NULL, want TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (space_id, voter));
-- A device in a private space asking for the space key. pub is its public key; a device that has the key wraps it
-- for pub (wrapped), after the two people compare the 6-digit number both screens work out from pub.
CREATE TABLE IF NOT EXISTS key_requests (id TEXT PRIMARY KEY, space_id TEXT NOT NULL, device_id TEXT NOT NULL, person_id TEXT NOT NULL,
  label TEXT, pub TEXT NOT NULL, wrapped TEXT, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS key_requests_space ON key_requests(space_id, status);
-- The wall: short posts everyone in the space sees (kind 'post'), and answers to the question of the day (kind
-- 'answer', with day and the question's id in q; one per person per day). moment_id: the moment it was saved as.
CREATE TABLE IF NOT EXISTS posts (id TEXT PRIMARY KEY, space_id TEXT NOT NULL, person_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'post',
  body TEXT, day TEXT, q TEXT, moment_id TEXT, created_at INTEGER NOT NULL, edited INTEGER NOT NULL DEFAULT 0, e2e INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS posts_space ON posts(space_id, rev);
CREATE INDEX IF NOT EXISTS posts_recent ON posts(space_id, created_at);
-- One reaction per person on a post, a moment or a comment (kind).
CREATE TABLE IF NOT EXISTS reactions (target TEXT NOT NULL, person_id TEXT NOT NULL, space_id TEXT NOT NULL, kind TEXT NOT NULL, emoji TEXT NOT NULL,
  rev INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (target, person_id));
CREATE INDEX IF NOT EXISTS reactions_space ON reactions(space_id, rev);
-- What someone chose not to see: a person's posts and comments (kind 'person') or one thing they reported ('post', 'comment').
CREATE TABLE IF NOT EXISTS hides (space_id TEXT NOT NULL, person_id TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (person_id, kind, target));
CREATE INDEX IF NOT EXISTS hides_space ON hides(space_id);
-- Reported posts and comments, for whoever runs the space to remove or keep.
CREATE TABLE IF NOT EXISTS reports (space_id TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, person_id TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (target, person_id));
CREATE INDEX IF NOT EXISTS reports_space ON reports(space_id);
-- What each person has looked at, so it stops standing out on all their devices. Only ever sent to that person. target: a
-- post, a moment, or 'q:<day>' for a day's question. at: the newest thing on it they've seen; 0 keeps it as new.
-- What isn't listed counts as seen up to people.seen_from.
CREATE TABLE IF NOT EXISTS seen (person_id TEXT NOT NULL, target TEXT NOT NULL, space_id TEXT NOT NULL, at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY (person_id, target));
CREATE INDEX IF NOT EXISTS seen_space ON seen(space_id);
CREATE INDEX IF NOT EXISTS seen_recent ON seen(person_id, updated_at);
-- Who looks after a kid (a person with kid = 1). Rows stay when a kid or a parent goes: two people who share a kid
-- keep seeing the moments either of them marked "Parents only".
CREATE TABLE IF NOT EXISTS guardians (kid_id TEXT NOT NULL, person_id TEXT NOT NULL, space_id TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (kid_id, person_id));
CREATE INDEX IF NOT EXISTS guardians_person ON guardians(person_id);
-- Sign in with Apple (see apple.js), one per account. sub_hash: Apple's ID for the person, hashed. refresh (sealed) is
-- only kept to take the link back at Apple. scope: which spaces it opens, as on devices. Without an account_id it is
-- waiting: for someone new to finish setting up (ticket_hash, until expires_at), or to be taken back at Apple.
CREATE TABLE IF NOT EXISTS apple_links (sub_hash TEXT PRIMARY KEY, account_id TEXT UNIQUE, client TEXT NOT NULL, refresh TEXT NOT NULL,
  scope TEXT, ticket_hash TEXT, created_at INTEGER NOT NULL, expires_at INTEGER);
-- Worker settings it makes itself (the VAPID key pair).
CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL);
`;

// Columns added after the first deploy. ALTER TABLE has no IF NOT EXISTS, so each one is tried and a
// "duplicate column" error means it is already there.
export const MIGRATIONS = [
  // Long-distance mode: show both clocks, the distance between homes, a visit countdown and a good time to call.
  'ALTER TABLE spaces ADD COLUMN long_distance INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE people ADD COLUMN home_name TEXT',
  'ALTER TABLE people ADD COLUMN home_lat REAL',
  'ALTER TABLE people ADD COLUMN home_lng REAL',
  // A milestone that comes round every year (an anniversary): counts down on Home and gets a reminder on the day.
  'ALTER TABLE moments ADD COLUMN yearly INTEGER NOT NULL DEFAULT 0',
  // Circles: a private moment is seen only by who was there (and whoever wrote it).
  'ALTER TABLE moments ADD COLUMN private INTEGER NOT NULL DEFAULT 0',
  // Profiles on one phone (a solo journal's moods, headmates, companions): people who never join with their own
  // account; anyone in the space can write as them.
  'ALTER TABLE people ADD COLUMN local INTEGER NOT NULL DEFAULT 0',
  // Leaving and removing: a person who left (or was removed) stays, so their moments and comments keep a name,
  // but has no account any more. remove_rule says how a circle removes someone: creator, majority or all.
  'ALTER TABLE people ADD COLUMN gone INTEGER NOT NULL DEFAULT 0',
  "ALTER TABLE spaces ADD COLUMN remove_rule TEXT NOT NULL DEFAULT 'majority'",
  'ALTER TABLE spaces ADD COLUMN created_by TEXT',
  // Presentation mode: moments and photos anyone in the space marked to keep out of view when showing others.
  'ALTER TABLE moments ADD COLUMN discreet INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE photos ADD COLUMN discreet INTEGER NOT NULL DEFAULT 0',
  // A plan that was put off: off Coming up and Home, no morning-of reminder, until someone picks a new day.
  'ALTER TABLE moments ADD COLUMN postponed INTEGER NOT NULL DEFAULT 0',
  // Little things and gift ideas brought in by an import, so undoing it takes them out again.
  'ALTER TABLE notes ADD COLUMN import_batch TEXT',
  // Encryption at rest: 1 once a stored photo's files in R2 are sealed (see seal.js).
  'ALTER TABLE photos ADD COLUMN sealed INTEGER NOT NULL DEFAULT 0',
  // Private spaces: e2e = 1 on a space whose text and photos are encrypted on members' devices (the server never has
  // the key); key_check lets a device tell it holds the right key; e2e_ready is 'on' or 'off' once everyone agreed.
  // On rows, e2e = 1 when that row was written end-to-end encrypted.
  'ALTER TABLE spaces ADD COLUMN e2e INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE spaces ADD COLUMN key_check TEXT',
  'ALTER TABLE spaces ADD COLUMN e2e_ready TEXT',
  'ALTER TABLE moments ADD COLUMN e2e INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE comments ADD COLUMN e2e INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE notes ADD COLUMN e2e INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE photos ADD COLUMN e2e INTEGER NOT NULL DEFAULT 0',
  // A device asking to join a private space sends its public key, and the approver's phone wraps the key for it.
  'ALTER TABLE join_requests ADD COLUMN pub TEXT',
  'ALTER TABLE join_requests ADD COLUMN wrapped TEXT',
  // Photo order within a moment, set when someone drags them around; NULL keeps the order they were added in.
  'ALTER TABLE photos ADD COLUMN pos INTEGER',
  // Stored size of a photo (full + thumbnail, bytes), for the per-space storage cap. NULL for photos stored before.
  'ALTER TABLE photos ADD COLUMN bytes INTEGER',
  // The iPhone app's push target is 'apns:<token>' in push_endpoint; push_key (sealed) encrypts the words for that phone.
  'ALTER TABLE devices ADD COLUMN push_key TEXT',
  // Which of the account's spaces a device may open, as a JSON list; NULL is all of them (see readScope in worker.js).
  // On a device code: what the device that made it can open. On a join request: what the approver let the device into.
  'ALTER TABLE devices ADD COLUMN scope TEXT',
  'ALTER TABLE codes ADD COLUMN scope TEXT',
  'ALTER TABLE join_requests ADD COLUMN scope TEXT',
  // 1 when whoever started the space said it's for their family. shape still follows how many people are in it.
  'ALTER TABLE spaces ADD COLUMN family INTEGER NOT NULL DEFAULT 0',
  // What someone is in a family ("Grandma", "Uncle"; relation, sealed) and their birthday: MM-DD as it is, since the
  // reminders look for it, and the year (optional, sealed). admin = 1: helps whoever started the space run it.
  'ALTER TABLE people ADD COLUMN relation TEXT',
  'ALTER TABLE people ADD COLUMN birthday TEXT',
  'ALTER TABLE people ADD COLUMN birth_year INTEGER',
  'ALTER TABLE people ADD COLUMN admin INTEGER NOT NULL DEFAULT 0',
  // The wall's photos and comments use the same tables: post_id is set and moment_id is '' (a photo has both once its
  // post is saved as a moment, and goes when neither is left).
  'ALTER TABLE photos ADD COLUMN post_id TEXT',
  'ALTER TABLE comments ADD COLUMN post_id TEXT',
  'CREATE INDEX IF NOT EXISTS photos_post ON photos(post_id)',
  'CREATE INDEX IF NOT EXISTS comments_post ON comments(post_id)',
  // 1 when this person wants no notifications from this space.
  'ALTER TABLE people ADD COLUMN quiet INTEGER NOT NULL DEFAULT 0',
  // Kids: kid = 1 is someone whose page their parents (guardians) keep; they have no account (see kids.js). can held
  // what they were allowed to do while kids could use the app (up to 1.23), and is no longer read.
  'ALTER TABLE people ADD COLUMN kid INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE people ADD COLUMN can TEXT',
  // "Parents only": seen by whoever wrote it and the people they share a kid with, whoever was there.
  'ALTER TABLE moments ADD COLUMN parents INTEGER NOT NULL DEFAULT 0',
  // A gift idea for a kid, by one of their parents: the other parents see it too.
  'ALTER TABLE notes ADD COLUMN shared INTEGER NOT NULL DEFAULT 0',
  // Was 1 while a device was handed to a kid (apps up to 1.23); no longer read.
  'ALTER TABLE devices ADD COLUMN handed INTEGER NOT NULL DEFAULT 0',
  // Heartmap became 13 and up: a kid who had joined is a member like anyone else, the rest never use the app, and
  // what kids asked their parents for is gone. What was written stays.
  'UPDATE people SET kid = 0 WHERE kid = 1 AND account_id IS NOT NULL',
  'UPDATE people SET can = NULL WHERE can IS NOT NULL',
  'UPDATE devices SET handed = 0 WHERE handed = 1',
  'DROP TABLE IF EXISTS kid_asks',
  // What this person calls the space (sealed, see nickAad in worker.js): only they ever see it. On a join request:
  // what they typed when joining, kept until someone lets them in.
  'ALTER TABLE people ADD COLUMN nick TEXT',
  'ALTER TABLE join_requests ADD COLUMN nick TEXT',
  // One moment in several spaces: each space keeps its own row, and rows with the same link are the same moment.
  // On a photo, link is the photo it was copied from (its own id when NULL), so sharing again skips the ones already there.
  'ALTER TABLE moments ADD COLUMN link TEXT',
  'ALTER TABLE photos ADD COLUMN link TEXT',
  'CREATE INDEX IF NOT EXISTS moments_link ON moments(link) WHERE link IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS moments_linked ON moments(space_id, link) WHERE link IS NOT NULL',
  // 1 on a device that linked Apple or signed in with it: what it is let into later, Apple opens too (see widen).
  'ALTER TABLE devices ADD COLUMN apple INTEGER NOT NULL DEFAULT 0',
  // Profile pictures: a photo with person_id set (moment_id is '' and post_id NULL), one per person. added_by is who
  // added someone to the space: they pick the picture of someone who doesn't use Heartmap (NULL for people from before).
  'ALTER TABLE photos ADD COLUMN person_id TEXT',
  'CREATE INDEX IF NOT EXISTS photos_person ON photos(person_id) WHERE person_id IS NOT NULL',
  'ALTER TABLE people ADD COLUMN added_by TEXT',
  // Your picture is the same in all your spaces: copies share a link, and your phone brings it to spaces that don't
  // have it. picture_own = 1 leaves a space out: it has a picture of its own, or none. picture_hidden = 1: an admin
  // hid it from everyone else in the space.
  'ALTER TABLE people ADD COLUMN picture_own INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE people ADD COLUMN picture_hidden INTEGER NOT NULL DEFAULT 0',
  // "Only me": seen by nobody but whoever wrote it (journal entries start that way).
  'ALTER TABLE moments ADD COLUMN mine INTEGER NOT NULL DEFAULT 0',
  // One post on several walls: like moments, each space keeps its own row, and rows with the same link are the same post.
  'ALTER TABLE posts ADD COLUMN link TEXT',
  'CREATE INDEX IF NOT EXISTS posts_link ON posts(link) WHERE link IS NOT NULL',
  // When this person's app first kept track of what they've seen: everything from before counts as seen.
  'ALTER TABLE people ADD COLUMN seen_from INTEGER',
  // The newest notification this account has seen in the app's list of them.
  'ALTER TABLE accounts ADD COLUMN bell_at INTEGER',
  // The comment this one replies to, however deep; how many levels are drawn is up to the app (see comments.js).
  'ALTER TABLE comments ADD COLUMN parent_id TEXT',
  'CREATE INDEX IF NOT EXISTS comments_parent ON comments(parent_id) WHERE parent_id IS NOT NULL',
  // This person's own quick taps in the space (sealed; NULL: the ones the app comes with), and what a tap's notice
  // carries besides its title: a picture, or in a private space the encrypted words.
  'ALTER TABLE people ADD COLUMN taps TEXT',
  'ALTER TABLE notices ADD COLUMN extra TEXT',
  // Short videos: a photo whose pictures are a still from it. The clip is stored in pieces next to them
  // (s/<space>/<id>-v0, -v1…): video is how many (NULL: just a photo), duration its length in ms. video_parts holds the
  // pieces of a clip still being uploaded, until its photo row is written; ones never finished are cleaned up.
  'ALTER TABLE photos ADD COLUMN video INTEGER',
  'ALTER TABLE photos ADD COLUMN duration INTEGER',
  `CREATE TABLE IF NOT EXISTS video_parts (photo_id TEXT NOT NULL, i INTEGER NOT NULL, space_id TEXT NOT NULL, bytes INTEGER NOT NULL,
    e2e INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY (photo_id, i))`,
  'CREATE INDEX IF NOT EXISTS video_parts_space ON video_parts(space_id)',
  // 1 on the copy of a moment or post that came from another space: people there are told so, never which one.
  // Copies from before the column: every row of a link but the first.
  'ALTER TABLE moments ADD COLUMN crossed INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE posts ADD COLUMN crossed INTEGER NOT NULL DEFAULT 0',
  'UPDATE moments SET crossed = 1 WHERE crossed = 0 AND link IS NOT NULL AND rowid > (SELECT MIN(o.rowid) FROM moments o WHERE o.link = moments.link)',
  'UPDATE posts SET crossed = 1 WHERE crossed = 0 AND link IS NOT NULL AND rowid > (SELECT MIN(o.rowid) FROM posts o WHERE o.link = posts.link)',
];
