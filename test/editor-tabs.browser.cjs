'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('../build/audit-tools/node_modules/playwright');
const { seedEmptyProject } = require('../tools/project-layout');

(async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'novel-tabs-'));
  const layout = seedEmptyProject(temp);
  process.env.NOVEL_PROJECT_ROOT = temp;
  const names = Array.from({ length:30 }, (_, i) => `chapter_${String(i).padStart(2, '0')}_long_filename.tds`);
  await Promise.all(names.map((name, i) => fs.writeFile(path.join(layout.scenesRoot, name), `scene chapter_${i} { wait 1 }\n`)));
  const { handleApi, serveStatic } = require('../Edit/server');
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else await serveStatic(res, url.pathname);
    } catch (error) { res.writeHead(500); res.end(JSON.stringify({ error:error.message })); }
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ channel:'msedge', headless:true });
    const page = await browser.newPage({ viewport:{ width:1360, height:900 } });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html?scene=main.tds`);
    await page.waitForFunction(() => window.novelEditorApi?.scene() === 'main.tds');
    await page.locator('#editor-tabs .editor-tab-close').click();
    await page.waitForFunction(() => document.querySelectorAll('#editor-tabs .editor-tab').length === 0 && document.querySelector('#editor').value === '' && window.novelEditorApi.scene() === '');
    await page.waitForTimeout(900);
    assert.equal(await page.locator('#editor-tabs .editor-tab').count(), 0, 'startup restore must not reopen the last closed tab');
    await page.evaluate(() => openScene('main.tds'));
    for (const name of names.slice(0, 4)) await page.evaluate(name => openScene(name), name);
    const roomy = await page.locator('#editor-tabs .editor-tab').first().evaluate(tab => tab.getBoundingClientRect().width);
    for (const name of names.slice(4, 8)) await page.evaluate(name => openScene(name), name);
    const compressed = await page.locator('#editor-tabs .editor-tab').first().evaluate(tab => tab.getBoundingClientRect().width);
    assert.ok(compressed < roomy && compressed >= 80, `tabs shrink: ${roomy} -> ${compressed}`);
    for (const name of names.slice(8)) await page.evaluate(name => openScene(name), name);
    await page.waitForFunction(() => {
      const strip = document.querySelector('#editor-tabs').getBoundingClientRect();
      const active = document.querySelector('#editor-tabs .active').getBoundingClientRect();
      return active.left >= strip.left - 1 && active.right <= strip.right + 1;
    });
    assert.equal(await page.locator('#editor-tabs .editor-tab').count(), 31);
    const inspect = async selector => page.locator(selector).evaluate(strip => {
      const bounds = strip.getBoundingClientRect();
      return { fits:bounds.right <= innerWidth + 1, overflow:strip.scrollWidth > strip.clientWidth,
        labels:[...strip.querySelectorAll('.editor-tab-name')].every(label => label.getBoundingClientRect().width > 0),
        buttons:[...strip.querySelectorAll('.editor-tab-close')].every(button => button.getBoundingClientRect().width >= 21) };
    });
    assert.deepEqual(await inspect('#editor-tabs'), { fits:true, overflow:true, labels:true, buttons:true });
    const previous = page.locator('.editor-tabs-bar .tab-scroll').first();
    await previous.click();
    assert.ok(await page.locator('#editor-tabs').evaluate(strip => strip.scrollLeft < strip.scrollWidth - strip.clientWidth - 1));
    await page.locator('#editor-tabs').evaluate(strip => { strip.scrollLeft = 0; });
    await page.locator('#editor-tabs .editor-tab-name').first().click();
    await page.waitForFunction(() => window.novelEditorApi.scene() === 'main.tds');
    assert.equal(await page.evaluate(() => window.novelEditorApi.scene()), 'main.tds');
    await page.locator('#editor-tabs').hover();
    await page.mouse.wheel(0, 900);
    await page.waitForFunction(() => document.querySelector('#editor-tabs').scrollLeft > 0);

    for (const name of names.slice(0, 12)) await page.evaluate(name => moveTabToRight(name), name);
    await page.frameLocator('#split-frame').locator('#editor').waitFor();
    await page.setViewportSize({ width:960, height:640 });
    await page.waitForFunction(() => document.querySelector('#split-tabs').clientWidth > 0);
    assert.deepEqual(await inspect('#split-tabs'), { fits:true, overflow:true, labels:true, buttons:true });
    const output = path.join(__dirname, '..', 'build', 'audit', 'tabs');
    await fs.mkdir(output, { recursive:true });
    await page.screenshot({ path:path.join(output, 'many-tabs.png') });
    console.log('PASS tabs: 31 files, responsive compression, active reveal, arrow/wheel navigation, split panes and action sizes');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(temp, { recursive:true, force:true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
