const { analyzeJapanese } = require('../Edit/server.js');
const src = 'scene main {\n  say narrator "神谷武宏が家を出た。これはﾃｽﾄです。未知造語XYZを見つけた！！"\n  goto main\n}\n';
analyzeJapanese(src, 'ja-test.tds').then(r => {
  console.log('entries:', r.entries.length);
  for (const e of r.entries) console.log('key', e.key, 'line', e.statement.line, 'clean:', JSON.stringify(e.clean.slice(0, 50)));
  console.log('results:', JSON.stringify(r.results).slice(0, 1500));
}).catch(e => console.log('THROW', e));
