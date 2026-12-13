const s = require('fs').readFileSync('node_modules/@xterm/xterm/lib/xterm.js', 'utf8');
// find color parsing: look for hex regex or toColor implementation
for (const pat of ['#[0-9a-fA-F]', 'toColor', 'parseInt', '0x']) {
  const idx = [];
  let i = -1;
  while ((i = s.indexOf(pat, i + 1)) >= 0 && idx.length < 4) idx.push(i);
  console.log(pat, idx);
}
// print around first toColor definition
const i = s.indexOf('toColor');
console.log(s.slice(i - 100, i + 500));
