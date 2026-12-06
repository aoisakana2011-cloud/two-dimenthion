'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { parse, render } = require('../Edit/dialogue-text');
const samples = require('./dialogue-samples.cjs');

test('dialogue notation preserves the body while parsing ruby and official annotation forms', () => {
  for (const sample of samples) assert.equal(parse(sample.source).text, sample.text, sample.source);
  const document = parse(samples[4].source);
  assert.deepEqual(document.glyphs[2].styles, ['bold', 'italic']);
  assert.deepEqual(document.glyphs.at(-2).styles, []);
  const ruby = parse(samples[5].source);
  assert.equal(ruby.glyphs[0].ruby, 'あおぞら');
  assert.deepEqual(ruby.glyphs[0].styles, ['line-1']);
  const repeat = parse('同じ、同じ［＃「同じ」は太字］');
  assert.deepEqual(repeat.glyphs[0].styles, []);
  assert.deepEqual(repeat.glyphs[3].styles, ['bold']);
});
test('all emphasis and line variants use the official names and both range forms', () => {
  for (const name of ['傍点', '白ゴマ傍点', '丸傍点', '白丸傍点', '黒三角傍点', '白三角傍点', '二重丸傍点', '蛇の目傍点', 'ばつ傍点', '傍線', '二重傍線', '鎖線', '破線', '波線']) {
    for (const prefix of ['', '左に']) {
      const reference = parse(`本文［＃「本文」${prefix ? 'の左に' : 'に'}${name}］`);
      const paired = parse(`［＃${prefix}${name}］本文［＃${prefix}${name}終わり］`);
      assert.deepEqual(reference.glyphs, paired.glyphs, name);
      assert.equal(reference.issues.length, 0);
      assert.equal(reference.text, '本文');
    }
  }
});
test('notation never duplicates text, erases unknown annotations, or inserts source HTML', () => {
  const input = '本文［＃「本文」は謎の装飾］〔括弧〕';
  assert.equal(parse(input).text, input);
  assert.equal(parse(input).issues.length, 1);
  assert.equal(parse('［＃太字］未完').text, '［＃太字］未完');
  const twoSides = parse('青空《あおぞら》［＃「青空」の左に「sky」のルビ］');
  assert.equal(twoSides.glyphs[0].ruby, 'あおぞら');
  assert.equal(twoSides.issues.length, 1, 'a second reading is preserved as notation instead of overwriting the first');
  assert.match(render('<img src=x onerror=alert(1)>'), /&lt;img/);
  assert.match(render('｜本文《<img>》'), /<rt>&lt;img&gt;<\/rt>/);
  const document = parse('｜春の空《はるのそら》です');
  assert.match(render(document, 1), /<ruby>春<rt><\/rt><\/ruby>/);
  assert.match(render(document, 3), /<rt>はるのそら<\/rt>/);
});
test('the removed manuscript workflow has no editor menu, API or static renderer left', async () => {
  for (const name of ['Edit/editor.js', 'Edit/server.js', 'Edit/index.html', 'Edit/styles.css', 'Edit/player.js', 'Edit/player.html']) {
    assert.doesNotMatch(await fs.readFile(name, 'utf8'), /aozora|new-aozora|NovelAozora/i, name);
  }
  await assert.rejects(fs.access('Edit/aozora.js'), { code: 'ENOENT' });
});
