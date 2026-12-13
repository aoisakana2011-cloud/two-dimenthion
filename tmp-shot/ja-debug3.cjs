const { analyzeJapanese } = require('../Edit/server.js');
const src = 'scene main {\n  say narrator "神谷武宏が家を出た。これはﾃｽﾄです。未知造語XYZを見つけた！！"\n  goto main\n}\n';
analyzeJapanese(src, 'ja-test.tds').then(r => {
  const c = r.entries[0].clean;
  for (let i = 0; i < c.length; i++) {
    const k = c.charCodeAt(i);
    if (k >= 0xD800 && k <= 0xDFFF) console.log('surrogate at', i, k.toString(16));
  }
  console.log('len', c.length, 'err:', r.results.t0 && r.results.t0.error);
}).catch(e => console.log('THROW', e));
