const { validate } = require('../Edit/server.js');
const src = [
  'scene main {',
  '  say narrator "神谷武宏が家を出た。これはﾃｽﾄです。未知造語XYZを見つけた！！"',
  '  goto main',
  '}',
].join('\n');
validate(src, 'ja-test.tds').then(r => {
  console.log('ok:', r.ok);
  for (const d of (r.diagnostics || [])) console.log(d.severity, d.code, '-', d.message);
}).catch(e => console.log('THROW', e));
