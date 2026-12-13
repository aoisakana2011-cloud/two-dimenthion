const { validate } = require('../Edit/server.js');
const long = 'あ'.repeat(200);
const cases = [
  ['long', `scene main {\n  say narrator "${long}"\n  goto main\n}\n`],
  ['short', 'scene main {\n  say narrator "こんにちは"\n  goto main\n}\n'],
  ['sized', `scene main {\n  say narrator "${'あ'.repeat(120)}" size 0.5\n  goto main\n}\n`],
  ['ruby', `scene main {\n  say narrator "｜${'あ'.repeat(150)}《テスト》"\n  goto main\n}\n`],
];
(async () => {
  for (const [name, src] of cases) {
    const r = await validate(src, 'fit-test.tds');
    const fit = (r.diagnostics || []).filter(d => d.code === 'say-text-overflow');
    console.log(name, '=> ok:', r.ok, 'warnings:', fit.map(d => d.message).join(' | ') || '(none)', 'errors:', (r.diagnostics || []).filter(d => d.severity === 'error').map(d => d.message).join(' | ') || '-');
  }
})().catch(e => console.log('ERR', e));
