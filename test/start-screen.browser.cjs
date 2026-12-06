'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { chromium } = require('../build/audit-tools/node_modules/playwright');
const { seedEmptyProject } = require('../tools/project-layout');

async function main() {
  const root = path.resolve(__dirname, '..');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'novel-start-screen-'));
  const bootstrap = seedEmptyProject(path.join(temp, 'bootstrap'));
  const recentFile = path.join(temp, 'recent.json');
  const child = spawn(process.execPath, [path.join(root, 'Edit/server.js'), '--project', bootstrap.projectRoot], {
    cwd: root, env: { ...process.env, PORT: '0', NOVEL_TEMP_STARTUP_WORKSPACE: '1', NOVEL_EDITOR_RECENT_FILE: recentFile },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '', browser;
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  try {
    const base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(`Server did not start: ${output}`)), 30000);
      const inspect = () => {
        const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) { clearTimeout(timer); resolve(match[0]); }
      };
      child.stdout.on('data', inspect);
      child.once('exit', code => { clearTimeout(timer); reject(Error(`Server exited ${code}: ${output}`)); });
    });
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.getByText('まだ開いた作品がありません。', { exact: false }).waitFor();
    assert.equal(await page.locator('#editor').count(), 0, 'startup shows only the start screen');
    assert.equal(await page.locator('#start-guide, #guide-dialog').count(), 0);

    await page.locator('#start-open').click();
    await page.locator('#project-folder').fill(path.join(temp, 'missing'));
    await page.locator('#project-submit').click();
    await page.locator('#project-form-error').waitFor({ state: 'visible' });
    assert.match(await page.locator('#project-form-error').textContent(), /見つかりません/);
    await page.locator('#project-cancel').click();

    const occupied = path.join(temp, 'occupied');
    await fs.mkdir(occupied);
    await fs.writeFile(path.join(occupied, 'keep.txt'), 'KEEP');
    await page.locator('#start-new').click();
    await page.locator('#project-folder').fill(occupied);
    await page.locator('#project-submit').click();
    await page.locator('#project-form-error').waitFor({ state: 'visible' });
    assert.match(await page.locator('#project-form-error').textContent(), /既にファイル/);
    assert.deepEqual(await fs.readdir(occupied), ['keep.txt'], 'creation refuses to change a populated folder');

    const created = path.join(temp, '新しい物語');
    await page.locator('#project-folder').fill(created);
    await page.locator('#project-submit').click();
    await page.waitForURL('**/index.html');
    await page.waitForFunction(() => window.novelEditorApi?.scene() === 'main.tds');
    assert.equal((await page.evaluate(() => fetch('/api/project').then(response => response.json()))).projectRoot, created);
    assert.match(await fs.readFile(path.join(created, 'senario', 'main.tds'), 'utf8'), /scene main/);
    await page.locator('#editor').fill('scene main { say narrator "SAVED_BEFORE_START" }\n');
    await page.locator('[data-menu="file"]').click();
    await page.locator('[data-menu-action="start-screen"]').click();
    await page.waitForURL('**/start.html');
    await page.locator('.recent-project').first().waitFor();
    assert.match(await fs.readFile(path.join(created, 'senario', 'main.tds'), 'utf8'), /SAVED_BEFORE_START/);
    await page.locator('.recent-project').first().click();
    await page.waitForURL('**/index.html');
    await page.waitForFunction(() => document.querySelector('#editor')?.value.includes('SAVED_BEFORE_START'));

    const exampleNames = ['放課後の約束', '星降る町の郵便屋', '春のアンサンブル'];
    const projects = exampleNames.map(name => seedEmptyProject(path.join(temp, name)).projectRoot);
    await fs.writeFile(recentFile, JSON.stringify({ paths: [...projects, created] }));
    await page.goto(`${base}/start.html`);
    await page.locator('.recent-project').nth(3).waitFor();
    const screenshots = path.join(root, 'build', 'audit', 'start-screen');
    await fs.mkdir(screenshots, { recursive: true });
    await page.screenshot({ path: path.join(screenshots, 'desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'narrow layout has no horizontal overflow');
    await page.screenshot({ path: path.join(screenshots, 'mobile.png'), fullPage: true });
    await page.locator('.recent-project').first().click();
    await page.waitForURL('**/index.html');
    assert.equal((await page.evaluate(() => fetch('/api/project').then(response => response.json()))).projectRoot, projects[0]);

    const native = await browser.newPage();
    await native.addInitScript(folder => {
      window.folderCalls = 0;
      window.novelDesktop = { selectFolder: async () => { window.folderCalls++; return window.cancelFolder ? null : folder; } };
    }, created);
    await native.goto(`${base}/start.html?desktop=1&platform=darwin`);
    assert.equal(await native.evaluate(() => window.folderCalls), 0);
    await native.evaluate(() => { window.cancelFolder = true; });
    await native.locator('#start-open').click();
    assert.equal(await native.locator('#start-open').isVisible(), true, 'cancelled folder selection stays on start');
    await native.evaluate(() => { window.cancelFolder = false; });
    await native.locator('#start-new').click();
    await native.locator('#project-browse').click();
    assert.equal(await native.locator('#project-folder').inputValue(), created);
    await native.locator('#project-cancel').click();
    await native.locator('#start-open').click();
    await native.waitForURL('**/index.html?desktop=1&platform=darwin');
    assert.deepEqual(errors, []);
    console.log(`PASS start screen: empty/recent states, create/open/error/cancel, save-and-return, native bridge, responsive layout; screenshots: ${screenshots}`);
  } finally {
    if (browser) await browser.close();
    if (child.exitCode === null) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill();
    }
    await fs.rm(temp, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
