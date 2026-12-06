'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { chromium } = require('../build/audit-tools/node_modules/playwright');
const { seedEmptyProject } = require('../tools/project-layout');
const { pack } = require('../tools/pack');
const { fonts } = require('../shared/font-catalog');
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'novel-fonts-'));
  const layout = seedEmptyProject(root);
  process.env.NOVEL_PROJECT_ROOT = root;
  await fs.writeFile(path.join(layout.scenesRoot, 'main.tds'), 'character heroine { name = "綾香" }\nscene main {\nsay heroine "｜青空《あおぞら》の下で、また君に会えたね。"\nchoice "今日も一緒に帰ろう。" { "公園に寄って帰る" { goto main } "駅まで一緒に歩く" { goto main } }\n}');
  const { handleApi, serveStatic } = require('../Edit/server');
  const server = http.createServer(async (req, res) => {
    try { const url = new URL(req.url, 'http://localhost'); if (url.pathname.startsWith('/api/')) await handleApi(req, res, url); else await serveStatic(res, url.pathname); }
    catch (error) { res.writeHead(500); res.end(error.message); }
  });
  const artifacts = path.resolve('build/audit/player-fonts');
  await fs.mkdir(artifacts, { recursive: true });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const result = await (await fetch(`${base}/api/player-ui`)).json();
    const frames = await (await fetch(`${base}/api/ui-preview-frames`)).json();
    const frame = frames.frames.find(frame => frame.choices.length);
    const snapshot = path.join(artifacts, 'snapshot.json'); await fs.writeFile(snapshot, JSON.stringify(frame));
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${base}/player.html?ui-preview=1`);
    await page.waitForFunction(() => playerTheme);
    await page.evaluate(() => NovelFonts.load());
    assert.ok(await page.evaluate(() => NovelFonts.fonts.every(font => document.fonts.check(`24px "Novel-${font.id}"`))));
    const nativeHashes = new Set(), browserHashes = new Set();
    for (const font of fonts) {
      const theme = structuredClone(result.theme); theme.font = font.id;
      await fs.writeFile(path.join(layout.settingsRoot, 'player-ui.json'), JSON.stringify(theme));
      const settings = await fs.readFile(layout.settingFile, 'utf8');
      await fs.writeFile(layout.settingFile, /^native_ui_theme\s*=/m.test(settings) ? settings.replace(/^native_ui_theme\s*=.*$/m, 'native_ui_theme = player-ui.json') : settings + '\nnative_ui_theme = player-ui.json\n');
      const packageFile = path.join(layout.buildRoot, 'fonts.nsp.json');
      await pack(path.join(layout.scenesRoot, 'main.tds'), packageFile, { projectRoot: root });
      const packed = path.join(layout.buildRoot, 'asset/fonts');
      assert.deepEqual(await fs.readFile(path.join(packed, font.file)), await fs.readFile(path.resolve('shared/fonts', font.file)));
      assert.match(await fs.readFile(path.join(packed, font.license), 'utf8'), /SIL OPEN FONT LICENSE/);
      const native = spawnSync(path.resolve('native/build/Release/novel_player.exe'), [packageFile, '--ui-preview-snapshot', snapshot], { encoding: 'utf8', timeout: 30000, windowsHide: true, env: { ...process.env, SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy', NOVEL_SCREEN_CAPTURE_DIR: artifacts, NOVEL_SAVE_ROOT: path.join(root, 'saves') } });
      assert.equal(native.status, 0, native.stderr || native.error?.message);
      const nativeImage = await fs.readFile(path.join(artifacts, 'native-ui-preview.png'));
      await fs.writeFile(path.join(artifacts, `native-${font.id}.png`), nativeImage);
      nativeHashes.add(createHash('sha256').update(nativeImage).digest('hex'));
      await page.evaluate(data => window.postMessage({ type: 'novel-ui-preview:theme', ...data }, location.origin), { path: result.path, theme, frame: { ...frame, id: font.id } });
      await page.waitForFunction(id => document.body.dataset.previewFrame === id, font.id);
      assert.match(await page.locator('#text').evaluate(n => getComputedStyle(n).fontFamily), new RegExp(font.id));
      const image = await page.screenshot({ path: path.join(artifacts, `browser-${font.id}.png`) });
      browserHashes.add(createHash('sha256').update(image).digest('hex'));
    }
    assert.equal(nativeHashes.size, fonts.length, 'each font renders different Native pixels');
    assert.equal(browserHashes.size, fonts.length, 'each font renders different Browser pixels');
    await page.goto(`${base}/index.html`);
    await page.waitForFunction(() => typeof openUiSettingsPage === 'function');
    await page.evaluate(() => openUiSettingsPage());
    await page.locator('[data-font-path="font"]').waitFor();
    assert.equal(await page.locator('[data-font-path="font"] option').count(), fonts.length + 1);
    await page.locator('[data-ui-settings-section="message"]').click();
    await page.locator('[data-font-path="dialog.message.font"]').selectOption('klee-one');
    await page.locator('#ui-settings-save').click();
    await page.waitForFunction(() => document.querySelector('#ui-settings-dirty').hidden);
    assert.equal((await (await fetch(`${base}/api/player-ui`)).json()).theme.dialog.message.font, 'klee-one');
    await page.screenshot({ path: path.join(artifacts, 'font-selector.png') });
    assert.deepEqual(errors, []);
    console.log(`PASS ${fonts.length} bundled fonts: Browser and SDL rendering, package bytes/licenses, editor selection and persistence`);
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); await fs.rm(root, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
