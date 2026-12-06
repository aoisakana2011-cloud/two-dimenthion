'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const { chromium } = require('../build/audit-tools/node_modules/playwright');
const { pack } = require('../tools/pack');
(async () => {
  const root = path.resolve('Title'); process.env.NOVEL_PROJECT_ROOT = root;
  const out = path.resolve('build/audit/game-screens-design'); await fs.mkdir(out, { recursive: true });
  const packageFile = path.join(out, 'package/main.nsp.json');
  await pack(path.join(root, 'senario/main.tds'), packageFile, { projectRoot: root });
  // The existing Native render diagnostic seeds its story frame with this image.
  const backdrop = 'ui/backgrounds/spring-ensemble-key-visual.jpg';
  await fs.mkdir(path.join(out, 'package/asset/ui/backgrounds'), { recursive: true });
  await fs.copyFile(path.join(root, 'asset', backdrop), path.join(out, 'package/asset', backdrop));
  const nativeOut = path.join(out, 'native'); await fs.mkdir(nativeOut, { recursive: true });
  const native = spawnSync(path.resolve('native/build/Release/novel_player.exe'), [packageFile, '--screen-render-smoke'], { encoding: 'utf8', timeout: 60000, windowsHide: true, env: { ...process.env, SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy', NOVEL_SCREEN_CAPTURE_DIR: nativeOut, NOVEL_SAVE_ROOT: path.join(out, 'saves') } });
  assert.equal(native.status, 0, native.stderr || native.error?.message);
  const report = JSON.parse(native.stdout);
  assert.equal(report.count, 11);
  const { handleApi, serveStatic } = require('../Edit/server');
  const server = http.createServer(async (req, res) => { try { const url = new URL(req.url, 'http://localhost'); if (url.pathname.startsWith('/api/')) await handleApi(req, res, url); else await serveStatic(res, url.pathname); } catch(e) { res.writeHead(500); res.end(e.message); } });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }); const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/player.html`);
    await page.waitForFunction(() => activeGameScreen === 'title');
    const names = await page.evaluate(() => Object.keys(gameScreenConfig.screens));
    for (const name of names) {
      await page.evaluate(name => showGameScreen(name, { push: false }), name);
      await page.evaluate(() => document.fonts.ready);
      const bounds = await page.locator('#screen-overlay [data-action]').evaluateAll(nodes => nodes.filter(n => n.getBoundingClientRect().width).map(n => ({ label: n.getAttribute('aria-label') || n.textContent, x:n.getBoundingClientRect().x,y:n.getBoundingClientRect().y,r:n.getBoundingClientRect().right,b:n.getBoundingClientRect().bottom })));
      for (const b of bounds) assert.ok(b.x >= -1 && b.y >= -1 && b.r <= 1281 && b.b <= 721, `${name} control outside canvas: ${JSON.stringify(b)}`);
      await page.screenshot({ path: path.join(out, `${name}.png`) });
    }
    await page.evaluate(() => showGameScreen('title', { push: false }));
    await page.locator('#screen-overlay [data-target="system"]').click();
    await page.waitForFunction(() => activeGameScreen === 'system');
    const effects = page.locator('#screen-overlay [data-setting="ui.effects"]');
    if (await effects.count()) { const before = await effects.isChecked(); await effects.click(); assert.equal(await effects.isChecked(), !before); }
    await page.locator('#screen-overlay [data-target="sound"]').click();
    await page.waitForFunction(() => activeGameScreen === 'sound');
    await page.evaluate(() => showGameScreen('title', { push: false }));
    await page.locator('#title-start').click();
    await page.waitForFunction(() => !activeGameScreen && currentExecution?.line && !document.querySelector('#text').dataset.streaming);
    const savedText = await page.locator('#text').textContent();
    await page.evaluate(() => showGameScreen('save', { push: false }));
    await page.locator('.save-slot').first().click();
    await page.locator('[data-action="slot-commit"]').click();
    await page.waitForFunction(() => !!readSaveSlot(0));
    await page.screenshot({ path: path.join(out, 'save-with-record.png') });
    await page.evaluate(() => showGameScreen('load', { push: false }));
    await page.locator('.save-slot').first().click();
    await page.locator('[data-action="slot-commit"]').click();
    await page.waitForFunction(expected => !activeGameScreen && document.querySelector('#text').textContent === expected, savedText);
    assert.deepEqual(errors, []);
    console.log(`PASS ${names.length} HTML screens: Browser/Native captures, canvas bounds, Title navigation, settings and actual save/load`);
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(e => { console.error(e); process.exitCode = 1; });
