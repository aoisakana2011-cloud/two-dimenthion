const { validate } = require('../Edit/server.js');
(async () => {
  const r = await validate('scene main {\n  say narrator "x"\n  goto main\n}\n', 't.tds');
  console.log(JSON.stringify(r, null, 1).slice(0, 3000));
})().catch(e => console.log('THROW', e));
