const { validate, analyzeJapanese } = require('../Edit/server.js');
const src = [
  'scene main {',
  '  say narrator "私は見れると思う。橋を渡って箸で食べる。取り敢えず行こう。（テスト」"',
  '  say narrator "がが変だ"',
  '  goto main',
  '}',
].join('\n');
(async () => {
  const r = await validate(src, 'ja2-test.tds');
  console.log('--- validate diagnostics ---');
  for (const d of (r.diagnostics || [])) console.log(d.severity, d.code, '-', d.message);
  const report = await analyzeJapanese(src, 'ja2-test.tds');
  const e = report.entries[0];
  console.log('--- line2 tokens ---');
  console.log((report.results.t0.tokens || []).map(t => `${t.word}[${t.pos}]`).join(' '));
  console.log('bunsetsu:', report.results.t0.bunsetsu);
  console.log('--- homophones t0 ---', JSON.stringify(report.results.t0.homophones));
  console.log('--- homophones t1 ---', JSON.stringify(report.results.t1 && report.results.t1.homophones));
})().catch(e => console.log('THROW', e));
