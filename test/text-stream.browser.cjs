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
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'text-stream-'));
  const layout = seedEmptyProject(root);
  process.env.NOVEL_PROJECT_ROOT = root;
  const lines = ['文字が一文字ずつ順番に表示されることを実際の再生画面で確認します。', '｜青空《あおぞら》を見上げながら、長い文章を途中で全文表示します。', '次のセリフです。'];
  const source = path.join(layout.scenesRoot, 'main.tds');
  await fs.writeFile(source, `scene main {\n${lines.map(s => `say narrator ${JSON.stringify(s)}`).join('\n')}\n}`, 'utf8');
  const artifacts = path.resolve('build/audit/text-stream');
  await fs.mkdir(artifacts, { recursive: true });
  const packageFile = path.join(layout.buildRoot, 'stream.nsp.json');
  await pack(source, packageFile, { projectRoot: root });
  const native = spawnSync(path.resolve('native/build/Release/novel_player.exe'), [packageFile, '--text-stream-smoke'], { encoding: 'utf8', timeout: 30000, env: { ...process.env, SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy', NOVEL_SCREEN_CAPTURE_DIR: artifacts } });
  assert.equal(native.status, 0, native.stderr || native.error?.message);
  const reports = JSON.parse(native.stdout);
  assert.equal(reports.length, 2);
  assert.equal(reports[0].counts.at(-1).count, reports[0].total);
  assert.ok(reports[0].elapsed >= (reports[0].total - 1) * 12);
  assert.ok(reports[0].counts.length > 5);
  assert.ok(reports[1].interrupted);
  assert.ok(reports[1].counts.at(-1).count < reports[1].total);
  for (const report of reports) { assert.equal(report.advancePending, false); assert.equal(report.revealReset, true); }
  const { handleApi, serveStatic } = require('../Edit/server');
  const server = http.createServer(async (req, res) => {
    try { const url = new URL(req.url, 'http://localhost'); if (url.pathname.startsWith('/api/')) await handleApi(req, res, url); else await serveStatic(res, url.pathname); }
    catch (e) { res.writeHead(500); res.end(e.message); }
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(`http://127.0.0.1:${server.address().port}/player.html`);
    await page.waitForFunction(() => document.querySelector('#text')?.dataset.streaming === 'true');
    const partial = await page.locator('#text [data-stream-index]').evaluateAll(nodes => nodes.filter(n => n.style.visibility === 'visible').length);
    assert.ok(partial > 0 && partial < Array.from(lines[0]).length);
    await page.screenshot({ path: path.join(artifacts, 'browser-partial.png') });
    await page.waitForFunction(() => !document.querySelector('#text').dataset.streaming && typeof document.querySelector('#next').onclick === 'function');
    assert.equal(await page.locator('#text').textContent(), lines[0]);
    await page.evaluate(() => { userUiSettings['ui.textSpeed'] = 0; });
    await page.locator('#next').click();
    await page.waitForFunction(() => document.querySelector('#text ruby rt') && getComputedStyle(document.querySelector('#text rt')).visibility === 'hidden');
    const width = await page.locator('#text ruby').evaluate(n => n.getBoundingClientRect().width);
    await page.locator('#next').click();
    await page.waitForFunction(() => !document.querySelector('#text').dataset.streaming);
    assert.equal(await page.locator('#text rt').textContent(), 'あおぞら');
    assert.ok(Math.abs(width - await page.locator('#text ruby').evaluate(n => n.getBoundingClientRect().width)) < 0.5);
    assert.match(await page.locator('#text').textContent(), /長い文章/);
    await page.screenshot({ path: path.join(artifacts, 'browser-full.png') });
    await page.locator('#next').click();
    await page.waitForFunction(() => document.querySelector('#text').textContent === '次のセリフです。' && document.querySelector('#text').dataset.streaming === 'true');
    console.log(JSON.stringify({ native: reports, browser: 'partial reveal, ruby layout, click completion and next-line advance passed' }));
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); await fs.rm(root, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
