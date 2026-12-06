'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('../build/audit-tools/node_modules/playwright');
const { seedEmptyProject } = require('../tools/project-layout');

async function main() {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'novel-activity-bar-'));
  const previousProjectRoot = process.env.NOVEL_PROJECT_ROOT;
  const layout = seedEmptyProject(projectRoot);
  await fs.mkdir(path.join(layout.assetsRoot, 'ui'), { recursive: true });
  await fs.copyFile(path.resolve(__dirname, '../Title/asset/ui/choice-romance.png'), path.join(layout.assetsRoot, 'ui', 'preview-button.png'));
  const screenFixturePath = path.join(layout.settingsRoot, 'game-screens.json');
  const screenFixture = JSON.parse(await fs.readFile(screenFixturePath, 'utf8'));
  Object.assign(screenFixture.screens.title.items[0], { image: 'ui/preview-button.png', hoverImage: 'ui/preview-button.png', display: 'image' });
  await fs.writeFile(screenFixturePath, JSON.stringify(screenFixture));
  await fs.writeFile(path.join(layout.scenesRoot, 'other.tds'), 'scene other { wait 1 }\n');
  process.env.NOVEL_PROJECT_ROOT = projectRoot;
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
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 800, height: 250 } });
    const pageErrors = []; page.on('pageerror', error => pageErrors.push(error.message));
    await page.addInitScript(() => { window.presentationErrors = []; window.addEventListener('error', event => window.presentationErrors.push(event.message)); });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#editor').waitFor();
    await page.waitForFunction(() => document.querySelector('#editor')?.value.includes('screen title'));

    const geometry = await page.evaluate(() => {
      const bar = document.querySelector('.activity-bar');
      const buttons = [...bar.querySelectorAll('.activity-button')];
      const screen = bar.querySelector('[data-activity="presentation"]');
      const flow = bar.querySelector('[data-activity="flow"]');
      const spacer = bar.querySelector('.activity-spacer');
      return {
        buttonHeights: buttons.map(button => button.getBoundingClientRect().height),
        separateThemeIcon: Boolean(bar.querySelector('[data-activity="ui-settings"]')),
        screenBeforeSpacer: Boolean(screen.compareDocumentPosition(spacer) & Node.DOCUMENT_POSITION_FOLLOWING),
        screenAfterFlow: Boolean(flow.compareDocumentPosition(screen) & Node.DOCUMENT_POSITION_FOLLOWING),
        screenVisible: screen.getBoundingClientRect().height > 0 && getComputedStyle(screen).display !== 'none',
      };
    });
    assert.deepEqual(geometry.buttonHeights, [48, 48, 48, 48], 'activity icons keep the same fixed size in a short window');
    assert.equal(geometry.separateThemeIcon, false, 'Player UI Theme has no separate activity icon');
    assert.equal(geometry.screenBeforeSpacer, true, 'screen settings stay in the upper pinned activity group');
    assert.equal(geometry.screenAfterFlow, true, 'screen settings follow the main navigation icons');
    assert.equal(geometry.screenVisible, true);

    await page.setViewportSize({ width:1360, height:900 });
    await page.evaluate(() => { window.originalMenu = document.querySelector('.menu-bar'); window.originalActivity = document.querySelector('.activity-bar'); });
    await page.locator('[data-menu="help"]').click();
    await page.locator('[data-menu-action="syntax"]').click();
    await page.locator('.guide-book-entry').first().waitFor();
    const currentHelp = await page.locator('.language-guide').textContent();
    await page.locator('.guide-close').click();
    await page.locator('#editor').fill('scene main {\n say narrator "KEEP_UNSAVED"\n choice "Actual preview prompt" {\n "First" { wait 1 }\n "Second" { wait 1 }\n }\n}');
    await page.locator('[data-activity="flow"]').click();
    const flowContent = page.frameLocator('#scene-flow-frame');
    await flowContent.locator('#graph').waitFor();
    await flowContent.locator('.flow-node').first().waitFor();
    const inspectPanel = () => page.locator('#scene-flow-frame').evaluate(frame => {
      const doc = frame.contentDocument;
      const filters = doc.querySelector('.flow-filters').getBoundingClientRect();
      const panel = doc.querySelector('.flow-test-panel').getBoundingClientRect();
      const legend = doc.querySelector('.legend').getBoundingClientRect();
      return { filtersAbovePanel:filters.bottom <= panel.top, legendBelowPanel:legend.top >= panel.bottom, readyHidden:doc.querySelector('#status').hidden };
    });
    assert.deepEqual(await inspectPanel(), { filtersAbovePanel:true, legendBelowPanel:true, readyHidden:true }, 'Flow controls and load status do not overlap the test panel');
    await page.setViewportSize({ width:960, height:400 });
    assert.deepEqual(await inspectPanel(), { filtersAbovePanel:true, legendBelowPanel:true, readyHidden:true }, 'short windows preserve panel order using scrolling');
    await page.setViewportSize({ width:1360, height:900 });
    await fs.mkdir(path.join(__dirname, '..', 'build', 'audit', 'shared-workbench'), { recursive:true });
    await page.screenshot({ path:path.join(__dirname, '..', 'build', 'audit', 'shared-workbench', 'flow.png') });
    assert.equal(await flowContent.locator('.menu-bar, .activity-bar').count(), 0, 'Flow has no duplicated navigation');
    assert.equal(await page.evaluate(() => window.originalMenu === document.querySelector('.menu-bar') && window.originalActivity === document.querySelector('.activity-bar')), true, 'views keep the same menu and activity DOM');
    await page.locator('[data-menu="help"]').click();
    await page.locator('[data-menu-action="syntax"]').click();
    await page.locator('.guide-book-entry').first().waitFor();
    assert.equal(await page.locator('.language-guide').textContent(), currentHelp, 'Flow uses the current editor help renderer');
    assert.equal(await page.locator('#scene-flow-host').isVisible(), true, 'Help opens above Flow without changing views');
    await page.locator('.guide-close').click();
    await page.locator('[data-activity="search"]').click();
    await page.waitForFunction(() => document.querySelector('.sidebar')?.classList.contains('search-mode') && document.querySelector('#scene-flow-host')?.hidden);
    await page.locator('[data-activity="flow"]').click();
    await page.locator('[data-activity="presentation"]').click();
    await page.waitForFunction(() => document.querySelector('.sidebar')?.classList.contains('presentation-mode') && document.querySelector('#scene-flow-host')?.hidden);
    await page.locator('[data-activity="explorer"]').click();
    assert.match(await page.locator('#editor').inputValue(), /KEEP_UNSAVED/);
    assert.equal(await page.evaluate(() => window.novelEditorApi.isDirty()), true);
    await page.evaluate(() => openScene('other.tds'));
    await page.evaluate(() => openScene('main.tds'));
    assert.equal(await page.evaluate(() => moveTabToRight('other.tds')), true);
    await page.frameLocator('#split-frame').locator('#editor').waitFor();
    assert.match(await page.locator('#split-frame').getAttribute('src'), /^\/index\.html\?embedded=1/);
    await page.frameLocator('#split-frame').locator('#editor').evaluate(editor => {
      if (!editor) throw Error('split editor must use the real editor');
    });
    await page.evaluate(() => closeSplit(true));
    await page.goto(`http://127.0.0.1:${server.address().port}/flow.html?desktop=1`);
    await page.waitForURL('**/index.html?desktop=1&view=flow');
    await page.frameLocator('#scene-flow-frame').locator('#graph').waitFor();
    assert.equal(await page.locator('[data-menu="help"]').count(), 1, 'direct Flow links enter the same workbench');
    await page.locator('[data-activity="presentation"]').click();

    const screenButton = page.locator('[data-activity="presentation"]');
    await screenButton.click();
    await page.waitForFunction(() => document.querySelector('[data-activity="presentation"]')?.classList.contains('active') && document.querySelector('.sidebar')?.classList.contains('presentation-mode'));
    await page.locator('[data-presentation-action="player-ui"]').click();
    await page.locator('#ui-settings-page').waitFor({ state: 'visible' });
    assert.equal(await screenButton.getAttribute('class').then(value => value.includes('active')), true, 'the combined screen settings icon remains active while Player UI Theme is open');
    await page.locator('[data-activity="explorer"]').click();
    assert.equal(await screenButton.isVisible(), true, 'screen settings icon remains available after changing activities');
    await screenButton.click();
    await page.locator('[data-presentation-action="game-screens"]').click();
    const screens = page.locator('.game-screen-settings');
    await screens.waitFor({ state: 'visible' });
    const screenBounds = await screens.boundingBox();
    assert.ok(screenBounds.width > 1200 && screenBounds.height > 800, 'Title / Menu uses the full workbench');
    assert.equal(await screens.getAttribute('aria-modal'), null, 'screen editing does not lock the shared navigation behind a modal');
    await screens.locator('.presentation-screen-nav button').first().click();
    const imageButtonStyle = await screens.locator('.game-screen-preview-button').first().evaluate(button => {
      const style = getComputedStyle(button);
      return { size: style.backgroundSize, position: style.backgroundPosition, repeat: style.backgroundRepeat };
    });
    assert.deepEqual(imageButtonStyle, { size: '100% 100%', position: '50% 50%', repeat: 'no-repeat' }, 'preview fits the whole image into the configured button size instead of cropping at intrinsic size');
    await screens.locator('.game-screen-preview-button').first().hover();
    assert.equal(await screens.locator('.game-screen-preview-button').first().evaluate(button => getComputedStyle(button).backgroundSize), '100% 100%', 'dialog hover styles do not reset image scaling');
    const titleField = screens.locator('label').filter({ hasText: '画面タイトル' }).locator('input');
    const originalTitle = await titleField.inputValue();
    await titleField.fill('Full screen title');
    await screens.getByRole('button', { name: '保存', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.game-screen-status')?.textContent.includes('保存しました'));
    const savedScreens = await (await page.request.get(`http://127.0.0.1:${server.address().port}/api/game-screens`)).json();
    assert.equal(savedScreens.screens.screens.title.title, 'Full screen title');
    await titleField.fill(originalTitle);
    await screens.getByRole('button', { name: '元に戻す', exact: true }).click();
    assert.equal(await titleField.inputValue(), 'Full screen title', 'revert returns to the saved screen draft');
    await titleField.fill('Retained draft');
    await page.screenshot({ path: path.join(__dirname, '..', 'build', 'audit', 'shared-workbench', 'title-menu-editor.png') });
    await screenButton.click();
    await page.locator('[data-presentation-action="project-settings"]').click();
    await page.getByRole('region', { name: 'Scene Effects Editor', exact: true }).waitFor();
    assert.equal(await screens.isVisible(), false);
    assert.equal(await page.locator('.project-settings').count(), 0, 'Scene Effects opens its own full screen editor instead of Project Settings');
    await page.locator('[data-ui-settings-section="audio"]').click();
    assert.ok(await page.locator('#ui-settings-fields input').count());
    const bgmField = page.locator('#ui-settings-fields input[type="range"]').first();
    await bgmField.evaluate(element => { element.value = '0.7'; element.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.locator('#ui-settings-save').click();
    await page.waitForFunction(() => document.querySelector('#ui-settings-dirty')?.hidden === true);
    const savedEffects = await (await page.request.get(`http://127.0.0.1:${server.address().port}/api/player-ui`)).json();
    assert.equal(savedEffects.theme.audio.bgm, 0.7, 'Scene Effects saves through the shared Player UI Theme');
    await page.locator('[data-ui-settings-section="layers"]').click();
    assert.equal(await page.locator('[data-ui-settings-section="dialog"]').isVisible(), false);
    await page.screenshot({ path: path.join(__dirname, '..', 'build', 'audit', 'shared-workbench', 'scene-effects-editor.png') });
    await screenButton.click();
    await page.locator('[data-presentation-action="player-ui"]').click();
    await page.getByRole('region', { name: 'UI Theme Editor', exact: true }).waitFor();
    assert.equal(await page.locator('[data-ui-settings-section="dialog"]').isVisible(), true, 'returning to UI editing restores its categories');
    await page.waitForFunction(() => document.querySelector('#ui-settings-player-preview')?.contentWindow?.innerWidth === 1280);
    assert.equal(await page.locator('#ui-settings-player-preview').evaluate(frame => frame.contentWindow.innerHeight), 720, 'preview renders at the actual authored resolution before scaling');
    await page.locator('[data-ui-settings-section="controls"]').click();
    for (const action of ['Save', 'Load']) {
      await page.getByRole('combobox', { name: action + '：非アクティブ時の画像に使用する画像', exact: true }).selectOption('ui/preview-button.png');
      await page.getByRole('combobox', { name: action + '：アクティブ時の画像に使用する画像', exact: true }).selectOption('ui/preview-button.png');
      await page.getByRole('combobox', { name: action + 'ボタンの表示', exact: true }).selectOption('image');
    }
    await page.waitForFunction(() => {
      const buttons = [...document.querySelector('#ui-settings-player-preview').contentDocument.querySelectorAll('.player-control-button')];
      return buttons.length === 2 && buttons.every(button => button.style.backgroundImage.includes('preview-button.png') && button.querySelector('span').hidden);
    });
    await page.screenshot({ path: path.join(__dirname, '..', 'build', 'audit', 'shared-workbench', 'save-load-image-settings.png') });
    await page.locator('[data-ui-settings-section="choices"]').click();
    assert.deepEqual(await page.locator('.ui-choice-group legend').allTextContents(), ['一覧の配置', 'ボタンの見た目', 'ボタン内の文字']);
    assert.match(await page.locator('.ui-choice-group').first().textContent(), /画面の左上/);
    assert.match(await page.locator('.ui-choice-group').last().textContent(), /各ボタンの左上/);
    await page.locator('[data-setting-path="choices.x"] input').fill('182');
    await page.waitForFunction(() => {
      const doc = document.querySelector('#ui-settings-player-preview')?.contentDocument;
      return parseFloat(doc?.querySelector('#choices')?.style.left) + parseFloat(doc?.querySelector('#dialogue')?.style.left) === 182;
    });
    await page.getByRole('slider', { name: '選択肢の文字の不透明度', exact: true }).evaluate(node => { node.value = '50'; node.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.equal(await page.locator('.ui-choice-opacity output').textContent(), '50%');
    const inactiveImage = page.getByRole('combobox', { name: '非アクティブ時の画像に使用する画像', exact: true });
    const activeImage = page.getByRole('combobox', { name: 'アクティブ時の画像に使用する画像', exact: true });
    await inactiveImage.selectOption('ui/preview-button.png');
    await activeImage.selectOption('ui/preview-button.png');
    await page.waitForFunction(() => [...document.querySelectorAll('.ui-choice-image-preview img')].every(image => image.complete && image.naturalWidth > 0));
    await activeImage.selectOption('');
    assert.equal(await page.locator('[data-image-state="image"] img').getAttribute('src'), await page.locator('[data-image-state="activeImage"] img').getAttribute('src'), 'blank active image previews the inactive image fallback');
    await page.locator('[data-image-state="image"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(__dirname, '..', 'build', 'audit', 'shared-workbench', 'choice-inspector.png') });
    await page.locator('[data-ui-settings-section="advanced"]').click();
    const choiceDraft = JSON.parse(await page.locator('#ui-settings-json').inputValue());
    assert.equal(choiceDraft.choices.x, 182);
    assert.equal(choiceDraft.choices.text.color[3], 128);
    assert.equal(choiceDraft.choices.image, 'ui/preview-button.png');
    assert.equal(choiceDraft.choices.activeImage, '');
    assert.ok(choiceDraft.controls.buttons.every(button => button.image === 'ui/preview-button.png' && button.hoverImage === 'ui/preview-button.png' && button.display === 'image'));
    const themeEditor = page.locator('#ui-settings-json');
    assert.ok(await page.locator('#ui-settings-json-highlight .hl-property').count() > 5, 'JSON property syntax is highlighted');
    assert.ok(await page.locator('#ui-settings-json-highlight .hl-number').count() > 5, 'JSON numbers are highlighted');
    const originalJson = await themeEditor.inputValue();
    await themeEditor.fill('{\n  "probe": true,\n  "text": "<script>literal</script>"\n}');
    assert.equal(await page.locator('#ui-settings-json-highlight script').count(), 0, 'highlighted strings cannot become HTML');
    assert.equal(await page.locator('#ui-settings-json-highlight .hl-keyword').textContent(), 'true');
    await themeEditor.fill('{ invalid');
    assert.equal(await page.locator('#ui-settings-error').isVisible(), true);
    assert.equal(await page.locator('#ui-settings-save').isDisabled(), true);
    await themeEditor.fill(originalJson);
    await themeEditor.press('Control+Home');
    await themeEditor.press('ArrowRight');
    await themeEditor.press('Enter');
    assert.ok((await themeEditor.inputValue()).startsWith('{\n  \n'), 'Enter indents inside an object');
    await themeEditor.press('Tab');
    assert.ok((await themeEditor.inputValue()).startsWith('{\n    \n'), 'Tab inserts two spaces');
    await themeEditor.fill(originalJson);
    await themeEditor.evaluate(node => { node.scrollTop = 100; node.dispatchEvent(new Event('scroll')); });
    assert.equal(await page.locator('#ui-settings-json-highlight').evaluate(node => node.scrollTop), await themeEditor.evaluate(node => node.scrollTop));
    await page.screenshot({ path: path.join(__dirname, '..', 'build', 'audit', 'shared-workbench', 'advanced-json-editor.png') });
    const updatedTheme = JSON.parse(await themeEditor.inputValue());
    Object.assign(updatedTheme.dialog, { x: 100, y: 500, width: 1000, height: 180, image: 'ui/preview-button.png' });
    Object.assign(updatedTheme.dialog.message, { x: 32, y: 48, width: 850, height: 110, size: 28, color: [220, 180, 140, 128] });
    Object.assign(updatedTheme.choices, { x: 200, y: 180, width: 600, itemHeight: 72, gap: 12, image: 'ui/preview-button.png', activeImage: '' });
    Object.assign(updatedTheme.choices.text, { x: 12, y: 8, width: 550, height: 52, size: 24, color: [240, 220, 180, 128] });
    await themeEditor.fill(JSON.stringify(updatedTheme));
    await page.waitForFunction(() => document.querySelector('#ui-settings-player-preview')?.contentDocument?.querySelector('#choices .choice')?.style.height === '72px');
    const previewGeometry = await page.locator('#ui-settings-player-preview').evaluate(frame => {
      const doc = frame.contentDocument, body = doc.querySelector('#text'), choice = doc.querySelector('#choices .choice');
      return { bodyWidth: body.style.width, bodySize: body.style.fontSize, bodyColor: body.style.color, dialogImage: getComputedStyle(doc.querySelector('#dialogue'), '::before').backgroundImage, choiceImage: choice.style.backgroundImage, choiceHeight: choice.style.height, gap: choice.style.marginBottom, labelWidth: choice.querySelector('img').style.width, labelSize: choice.style.fontSize };
    });
    assert.equal(previewGeometry.bodyWidth, '850px'); assert.equal(previewGeometry.bodySize, '28px');
    assert.match(previewGeometry.bodyColor, /^rgba\(220, 180, 140, 0\.5/);
    assert.match(previewGeometry.dialogImage, /preview-button\.png/);
    assert.match(previewGeometry.choiceImage, /preview-button\.png/, 'normal artwork remains visible when no selected artwork is set');
    assert.equal(previewGeometry.gap, '12px'); assert.equal(previewGeometry.labelWidth, '550px'); assert.equal(previewGeometry.labelSize, '24px');
    await page.screenshot({ path: path.join(__dirname, '..', 'build', 'audit', 'shared-workbench', 'dialogue-choice-theme.png') });
    await page.locator('#ui-settings-save').click();
    await page.waitForFunction(() => document.querySelector('#ui-settings-dirty')?.hidden === true);
    await screenButton.click();
    await page.locator('[data-presentation-action="game-screens"]').click();
    assert.equal(await titleField.inputValue(), 'Retained draft', 'activity switches preserve an unsaved screen draft');
    await screens.getByRole('button', { name: '元に戻す', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.game-screen-player-preview')?.contentDocument?.querySelector('.game-screen-title')?.textContent === 'Full screen title');
    await page.screenshot({ path: path.join(__dirname, '..', 'build', 'audit', 'shared-workbench', 'title-menu-editor.png') });
    await page.setViewportSize({ width: 960, height: 600 });
    assert.ok((await screens.locator('.game-screen-preview').boundingBox()).height > 100, 'the preview stays usable in a smaller window');
    assert.equal(await screens.getByRole('button', { name: '保存', exact: true }).isVisible(), true);
    await page.waitForFunction(() => {
      const button = document.querySelector('.game-screen-preview-button');
      return button && Math.abs(button.getBoundingClientRect().height - Number.parseFloat(button.style.height)) < 1;
    });
    await fs.writeFile(path.join(layout.scenesRoot, 'main.tds'), 'screen title\nscene main { say narrator "Playback body" }\n');
    const player = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await player.goto(`http://127.0.0.1:${server.address().port}/player.html`);
    await player.waitForFunction(() => typeof gameScreenConfig !== 'undefined' && gameScreenConfig?.screens?.title);
    const playerButton = player.locator('#screen-overlay .game-screen-image-button').first();
    await playerButton.waitFor();
    assert.equal(await playerButton.evaluate(button => getComputedStyle(button).backgroundSize), imageButtonStyle.size, 'actual playback and preview use the same image scaling');
    assert.equal(await playerButton.evaluate(button => button.style.width), '300px');
    const previewWindow = page.frames().find(frame => frame.url().includes('screen-preview=1'));
    assert.ok(previewWindow, 'screen preview uses the actual Player document');
    const previewViewport = await previewWindow.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    await player.setViewportSize(previewViewport);
    const measureScreen = () => {
      const stage = document.querySelector('#stage'), rect = stage.getBoundingClientRect(), scale = rect.width / stage.offsetWidth;
      return [...document.querySelectorAll('#screen-overlay .game-screen-button')].map(button => {
        const bounds = button.getBoundingClientRect(), style = getComputedStyle(button);
        return { x: Math.round((bounds.x - rect.x) / scale), y: Math.round((bounds.y - rect.y) / scale), width: Math.round(bounds.width / scale), height: Math.round(bounds.height / scale), image: style.backgroundImage, size: style.backgroundSize, font: style.fontSize };
      });
    };
    assert.deepEqual(await previewWindow.evaluate(measureScreen), await player.evaluate(measureScreen), 'preview and actual Player share image, geometry and text rendering');
    await previewWindow.locator('body').screenshot({ path: path.join(__dirname, '..', 'build', 'audit', 'shared-workbench', 'matched-preview.png') });
    await player.screenshot({ path: path.join(__dirname, '..', 'build', 'audit', 'shared-workbench', 'matched-player.png') });
    for (const viewport of [{ width: 960, height: 600 }, { width: 600, height: 960 }, { width: 1280, height: 720 }]) {
      await player.setViewportSize(viewport);
      await player.waitForFunction(() => {
        const stage = document.querySelector('#stage');
        const rect = stage.getBoundingClientRect();
        return rect.left >= -1 && rect.top >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1;
      });
    }
    await playerButton.click();
    await player.waitForFunction(() => document.querySelector('#text')?.textContent === 'Playback body' && !document.querySelector('#text').dataset.streaming && typeof document.querySelector('#next').onclick === 'function');
    await player.evaluate(() => {
      document.querySelector('#screen-overlay').hidden = true;
      window.choiceThemeProbe = runtime.host.choice('Choose', ['First', 'Second']);
    });
    const realChoice = player.locator('#choices .choice').first();
    await realChoice.waitFor();
    assert.equal(await realChoice.evaluate(button => button.style.height), previewGeometry.choiceHeight);
    assert.equal(await realChoice.evaluate(button => button.querySelector('img').style.width), previewGeometry.labelWidth);
    assert.equal(await player.locator('#text').evaluate(element => element.style.fontSize), previewGeometry.bodySize);
    await player.evaluate(() => applyPlayerUi(playerTheme.path, { ...playerTheme, choices: { ...playerTheme.choices, itemHeight: 74 } }));
    assert.equal(await realChoice.evaluate(button => button.style.height), '74px', 'already-visible choices update when the theme changes');
    await realChoice.click();
    assert.equal(await player.evaluate(() => window.choiceThemeProbe), 0, 'theme changes preserve the normal choice action');
    await player.close();
    assert.deepEqual(pageErrors, [], 'presentation editors do not emit browser runtime errors');
    assert.deepEqual(await page.evaluate(() => window.presentationErrors), [], 'layout changes do not emit ResizeObserver errors');
    console.log('PASS activity bar and full screen presentation editors: shared navigation, Title/Menu save and revert, Scene Effects categories, UI mode restoration');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
    if (previousProjectRoot === undefined) delete process.env.NOVEL_PROJECT_ROOT;
    else process.env.NOVEL_PROJECT_ROOT = previousProjectRoot;
    await fs.rm(projectRoot, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

