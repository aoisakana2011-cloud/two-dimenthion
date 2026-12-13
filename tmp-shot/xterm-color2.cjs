const s = require('fs').readFileSync('node_modules/@xterm/xterm/lib/xterm.js', 'utf8');
// find the css->color parser: look for 'css' property setter or colorFromCss
for (const pat of ['cssToColor', 'fromCss', 'colorFromString', 'toColorRGB', 'function(e){return', 'match(/#', '0-9a-fA-F']) {
  const i = s.indexOf(pat);
  console.log('PAT', pat, 'at', i);
  if (i >= 0) console.log(s.slice(i - 80, i + 400).replace(/\n/g, ' ').slice(0, 500), '\n---');
}
