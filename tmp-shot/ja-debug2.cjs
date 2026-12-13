const { analyzeJapanese } = require('../Edit/server.js');
const src = 'scene main {\n  say narrator "神谷武宏が家を出た。これはﾃｽﾄです。未知造語XYZを見つけた！！"\n  goto main\n}\n';
analyzeJapanese(src, 'ja-test.tds').then(r => {
  const e = r.entries[0];
  for (let i = 10; i < 18; i++) console.log(i, e.clean.charCodeAt(i).toString(16), JSON.stringify(e.clean[i]));
  console.log('map sample', e.map.slice(10, 18));
}).catch(e => console.log('THROW', e));
