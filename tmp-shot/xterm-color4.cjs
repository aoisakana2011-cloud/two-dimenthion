const s = require('fs').readFileSync('node_modules/@xterm/xterm/lib/xterm.js', 'utf8');
const i = s.indexOf('e.match(/rgba?');
console.log(s.slice(i, i + 900));
