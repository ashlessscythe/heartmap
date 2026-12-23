// Kids in a family space. A kid is a person with kid = 1 and one or more parents (the guardians table). Under 13 they
// have no account: a parent hands them the phone, and every request made then carries X-Heartmap-As, so this worker
// answers it as the kid (what they see, what they may do), never as the parent. From 13 a parent can invite them to
// join on their own phone; the same rules then follow their account.

/** What parents can switch on or off, and what a new kid starts with. */
export const KID_CAN = ['wall', 'post', 'log', 'comment', 'map', 'edit', 'delete'];
export const KID_START = 'wall,post,log,comment,map';
export const KID_AGE = 13;
export const OFF = 'Ask a parent first: that is turned off for you.';

/** The switches as saved ('wall,log') to a list, leaving out anything unknown. */
export const canList = (v) => String(v || '').split(',').filter((k) => KID_CAN.includes(k));
/** True for anyone who isn't a kid. Posting needs the wall itself. */
export const may = (p, what) => !p.kid || (canList(p.can).includes(what) && (what !== 'post' || canList(p.can).includes('wall')));
/** Applies { key: true/false } to saved switches. */
export const switched = (saved, change) => KID_CAN.filter((k) => (change && k in change ? change[k] === true : canList(saved).includes(k))).join(',');

/**
 * Whether a kid may use a route at all. Anything not listed here is for grown-ups: inviting, letting devices in,
 * people, votes, import, export, the space itself. The routes check the finer points (whose moment it is).
 * `local`: the kid is on a parent's phone.
 */
export function kidMay(kid, local, method, [what, id, act]) {
  const can = (k) => may(kid, k);
  switch (`${method} ${what}`) {
    case 'GET sync': case 'GET live': case 'GET photos': case 'GET taps': case 'PUT moments': case 'PUT comments': case 'DELETE comments':
    case 'PUT notes': case 'DELETE notes': case 'PUT hides': case 'POST reports': case 'DELETE posts': return true;
    case 'DELETE moments': case 'DELETE photos': return can('delete');
    case 'POST photos': return !id || id === 'order';
    case 'PUT posts': return can('wall');
    case 'POST posts': return act === 'keep' && can('wall') && can('log');
    case 'PUT reactions': return can('comment') && (id !== 'post' || can('wall'));
    case 'POST tap': return can('comment');
    case 'POST asks': return !id;
    case 'POST privacy': return id === 'keys' && !act;
    case 'POST quiet': case 'POST leave': return !local;
    case 'PUT people': return !local && id === kid.id && !act;
    default: return false;
  }
}

/** Whole years old on `now`, from 'MM-DD' and a year; null when either is missing. */
export function ageOf(md, year, now = Date.now()) {
  if (!md || !year) return null;
  const today = new Date(now).toISOString().slice(0, 10);
  return Number(today.slice(0, 4)) - Number(year) - (today.slice(5) < md ? 1 : 0);
}

/** A moment as a kid without "See the map and places" gets it. */
export const placeless = (m) => ({ ...m, place_name: null, lat: null, lng: null });
