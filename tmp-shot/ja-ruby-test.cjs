const { analyzeJapanese } = require('../Edit/server.js');
const src = 'scene main {\n  say narrator "｜花嫁《ヒロイン》を探す。神谷武宏と香《かおり》。"\n  goto main\n}\n';
analyzeJapanese(src, 'ruby-test.tds').then(r => {
  const e = r.entries[0];
  console.log('clean:', e.clean);
  console.log('protected:', [...e.protectedIndex].join(','));
  console.log('map:', e.map.join(','));
  const res = r.results.t0;
  console.log('readings:', JSON.stringify(res.readings));
  // simulate endpoint conversion
  for (const rd of res.readings || []) {
    const prot = [];
    for (let k = rd.start; k < rd.end; k++) if (e.protectedIndex.has(k)) prot.push(k);
    const rawStart = e.map[rd.start];
    const rawEnd = rd.end < e.clean.length ? e.map[rd.end] : e.raw.length;
    console.log(`word '${e.raw.slice(rawStart, rawEnd)}' reading '${rd.reading}' protected=${prot.length > 0}`);
  }
}).catch(e => console.log('THROW', e));
