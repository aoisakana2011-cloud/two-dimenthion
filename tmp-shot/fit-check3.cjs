const which = process.argv[2] || '../Edit/server.js';
const { validate } = require(which);
validate('scene main {\n  say narrator "x"\n  goto main\n}\n', 't.tds').then(r => console.log(which, '=>', r.ok, r.error || '', JSON.stringify((r.diagnostics || []).map(d => d.message)))).catch(e => console.log('THROW', e));
