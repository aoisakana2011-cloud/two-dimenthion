'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { seedEmptyProject } = require('../tools/project-layout');
const { pack } = require('../tools/pack');
const { collectUiPreviewFrames } = require('../tools/ui-preview');
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'native-control-images-'));
  try {
    const layout = seedEmptyProject(root);
    const source = path.join(layout.scenesRoot, 'main.tds'); await fs.writeFile(source, 'scene main { say narrator "Save / Load image test" }');
    const theme = structuredClone(require('../shared/player-ui-defaults').DEFAULT_PLAYER_UI_THEME);
    theme.controls = { enabled: true, anchor: 'dialogue-top-left', buttons: ['save', 'load'].map((action, i) => ({ id: action, action, label: action, display: 'image', x: i * 92, y: -44, width: 84, height: 36, image: 'ui/normal.png', hoverImage: '' })) };
    await fs.mkdir(path.join(layout.assetsRoot, 'ui'), { recursive: true });
    for (const [file, original] of [['normal.png', 'choice-folio.png'], ['hover.png', 'choice-folio-active.png']]) await fs.copyFile(path.resolve('Title/asset/ui', original), path.join(layout.assetsRoot, 'ui', file));
    const settings = await fs.readFile(layout.settingFile, 'utf8'); await fs.writeFile(layout.settingFile, settings + '\nnative_ui_theme = player-ui.json\n');
    const themeFile = path.join(layout.settingsRoot, 'player-ui.json'); await fs.writeFile(themeFile, JSON.stringify(theme));
    const packageFile = path.join(layout.buildRoot, 'main.nsp.json'); await pack(source, packageFile, { projectRoot: root });
    const packaged = JSON.parse(await fs.readFile(packageFile, 'utf8'));
    const { frames } = await collectUiPreviewFrames({ entry: 'main.tds', theme, load: async () => packaged.program });
    const out = path.resolve('build/audit/player-control-images'); await fs.mkdir(out, { recursive: true });
    const snapshot = path.join(root, 'snapshot.json');
    const capture = async (name, controlHover) => {
      await fs.writeFile(snapshot, JSON.stringify({ ...frames[0], controlHover }));
      const native = spawnSync(path.resolve('native/build/Release/novel_player.exe'), [packageFile, '--ui-preview-snapshot', snapshot], { encoding: 'utf8', timeout: 30000, windowsHide: true, env: { ...process.env, SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy', NOVEL_SCREEN_CAPTURE_DIR: out, NOVEL_SAVE_ROOT: path.join(root, 'saves') } });
      assert.equal(native.status, 0, native.stderr || native.error?.message);
      const image = await fs.readFile(path.join(out, 'native-ui-preview.png')); await fs.writeFile(path.join(out, name + '.png'), image); return image;
    };
    const normal = await capture('normal', -1);
    assert.deepEqual(await capture('save-hover-fallback', 0), normal);
    assert.deepEqual(await capture('load-hover-fallback', 1), normal);
    for (const button of theme.controls.buttons) button.hoverImage = 'ui/hover.png';
    await fs.writeFile(themeFile, JSON.stringify(theme)); await pack(source, packageFile, { projectRoot: root });
    assert.notDeepEqual(await capture('save-hover', 0), normal);
    assert.notDeepEqual(await capture('load-hover', 1), normal);
    console.log('PASS Native Save/Load images: packed skins, hover images and blank-hover fallback');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
