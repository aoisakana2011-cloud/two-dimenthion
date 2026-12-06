'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, compile } = require('../dist');
const { collectUiPreviewFrames } = require('../tools/ui-preview');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { seedEmptyProject, projectLayout } = require('../tools/project-layout');
const { pack } = require('../tools/pack');
const { DEFAULT_PLAYER_UI_THEME } = require('../shared/player-ui-defaults');

test('UI previews capture actual background, pose, speaker, text and option count at runtime boundaries', async () => {
  const program = compile(parse(`asset bg street = "asset/bg/street.png"
character hero { name = "Hero"
pose normal = "asset/char/hero.png" y_offset = 12 }
screen title
scene main {
bg street
show hero.normal right
say hero "Actual dialogue"
choice "Actual prompt" {
"One" { say narrator "First route" }
"Two" { say narrator "Second route" }
}
}`));
  program.sourceFile = 'main.tds';
  const result = await collectUiPreviewFrames({ entry: 'main.tds', load: async () => program, theme: { dialog: { opacity: 0.88 } } });
  assert.equal(result.frames[0].speaker, 'Hero');
  assert.equal(result.frames[0].text, 'Actual dialogue');
  const choice = result.frames.find(frame => frame.choices.length);
  assert.deepEqual(choice.choices, ['One', 'Two']);
  assert.equal(choice.text, 'Actual prompt');
  assert.equal(choice.state.background.asset, 'street');
  assert.equal(choice.state.characters.hero.pose, 'normal');
  assert.equal(choice.state.characters.hero.offsetY, 12);
  assert.equal(choice.state.ui.dialogOpacity, 0.88);
  assert.equal(choice.dialogOpacityExplicit, false);
  assert.equal(result.frames.at(-1).text, 'First route');
  assert.equal(result.frames.some(frame => frame.text === 'Second route'), false);
  assert.equal(result.warning, '');
});
test('preview frame limits terminate repeated dialogue and preserve explicit scene opacity', async () => {
  const program = compile(parse('scene main { dialog opacity 0.4\nfor i from 0 to 100 { say narrator "Line" } }'));
  const result = await collectUiPreviewFrames({ entry: 'main.tds', load: async () => program, theme: {}, maxFrames: 2 });
  assert.equal(result.frames.length, 2);
  assert.equal(result.frames[0].dialogOpacityExplicit, true);
  assert.equal(result.frames[0].state.ui.dialogOpacity, 0.4);
  assert.ok(result.warning);
});
test('preview preserves per-line opacity and only the layers overridden by the scenario', async () => {
  const program = compile(parse('scene main { layer dialogue 5.5\nsay narrator "Temporary" opacity 0.3\nsay narrator "Default" }'));
  const result = await collectUiPreviewFrames({ entry: 'main.tds', load: async () => program, theme: { dialog: { opacity: 0.88 } } });
  assert.equal(result.frames[0].state.ui.dialogOpacity, 0.3);
  assert.equal(result.frames[0].dialogOpacityExplicit, true);
  assert.equal(result.frames[1].state.ui.dialogOpacity, 0.88);
  assert.equal(result.frames[1].dialogOpacityExplicit, false);
  assert.deepEqual(result.frames[0].layerOverrides, { dialogue: 5.5 });
});
test('Native packages use the same default UI as the editor without changing project settings', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'novel-default-ui-parity-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const layout = seedEmptyProject(root);
  const originalSettings = await fs.readFile(layout.settingFile, 'utf8');
  await fs.writeFile(path.join(layout.scenesRoot, 'main.tds'), 'screen title\nscene main { say narrator "Default theme" }');
  const destination = path.join(layout.buildRoot, 'main.nsp.json');
  const packaged = await pack(path.join(layout.scenesRoot, 'main.tds'), destination, { projectRoot: root });
  assert.equal(packaged.native_ui.native_ui_theme, 'ui/player-ui.json');
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(layout.buildRoot, 'asset', 'ui', 'player-ui.json'), 'utf8')), DEFAULT_PLAYER_UI_THEME);
  assert.equal(await fs.readFile(layout.settingFile, 'utf8'), originalSettings);
});
