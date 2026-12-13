const { resolveProjectScript } = require('../tools/project');
(async () => {
  const ast = await resolveProjectScript('scene main {\n  say narrator "x"\n  goto main\n}\n', 'senario', new Set(), 't.tds');
  console.log(Object.keys(ast));
  console.log('body', Array.isArray(ast.body), 'functions', Array.isArray(ast.functions), typeof ast.functions);
  console.log('scenes', Array.isArray(ast.scenes));
})().catch(e => console.log('ERR', e));
