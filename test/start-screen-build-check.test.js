'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const checkStartScreen = require('../Edit/start-screen-build-check');
const { resolveProjectScript } = require('../tools/project');
const { projectLayout, seedEmptyProject } = require('../tools/project-layout');
const { pack } = require('../tools/pack');

test('all if and choice branches can transfer without a final top-level goto', () => {
  for (const body of [
    'if flag { goto main } else { goto main }',
    'if flag { goto main } elif true { goto main }',
    'choice "Next" { "A" { goto main } "B" { goto main } }',
    'if false { say narrator "unreachable" } else { goto main }',
    'for i from 1 to 1 { goto main }',
  ]) {
    const source = `scene main { ${body} }`;
    require('../dist').parse(source);
    assert.deepEqual(checkStartScreen(new Map([['main.tds', source]]), 'main.tds'), [], body);
  }
});

test('one missing branch or a possibly empty loop is an error even after start', () => {
  for (const body of [
    'if flag { goto main }',
    'if flag { goto main } else { screen title }',
    'choice "Next" { "A" { goto main } "B" { screen title } }',
    'for i from 1 to 0 { goto main }',
    'while flag { goto main }',
  ]) {
    const source = `scene main {\nscreen title\n${body}\n}`;
    require('../dist').parse(source);
    const diagnostics = checkStartScreen(new Map([['main.tds', source]]), 'main.tds');
    assert.equal(diagnostics.length, 1, body);
    assert.equal(diagnostics[0].code, 'scene-missing-transition', body);
    assert.equal(diagnostics[0].severity, 'error', body);
  }
});

test('a game over can return to the title scene and unreachable scene ends are ignored', () => {
  const source = 'scene main { screen title\ngoto game_over }\nscene game_over { say narrator "Game over"\ngoto main }\nscene unused { say narrator "Unused" }';
  require('../dist').parse(source);
  assert.deepEqual(checkStartScreen(new Map([['main.tds', source]]), 'main.tds'), []);
});

test('local scene names take precedence over duplicate names in another file', () => {
  const sources = new Map([
    ['main.tds', 'scene main { goto "chapter.tds" }\nscene ending { goto main }'],
    ['chapter.tds', 'scene chapter { goto ending }\nscene ending { screen title }'],
  ]);
  const diagnostics = checkStartScreen(sources, 'main.tds');
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].file, 'chapter.tds');
  assert.equal(diagnostics[0].code, 'scene-missing-transition');
});

test('never-executed loop transfers do not make a scene reachable', () => {
  for (const loop of ['while false { goto unused }', 'for i from 2 to 1 { goto unused }']) {
    const source = `scene main { ${loop}\ngoto main }\nscene unused { say narrator "unused" }`;
    require('../dist').parse(source);
    assert.deepEqual(checkStartScreen(new Map([['main.tds', source]]), 'main.tds'), [], loop);
  }
});

test('build control-flow check follows local and external scene transitions', () => {
  const sources = new Map([
    ['main.tds', 'scene main {\n  goto "chapter/next.tds"\n}'],
    ['chapter/next.tds', 'scene next {\n  screen title\n  say narrator "ready"\n}'],
  ]);
  assert.equal(checkStartScreen(sources, 'main.tds')[0]?.code, 'scene-missing-transition');
});

test('an external scene cannot end after displaying a screen', () => {
  const sources = new Map([
    ['main.tds', 'scene main {\n  goto "chapter/next.tds"\n}'],
    ['chapter/next.tds', 'scene next {\n  say narrator "ready"\n  screen title\n}'],
  ]);
  assert.equal(checkStartScreen(sources, 'main.tds')[0]?.code, 'scene-missing-transition');
});

test('build control-flow check reports paths that can end before screen title', () => {
  const source = 'scene main {\n  if should_start {\n    screen title\n  }\n  say narrator "may finish"\n}';
  const [diagnostic] = checkStartScreen(new Map([['main.tds', source]]), 'main.tds');
  assert.equal(diagnostic.code, 'scene-missing-transition');
  assert.equal(diagnostic.severity, 'error');
  assert.equal(diagnostic.buildBlocking, true);
  assert.equal(diagnostic.file, 'main.tds');
  assert.equal(diagnostic.line, 6);
});

test('a statically true start branch does not terminate the scene', () => {
  const source = 'scene main {\n  if true {\n    screen title\n  }\n  say narrator "ready"\n}';
  assert.equal(checkStartScreen(new Map([['main.tds', source]]), 'main.tds')[0]?.code, 'scene-missing-transition');
});

test('build control-flow check recognizes an included function that calls screen title', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'novel-start-screen-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'helper.tds'), 'fn open() -> none {\n  screen title\n}\n', 'utf8');
  const source = 'include "helper.tds" as helper\nscene main {\n  helper.open()\n}';
  const resolved = await resolveProjectScript(source, root, new Set(), 'main.tds');
  const result = checkStartScreen(
    new Map([['main.tds', source]]), 'main.tds',
    new Map([['main.tds', resolved.functions]]),
  );
  assert.equal(result[0]?.code, 'scene-missing-transition');
});

test('unreachable start calls inside a function do not add a screen to graph metadata', () => {
  for (const body of [
    'if false { screen title }',
    'for i from 1 to 0 { screen title }',
    'choice "Wait?" { "A" { while true { wait 1 } } "B" { while true { wait 1 } } } screen title',
    'while true { wait 1 } screen title',
  ]) {
    const source = `fn open() -> none { ${body} }\nscene main { open() }`;
    const metadata = {};
    checkStartScreen(new Map([['main.tds', source]]), 'main.tds', new Map(), metadata);
    assert.equal(metadata.usesStart, false, body);
  }
});

test('build control-flow check does not treat start after a possible function return as guaranteed', () => {
  const source = `fn maybe_open(flag: bool) -> none {
  if flag {
    return
  }
  screen title
}
scene main {
  maybe_open(true)
  say narrator "can finish without opening the screen"
}`;
  const [diagnostic] = checkStartScreen(new Map([['main.tds', source]]), 'main.tds');
  assert.equal(diagnostic?.code, 'scene-missing-transition');
});

test('a returning function with an unreachable return still needs a scene transition', () => {
  const source = `fn open() -> none {
  if false {
    return
  }
  screen title
}
scene main {
  open()
}`;
  assert.equal(checkStartScreen(new Map([['main.tds', source]]), 'main.tds')[0]?.code, 'scene-missing-transition');
});

test('start in a function loop still resumes; non-returning functions cannot fall through', () => {
  const source = `fn open() -> none {
  for i from 1 to 1 {
    screen title
  }
}
scene main {
  open()
}`;
  assert.equal(checkStartScreen(new Map([['main.tds', source]]), 'main.tds')[0]?.code, 'scene-missing-transition');
  const nonReturning = `fn wait_forever() -> none {
  while true {
    wait 1
  }
}
scene main {
  wait_forever()
}`;
  assert.deepEqual(checkStartScreen(new Map([['main.tds', nonReturning]]), 'main.tds'), [], 'a call that cannot return does not create a scene fallthrough path');
});

test('build control-flow check recognizes nested guaranteed non-returning functions', () => {
  const source = `fn wait_forever() -> none {
  if true {
    while true { wait 1 }
  }
}
scene main {
  wait_forever()
}`;
  assert.deepEqual(checkStartScreen(new Map([['main.tds', source]]), 'main.tds'), []);
});

test('a return inside a literal-true loop does not hide caller fallthrough', () => {
  const source = `fn wait_or_return(flag: bool) -> none {
  while true {
    if flag { return }
  }
}
scene main {
  wait_or_return(true)
  say narrator "can finish without opening the screen"
}`;
  assert.equal(checkStartScreen(new Map([['main.tds', source]]), 'main.tds')[0]?.code, 'scene-missing-transition');
});

test('a function returning from a literal-true loop does not count as calling screen title', () => {
  const source = 'fn helper() -> bool { while true { return true } }\nscene main { if helper() { say narrator "finished" } }';
  assert.equal(checkStartScreen(new Map([['main.tds', source]]), 'main.tds')[0]?.code, 'scene-missing-transition');
});

test('top-level start does not exempt the entry scene from a transition', () => {
  const source = 'screen title\nscene main {\n  say narrator "story"\n}';
  assert.equal(checkStartScreen(new Map([['main.tds', source]]), 'main.tds')[0]?.code, 'scene-missing-transition');
});

test('scene-level start after dialogue does not cover the later scene end', () => {
  const source = 'scene main {\n  say narrator "story"\n  screen title\n}';
  assert.equal(checkStartScreen(new Map([['main.tds', source]]), 'main.tds')[0]?.code, 'scene-missing-transition');
});

test('start does not exempt a later scene from its own transition', () => {
  const source = 'scene main {\n  screen title\n  goto story\n}\nscene story {\n  say narrator "finished"\n}';
  assert.equal(checkStartScreen(new Map([['main.tds', source]]), 'main.tds')[0]?.code, 'scene-missing-transition');
});

test('build control-flow check sees start effects inside evaluated expressions', () => {
  const source = 'fn title() -> str {\n  screen title\n  return "Title"\n}\nscene main {\n  say narrator title()\n}';
  assert.equal(checkStartScreen(new Map([['main.tds', source]]), 'main.tds')[0]?.code, 'scene-missing-transition');

  const shortCircuited = 'fn open() -> bool {\n  screen title\n  return true\n}\nscene main {\n  if false and open() {\n    say narrator "unreachable"\n  }\n}';
  assert.equal(checkStartScreen(new Map([['main.tds', shortCircuited]]), 'main.tds')[0]?.code, 'scene-missing-transition');
});


test('build control-flow check follows calls in unset target indexes', () => {
  const source = `fn open_title() -> str {
  screen title
  return "x"
}
scene main {
  dict[int] values = {"x": 1}
  unset values[open_title()]
}`;
  const metadata = {};
  assert.equal(checkStartScreen(new Map([['main.tds', source]]), 'main.tds', new Map(), metadata)[0]?.code, 'scene-missing-transition');
  assert.equal(metadata.usesStart, true);
});

test('build control-flow check does not treat a conditional loop start as guaranteed', () => {
  const source = 'scene main {\n  while false {\n    screen title\n  }\n}';
  assert.equal(checkStartScreen(new Map([['main.tds', source]]), 'main.tds')[0]?.code, 'scene-missing-transition');
});

test('build control-flow check respects inclusive for ranges and non-fallthrough while loops', () => {
  const requiredStart = source => checkStartScreen(new Map([['main.tds', source]]), 'main.tds');
  assert.equal(requiredStart('scene main {\n  for i from 1 to 1 {\n    screen title\n  }\n}')[0]?.code, 'scene-missing-transition');
  assert.deepEqual(requiredStart('scene main {\n  for i from 2 to 1 {\n    screen title\n  }\n}').map(item => item.code), ['scene-missing-transition']);
  assert.deepEqual(requiredStart('scene main {\n  while true {\n    screen title\n  }\n}'), []);
  assert.deepEqual(requiredStart('scene main {\n  while true {\n    wait 1\n  }\n}'), []);
});

test('standalone pack API remains permissive while the CLI enforces project startup flow', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'novel-start-screen-pack-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const layout = seedEmptyProject(root);
  const entry = path.join(layout.scenesRoot, 'main.tds');
  await fs.writeFile(entry, 'scene main {\n  say narrator "Standalone"\n}\n', 'utf8');
  await pack(entry, path.join(layout.buildRoot, 'standalone.nsp.json'), { projectRoot: root });
  await assert.rejects(
    pack(entry, path.join(layout.buildRoot, 'blocked.nsp.json'), { projectRoot: root, requireStartScreenFlow: true }),
    /エラー:.*goto/,
  );

  const cli = path.resolve(__dirname, '../tools/pack.js');
  const blocked = spawnSync(process.execPath, [cli, '--project', root], { encoding: 'utf8', timeout: 15000 });
  assert.equal(blocked.status, 1, blocked.stdout || blocked.stderr);
  assert.match(blocked.stderr, /goto/);
  assert.match(blocked.stderr, /main\.tds:\d+:\d+ \[scene-missing-transition\]/,
    'the CLI reports the same actionable file:line:column and stable diagnostic code as the Editor build response');
  await fs.writeFile(entry, 'scene main {\n  for i from 1 to 1 {\n    screen title\n  }\n  say narrator "Started"\n  goto main\n}\n', 'utf8');
  const allowed = spawnSync(process.execPath, [cli, '--project', root], { encoding: 'utf8', timeout: 15000 });
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.match(allowed.stdout, /^Packed .* -> .*\.nsp\.json\r?\n$/);
});
