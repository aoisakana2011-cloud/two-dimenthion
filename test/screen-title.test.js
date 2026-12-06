'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, compile } = require('../dist');
const { Runtime } = require('../Edit/runtime');

test('screen title is a command and waits for Start before continuing through goto', async () => {
  const ast = parse('scene main {\nscreen title\ngoto opening\n}\nscene opening { say narrator "opened" }');
  assert.equal(ast.scenes[0].body[0].kind, 'command');
  assert.equal(ast.scenes[0].body[0].name, 'screen');
  let release;
  const events = [];
  const runtime = new Runtime({ start: async () => { events.push('title'); await new Promise(resolve => { release = resolve; }); }, command: async (name, args) => { if (name === 'say') events.push(args[1]); } });
  const running = runtime.run(compile(ast));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['title']);
  release();
  await running;
  assert.deepEqual(events, ['title', 'opened']);
});

test('screen title rejects ambiguous legacy calls, unsupported targets and expressions', () => {
  for (const source of ['start()', 'scene main { start() }', 'fn open() -> none { return start() }']) {
    assert.throws(() => parse(source), /start\(\).*screen title/);
  }
  for (const source of ['screen', 'screen menu', 'screen "title"', 'screen title()', 'screen title 1', 'str value = screen title', 'fn screen() -> none {}']) {
    assert.throws(() => compile(parse(source)), undefined, source);
  }
});
