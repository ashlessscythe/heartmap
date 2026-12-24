// Formatting in journal entries. An entry is saved as text with a few marks from Markdown, so it stays readable in an
// export and can be written by hand in an import file (import-template.md lists them):
//   **bold**  *italic*  <u>underlined</u>  ~~crossed out~~  ## Heading  - list  1. numbered list  > quote
// Every line is one line on the page. A mark somebody typed as itself is kept with a \ in front.
// The worker uses this file too (src/importer.js), so nothing here may touch the page while loading.

const FLAGS = ['b', 'i', 'u', 's'];
const START = /^(#{1,3} |[-*] |\d{1,9}\. |>(?: |$))/;
const ESCAPABLE = '\\*~<#>.-';

/** One line's marks to runs: [{ t: 'text', b, i, u, s }]. A mark without its other half is just text. */
function inline(src) {
  const runs = [], on = {};
  let text = '';
  const push = () => { if (text) runs.push({ t: text, ...on }); text = ''; };
  const toggle = (k) => { push(); if (on[k]) delete on[k]; else on[k] = true; };
  // The marks on this line, so an opening one can look for its other half.
  const marks = [];
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '\\' && src[i + 1] && ESCAPABLE.includes(src[i + 1])) { i++; continue; }
    const m = /^(\*+|~+|<\/?u>)/.exec(src.slice(i, i + 40));
    if (!m) continue;
    let end = i + m[0].length;
    if (src[i] !== '<') while (src[end] === src[i]) end++;
    marks.push({ at: i, end, s: src.slice(i, end), opens: end < src.length && !/\s/.test(src[end]), closes: i > 0 && !/\s/.test(src[i - 1]) });
    i = end - 1;
  }
  const has = { b: (s) => s === '**' || s === '***', i: (s) => s === '*' || s === '***', s: (s) => s === '~~' };
  const last = { u: marks.findLastIndex((x) => x.s === '</u>') };
  for (const k of ['b', 'i', 's']) last[k] = marks.findLastIndex((x) => has[k](x.s) && x.closes);
  let pos = 0;
  const plainTo = (to) => { for (; pos < to; pos++) { if (src[pos] === '\\' && src[pos + 1] && ESCAPABLE.includes(src[pos + 1])) pos++; text += src[pos] ?? ''; } };
  marks.forEach((m, n) => {
    plainTo(m.at);
    pos = m.end;
    if (m.s === '<u>' || m.s === '</u>') {
      const open = m.s === '<u>';
      if (open ? !on.u && last.u > n : on.u) toggle('u'); else text += m.s;
      return;
    }
    let left = m.s;
    for (const k of ['b', 'i', 's']) {
      if (!has[k](m.s)) continue;
      const mark = k === 'i' ? '*' : k === 'b' ? '**' : '~~';
      if (on[k] ? m.closes : m.opens && last[k] > n) { toggle(k); left = left.slice(mark.length); }
    }
    text += left;
  });
  plainTo(src.length);
  push();
  return runs;
}

/** Saved text to lines: [{ type: 'p' | 'h' | 'ul' | 'ol' | 'q', n (the number, for ol), runs }]. */
export function parse(md) {
  return String(md || '').replace(/\r\n?/g, '\n').split('\n').map((line) => {
    const mark = START.exec(line)?.[1];
    if (!mark) return { type: 'p', runs: inline(line) };
    const type = mark[0] === '#' ? 'h' : mark[0] === '>' ? 'q' : /\d/.test(mark[0]) ? 'ol' : 'ul';
    return { type, ...(type === 'ol' ? { n: parseInt(mark, 10) } : {}), runs: inline(line.slice(mark.length)) };
  });
}

/** Runs to one line with marks. Spaces at the edge of a mark go outside it, or it wouldn't be read back as one. */
function mark(runs) {
  const chars = runs.flatMap((r) => [...r.t].map((c) => ({ c, f: FLAGS.filter((k) => r[k]) })));
  for (let i = 0; i < chars.length; i++) {
    if (!/\s/.test(chars[i].c)) continue;
    let j = i;
    while (j < chars.length && /\s/.test(chars[j].c)) j++;
    const a = chars[i - 1]?.f || [], b = chars[j]?.f || [];
    for (; i < j; i++) chars[i].f = a.filter((k) => b.includes(k));
  }
  const all = chars.map((x) => x.c).join('');
  let out = '', on = [], at = 0;
  const change = (to) => {
    const flip = (k) => on.includes(k) !== to.includes(k);
    if (flip('u') && on.includes('u')) out += '</u>';
    if (flip('s')) out += '~~';
    out += (flip('b') ? '**' : '') + (flip('i') ? '*' : '');
    if (flip('u') && to.includes('u')) out += '<u>';
    on = to;
  };
  for (const { c, f } of chars) {
    change(f);
    out += c === '\\' || c === '*' || c === '~' || (c === '<' && /^<\/?u>/.test(all.slice(at, at + 4))) ? `\\${c}` : c;
    at += c.length;
  }
  change([]);
  return out;
}

/** Lines to the text that is saved. */
export function format(lines) {
  let n = 0;
  return lines.map((l) => {
    const runs = l.type === 'h' ? l.runs.map((r) => ({ ...r, b: false })) : l.runs;
    const text = mark(runs);
    if (l.type !== 'ol') n = 0;
    if (!text.trim() && l.type !== 'p') return l.type === 'q' ? '>' : l.type === 'h' ? '' : null; // an empty bullet isn't kept
    if (l.type === 'ol') { n = n ? n + 1 : l.n || 1; return `${n}. ${text}`; }
    if (l.type !== 'p') return `${{ h: '## ', ul: '- ', q: '> ' }[l.type]}${text}`;
    return START.test(text) ? text.replace(/^(\d*)/, '$1\\') : text;
  }).filter((x) => x !== null).join('\n');
}

/** The words alone, for titles, search and previews. */
export const plain = (md) => parse(md).map((l) => (l.type === 'ol' ? `${l.n}. ` : l.type === 'ul' ? '• ' : '') + l.runs.map((r) => r.t).join('')).join('\n');
/** Words typed without formatting, as an entry: what looks like a mark stays what it is. */
export const fromPlain = (text) => format(String(text || '').split('\n').map((t) => ({ type: 'p', runs: [{ t }] })));
/** The title of a journal entry without one: how it starts. */
export function autoTitle(md) {
  let line = '';
  for (const l of String(md || '').trim().split('\n')) if ((line = parse(l.slice(0, 1000))[0].runs.map((r) => r.t).join('').trim())) break;
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** An entry as HTML, to read or to write in. Only the tags made here, with the words escaped. */
export function html(md) {
  let out = '', list = null;
  for (const l of parse(md)) {
    const type = l.type === 'ul' || l.type === 'ol' ? l.type : null;
    if (list && list !== type) { out += `</${list}>`; list = null; }
    if (type && !list) { out += type === 'ol' && l.n !== 1 ? `<ol start="${l.n}">` : `<${type}>`; list = type; }
    const tag = type ? 'li' : { p: 'div', h: 'h3', q: 'blockquote' }[l.type];
    out += `<${tag}>${l.runs.map((r) => FLAGS.reduce((t, k) => (r[k] ? `<${k}>${t}</${k}>` : t), esc(r.t))).join('') || '<br>'}</${tag}>`;
  }
  return list ? `${out}</${list}>` : out;
}

const BLOCKS = /^(DIV|P|LI|UL|OL|H[1-6]|BLOCKQUOTE|PRE|SECTION|ARTICLE|HEADER|FOOTER|MAIN|TABLE|TBODY|TR|DL|DT|DD|FIGURE)$/;
const SKIP = /^(STYLE|SCRIPT|HEAD|TITLE|META|LINK|TEMPLATE|NOSCRIPT|SVG|IMG|VIDEO|AUDIO|IFRAME|OBJECT|BUTTON|INPUT|SELECT|TEXTAREA)$/i;
const TAGS = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', INS: 'u', S: 's', STRIKE: 's', DEL: 's' };
/**
 * What's on the page (or was copied from another one) to the text that is saved: only words, line breaks and the
 * formatting above survive. `pasted`: spaces and line ends in the source mean nothing, as in any HTML.
 */
export function fromDom(root, { pasted = false } = {}) {
  const lines = [];
  let cur = null;
  const flush = () => { if (cur) lines.push(cur); cur = null; };
  const line = (at) => (cur ??= { type: at.type, ...(at.type === 'ol' && at.n ? { n: at.n } : {}), runs: [] });
  const walk = (node, on, at) => {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) {
        let t = c.data.replace(/\u00a0/g, ' ').replace(/[\u200b\ufeff]/g, '');
        if (pasted) { t = t.replace(/\s+/g, ' '); if (!cur?.runs.length) t = t.trimStart(); }
        t.split('\n').forEach((part, i) => { if (i) { line(at); flush(); } if (part) line(at).runs.push({ t: part, ...on }); });
      } else if (c.nodeType === 1 && !SKIP.test(c.tagName)) {
        if (c.tagName === 'BR') { line(at); flush(); continue; }
        const block = BLOCKS.test(c.tagName), css = c.style || {}, f = { ...on };
        if (TAGS[c.tagName]) f[TAGS[c.tagName]] = true;
        if (css.fontWeight) f.b = css.fontWeight === 'bold' || css.fontWeight === 'bolder' || Number(css.fontWeight) >= 600;
        if (css.fontStyle) f.i = css.fontStyle === 'italic';
        const deco = css.textDecorationLine || css.textDecoration || '';
        if (deco.includes('underline')) f.u = true;
        if (deco.includes('line-through')) f.s = true;
        let to = at;
        if (/^H[1-6]$/.test(c.tagName)) to = { type: 'h' };
        else if (c.tagName === 'BLOCKQUOTE') to = { type: 'q' };
        else if (c.tagName === 'UL') to = { type: 'ul' };
        else if (c.tagName === 'OL') to = { type: 'ol', n: Number(c.getAttribute('start')) || 1 };
        if (block) flush();
        walk(c, f, to);
        if (block) flush();
      }
    }
  };
  walk(root, {}, { type: 'p' });
  flush();
  return format(lines);
}
