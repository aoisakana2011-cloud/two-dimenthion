'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const { chromium } = require('../build/audit-tools/node_modules/playwright');
const { seedEmptyProject } = require('../tools/project-layout');
const { pack } = require('../tools/pack');
const { parse } = require('../Edit/dialogue-text');
const samples = require('./dialogue-samples.cjs');

(async () => {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'novel-dialogue-'));
  const layout = seedEmptyProject(projectRoot);
  const previousRoot = process.env.NOVEL_PROJECT_ROOT;
  process.env.NOVEL_PROJECT_ROOT = projectRoot;
  const source = `character guide { name = "美咲" }\nscene main {\n${samples.map((sample, index) => `say ${index % 2 ? 'guide' : 'narrator'} ${JSON.stringify(sample.source)}`).join('\n')}\n}`;
  await fs.writeFile(path.join(layout.scenesRoot, 'main.tds'), source, 'utf8');
  const { handleApi, serveStatic } = require('../Edit/server');
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/')) await handleApi(request, response, url);
      else await serveStatic(response, url.pathname);
    } catch (error) { response.writeHead(500); response.end(JSON.stringify({ error: error.message })); }
  });
  let browser;
  const artifacts = path.resolve(__dirname, '../build/audit/dialogue-text');
  await fs.mkdir(artifacts, { recursive: true });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const playerUi = await (await fetch(`${base}/api/player-ui`)).json();
    await fs.writeFile(path.join(layout.settingsRoot, 'player-ui.json'), JSON.stringify(playerUi.theme));
    const settings = await fs.readFile(layout.settingFile, 'utf8');
    await fs.writeFile(layout.settingFile, /^native_ui_theme\s*=/m.test(settings) ? settings.replace(/^native_ui_theme\s*=.*$/m, 'native_ui_theme = player-ui.json') : `${settings}\nnative_ui_theme = player-ui.json\n`);
    const packageFile = path.join(layout.buildRoot, 'dialogue.nsp.json');
    await pack(path.join(layout.scenesRoot, 'main.tds'), packageFile, { projectRoot });
    const native = spawnSync(process.env.NOVEL_NATIVE_EXE || path.resolve(__dirname, '../native/build/Release/novel_player.exe'), [packageFile, '--dialogue-smoke'], {
      encoding: 'utf8', timeout: 60000,
      env: { ...process.env, NOVEL_SCREEN_CAPTURE_DIR: artifacts, SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy' },
    });
    assert.equal(native.status, 0, native.stderr || native.error?.message);
    const nativeLines = JSON.parse(native.stdout);
    assert.equal(nativeLines.length, samples.length);
    for (let i = 0; i < samples.length; i++) {
      const document = parse(samples[i].source);
      assert.equal(nativeLines[i].text, samples[i].text);
      assert.deepEqual(nativeLines[i].glyphs, document.glyphs, `Browser/Native notation parity: ${samples[i].source}`);
      assert.deepEqual(nativeLines[i].issues, document.issues.map(issue => issue.annotation));
      assert.ok((await fs.stat(path.join(artifacts, nativeLines[i].capture))).size > 1000);
    }
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const nativePixels = await fs.readFile(path.join(artifacts, 'dialogue-1.png'));
    const message = playerUi.theme.dialog.message, dialog = playerUi.theme.dialog;
    const painted = await page.evaluate(async ({ encoded, rect }) => {
      const image = new Image(); image.src = `data:image/png;base64,${encoded}`; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
      const { data } = context.getImageData(rect.x, rect.y, rect.width, rect.height);
      let count = 0; for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 200) count++;
      return count;
    }, { encoded: nativePixels.toString('base64'), rect: { x: dialog.x + message.x, y: dialog.y + message.y, width: message.width, height: message.height } });
    assert.ok(painted > 100, `Native dialogue and ruby paint actual text pixels: ${painted}`);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/index.html`);
    await page.waitForFunction(() => document.querySelector('#scene-name')?.value === 'main.tds');
    assert.equal(await page.locator('[data-menu-action="new-aozora"], #aozora-tools').count(), 0);
    for (const method of ['GET', 'PUT']) {
      const response = await page.request.fetch(`${base}/api/aozora-document?name=novel.aozora.txt`, { method, data: method === 'PUT' ? { name: 'novel.aozora.txt', source: '' } : undefined });
      assert.equal(response.status(), 404);
    }
    await page.goto(`${base}/player.html`);
    for (let i = 0; i < samples.length; i++) {
      await page.waitForFunction(expected => {
        const clone = document.querySelector('#text')?.cloneNode(true);
        clone?.querySelectorAll('rt').forEach(node => node.remove());
        return clone?.textContent === expected && typeof document.querySelector('#next').onclick === 'function';
      }, samples[i].text);
      assert.equal(await page.locator('#speaker-text').textContent(), i % 2 ? '美咲' : '');
      if (i === 1) assert.equal(await page.locator('#text ruby').count(), 2);
      if (i === 4) assert.ok(await page.locator('#text .dialogue-bold .dialogue-italic, #text .dialogue-italic .dialogue-bold').count());
      if ([1, 4, 5, 6, 8].includes(i)) await page.screenshot({ path: path.join(artifacts, `browser-${i}.png`) });
      if (i < samples.length - 1) await page.locator('#next').click();
    }
    await page.evaluate(() => {
      userUiSettings['ui.textSpeed'] = 0;
      window.dialogueRevealProbe = revealDialogueText('｜春の空《はるのそら》です。');
    });
    await page.waitForFunction(() => document.querySelector('#text ruby') && getComputedStyle(document.querySelector('#text rt')).visibility === 'hidden');
    assert.doesNotMatch(await page.locator('#text').textContent(), /《|》|｜/);
    await page.evaluate(() => activeTextReveal());
    assert.equal(await page.locator('#text rt').textContent(), 'はるのそら');
    await page.evaluate(() => {
      gameScreenConfig.screens.dialogueLogProbe = { title: '履歴', items: [], role: 'dialogue-history', uiTree: [{ tag: 'div', attrs: { 'data-role': 'dialogue-history' }, rect: { x: 20, y: 20, width: 1200, height: 650 }, style: {}, children: [] }] };
      showGameScreen('dialogueLogProbe');
    });
    await page.locator('.history-text ruby').first().waitFor();
    assert.ok(await page.locator('.history-text .dialogue-bold').count());
    assert.ok((await page.locator('.history-text').allTextContents()).some(text => text.includes('［＃改ページ］')));
    assert.deepEqual(errors, []);
    console.log('PASS dialogue: speech/narration, reveal, ruby/decorations, history, removed manuscript workflow, Native parse and rendered captures');
  } finally {
    await browser?.close();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    if (previousRoot === undefined) delete process.env.NOVEL_PROJECT_ROOT; else process.env.NOVEL_PROJECT_ROOT = previousRoot;
    await fs.rm(projectRoot, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
