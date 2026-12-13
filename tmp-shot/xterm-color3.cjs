const s = require('fs').readFileSync('node_modules/@xterm/xterm/lib/xterm.js', 'utf8');
const i = s.indexOf('e.toColor=function');
console.log(s.slice(i, i + 1800));
