'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('../build/audit-tools/node_modules/playwright');
const { seedEmptyProject } = require('../tools/project-layout');

async function main() {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'novel-document-safety-'));
  const layout = seedEmptyProject(project);
  const previousRoot = process.env.NOVEL_PROJECT_ROOT;
  process.env.NOVEL_PROJECT_ROOT = project;
  const { handleApi, serveStatic } = require('../Edit/server');
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/')) await handleApi(request, response, url);
      else await serveStatic(response, url.pathname);
    } catch (error) {
      response.writeHead(500, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: error.message }));
    }
  });
  let browser;
  try {
    await fs.writeFile(path.join(layout.scenesRoot, 'other.tds'), 'scene other { wait 1 }\n');
    const notesFile = path.join(layout.settingsRoot, 'notes.txt');
    await fs.writeFile(notesFile, 'ORIGINAL NOTES\n');
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.waitForFunction(() => window.novelEditorApi?.scene() === 'main.tds');

    // Delay a real save or read while typing into the live editor.
    const race = async (action, method) => {
      await page.locator('#editor').fill('scene main { say narrator "BEFORE" }\n');
      if (method === 'GET') await page.evaluate(() => window.novelEditorApi.save());
      let release, signal;
      const gate = new Promise(resolve => { release = resolve; });
      const started = new Promise(resolve => { signal = resolve; });
      const intercept = async route => {
        if (route.request().method() === method) {
          signal();
          await gate;
        }
        await route.continue();
      };
      await page.route('**/api/scene**', intercept);
      try {
        await page.evaluate(action => {
          window.safetyNavigation = (0, eval)(action);
        }, action);
        await Promise.race([started, new Promise((_, reject) => setTimeout(() => reject(Error('navigation did not reach request')), 10000))]);
        await page.locator('#editor').fill('scene main { say narrator "AFTER_UNSAVED" }\n');
        release();
        assert.equal(await page.evaluate(() => window.safetyNavigation), false);
        assert.equal(await page.evaluate(() => window.novelEditorApi.scene()), 'main.tds');
        assert.equal(await page.evaluate(() => window.novelEditorApi.isDirty()), true);
        assert.match(await page.locator('#editor').inputValue(), /AFTER_UNSAVED/);
        assert.doesNotMatch(await fs.readFile(path.join(layout.scenesRoot, 'main.tds'), 'utf8'), /AFTER_UNSAVED/);
      } finally {
        release();
        await page.unroute('**/api/scene**', intercept);
      }
    };
    for (const action of [
      "openScene('other.tds')",
      "openSettingFile('setting/notes.txt')",
      "openAssetDocument('asset/example.png')",
      'createNewSceneDraft()',
    ]) await race(action, 'PUT');
    await race("openScene('other.tds')", 'GET');

    // New scenes save independently, and preserve edits in the previous file.
    await page.locator('#editor').fill('scene main { say narrator "PRESERVE_ME" }\n');
    assert.equal(await page.evaluate(() => createNewSceneDraft()), true);
    await page.evaluate(() => window.novelEditorApi.save());
    const firstDraft = await page.evaluate(() => window.novelEditorApi.scene());
    assert.match(firstDraft, /^chapter-new.*\.tds$/);
    assert.match(await fs.readFile(path.join(layout.scenesRoot, firstDraft), 'utf8'), /chapter-new/);
    assert.match(await fs.readFile(path.join(layout.scenesRoot, 'main.tds'), 'utf8'), /PRESERVE_ME/);

    await page.evaluate(() => openSettingFile('setting/notes.txt'));
    await page.locator('#editor').fill('UPDATED NOTES\n');
    await page.evaluate(() => createNewSceneDraft());
    await page.evaluate(() => window.novelEditorApi.save());
    const secondDraft = await page.evaluate(() => window.novelEditorApi.scene());
    assert.notEqual(secondDraft, firstDraft);
    assert.equal(await fs.readFile(notesFile, 'utf8'), 'UPDATED NOTES\n');
    assert.match(await fs.readFile(path.join(layout.scenesRoot, secondDraft), 'utf8'), /chapter-new/);

    await page.evaluate(() => openAssetDocument('asset/example.png'));
    await page.evaluate(() => createNewSceneDraft());
    assert.equal(await page.locator('#editor').evaluate(editor => editor.readOnly), false);
    await page.evaluate(() => window.novelEditorApi.save());
    assert.equal(await page.evaluate(() => window.novelEditorApi.isDirty()), false);
    console.log('PASS document safety: save/read races retain edits; new scenes preserve prior files and reset document state');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    if (previousRoot === undefined) delete process.env.NOVEL_PROJECT_ROOT;
    else process.env.NOVEL_PROJECT_ROOT = previousRoot;
    await fs.rm(project, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
