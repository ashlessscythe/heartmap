// Links in what people typed or shared (util.js), and what the share sheet hands over (inbox.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.document ??= { addEventListener() {} };
globalThis.addEventListener ??= () => {};
const { linked } = await import('../public/js/util.js');

const a = (href, label = href.replace(/^https?:\/\/(www\.)?/, '')) => `<a class="link" href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
test('web links become tappable and everything else stays text', () => {
  assert.equal(linked('Look: https://vm.tiktok.com/ZM8abc/.\nNice'), `Look: ${a('https://vm.tiktok.com/ZM8abc/', 'vm.tiktok.com/ZM8abc')}.<br>Nice`);
  assert.equal(linked('(see http://a.example/x)'), `(see ${a('http://a.example/x')})`);
  assert.equal(linked('https://en.wikipedia.org/wiki/Heart_(symbol)'), a('https://en.wikipedia.org/wiki/Heart_(symbol)'));
  assert.equal(linked('javascript:alert(1) <b>&'), 'javascript:alert(1) &lt;b&gt;&amp;');
  assert.equal(linked('https://a.example/?q=1&r=\'x'), a('https://a.example/?q=1&amp;r=&#39;x', 'a.example/?q=1&amp;r=&#39;x'));
  assert.equal(linked('https://a.example/"onmouseover="x'), `${a('https://a.example/', 'a.example')}&quot;onmouseover=&quot;x`);
  assert.equal(linked('https://...'), 'https://...');
  assert.equal(linked(null), '');
});
