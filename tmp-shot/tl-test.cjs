const { analyzeJapanese, textlintDiagnostics } = require('../Edit/server.js');
const src = 'scene main {\n  say narrator "私は見れると思う。橋を渡って箸で食べる。"\n  goto main\n}\n';
(async () => {
  const report = await analyzeJapanese(src, 'tl-test.tds');
  console.log('entries:', report.entries.length, 'clean:', JSON.stringify(report.entries[0].clean));
  const diags = await textlintDiagnostics(report, 'tl-test.tds');
  console.log('textlint diags:', diags.length);
  for (const d of diags) console.log(d.severity, d.message);
})().catch(e => console.log('THROW', e));
