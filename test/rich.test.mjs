import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, format, html, plain, fromPlain, autoTitle } from '../public/js/rich.js';

test('formatting reads back as it was written', () => {
  for (const md of ['**a** *b*, ***c*** <u>d</u> ~~e~~', '**a***b* c', '## Heading\n\ntext\n- x\n- y\n1. one\n2. two\n> q\n>\n> r', '3. starts at three\n4. four', '1\\. not a list', '\\# no\n\\- no\n\\> no', 'a\n\n\nb'])
    assert.equal(format(parse(md)), md);
});

test('spaces at the edge of a mark go outside it', () => {
  assert.equal(format([{ type: 'p', runs: [{ t: 'so ' }, { t: ' big ', b: true }, { t: 'x' }] }]), 'so  **big** x');
});

test('words that look like marks stay words', () => {
  for (const t of ['5 * 3 * 2', '**not bold**', '- dash\n1. one\n# tag\n> x', '~~ <u>x</u> <b>', 'a\\b \\* ¯\\_(ツ)_/¯', '*', '']) assert.equal(plain(fromPlain(t)), t);
  assert.equal(plain('5 * 3 * 2 and ** and a*'), '5 * 3 * 2 and ** and a*');
});

test('HTML is only ever made here, with the words escaped', () => {
  assert.equal(html('<img src=x onerror=alert(1)> **<b>**'), '<div>&lt;img src=x onerror=alert(1)&gt; <b>&lt;b&gt;</b></div>');
  assert.equal(html('- a\n- b\n\nc'), '<ul><li>a</li><li>b</li></ul><div><br></div><div>c</div>');
});

test('titles leave the marks out, and hostile lines stay quick', () => {
  assert.equal(autoTitle('\n## **Hey** *you*\nmore'), 'Hey you');
  assert.equal(autoTitle('word '.repeat(40)).length, 60);
  const t = Date.now();
  parse('*a '.repeat(6000)); parse('<u>'.repeat(6000));
  assert.ok(Date.now() - t < 1000);
});
