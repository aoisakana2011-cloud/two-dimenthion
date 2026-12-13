const fs = require('fs');
const src = fs.readFileSync('C:/Users/Owner/Desktop/UNNAME/senario/main.tds', 'utf8');
const lines = src.split(/\r\n|[\r\n]/);
const re = /^(\s*)say(?:\s+|$)(?:"((?:[^"\\]|\\.)*)"|([A-Za-z_][A-Za-z0-9_]*)\s+"((?:[^"\\]|\\.)*)")([^\n]*)$/;
let sayCount = 0, matchCount = 0;
lines.forEach((line, i) => {
  if (/^\s*say\b/.test(line)) {
    sayCount++;
    const m = re.exec(line);
    if (m) { matchCount++; if (matchCount <= 3) console.log('LINE', i + 1, 'speaker=', m[3] || 'narrator', 'rawLen=', (m[2] || m[4] || '').length); }
    else console.log('NO MATCH line', i + 1, JSON.stringify(line.slice(0, 80)));
  }
});
console.log('say lines:', sayCount, 'regex matched:', matchCount);
