const fs = require('fs');
const { validate } = require('../Edit/server.js');
const src = fs.readFileSync('C:/Users/Owner/Desktop/UNNAME/senario/main.tds', 'utf8');
validate(src, 'senario/main.tds').then(r => {
  const diags = r.diagnostics || [];
  const byCode = {};
  for (const d of diags) { const k = `${d.severity}:${d.code}`; byCode[k] = (byCode[k] || 0) + 1; }
  console.log('total:', diags.length);
  for (const [k, v] of Object.entries(byCode).sort((a, b) => b[1] - a[1])) console.log(k, v);
  console.log('--- samples ---');
  const seen = new Set();
  for (const d of diags) {
    const key = d.code + '|' + d.message.slice(0, 40);
    if (seen.has(key)) continue;
    seen.add(key);
    console.log(d.severity, d.code, 'L' + d.line, '-', d.message.slice(0, 90));
  }
}).catch(e => console.log('THROW', e));
