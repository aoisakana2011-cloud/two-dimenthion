const { parse, checkTypes, compile } = require('../dist/index.js');
const cases = [
  ['size', 'character akari { name = "あかり" }\nscene main {\n  say akari "こんにちは" size 0.8\n}\n'],
  ['alpha', 'character akari { name = "あかり" }\nscene main {\n  say akari "小声で……" alpha 0.5\n}\n'],
  ['all', 'character akari { name = "あかり" }\nscene main {\n  say akari "強調！" size 1.3 color "#ff5555" alpha 1.0 opacity 0.7\n}\n'],
  ['bad-option', 'scene main {\n  say narrator "x" bold 1.0\n}\n'],
  ['dup', 'scene main {\n  say narrator "x" size 1.0 size 2.0\n}\n'],
  ['bad-type', 'scene main {\n  say narrator "x" size 1\n}\n'],
  ['range', 'scene main {\n  say narrator "x" alpha 1.5\n}\n'],
];
for (const [name, src] of cases) {
  try {
    const ast = parse(src);
    checkTypes(ast);
    const prog = compile(ast);
    const instr = prog.scenes?.[0]?.instructions?.find(i => i.name === 'say');
    console.log(name, '=> OK', instr ? JSON.stringify(instr.args ?? instr) : '(no say)');
  } catch (e) {
    console.log(name, '=> ERR', e.message);
  }
}
