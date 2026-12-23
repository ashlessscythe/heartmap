// Made-up spaces for main.swift to draw, written by the same code the app uses (public/js/widget.js).
// Run: node sample.mjs <folder>
import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2];
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const pub = path.join(import.meta.dirname, '..', '..', '..', 'public');
const { plan } = await import(path.join(pub, 'js', 'widget.js'));
const { today, ymd } = await import(path.join(pub, 'js', 'util.js'));

const themes = fs.readFileSync(path.join(pub, 'style.css'), 'utf8') + fs.readFileSync(path.join(pub, 'themes.css'), 'utf8');
const vars = (block) => Object.fromEntries([...(block || '').matchAll(/(--[\w-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1], m[2]]));
const base = vars(themes.match(/:root \{[^}]*\}/)[0]);
const theme = (name) => {
  const v = { ...base, ...vars(themes.match(new RegExp(`\\[data-theme="${name}"\\] \\{[^}]*\\}`))?.[0]) };
  return { pink: v['--pink'], pinkInk: v['--rose-ink'], lav: v['--lav'], lavInk: v['--lav-ink'], ink: v['--ink'], heart: v['--rose'] };
};
const now = new Date(), at = (days, years = 0) => ymd(new Date(now.getFullYear() - years, now.getMonth(), now.getDate() + days));
const data = (moments, photo) => ({ meId: 'a', people: { a: { id: 'a' }, b: { id: 'b' } },
  moments: Object.fromEntries(moments.map((m, i) => [`m${i}`, { id: `m${i}`, kind: 'date', ...m }])), photos: photo ? { p: { id: 'p', moment_id: 'm1' } } : {} });
const story = [{ kind: 'plan', title: 'Weekend at the lake', starts_at: at(12) }, { title: 'First snow, hot chocolate', starts_at: at(0, 2) }];
const cases = {
  blush: ['blush', data(story, true)],
  plain: ['blush', data(story, false)],
  locked: ['blush', data(story, true), { words: false }],
  long: ['lavender', data([{ kind: 'plan', title: 'Grandma and Grandpa’s fiftieth wedding anniversary dinner', starts_at: `${at(1)}T19:30` }, { title: 'The day we got completely lost on the way to the lighthouse', starts_at: at(0, 1) }], true), {}, 'The Rivera-Okonkwo family'],
  night: ['night', data(story, true)],
  mainframe: ['mainframe', data(story, false)],
  fieldtrip: ['fieldtrip', data([{ kind: 'milestone', yearly: true, title: 'our first date', starts_at: at(0, 3) }], false)],
  nothing: ['mint', data([], false)],
};
fs.mkdirSync(out, { recursive: true });
for (const [name, [look, d, opts, space]] of Object.entries(cases)) {
  const s = { id: 's', name: space || 'Us two', label: 'Us', days: plan(d, { from: today(), ...opts }) };
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify({ v: 1, words: true, current: 's', theme: theme(look), spaces: space ? [s, { ...s, id: 't' }] : [s] }));
}
