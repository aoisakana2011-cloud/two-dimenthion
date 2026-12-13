const { parse, compile } = require('../dist/index.js');
const p = compile(parse('int name = 1\nscene main {\n  say narrator "hi {name} end"\n  say narrator "static" size 0.8\n}\n'));
for (const i of p.scenes[0].instructions) if (i.name === 'say') console.log(JSON.stringify(i.args));
