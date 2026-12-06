'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const { chromium } = require('../build/audit-tools/node_modules/playwright');
const { projectLayout } = require('../tools/project-layout');
const { pack } = require('../tools/pack');

(async () => {
  const projectRoot = path.resolve(process.env.NOVEL_PROJECT_ROOT || path.join(__dirname, '../Title'));
  process.env.NOVEL_PROJECT_ROOT = projectRoot;
  const layout = projectLayout(projectRoot);
  const artifacts = path.resolve(__dirname, '../build/audit/native-ui-parity');
  await fs.mkdir(artifacts, { recursive: true });
  const { handleApi, serveStatic } = require('../Edit/server');
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/')) await handleApi(request, response, url);
      else await serveStatic(response, url.pathname);
    } catch (error) { response.writeHead(500); response.end(error.message); }
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const scenes = await (await fetch(`${base}/api/ui-preview-frames`)).json();
    assert.ok(!scenes.error, scenes.error);
    const frame = scenes.frames.find(frame => frame.choices.length);
    assert.ok(frame, 'the selected work has an actual choice scene to compare');
    const snapshot = path.join(artifacts, 'snapshot.json');
    await fs.writeFile(snapshot, JSON.stringify(frame));
    const packageFile = path.join(artifacts, 'package', 'main.nsp.json');
    await pack(path.join(layout.scenesRoot, layout.settings.start_file), packageFile, { projectRoot });
    const native = spawnSync(process.env.NOVEL_NATIVE_EXE || path.resolve(__dirname, '../native/build/Release/novel_player.exe'), [packageFile, '--ui-preview-snapshot', snapshot], {
      encoding: 'utf8', timeout: 30000, windowsHide: true,
      env: { ...process.env, SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy', NOVEL_SCREEN_CAPTURE_DIR: artifacts, NOVEL_SAVE_ROOT: path.join(artifacts, 'native-saves') },
    });
    assert.equal(native.status, 0, native.stderr || native.error?.message);
    const nativeResult = JSON.parse(native.stdout);
    assert.deepEqual(nativeResult.choices, frame.choices);
    assert.equal(nativeResult.text, frame.text);
    assert.equal(nativeResult.speaker, frame.speaker);
    assert.equal(nativeResult.sharedPlayerUi, true);
    const theme = await (await fetch(`${base}/api/player-ui`)).json();
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: theme.theme.screen.width, height: theme.theme.screen.height } });
    await page.goto(`${base}/player.html?ui-preview=1`);
    await page.waitForFunction(() => typeof playerTheme !== 'undefined' && playerTheme);
    await page.evaluate(data => window.postMessage({ type: 'novel-ui-preview:theme', ...data }, location.origin), { ...theme, frame });
    await page.waitForFunction(id => document.body.dataset.previewFrame === id, frame.id);
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('#choices .choice').count(), frame.choices.length);
    assert.equal(await page.locator('#text').textContent(), frame.text);
    assert.equal(await page.locator('#speaker-text').textContent(), frame.speaker);
    const browserImage = await page.screenshot({ path: path.join(artifacts, 'browser-ui-preview.png') });
    const nativeImage = await fs.readFile(path.join(artifacts, 'native-ui-preview.png'));
    const difference = await page.evaluate(async images => {
      const decode = async encoded => {
        const image = new Image(); image.src = `data:image/png;base64,${encoded}`; await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
        const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
        return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
      };
      const a = await decode(images[0]), b = await decode(images[1]);
      if (a.width !== b.width || a.height !== b.height) return { sizeMismatch: true };
      let changed = 0;
      for (let i = 0; i < a.data.length; i += 4) if (Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2])) > 20) changed++;
      return { sizeMismatch: false, changedFraction: changed / (a.width * a.height) };
    }, [browserImage.toString('base64'), nativeImage.toString('base64')]);
    assert.equal(difference.sizeMismatch, false);
    assert.ok(difference.changedFraction < 0.02, `Native/Browser visual difference exceeds the font/edge tolerance: ${JSON.stringify(difference)}`);
    const editor = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await editor.goto(`${base}/index.html`);
    await editor.locator('[data-activity="presentation"]').click();
    await editor.locator('[data-presentation-action="player-ui"]').click();
    await editor.waitForFunction(id => document.querySelector('#ui-settings-player-preview')?.contentDocument?.body.dataset.previewFrame === id, frame.id);
    await editor.screenshot({ path: path.join(artifacts, 'editor-actual-scene.png') });
    await fs.writeFile(path.join(artifacts, 'comparison.json'), JSON.stringify({ native: nativeResult, difference, file: frame.file, line: frame.line, frame: frame.id }, null, 2));
    console.log(`PASS actual work Native/Browser/editor preview: ${frame.file}:${frame.line}, ${frame.choices.length} choices, ${(difference.changedFraction * 100).toFixed(2)}% pixels differ beyond font/edge tolerance`);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
