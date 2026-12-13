/* Local-only editor server. Project data is separate from editor files. */
const http = require('node:http');
const { spawn } = require('node:child_process');
const { compileProject, resolveProjectScript, projectContext, inside, isStandardLibraryInclude, listStandardLibrary, readStandardLibraryFile } = require('../tools/project');
const { pack } = require('../tools/pack');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { readRecentProjects, rememberProject } = require('./recent-projects');
const { ProjectChangeTracker } = require('./project-changes');
const { defaultGameScreens, validateGameScreens, withSaveLoadScreens } = require('./game-screens');
const screenDocumentCompiler = require('./screen-document');
const { DEFAULT_PRESENTATION_DEFAULTS } = require('./runtime');
const NovelDialogueText = require('./dialogue-text');
const projectFileLock = require('@bybrave/proper-lockfile2');
const { createProjectLockFs } = require('./project-lock-fs');
const DEFAULT_CANVAS = screenDocumentCompiler.DEFAULT_CANVAS;

const EDIT_ROOT = __dirname;
const REPO_ROOT = path.resolve(EDIT_ROOT, '..');
const { projectLayout, projectOption, looksLikeProject, seedEmptyProject, parseSettings, settingTemplate, assertProjectSettingFile } = require('../tools/project-layout');
const { readStaticVariables } = require('../tools/static-variables');
let layout = projectLayout(projectOption(require.main === module ? process.argv.slice(2) : []));
let PROJECT_ROOT = layout.projectRoot;
let SCENES_ROOT = layout.scenesRoot;
let SETTINGS_ROOT = layout.settingsRoot;
let SETTING_FILE = layout.settingFile;
let DATA_ROOT = layout.dataRoot;
let ASSETS_ROOT = layout.assetsRoot;
let NATIVE_PACKAGES_ROOT = layout.buildRoot;
const CATALOG_FILE = path.join(EDIT_ROOT, 'catalog.txt');
const { nativeExecutable } = require('../tools/native-paths');
const NATIVE_EXE = nativeExecutable(REPO_ROOT, 'novel_player');
const IMAGE_CHECK_EXE = nativeExecutable(REPO_ROOT, 'check_image');
let nativeBuildInFlight = null;
const nativeDebugPlayers = new Map();

function bindLayout(root) {
  layout = projectLayout(root);
  PROJECT_ROOT = layout.projectRoot;
  SCENES_ROOT = layout.scenesRoot;
  SETTINGS_ROOT = layout.settingsRoot;
  SETTING_FILE = layout.settingFile;
  DATA_ROOT = layout.dataRoot;
  ASSETS_ROOT = layout.assetsRoot;
  NATIVE_PACKAGES_ROOT = layout.buildRoot;
  return layout;
}
const INITIAL_PORT = Number(process.env.PORT || 4173);
const MAX_PORT_ATTEMPTS = 10;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['.tds']);
const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};
const HIDDEN_BROWSE = new Set(['$recycle.bin', 'system volume information', 'node_modules']);
const { DEFAULT_PLAYER_UI_THEME } = require('../shared/player-ui-defaults');

function validatePlayerUiTheme(theme) {
  const ids = new Set(['', ...require('../shared/font-catalog').fonts.map(font => font.id)]);
  for (const id of [theme?.font, theme?.dialog?.message?.font, theme?.dialog?.nameplate?.text?.font, theme?.choices?.text?.font]) {
    if (id !== undefined && !ids.has(id)) throw Error('Unknown player font');
  }
  const geometry = [
    [['screen', 'width'], 320, 4096], [['screen', 'height'], 180, 4096],
    [['screen', 'backdrop', 'bottomFog', 'height'], 0, 4096],
    [['dialog', 'x'], -32768, 32768], [['dialog', 'y'], -32768, 32768],
    [['dialog', 'width'], 1, 8192], [['dialog', 'height'], 1, 8192],
    [['dialog', 'message', 'x'], -32768, 32768], [['dialog', 'message', 'y'], -32768, 32768],
    [['dialog', 'message', 'width'], 1, 8192], [['dialog', 'message', 'height'], 1, 8192], [['dialog', 'message', 'size'], 1, 512],
    [['dialog', 'nameplate', 'x'], -32768, 32768], [['dialog', 'nameplate', 'y'], -32768, 32768],
    [['dialog', 'nameplate', 'width'], 1, 8192], [['dialog', 'nameplate', 'height'], 1, 8192],
    [['dialog', 'nameplate', 'text', 'x'], -32768, 32768], [['dialog', 'nameplate', 'text', 'y'], -32768, 32768],
    [['dialog', 'nameplate', 'text', 'width'], 1, 8192], [['dialog', 'nameplate', 'text', 'height'], 1, 8192], [['dialog', 'nameplate', 'text', 'size'], 1, 512],
    [['choices', 'x'], -32768, 32768], [['choices', 'y'], -32768, 32768],
    [['choices', 'width'], 1, 8192], [['choices', 'height'], 1, 8192], [['choices', 'itemHeight'], 1, 8192], [['choices', 'gap'], 0, 4096],
    [['choices', 'text', 'x'], -32768, 32768], [['choices', 'text', 'y'], -32768, 32768],
    [['choices', 'text', 'width'], 1, 8192], [['choices', 'text', 'height'], 1, 8192], [['choices', 'text', 'size'], 1, 512],
  ];
  for (const [parts, minimum, maximum] of geometry) {
    const value = parts.reduce((node, key) => node?.[key], theme);
    if (value !== undefined && (!Number.isInteger(value) || value < minimum || value > maximum)) throw Error(`${parts.join('.')} must be an integer from ${minimum} to ${maximum}`);
  }
  for (const parts of [['dialog', 'message', 'color'], ['dialog', 'nameplate', 'text', 'color'], ['choices', 'text', 'color'], ['screen', 'backdrop', 'bottomFog', 'color']]) {
    const color = parts.reduce((node, key) => node?.[key], theme);
    if (color !== undefined && (!Array.isArray(color) || color.length !== 4 || color.some(channel => !Number.isInteger(channel) || channel < 0 || channel > 255))) throw Error(`${parts.join('.')} must contain four integer RGBA channels from 0 to 255`);
  }
  if (!(theme?.version === 1 && theme.screen && theme.dialog?.message && theme.dialog?.nameplate?.text && theme.choices)) throw Error('再生UIテーマの形式が正しくありません');
  if (theme.dialog.opacity !== undefined && (!Number.isFinite(theme.dialog.opacity) || theme.dialog.opacity < 0 || theme.dialog.opacity > 1)) throw Error('会話欄の不透明度は0.0〜1.0の範囲で指定してください');
  if (theme.audio !== undefined) {
    if (!theme.audio || typeof theme.audio !== 'object' || Array.isArray(theme.audio)) throw Error('音量の既定値の形式が正しくありません');
    for (const kind of ['bgm', 'se', 'voice']) if (theme.audio[kind] !== undefined && (!Number.isFinite(theme.audio[kind]) || theme.audio[kind] < 0 || theme.audio[kind] > 1)) throw Error(`${kind}の音量は0.0〜1.0の範囲で指定してください`);
  }
  const layerDefaults = { background: 0, video: 1, character: 2, image: 3, fog: 4, dialogue: 5, controls: 6, menu: 7 };
  if (theme.layers !== undefined) {
    if (!theme.layers || typeof theme.layers !== 'object' || Array.isArray(theme.layers)) throw Error('描画layerの既定値の形式が正しくありません');
    for (const [category, value] of Object.entries(theme.layers)) {
      if (!Object.hasOwn(layerDefaults, category) || !Number.isFinite(value) || value < 0 || value >= 8 || Math.abs(Math.round(value * 1000) - value * 1000) > 1e-7) throw Error(`${category}のlayerは0〜7.999の範囲で0.001刻みに指定してください`);
    }
  }
  const controls = theme.controls;
  if (controls === undefined) return theme;
  if (!controls || typeof controls !== 'object' || Array.isArray(controls)
    || controls.enabled !== undefined && typeof controls.enabled !== 'boolean'
    || controls.anchor !== undefined && !['dialogue-top-left', 'stage'].includes(controls.anchor)
    || !Array.isArray(controls.buttons) || controls.buttons.length > 8) throw Error('再生コントロールの設定が正しくありません');
  const actions = new Set();
  for (const button of controls.buttons) {
    if (!button || !['save', 'load'].includes(button.action) || actions.has(button.action)) throw Error('再生コントロールには重複しないセーブ・ロード動作を指定してください');
    actions.add(button.action);
    for (const key of ['label', 'hoverLabel', 'image', 'hoverImage', 'color', 'hoverColor', 'backgroundColor', 'hoverBackgroundColor', 'borderColor', 'hoverBorderColor']) {
      if (button[key] !== undefined && (typeof button[key] !== 'string' || button[key].length > 240)) throw Error(`再生コントロールの${key}が正しくありません`);
    }
    if (button.display !== undefined && !['text', 'image', 'both'].includes(button.display)) throw Error('再生コントロールの表示形式が正しくありません');
    for (const key of ['x', 'y', 'width', 'height', 'borderRadius']) {
      if (button[key] !== undefined && (!Number.isFinite(button[key]) || ['width', 'height', 'fontSize'].includes(key) && button[key] <= 0 || key === 'borderRadius' && button[key] < 0)) throw Error(`再生コントロールの${key}が正しくありません`);
    }
    if (button.fontSize !== undefined && (!Number.isInteger(button.fontSize) || button.fontSize < 1 || button.fontSize > 512)) throw Error('Player control fontSize must be an integer from 1 to 512');
    for (const key of ['image', 'hoverImage']) {
      const relative = String(button[key] || '').replaceAll('\\', '/').replace(/^asset\//i, '');
      if (relative && (relative.startsWith('/') || /^[A-Za-z]:/.test(relative) || relative.split('/').some(part => !part || part === '.' || part === '..'))) throw Error('再生コントロールの画像は作品のassetフォルダー内に指定してください');
    }
  }
  return theme;
}

function isEditorTree(root) {
  const resolved = path.resolve(root);
  let physical = resolved;
  try { physical = fsSync.realpathSync(resolved); }
  catch { /* Keep the lexical path for a not-yet-created project folder. */ }
  const editorRoot = fsSync.realpathSync(REPO_ROOT);
  const editRoot = fsSync.realpathSync(EDIT_ROOT);
  return physical === editorRoot || physical === editRoot;
}

async function projectInfo() {
  return { title: layout.title, projectRoot: PROJECT_ROOT, settings: layout.settings, recent: await readRecentProjects() };
}

async function playerUiTheme() {
  if (!layout.settings.native_ui_theme) {
    return { path: '', theme: JSON.parse(JSON.stringify(DEFAULT_PLAYER_UI_THEME)) };
  }
  const themeFile = layout.legacySettings
    ? await safeAssetPath(layout.settings.native_ui_theme)
    : await safeSettingPath(layout.settings.native_ui_theme);
  const theme = JSON.parse(await fs.readFile(themeFile, 'utf8'));
  validatePlayerUiTheme(theme);
  if (theme.version !== 1 || !theme.screen || !theme.dialog?.message || !theme.dialog?.nameplate?.text || !theme.choices) throw Error('\u518d\u751f\u6a5fUI\u30c6\u30fc\u30de\u306f\u73fe\u884c\u306e screen/dialog/choices \u5f62\u5f0f\u3067\u6307\u5b9a\u3057\u3066\u304f\u3060\u3055\u3044');
  return { path: layout.legacySettings ? layout.settings.native_ui_theme : `setting/${layout.settings.native_ui_theme}`, theme };
}

async function playerUiThemeWriteFile() {
  if (!layout.settings.native_ui_theme) await updateProjectSettings({ native_ui_theme: layout.legacySettings ? 'ui/player-ui.json' : 'player-ui.json' });
  return layout.legacySettings
    ? safeAssetPath(layout.settings.native_ui_theme, { createParents: true })
    : safeSettingPath(layout.settings.native_ui_theme, { createParents: true });
}

async function updatePlayerUiTheme(theme) {
  if (theme?.version === 1 && theme.screen && theme.dialog?.message && theme.dialog?.nameplate?.text && theme.choices) {
    validatePlayerUiTheme(theme);
    await fs.writeFile(await playerUiThemeWriteFile(), JSON.stringify(theme, null, 2) + '\n', 'utf8');
    return { ok: true, theme };
  }
  throw Error('再生機UIテーマは現行のscreen/dialog/choices形式で指定してください');
}

const GAME_SCREENS_PATH = 'game-screens.json';
async function gameScreens() {
  const legacy = layout.legacySettings;
  const display = (await playerUiTheme()).theme.screen;
  let value;
  try {
    const file = legacy
      ? await safeAssetPath('ui/game-screens.json')
      : await safeSettingPath(GAME_SCREENS_PATH);
    value = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const screens = defaultGameScreens();
    screens.canvas = { width: display.width, height: display.height };
    return { path: legacy ? 'ui/game-screens.json' : `setting/${GAME_SCREENS_PATH}`, configured: false, screens, documents: {} };
  }
  let screens = withSaveLoadScreens(validateGameScreens(value));
  if (!legacy) screens.canvas = { width: display.width, height: display.height };
  const documents = await readScreenDocuments(screens);
  screens = screenDocumentCompiler.compileGameScreens(screens, documents, screens.canvas);
  return { path: legacy ? 'ui/game-screens.json' : `setting/${GAME_SCREENS_PATH}`, configured: true, screens, documents };
}
function screenDocumentReferences(value) {
  const references = new Set();
  if (value.stylesheet) references.add(value.stylesheet);
  if (value.controlSettings) references.add(value.controlSettings);
  for (const screen of Object.values(value.screens || {})) if (screen.template) references.add(screen.template);
  for (const reference of references) {
    const normalized = String(reference).replaceAll('\\', '/');
    const ext = path.posix.extname(normalized).toLowerCase();
    if (normalized !== reference || !normalized.startsWith('screens/') || normalized.split('/').some(part => !part || part === '.' || part === '..') || !['.html', '.css', '.txt'].includes(ext)) throw Error(`画面テンプレートのパスが不正です: ${reference}`);
    if (reference === value.stylesheet && ext !== '.css' || value.controlSettings === reference && ext !== '.txt' || Object.values(value.screens || {}).some(screen => screen.template === reference) && ext !== '.html') throw Error(`画面テンプレートの拡張子が不正です: ${reference}`);
  }
  return [...references];
}
async function readScreenDocuments(value) {
  const documents = {};
  for (const reference of screenDocumentReferences(value)) documents[reference] = await fs.readFile(await safeSettingDocumentPath(reference), 'utf8');
  return documents;
}
async function updateGameScreens(value, suppliedDocuments = {}) {
  validateGameScreens(value);
  const references = screenDocumentReferences(value);
  const documents = {};
  for (const reference of references) {
    const candidate = suppliedDocuments[reference];
    if (candidate !== undefined) {
      if (typeof candidate !== 'string' || candidate.length > (reference.endsWith('.css') ? 80_000 : reference.endsWith('.txt') ? 20_000 : 120_000)) throw Error(`画面文書のサイズまたは形式が不正です: ${reference}`);
      documents[reference] = candidate;
    } else {
      try { documents[reference] = await fs.readFile(await safeSettingDocumentPath(reference), 'utf8'); }
      catch (error) { if (error.code === 'ENOENT') throw Error(`画面文書がありません: ${reference}`); throw error; }
    }
  }
  const display = (await playerUiTheme()).theme.screen;
  screenDocumentCompiler.compileGameScreens(value, documents, value.canvas || display);
  const legacy = layout.legacySettings;
  const file = legacy
    ? await safeAssetPath('ui/game-screens.json', { createParents: true })
    : await safeSettingPath(GAME_SCREENS_PATH, { createParents: true });
  const stored = { ...value };
  delete stored.controlDefaults;
  delete stored.controlSchema;
  if (!legacy) delete stored.canvas;
  for (const screen of Object.values(stored.screens)) {
    delete screen.uiTree;
    delete screen.webDocument;
    if (screen.template) {
      delete screen.items;
      delete screen.slotLayout;
      delete screen.title;
      delete screen.description;
    }
  }
  for (const reference of references) await fs.writeFile(await safeSettingDocumentPath(reference, { createParents: true }), documents[reference], 'utf8');
  await fs.writeFile(file, JSON.stringify(stored, null, 2) + '\n', 'utf8');
  return { ok: true, ...(await gameScreens()) };
}

async function updateProjectSettings(values) {
  const next = { ...layout.settings };
  const keys = ['scenario_dir', 'asset_dir', 'start_file', 'native_ui_theme'];
  for (const key of keys) {
    if (values[key] !== undefined) next[key] = String(values[key]).trim();
  }
  if (!layout.legacySettings && next.native_ui_theme.startsWith('ui/')) next.native_ui_theme = next.native_ui_theme.slice(3);
  const title = values.title === undefined ? layout.title : String(values.title).replace(/[\r\n]/g, '').trim();
  const source = [
    '# Novel Script project settings',
    '# Paths are relative to the project folder; use / separators.' ,
    `scenario_dir = ${next.scenario_dir}`,
    `asset_dir = ${next.asset_dir}`,
    `start_file = ${next.start_file}`,
    `title = ${title}`,
  ...['native_ui_theme'].filter((key) => next[key]).map((key) => `${key} = ${next[key]}`),
  ].join('\n') + '\n';
  parseSettings(source);
  if (!layout.legacySettings) await ensureProjectDirectory(SETTINGS_ROOT, 'setting');
  await ensureProjectDirectory(path.resolve(PROJECT_ROOT, next.scenario_dir), 'scenario_dir');
  await ensureProjectDirectory(path.resolve(PROJECT_ROOT, next.asset_dir), 'asset_dir');
  await ensureProjectDirectory(DATA_ROOT, '.novel');
  assertProjectSettingFile(PROJECT_ROOT);
  await fs.writeFile(SETTING_FILE, source, 'utf8');
  bindLayout(PROJECT_ROOT);
  return projectInfo();
}

function runTool(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: options.cwd || REPO_ROOT, env: options.env || process.env, shell: options.shell || false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const append = (chunk) => { output += String(chunk); if (output.length > 2_000_000) output = output.slice(-2_000_000); };
    child.stdout.on('data', append); child.stderr.on('data', append);
    child.once('error', (error) => resolve({ code: 1, output: `${output}\n${error.message}`.trim() }));
    child.once('close', (code) => resolve({ code: code ?? 1, output: output.trim() }));
  });
}

async function nativeRuntimeExists() {
  try { await fs.access(NATIVE_EXE); return true; }
  catch { return false; }
}

function ensureNativeBuild() {
  if (!nativeBuildInFlight) {
    nativeBuildInFlight = nativeRuntimeExists().then((exists) => {
      if (exists) return { code: 0, output: 'Using the existing Native runtime.' };
      return runTool(process.execPath, [path.join(REPO_ROOT, 'tools', 'native-build.js')]);
    })
      .then((result) => { if (result.code !== 0) throw Error(`Native buildに失敗しました。\n${result.output}`); return result; })
      .finally(() => { nativeBuildInFlight = null; });
  }
  return nativeBuildInFlight;
}

async function runNativeTests() {
  const build = await ensureNativeBuild();
  const env = { ...process.env, NOVEL_NATIVE_EXE: NATIVE_EXE };
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const tests = await runTool(npm, ['test'], { env, shell: process.platform === 'win32' });
  const output = [`[native build]\n${build.output}`, `[npm test]\n${tests.output}`].filter((part) => part.trim()).join('\n\n');
  if (tests.code !== 0) return { ok: false, stage: 'tests', output };
  const smoke = await runTool(process.execPath, [path.join(REPO_ROOT, 'test', 'native-smoke.cjs')], { env });
  return { ok: smoke.code === 0, stage: smoke.code === 0 ? 'complete' : 'native-smoke', output: [output, `[native smoke]\n${smoke.output}`].filter((part) => part.trim()).join('\n\n') };
}

async function imagePathsForProject() {
  const found = new Set();
  const addFile = (file) => { if (/\.(?:png|jpe?g|webp|bmp|gif|tiff?)$/i.test(file)) found.add(path.resolve(file)); };
  const add = async (relativePath) => {
    if (typeof relativePath !== 'string' || !relativePath.trim()) return;
    const normalized = relativePath.replaceAll('\\', '/').replace(/^asset\//i, '');
    const file = await safeAssetPath(normalized);
    const rel = path.relative(path.resolve(ASSETS_ROOT), file);
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw Error('再生UIの設定は作品のassetフォルダー外を参照できません');
    addFile(file);
  };
  const scan = async (directory) => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await scan(file);
      else if (entry.isFile()) addFile(file);
    }
  };
  await ensureProjectDirectory(ASSETS_ROOT, 'asset_dir');
  await scan(await realProjectDirectory(ASSETS_ROOT, 'asset_dir'));
  const catalog = JSON.parse(await fs.readFile(await safeDataPath('assets.json', { createParents: true }), 'utf8'));
  for (const asset of catalog.assets || []) if (['bg', 'char', 'image'].includes(asset.type)) await add(asset.path);
  if (layout.settings.native_ui_theme) {
    const themeRelative = layout.settings.native_ui_theme.replaceAll('\\', '/');
    const themePath = layout.legacySettings ? await safeAssetPath(themeRelative) : await safeSettingPath(themeRelative);
    const rel = layout.legacySettings ? path.relative(path.resolve(ASSETS_ROOT), themePath) : '';
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw Error('再生UIテーマのパスがassetフォルダー外です');
    const theme = JSON.parse(await fs.readFile(themePath, 'utf8'));
    const directory = layout.legacySettings ? path.posix.dirname(themeRelative) : '';
    for (const image of [theme.dialog?.image, theme.dialog?.nameplate?.image, theme.choices?.image, theme.choices?.activeImage]) if (typeof image === 'string' && image) await add(path.posix.join(directory, image));
  }
  return [...found].sort();
}

async function listUiImageAssets() {
  const extensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tif', '.tiff']);
  const files = [];
  await ensureProjectDirectory(ASSETS_ROOT, 'asset_dir');
  const root = await realProjectDirectory(ASSETS_ROOT, 'asset_dir');
  async function walk(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase())) {
        files.push(path.relative(root, file).split(path.sep).join('/'));
      }
    }
  }
  await walk(root);
  return files.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

async function checkProjectImages() {
  await ensureNativeBuild();
  await rebuildAssets();
  const files = await imagePathsForProject();
  if (!files.length) return { ok: true, stage: 'complete', output: '検査対象の画像素材がありません。' };
  const reports = [];
  for (let i = 0; i < files.length; i += 80) {
    const result = await runTool(IMAGE_CHECK_EXE, files.slice(i, i + 80));
    if (result.output) reports.push(result.output);
    if (result.code !== 0) return { ok: false, stage: 'image-check', output: `${reports.join('\n')}\n\nChecked ${Math.min(i + 80, files.length)} of ${files.length} image assets.` };
  }
  return { ok: true, stage: 'complete', output: `${files.length} image assets loaded by the native engine.\n${reports.join('\n')}` };
}

async function playWithNativeEngine(name, debugStart = null) {
  const scene = sceneName(name);
  if (!scene) throw Error('再生するSceneを指定してください');
  let debugArguments = null;
  if (debugStart !== null) {
    if (!debugStart || typeof debugStart !== 'object' || Array.isArray(debugStart)) throw Error('デバッグ開始情報が正しくありません');
    const debugFile = sceneName(debugStart.file || scene);
    const debugScene = String(debugStart.scene || '');
    const debugLine = debugStart.line === null || debugStart.line === undefined ? 0 : Number(debugStart.line);
    const variables = debugStart.variables || {};
    if (!debugFile || debugFile !== scene) throw Error('デバッグ開始ファイルが対象Sceneと一致しません');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(debugScene)) throw Error('デバッグ開始Scene名が正しくありません');
    if (!Number.isSafeInteger(debugLine) || debugLine < 0) throw Error('デバッグ開始行が正しくありません');
    if (!variables || typeof variables !== 'object' || Array.isArray(variables)
      || Object.keys(variables).some((key) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))) throw Error('デバッグ開始変数が正しくありません');
    debugArguments = { file: debugFile, scene: debugScene, line: debugLine, variables };
  }
  const sourceFile = await safeScenePath(scene);
  await fs.access(sourceFile);
  await ensureNativeBuild();
  await ensureProjectDirectory(NATIVE_PACKAGES_ROOT, '.novel/build');
  const debugSuffix = debugArguments ? `.flow-debug-${crypto.createHash('sha1').update(scene).digest('hex').slice(0, 8)}` : '';
  const packageName = path.basename(scene, path.extname(scene)) + debugSuffix + '.nsp.json';
  const packagePath = await safeBuildPath(packageName, { createParents: true });
  const packageData = await pack(sourceFile, packagePath, { projectRoot: PROJECT_ROOT, debug: Boolean(debugArguments) });
  const playerArguments = [packagePath];
  let session = '';
  let stateFile = '';
  if (debugArguments) {
    const debugProgram = packageData.files?.[debugArguments.file];
    if (!debugProgram?.scenes?.some((item) => item.name === debugArguments.scene)) throw Error('debug start に指定した Scene が package にありません');
    playerArguments.push('--debug-start', debugArguments.file, debugArguments.scene, String(debugArguments.line), JSON.stringify(debugArguments.variables));
    session = crypto.randomUUID();
    stateFile = path.join(path.dirname(packagePath), `flow-debug-${session}.json`);
    playerArguments.push('--debug-state', path.basename(stateFile));
  }
  const child = spawn(NATIVE_EXE, playerArguments, {
    cwd: path.dirname(NATIVE_EXE),
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  if (debugArguments) {
    nativeDebugPlayers.set(session, { child, stateFile });
    child.once('close', () => {
      nativeDebugPlayers.delete(session);
      fs.rm(stateFile, { force: true }).catch(() => {});
      fs.rm(`${stateFile}.tmp`, { force: true }).catch(() => {});
    });
  }
  child.once('error', (error) => {
    if (session) {
      nativeDebugPlayers.delete(session);
      fs.rm(stateFile, { force: true }).catch(() => {});
      fs.rm(`${stateFile}.tmp`, { force: true }).catch(() => {});
    }
    console.error('Native Playerを起動できませんでした:', error);
  });
  child.unref();
  return { ok: true, package: '.novel/build/' + packageName, engine: 'native', ...(session ? { session } : {}) };
}

function stopNativeDebugPlayer(session) {
  if (typeof session !== 'string' || !/^[0-9a-f-]{36}$/i.test(session)) throw Error('デバッグ再生セッションが正しくありません');
  const active = nativeDebugPlayers.get(session);
  if (!active) return { ok: true, stopped: false };
  nativeDebugPlayers.delete(session);
  fs.rm(active.stateFile, { force: true }).catch(() => {});
  fs.rm(`${active.stateFile}.tmp`, { force: true }).catch(() => {});
  return { ok: true, stopped: active.child.kill() };
}

async function nativeDebugPlayerState(session) {
  if (typeof session !== 'string' || !/^[0-9a-f-]{36}$/i.test(session)) throw Error('デバッグ再生セッションが正しくありません');
  const active = nativeDebugPlayers.get(session);
  if (!active) return { ok: true, active: false };
  try {
    const state = JSON.parse(await fs.readFile(active.stateFile, 'utf8'));
    if (!state || typeof state.file !== 'string' || typeof state.scene !== 'string' || !Number.isSafeInteger(state.line)) return { ok: true, active: true };
    return { ok: true, active: true, location: state };
  } catch {
    return { ok: true, active: true };
  }
}

async function listDriveRoots() {
  if (process.platform !== 'win32') return ['/'];
  const roots = [];
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const root = `${letter}:\\`;
    try {
      await fs.stat(root);
      roots.push(root);
    } catch { /* drive not present */ }
  }
  return roots.length ? roots : ['C:\\'];
}

async function browseDirectories(requested) {
  const home = os.homedir();
  const desktop = path.join(home, 'Desktop');
  if (!requested) {
    const roots = await listDriveRoots();
    const extras = [];
    for (const [name, target] of [['Home', home], ['Desktop', desktop]]) {
      try {
        if ((await fs.stat(target)).isDirectory()) extras.push({ name, path: target, directory: true, shortcut: true });
      } catch { /* optional shortcut */ }
    }
    return {
      path: '',
      parent: null,
      roots: true,
      entries: [
        ...extras,
        ...roots.map((root) => ({ name: root.replace(/[\\/]+$/, ''), path: root, directory: true })),
      ],
    };
  }
  const target = path.resolve(String(requested));
  const stat = await fs.stat(target);
  if (!stat.isDirectory()) throw new Error('フォルダーではありません。');
  const parent = path.dirname(target) === target ? '' : path.dirname(target);
  const entries = [];
  for (const entry of await fs.readdir(target, { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    if (entry.name.startsWith('.') || HIDDEN_BROWSE.has(entry.name.toLowerCase())) continue;
    const child = path.join(target, entry.name);
    try {
      if ((await fs.stat(child)).isDirectory()) entries.push({ name: entry.name, path: child, directory: true });
    } catch { /* unreadable */ }
  }
  entries.sort((left, right) => left.name.localeCompare(right.name, 'ja'));
  return { path: target, parent, roots: false, entries: entries.slice(0, 400) };
}

async function prepareProject() {
  try { assertProjectSettingFile(PROJECT_ROOT); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await fs.mkdir(PROJECT_ROOT, { recursive: true });
    await ensureProjectDirectory(path.join(PROJECT_ROOT, 'setting'), 'setting');
    await fs.writeFile(path.join(PROJECT_ROOT, 'setting', 'setting.txt'), settingTemplate(path.basename(PROJECT_ROOT)), { encoding: 'utf8', flag: 'wx' });
    bindLayout(PROJECT_ROOT);
  }
  await ensureProjectDirectory(SCENES_ROOT, 'scenario_dir');
  await ensureProjectDirectory(ASSETS_ROOT, 'asset_dir');
  await ensureProjectDirectory(DATA_ROOT, '.novel');
  for (const schema of ['variables.schema.json', 'assets.schema.json']) {
    try { await fs.copyFile(path.join(EDIT_ROOT, 'schemas', schema), await safeDataPath(schema, { createParents: true }), require('node:fs').constants.COPYFILE_EXCL); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  await rebuildProjectIndexes();
}

// 新規作成・既存プロジェクトの選択を検証して、以降のAPIが扱う作業先を切り替える。
async function openProjectFolder(requested, create = false, emptyOnly = false) {
  if (typeof requested !== 'string' || !requested.trim()) throw new Error('作品フォルダーを指定してください。');
  const resolved = path.resolve(requested.trim());
  if (isEditorTree(resolved)) throw new Error('エディター本体のフォルダーは作品として開けません。Title など別の作品フォルダーを選んでください。');
  let stat;
  try { stat = await fs.stat(resolved); }
  catch (error) {
    if (error?.code !== 'ENOENT' || !create) throw new Error('フォルダーが見つかりません。');
    await fs.mkdir(resolved, { recursive: true });
    stat = await fs.stat(resolved);
  }
  if (!stat.isDirectory()) throw new Error('フォルダーを指定してください。');
  if (create && emptyOnly && (await fs.readdir(resolved)).length) throw new Error('このフォルダーには既にファイルがあります。空のフォルダーか、新しいフォルダーのパスを指定してください。');
  if (!looksLikeProject(resolved) && !create) {
    const error = new Error('作品フォルダーではありません。setting.txt があるフォルダーを選んでください。');
    error.needsCreate = true;
    error.projectRoot = resolved;
    error.isEmpty = (await fs.readdir(resolved)).length === 0;
    throw error;
  }
  if (create) seedEmptyProject(resolved);
  bindLayout(resolved);
  await prepareProject();
  await rememberProject(resolved);
  return projectInfo();
}

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

function sceneRevision(source) {
  return crypto.createHash('sha256').update(String(source), 'utf8').digest('hex');
}

const projectWriteQueues = new Map();
const projectLockRoot = path.join(os.tmpdir(), 'novel-editor-write-locks');
const projectLockOwnerToken = crypto.randomUUID();
const projectFileLockFs = createProjectLockFs(fsSync, projectLockOwnerToken);
const projectContextQueue = [];
let projectContextReaders = 0;
let projectContextWriter = false;
function drainProjectContextQueue() {
  if (projectContextWriter || !projectContextQueue.length) return;
  const run = (entry, exclusive) => {
    if (exclusive) projectContextWriter = true;
    else projectContextReaders++;
    Promise.resolve().then(entry.operation).then(entry.resolve, entry.reject).finally(() => {
      if (exclusive) projectContextWriter = false;
      else projectContextReaders--;
      drainProjectContextQueue();
    });
  };
  if (projectContextReaders) {
    while (projectContextQueue[0]?.mode === 'shared') run(projectContextQueue.shift(), false);
    return;
  }
  if (projectContextQueue[0].mode === 'exclusive') run(projectContextQueue.shift(), true);
  else while (projectContextQueue[0]?.mode === 'shared') run(projectContextQueue.shift(), false);
}
function withProjectContext(mode, operation) {
  return new Promise((resolve, reject) => {
    projectContextQueue.push({mode, operation, resolve, reject});
    drainProjectContextQueue();
  });
}
async function withProjectWriteLock(key, operation) {
  const resolved = await fs.realpath(path.resolve(key));
  const lockKey = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  const previous = projectWriteQueues.get(lockKey) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  projectWriteQueues.set(lockKey, current);
  await previous;
  let releaseFileLock;
  try {
    await fs.mkdir(projectLockRoot, { recursive: true });
    const lockId = crypto.createHash('sha256').update(lockKey, 'utf8').digest('hex');
    try {
      releaseFileLock = await projectFileLock.lock(resolved, {
        realpath: false,
        lockfilePath: path.join(projectLockRoot, `${lockId}.lock`),
        fs: projectFileLockFs,
        stale: 120_000,
        update: 30_000,
        retries: { retries: 120, factor: 1.15, minTimeout: 50, maxTimeout: 500 },
      });
    } catch (error) {
      if (error?.code === 'ELOCKED') {
        error.statusCode = 503;
        error.message = 'project write lockを取得できませんでした。少し待って再試行してください。';
      }
      throw error;
    }
    return await operation();
  }
  finally {
    try { if (releaseFileLock) await releaseFileLock(); }
    finally {
      release();
      if (projectWriteQueues.get(lockKey) === current) projectWriteQueues.delete(lockKey);
    }
  }
}

function text(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end(value);
}

function sceneName(value) {
  if (typeof value !== 'string') return null;
  let name = value.trim().replaceAll('\\', '/');
  const parts = name.split('/');
  const safeDirectory = (part) => isSafeProjectPathComponent(part, 120);
  if (name.startsWith('/') || name.length > 240 || parts.some((part) => !part)) return null;
  const file = parts.pop();
  if (parts.some((part) => !safeDirectory(part)) || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(file)) return null;
  if (/\.txt$/i.test(file)) return null;
  name = [...parts, file].join('/');
  return ALLOWED_EXTENSIONS.has(path.extname(name).toLowerCase()) ? name : `${name}.tds`;
}

function isSafeProjectPathComponent(part, maxLength = 255) {
  return typeof part === 'string' && part.length > 0 && part.length <= maxLength
    && part !== '.' && part !== '..'
    && !/[<>:"|?*\x00-\x1f]/.test(part)
    && !/[. ]$/.test(part)
    && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part);
}

function nativePackageName(value) {
  const name = String(value || '');
  return /^[A-Za-z0-9][A-Za-z0-9_.-]*\.nsp\.json$/.test(name) ? name : null;
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  let tooLarge = false;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      tooLarge = true;
      chunks.length = 0;
      continue;
    }
    if (!tooLarge) chunks.push(chunk);
  }
  if (tooLarge) {
    const error = new Error('リクエスト本文は2MB以下にしてください。');
    error.statusCode = 413;
    throw error;
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('JSONの形式が正しくありません。');
    error.statusCode = 400;
    throw error;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    const error = new Error('JSON本文はオブジェクトで指定してください。');
    error.statusCode = 400;
    throw error;
  }
  return value;
}

function requestErrorStatus(error, fallback = 400) {
  return Number.isInteger(error?.statusCode) ? error.statusCode : fallback;
}

async function listScenes() {
  const result = [];
  const root = await realProjectDirectory(SCENES_ROOT, 'scenario_dir');
  async function visit(directory, prefix = '') {
    const info = await fs.lstat(directory);
    const resolvedDirectory = await fs.realpath(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || !isPathInside(root, resolvedDirectory)) throw outsideProjectPath('シナリオパス');
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory() && !entry.isSymbolicLink()) await visit(path.join(directory, entry.name), relative);
      else if (entry.isFile() && ALLOWED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        try { await safeScenePath(relative); result.push(relative); }
        catch { /* Ignore links, aliases, and paths outside the scene file rules. */ }
      }
    }
  }
  await visit(SCENES_ROOT);
  return result.sort((left, right) => left.localeCompare(right, 'ja'));
}

async function readSceneSource(name) {
  return fs.readFile(await safeScenePath(name), 'utf8');
}

async function createProjectAnalysisContext() {
  const { parse } = require('../dist');
  const names = await listScenes();
  const scripts = await Promise.all(names.map(async (name) => {
    const source = await readSceneSource(name);
    try { return { name, source, ast: parse(source), error: null }; }
    catch (error) { return { name, source, ast: null, error }; }
  }));
  return { names, scripts, configured: await readStaticVariables(DATA_ROOT) };
}

async function globalVariableTable(excludeName = '', analysis = null) {
  const { inferValueType } = require('../dist/checker/type-checker');
  await safeDataPath('variables.json', { createParents: true });
  const context = analysis || await createProjectAnalysisContext();
  const configured = context.configured;
  const table = new Map(configured.table);
  table.readonlyNames = new Set();
  for (const name of configured.table.readonlyNames) table.readonlyNames.add(name);
  table.staticDeclarations = configured.declarations;
  table.constraints = new Map(configured.table.constraints || []);
  const owners = new Map();
  for (const name of configured.table.keys()) owners.set(name, '.novel/variables.json');
  const scripts = [];
  for (const { name, ast, error } of context.scripts) {
    if (name === excludeName) continue;
    if (error) throw error;
    const script = ast;
    scripts.push(script);
    const implicitGlobals = name.toLowerCase() === 'main.tds';
    for (const statement of script.globals) {
      if (statement.kind !== 'declare') continue;
      if (!implicitGlobals && !statement.global) continue;
      if (statement.type === 'infer') continue;
      const owner = owners.get(statement.name);
      if (owner) throw new Error(`変数 '${statement.name}' は '${owner}' で既に宣言されています。'${name}' では set を使用してください`);
      table.set(statement.name, statement.type);
      if (statement.constant) table.readonlyNames.add(statement.name);
      owners.set(statement.name, name);
    }
  }
  const pending = scripts.flatMap((script) => script.globals.filter((statement) => statement.kind === 'declare' && statement.type === 'infer' && statement.global).map((statement) => ({ statement: { ...statement }, functions: script.functions })));
  let lastError;
  while (pending.length) {
    let progress = false;
    for (let index = pending.length - 1; index >= 0; index--) {
      const { statement, functions } = pending[index];
      try {
        statement.type = inferValueType(statement.initial, table, functions);
        const owner = owners.get(statement.name);
        if (owner) throw new Error(`変数 '${statement.name}' は '${owner}' で既に宣言されています。再宣言せず set を使用してください`);
        table.set(statement.name, statement.type); owners.set(statement.name, '別のシナリオ'); pending.splice(index, 1); progress = true;
      } catch (error) { lastError = error; }
    }
    if (!progress) throw lastError || new Error('グローバル変数の型を推論できません');
  }
  return table;
}

async function globalCharacterTable(excludeName = '', analysis = null) {
  const context = analysis || await createProjectAnalysisContext();
  const characters = new Map();
  for (const { name, ast, error } of context.scripts) {
    if (name === excludeName) continue;
    if (error) throw error;
    const script = ast;
    for (const character of script.characters) {
      if (characters.has(character.name)) throw new Error(`Character '${character.name}' が複数ファイルで宣言されています`);
      const fields = Object.fromEntries(character.properties.map((property) => [property.name, property.value.kind === 'literal' && typeof property.value.value === 'string' ? 'str' : 'int']));
      characters.set(character.name, { poses: new Set(character.poses.map((pose) => pose.name)), fields, definition: character });
    }
  }
  return characters;
}

async function listProjectFiles() {
  const result = [];
  const projectRoot = await fs.realpath(PROJECT_ROOT);
  const settingDirectoryExists = async () => {
    try { const info = await fs.lstat(path.join(PROJECT_ROOT, 'setting')); return info.isDirectory() && !info.isSymbolicLink(); }
    catch { return false; }
  };
  async function visit(directory, prefix = '', label = 'project path') {
    const directoryInfo = await fs.lstat(directory);
    const resolvedDirectory = await fs.realpath(directory);
    if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || !isPathInside(projectRoot, resolvedDirectory)) throw outsideProjectPath(label);
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) continue;
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) { result.push({ path: relative, directory: true }); await visit(target, relative, label); }
      else if (entry.isFile()) {
        const info = await fs.lstat(target);
        assertRegularProjectFile(info, label);
        result.push({ path: relative, directory: false });
      }
    }
  }
  const directories = [[layout.settings.asset_dir, 'asset_dir'], [layout.settings.scenario_dir, 'scenario_dir']];
  if (!layout.legacySettings || await settingDirectoryExists()) directories.push(['setting', 'setting']);
  for (const [name, label] of directories) {
    const root = path.join(PROJECT_ROOT, name);
    result.push({ path: name, directory: true });
    await visit(root, name, label);
  }
  if (layout.legacySettings) result.push({ path: 'setting.txt', directory: false });
  return result.sort((a, b) => a.path.localeCompare(b.path, 'ja'));
}

async function scanProjectFileSignatures(root) {
  const project = projectLayout(root);
  const realRoot = await fs.realpath(root);
  const signatures = new Map();
  async function visit(directory, prefix) {
    const info = await fs.lstat(directory);
    const resolvedDirectory = await fs.realpath(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || !isPathInside(realRoot, resolvedDirectory)) {
      throw outsideProjectPath('project change path');
    }
    const entries = await fs.readdir(directory, { withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile());
    for (let index = 0; index < files.length; index += 32) {
      await Promise.all(files.slice(index, index + 32).map(async (entry) => {
        const relative = `${prefix}/${entry.name}`;
        const stat = await fs.lstat(path.join(directory, entry.name), { bigint: true });
        assertRegularProjectFile(stat, 'project change path');
        if (stat.isFile()) signatures.set(relative, `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`);
      }));
    }
    for (const entry of entries.filter((item) => item.isDirectory())) {
      const relative = `${prefix}/${entry.name}`;
      signatures.set(relative, 'directory');
      await visit(path.join(directory, entry.name), relative);
    }
  }
  const directories = [project.settings.scenario_dir, project.settings.asset_dir];
  if (!project.legacySettings) directories.push('setting');
  else {
    try { const info = await fs.lstat(path.join(root, 'setting')); if (info.isDirectory() && !info.isSymbolicLink()) directories.push('setting'); }
    catch { /* An optional legacy-project setting folder may not exist yet. */ }
  }
  for (const directory of directories) {
    signatures.set(directory, 'directory');
    await visit(path.join(root, directory), directory);
  }
  for (const name of ['variables.json', 'assets.json']) {
    const relative = `.novel/${name}`;
    try {
      const stat = await fs.lstat(path.join(root, relative), { bigint: true });
      if (stat.isFile()) signatures.set(relative, `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`);
    } catch (error) { if (error?.code !== 'ENOENT') throw error; }
  }
  return signatures;
}

const projectChangeTracker = new ProjectChangeTracker(scanProjectFileSignatures);

async function sceneGraph() {
  const { sceneReachability } = require('../dist/checker/analyzer');
  const analysis = await createProjectAnalysisContext();
  const firstProjectSceneByFile = new Map();
  const projectFileNames = new Map(analysis.scripts.map((script) => [String(script.name).replaceAll('\\', '/').toLocaleLowerCase('en-US'), String(script.name).replaceAll('\\', '/')]));
  const canonicalProjectFile = (value) => {
    const normalized = String(value || '').replaceAll('\\', '/');
    return projectFileNames.get(normalized.toLocaleLowerCase('en-US')) || normalized;
  };
  const { parse } = require('../dist');
  for (const script of analysis.scripts) {
    try {
      const firstScene = parse(script.source).scenes[0];
      if (firstScene) firstProjectSceneByFile.set(String(script.name).replaceAll('\\', '/').toLocaleLowerCase('en-US'), firstScene.name);
    } catch { /* per-file diagnostics are reported by the normal graph pass */ }
  }
  const nodes = [];
  const edges = [];
  const edgeKeys = new Map();
  const addEdge = (from, to, kind, transition = null) => {
    const key = JSON.stringify([from, to, kind]);
    if (!to) return;
    let edge = edgeKeys.get(key);
    if (!edge) {
      edge = { from, to, kind };
      if (kind === 'goto') edge.transitions = [];
      edgeKeys.set(key, edge);
      edges.push(edge);
    }
    if (transition && !edge.transitions.some((item) => JSON.stringify(item) === JSON.stringify(transition))) edge.transitions.push(transition);
  };
  const diagnosticForError = (error, file) => ({
    code: 'project-error', severity: 'error',
    message: error instanceof Error ? error.message : String(error),
    file, line: Number(error?.line || 1), column: Number(error?.column || 1),
  });
  for (const { name, source } of analysis.scripts) {
    let ast;
    try {
      ast = await resolveProjectScript(source, SCENES_ROOT, new Set(), name);
    } catch (error) {
      nodes.push({ id: name, label: name, variables: [], diagnostics: [diagnosticForError(error, name)], error: true });
      continue;
    }
    const reachability = sceneReachability(ast);
    const scenesByName = new Map(ast.scenes.map((scene) => [scene.name, scene]));
    const localGotos = [];
    const seenLocalGotos = new Set();
    const firstSceneByFile = new Map();
    for (const scene of ast.scenes) {
      const sceneFile = String(scene.file || name).replaceAll('\\', '/').toLocaleLowerCase('en-US');
      if (!firstSceneByFile.has(sceneFile)) firstSceneByFile.set(sceneFile, scene.name);
    }
    const visitGotos = (statements, sourceScene, choiceLabel = '') => {
      for (const statement of statements || []) {
        if (statement.kind === 'goto') {
          const target = scenesByName.get(statement.scene);
          const sourceFile = statement.file || name;
          const targetFile = target?.file || name;
          const normalizedTarget = String(statement.scene || '').replaceAll('\\', '/');
          const targetPath = sceneName(normalizedTarget);
          const targetIsFile = Boolean(targetPath && /\.(?:tds|txt)$/i.test(normalizedTarget));
          const resolvedTargetFile = targetIsFile ? canonicalProjectFile(targetPath) : targetFile;
          const resolvedTargetScene = target?.name || (targetIsFile ? firstSceneByFile.get(targetPath.toLocaleLowerCase('en-US')) || firstProjectSceneByFile.get(targetPath.toLocaleLowerCase('en-US')) : undefined) || '';
          const transition = {
            fromScene: sourceScene || '',
            toScene: resolvedTargetScene,
            choice: choiceLabel,
            line: Number(statement.line) || 1,
          };
          if (sourceFile === name && resolvedTargetFile !== name && targetIsFile) {
            addEdge(name, resolvedTargetFile, 'goto', transition);
          } else if (target && sourceFile === name && targetFile === name) {
            const key = JSON.stringify([target.name, targetFile]);
            if (!seenLocalGotos.has(key)) {
              seenLocalGotos.add(key);
              localGotos.push({ scene: target.name, file: targetFile, gotoLine: statement.line || 1, fromScene: sourceScene || '', choice: choiceLabel });
            }
          }
        }
        if (statement.kind === 'if') {
          visitGotos(statement.body, sourceScene, choiceLabel);
          for (const branch of statement.elseIf) visitGotos(branch.body, sourceScene, choiceLabel);
          visitGotos(statement.otherwise, sourceScene, choiceLabel);
        } else if (statement.kind === 'for' || statement.kind === 'while' || statement.kind === 'parallel') visitGotos(statement.body, sourceScene, choiceLabel);
        else if (statement.kind === 'choice') for (const option of statement.options) {
          const label = option.label?.kind === 'literal' ? String(option.label.value) : choiceLabel;
          visitGotos(option.body, sourceScene, label);
        }
      }
    };
    for (const scene of ast.scenes) if ((scene.file || name) === name && reachability.reachableScenes.has(scene.name)) visitGotos(scene.body, scene.name);
    for (const fn of ast.functions) if ((fn.file || name) === name) visitGotos(fn.body, `function ${fn.name}`);
    for (const include of ast.includes) {
      if (isStandardLibraryInclude(include.path)) continue;
      const includePath = sceneName(include.path);
      const target = includePath && canonicalProjectFile(includePath);
      if (target) addEdge(name, target, 'include');
    }
    let diagnostics = [];
    let report = null;
    try {
      report = await validate(source, name, analysis, true, false);
      diagnostics = Array.isArray(report.diagnostics) ? report.diagnostics : [];
    } catch (error) {
      diagnostics = [diagnosticForError(error, name)];
    }
    let error = diagnostics.some((item) => item.severity === 'error');
    let variables = [];
    try {
      let program = report?.program;
      if (!program) {
        const [globalVariables, characters] = await Promise.all([
          globalVariableTable(name, analysis), globalCharacterTable(name, analysis),
        ]);
        program = await compileProject(source, ASSETS_ROOT, SCENES_ROOT, globalVariables, characters, name);
      }
      const normalizeFile = (file) => String(file || name).replaceAll('\\', '/').toLocaleLowerCase('en-US');
      const functionOwners = new Map(ast.functions.map((fn) => [fn.name, normalizeFile(fn.file)]));
      const sceneOwners = new Map(ast.scenes.map((scene) => [scene.name, normalizeFile(scene.file)]));
      const ownerOf = (variable) => {
        const container = String(variable.definedIn || '');
        if (variable.scope === 'function') return functionOwners.get(container) || '';
        if (variable.scope === 'scene') return sceneOwners.get(container) || '';
        if (variable.scope === 'local') {
          const owners = [...functionOwners, ...sceneOwners];
          const match = owners.find(([scope]) => container === scope || container.startsWith(`${scope}:`));
          return match?.[1] || '';
        }
        return normalizeFile(name);
      };
      variables = program.variables
        .filter((variable) => ownerOf(variable) === normalizeFile(name))
        .map((variable) => ({
          ...variable,
          file: name,
          definitions: (variable.definitions || []).map((location) => ({ ...location, file: name })),
          references: (variable.references || []).map((location) => ({ ...location, file: name })),
        }));
    } catch (compileError) {
      error = true;
      if (!diagnostics.some((item) => item.severity === 'error')) diagnostics.push(diagnosticForError(compileError, name));
    }
    nodes.push({
      id: name,
      label: name,
      variables,
      localGotos,
      sceneNames: ast.scenes.filter((scene) => (scene.file || name) === name).map((scene) => scene.name),
      sceneLocations: ast.scenes.filter((scene) => (scene.file || name) === name).map((scene) => ({ name: scene.name, line: Number(scene.line) || 1, endLine: Number(scene.endLine) || Number(scene.line) || 1 })),
      structTypes: ast.structs.map((struct) => ({ name: struct.name, fields: struct.fields })),
      characterTypes: analysis.scripts.flatMap((item) => (item.ast?.characters || []).map((character) => ({
        name: `character:${character.name}`,
        fields: Object.fromEntries(character.properties.map((property) => [property.name, property.value.kind === 'literal' && typeof property.value.value === 'string' ? 'str' : 'int'])),
      }))),
      diagnostics,
      error,
      scenes: {
        total: ast.scenes.length,
        reachable: reachability.reachableScenes.size,
      },
    });
    for (const target of reachability.externalGotos) addEdge(name, canonicalProjectFile(sceneName(target) || target), 'goto');
  }
  const config = await readSceneConfig();
  const start = canonicalProjectFile(sceneName(config.start_file || '') || '');
  let initialScreen = 'title';
  try { initialScreen = (await gameScreens()).screens.initial; } catch { /* Screen endpoint reports malformed settings. */ }
  const startupFile = canonicalProjectFile(sceneName(config.start_file || '') || '');
  const entryScript = analysis.scripts.find(script => String(script.name).replaceAll('\\', '/').toLocaleLowerCase('en-US') === startupFile?.toLocaleLowerCase('en-US'));
  let usesStartCall = false;
  try {
    if (entryScript) {
      const sources = new Map(analysis.scripts.map(script => [script.name, script.source]));
      const resolvedFunctionsByFile = new Map();
      for (const script of analysis.scripts) {
        try {
          const resolved = await resolveProjectScript(script.source, SCENES_ROOT, new Set(), script.name);
          resolvedFunctionsByFile.set(script.name, resolved.functions);
        } catch { /* Keep analyzing other files when one include graph is invalid. */ }
      }
      const metadata = {};
      require('./start-screen-build-check')(sources, startupFile, resolvedFunctionsByFile, metadata);
      usesStartCall = metadata.usesStart;
    }
  } catch { /* Syntax and include diagnostics are attached to their source nodes. */ }
  let screenNode = null;
  if (usesStartCall) {
    screenNode = '@screen:' + initialScreen;
    nodes.push({ id: screenNode, label: 'Screen: ' + initialScreen, type: 'screen', screen: initialScreen, reachable: true, diagnostics: [], error: false });
    addEdge(startupFile, screenNode, 'screen');
    addEdge(screenNode, startupFile, 'resume');
  }
  const nodeIds = new Set(nodes.map((node) => node.id));
  const adjacency = new Map();
  for (const edge of edges) {
    if (!nodeIds.has(edge.to)) continue;
    if (!adjacency.has(edge.from)) adjacency.set(edge.from, []);
    adjacency.get(edge.from).push(edge.to);
  }
  const reachableFiles = new Set(), pending = usesStartCall ? [startupFile] : start ? [start] : [];
  while (pending.length) {
    const id = pending.pop();
    if (reachableFiles.has(id)) continue;
    reachableFiles.add(id);
    pending.push(...(adjacency.get(id) || []));
  }
  nodes.forEach((node) => { node.reachable = !start || reachableFiles.has(node.id); });
  return {
    version: 2,
    start,
    startScene: null,
    ...(screenNode ? { screenNode, usesStartCall: true } : {}),
    nodes,
    edges,
    summary: {
      nodes: nodes.length,
      reachable: nodes.filter((node) => node.reachable).length,
      transitions: edges.filter((edge) => edge.kind === 'goto').length,
      includes: edges.filter((edge) => edge.kind === 'include').length,
      diagnostics: nodes.reduce((count, node) => count + (node.diagnostics?.length || 0), 0),
    },
  };
}

async function validateFlow(start, end) {
  return validateGraph(await sceneGraph(), start, end);
}

function validateGraph(graph, start, end) {
  const nodeMap = new Map(graph.nodes.map((node) => [node.id, node]));
  const fromNode = nodeMap.get(start), toNode = nodeMap.get(end);
  if (!fromNode || !toNode) {
    return { ok: false, errors: [{ file: start || end || 'unknown', message: '開始・終了ファイルの範囲が不正です。' }] };
  }

  // startからendへの到達経路を幅優先で探索する。
  const queue = [[start]];
  const visited = new Set([start]);
  let pathFound = null;

  while (queue.length > 0) {
    const currentPath = queue.shift();
    const tail = currentPath[currentPath.length - 1];
    if (tail === end) {
      pathFound = currentPath;
      break;
    }
    const nextNodes = graph.edges.filter((e) => e.from === tail && (!e.kind || e.kind === 'goto')).map((e) => e.to);
    for (const next of nextNodes) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push([...currentPath, next]);
      }
    }
  }

  // 経路が見つからない場合もnode.idをフォールバックとして通知する。
  if (!pathFound) return { ok: false, errors: [{ file: end, message: '\u958b\u59cb\u30d5\u30a1\u30a4\u30eb\u304b\u3089\u7d42\u4e86\u30d5\u30a1\u30a4\u30eb\u3078\u306e\u7d4c\u8def\u304c\u3042\u308a\u307e\u305b\u3093\u3002' }] };
  // Validate every branch in the selected range, but do not continue beyond end.
  const reachable = new Set(), pending = [start];
  while (pending.length) {
    const id = pending.pop();
    if (reachable.has(id)) continue;
    reachable.add(id);
    if (id !== end) graph.edges.filter((edge) => edge.from === id && (!edge.kind || edge.kind === 'goto')).forEach((edge) => pending.push(edge.to));
  }
  const checkOrder = [...reachable];
  const errors = [];

  for (const fileId of checkOrder) {
    const node = nodeMap.get(fileId);
    if (!node) { errors.push({ file: fileId, message: '遷移先ファイルが存在しません。' }); continue; }
    if (node.error) {
      errors.push({ file: node.id, message: 'シナリオに解析または type-checking error が存在します。' });
      continue;
    }
    // Each file is type checked in sceneGraph; local bindings must not be
    // compared against a project-wide set of global names.

  }

  const states = [{ file: start, defined: new Set() }];
  const seenStates = new Set();
  while (states.length) {
    const state = states.pop();
    const stateKey = `${state.file}\0${[...state.defined].sort().join('\0')}`;
    if (seenStates.has(stateKey)) continue;
    seenStates.add(stateKey);
    const node = nodeMap.get(state.file);
    if (!node || node.error) continue;
    const declared = new Set();
    const required = new Set();
    for (const variable of node.variables || []) {
      if (variable.scope !== 'global') continue;
      const definitions = (variable.definitions || []).filter((loc) => loc.scope === 'global');
      const references = variable.references || [];
      if (definitions.length) declared.add(variable.name);
      const firstDefinition = Math.min(...definitions.map((loc) => loc.line ?? Number.MAX_SAFE_INTEGER));
      if (references.some((loc) => !definitions.length || (loc.scope === 'global' && (loc.line ?? 1) < firstDefinition))) required.add(variable.name);
    }
    const missing = [...required].filter((name) => !state.defined.has(name));
    if (missing.length) errors.push({ file: state.file, message: `初期化前のグローバル変数を参照しています: ${missing.join(', ')}` });
    const nextDefined = new Set([...state.defined, ...declared]);
    if (state.file !== end) graph.edges.filter((edge) => edge.from === state.file && (!edge.kind || edge.kind === 'goto')).forEach((edge) => states.push({ file: edge.to, defined: nextDefined }));
  }

  return { ok: errors.length === 0, start, end, path: pathFound, checked: checkOrder, errors };
}

async function readSceneConfig() {
  const config = { ...layout.settings };
  try {
    assertProjectSettingFile(PROJECT_ROOT);
    Object.assign(config, parseSettings(await fs.readFile(SETTING_FILE, 'utf8')));
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  return config;
}

async function rebuildProjectIndexes({ variables = true, assets = true } = {}) {
  const analysis = await createProjectAnalysisContext();
  const entries = new Map();
  const assetEntries = new Map();
  if (variables) {
    for (const declaration of analysis.configured.declarations) {
      entries.set(JSON.stringify(['global', 'global', declaration.name]), {
        name: declaration.name, type: declaration.type, scope: 'global', definedIn: 'global',
        definitions: [{ scope: 'global', container: 'global', kind: 'definition', file: '.novel/variables.json' }],
        references: [], mutable: !declaration.constant, static: true,
      });
    }
  }
  const { parse, compile } = require('../dist');
  for (const { name, source } of analysis.scripts) {
    try {
      const [globalVariables, characters] = await Promise.all([
        globalVariableTable(name, analysis), globalCharacterTable(name, analysis),
      ]);
      const program = compile(parse(source), globalVariables, characters);
      if (variables) {
        for (const variable of program.variables) {
          const definitions = (variable.definitions || []).map((location) => ({ ...location, file: name }));
          const references = (variable.references || []).map((reference) => ({ ...reference, file: name }));
          // A variable is project-wide metadata. Do not repeat entries merely
          // because a file can see a global declared in another file.
          const key = JSON.stringify([variable.scope, variable.definedIn, variable.name]);
          const existing = entries.get(key);
          if (existing) { existing.definitions.push(...definitions); existing.references.push(...references); }
          else entries.set(key, { ...variable, definitions, references });
        }
      }
      if (assets) {
        program.assets.forEach((asset) => assetEntries.set(`${asset.type}:${asset.name}`, { type: asset.type, name: asset.name, path: asset.path, definedIn: name }));
        program.characters.forEach((character) => character.poses.forEach((pose) => assetEntries.set(`char:${character.name}.${pose.name}`, { type: 'char', name: character.name, pose: pose.name, path: pose.path, definedIn: name })));
      }
    } catch { /* Invalid files remain available for editor validation. */ }
  }
  const result = {};
  if (variables) {
    const file = await safeDataPath('variables.json', { createParents: true });
    result.variables = [...entries.values()];
    await fs.writeFile(file, JSON.stringify({ $schema: './variables.schema.json', staticVariables: analysis.configured.source.staticVariables || [], variables: result.variables }, null, 2) + '\n', 'utf8');
  }
  if (assets) {
    const file = await safeDataPath('assets.json', { createParents: true });
    result.assets = [...assetEntries.values()];
    await fs.writeFile(file, JSON.stringify({ $schema: './assets.schema.json', assets: result.assets }, null, 2) + '\n', 'utf8');
  }
  return result;
}

async function rebuildVariables() {
  return (await rebuildProjectIndexes({ assets: false })).variables;
}

async function rebuildAssets() {
  return (await rebuildProjectIndexes({ variables: false })).assets;
}

function scenePath(value) {
  const name = sceneName(value);
  if (!name) return null;
  const root = path.resolve(SCENES_ROOT);
  const target = path.resolve(root, name);
  return target.startsWith(`${root}${path.sep}`) ? target : null;
}

function isPathInside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

function outsideProjectPath(label) {
  const error = new Error(`${label} は作品フォルダー外を参照できません`);
  error.code = 'EPATHOUTSIDE';
  return error;
}

function assertRegularProjectFile(info, label) {
  if (!info.isFile() || info.isSymbolicLink() || info.nlink > 1) throw outsideProjectPath(label);
}

async function realProjectDirectory(directory, label) {
  const projectRoot = await fs.realpath(PROJECT_ROOT);
  const resolved = await fs.realpath(directory);
  if (!isPathInside(projectRoot, resolved)) throw outsideProjectPath(label);
  return resolved;
}

async function ensureProjectDirectory(directory, label) {
  const lexicalProjectRoot = path.resolve(PROJECT_ROOT);
  const target = path.resolve(directory);
  if (!isPathInside(lexicalProjectRoot, target)) throw outsideProjectPath(label);
  const projectRoot = await fs.realpath(PROJECT_ROOT);
  let probe = target;
  while (true) {
    try {
      const resolved = await fs.realpath(probe);
      if (!isPathInside(projectRoot, resolved)) throw outsideProjectPath(label);
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(probe);
      if (parent === probe) throw error;
      probe = parent;
    }
  }
  await fs.mkdir(target, { recursive: true });
  return realProjectDirectory(target, label);
}

async function safeScenePath(value, { createParents = false } = {}) {
  const target = scenePath(value);
  if (!target) throw new Error('シナリオのファイル名が正しくありません');
  const root = await realProjectDirectory(SCENES_ROOT, 'scenario_dir');

  // Check existing ancestors before mkdir so a symlink cannot redirect even
  // directory creation outside the selected project.
  let probe = path.dirname(target);
  while (true) {
    try {
      const resolved = await fs.realpath(probe);
      if (!isPathInside(root, resolved)) throw outsideProjectPath('シナリオパス');
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(probe);
      if (parent === probe) throw error;
      probe = parent;
    }
  }

  if (createParents) {
    await fs.mkdir(path.dirname(target), { recursive: true });
    const resolvedParent = await fs.realpath(path.dirname(target));
    if (!isPathInside(root, resolvedParent)) throw outsideProjectPath('シナリオパス');
  }

  try {
    const info = await fs.lstat(target);
    assertRegularProjectFile(info, 'シナリオパス');
    const resolved = await fs.realpath(target);
    if (!isPathInside(root, resolved)) throw outsideProjectPath('シナリオパス');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return target;
}

async function safeAssetPath(relative, { createParents = false } = {}) {
  const parts = String(relative || '').replaceAll('\\', '/').split('/');
  if (parts.some((part) => !isSafeProjectPathComponent(part))) throw outsideProjectPath('素材パス');
  const requested = path.resolve(ASSETS_ROOT, ...parts);
  const lexicalRoot = path.resolve(ASSETS_ROOT);
  if (requested === lexicalRoot || !isPathInside(lexicalRoot, requested)) throw outsideProjectPath('素材パス');
  if (createParents) await ensureProjectDirectory(path.dirname(requested), 'asset_dir');
  const root = await realProjectDirectory(ASSETS_ROOT, 'asset_dir');
  try {
    const info = await fs.lstat(requested);
    assertRegularProjectFile(info, '素材パス');
    const resolved = await fs.realpath(requested);
    if (!isPathInside(root, resolved)) throw outsideProjectPath('素材パス');
    return resolved;
  } catch (error) {
    if (error.code !== 'ENOENT' || !createParents) throw error;
    return requested;
  }
}

async function safeSettingPath(relative, { createParents = false, allowMissing = false } = {}) {
  const normalized = String(relative || '').replaceAll('\\', '/');
  if (!normalized || normalized.split('/').some((part) => !isSafeProjectPathComponent(part)) || !['.txt', '.md', '.json', '.html', '.css'].includes(path.posix.extname(normalized).toLowerCase())) {
    throw outsideProjectPath('setting path');
  }
  const requested = path.resolve(SETTINGS_ROOT, normalized);
  const lexicalRoot = path.resolve(SETTINGS_ROOT);
  if (!isPathInside(lexicalRoot, requested)) throw outsideProjectPath('setting path');
  if (createParents) await ensureProjectDirectory(path.dirname(requested), 'setting');
  const root = await realProjectDirectory(SETTINGS_ROOT, 'setting');
  try {
    const info = await fs.lstat(requested);
    assertRegularProjectFile(info, 'setting path');
    const resolved = await fs.realpath(requested);
    if (!isPathInside(root, resolved)) throw outsideProjectPath('setting path');
    return resolved;
  } catch (error) {
    if (error.code !== 'ENOENT' || (!createParents && !allowMissing)) throw error;
    return requested;
  }
}

async function safeSettingDocumentPath(relative, { createParents = false, allowMissing = false } = {}) {
  if (!layout.legacySettings) return safeSettingPath(relative, { createParents, allowMissing });
  const normalized = String(relative || '').replaceAll('\\', '/');
  if (normalized === 'setting.txt') return safeSettingPath(normalized, { createParents, allowMissing });
  if (!normalized || normalized.split('/').some((part) => !isSafeProjectPathComponent(part)) || !['.txt', '.md', '.json', '.html', '.css'].includes(path.posix.extname(normalized).toLowerCase())) throw outsideProjectPath('setting document');
  const root = path.resolve(PROJECT_ROOT, 'setting');
  const requested = path.resolve(root, normalized);
  if (!isPathInside(root, requested)) throw outsideProjectPath('setting document');
  if (createParents) await ensureProjectDirectory(path.dirname(requested), 'setting');
  const realRoot = await realProjectDirectory(root, 'setting');
  try {
    const info = await fs.lstat(requested);
    assertRegularProjectFile(info, 'setting document');
    const resolved = await fs.realpath(requested);
    if (!isPathInside(realRoot, resolved)) throw outsideProjectPath('setting document');
    return resolved;
  } catch (error) {
    if (error.code !== 'ENOENT' || (!createParents && !allowMissing)) throw error;
    return requested;
  }
}

async function safeBuildPath(relative, { createParents = false } = {}) {
  const requested = path.resolve(NATIVE_PACKAGES_ROOT, relative);
  const lexicalRoot = path.resolve(NATIVE_PACKAGES_ROOT);
  if (requested === lexicalRoot || !isPathInside(lexicalRoot, requested)) throw outsideProjectPath('.novel/build');
  if (createParents) await ensureProjectDirectory(path.dirname(requested), '.novel/build');
  const root = await realProjectDirectory(NATIVE_PACKAGES_ROOT, '.novel/build');
  try {
    const info = await fs.lstat(requested);
    assertRegularProjectFile(info, '.novel/build');
    const resolved = await fs.realpath(requested);
    if (!isPathInside(root, resolved)) throw outsideProjectPath('.novel/build');
    return resolved;
  } catch (error) {
    if (error.code !== 'ENOENT' || !createParents) throw error;
    return requested;
  }
}

async function safeDataPath(relative, { createParents = false } = {}) {
  const requested = path.resolve(DATA_ROOT, relative);
  const lexicalRoot = path.resolve(DATA_ROOT);
  if (requested === lexicalRoot || !isPathInside(lexicalRoot, requested)) throw outsideProjectPath('.novel');
  if (createParents) await ensureProjectDirectory(path.dirname(requested), '.novel');
  const root = await realProjectDirectory(DATA_ROOT, '.novel');
  try {
    const info = await fs.lstat(requested);
    assertRegularProjectFile(info, '.novel');
    const resolved = await fs.realpath(requested);
    if (!isPathInside(root, resolved)) throw outsideProjectPath('.novel');
    return resolved;
  } catch (error) {
    if (error.code !== 'ENOENT' || !createParents) throw error;
    return requested;
  }
}

function parseCatalog(source) {
  const catalog = {};
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*/, '').trim();
    if (!line) continue;
    const asset = /^([A-Za-z][A-Za-z0-9_-]*)\s+([A-Za-z][A-Za-z0-9_.-]*)\s*=\s*(\S+)$/.exec(line);
    if (asset) {
      (catalog[asset[1]] ||= []).push(asset[2]);
      continue;
    }
    const match = /^([A-Za-z][A-Za-z0-9_-]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const values = match[2].split(',').map((value) => value.trim()).filter(Boolean);
    catalog[match[1]] = [...new Set(values)];
  }
  return catalog;
}

async function readCatalog() {
  const source = await fs.readFile(CATALOG_FILE, 'utf8');
  return { source, catalog: parseCatalog(source) };
}

function splitSourceLines(source) {
  return source.split(/\r\n|[\r\n\u2028\u2029]/);
}

function collectSyntaxDiagnostics(source, file = 'current') {
  const { parse } = require('../dist');
  const diagnostics = [];
  const lines = splitSourceLines(source);
  const maskedLines = [...lines];
  for (let attempt = 0; attempt <= 100; attempt++) {
    try { parse(maskedLines.join('\n')); break; }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const line = Number(error?.token?.line || message.match(/行\s*(\d+)/)?.[1] || message.match(/line\s+(\d+)/i)?.[1] || 1);
      const column = Number(error?.startColumn || error?.token?.column || message.match(/列\s*(\d+)/)?.[1] || message.match(/column\s+(\d+)/i)?.[1] || 1);
      const index = line - 1;
      if (index < 0 || index >= maskedLines.length) break;
      if (attempt === 100) {
        diagnostics.push({
          code: 'syntax-diagnostics-truncated', severity: 'warning',
          message: 'syntax errors が100件を超えたため、残りのdiagnosticsを省略しました。',
          file, line, column, endColumn: column,
        });
        break;
      }
      const endColumn = Math.max(column + 1, Number(error?.endColumn || error?.token?.sourceEndColumn || (error?.token ? column + Math.max(1, String(error.token.value || '').length) : Math.max(column, lines[index].length + 1))));
      diagnostics.push({ code: 'syntax-error', severity: 'error', message, file, line, column, endColumn });
      const currentLine = maskedLines[index];
      const start = column - 1;
      const token = String(error?.token?.value || '');
      const tokenMatchesSource = error?.name === 'SyntaxError' && error?.token?.type === 'symbol'
        && token.length > 0 && start >= 0 && currentLine.slice(start, start + token.length) === token;
      const nextLine = tokenMatchesSource
        ? `${currentLine.slice(0, start)}${' '.repeat(token.length)}${currentLine.slice(start + token.length)}`
        : ' '.repeat(currentLine.length);
      if (nextLine === currentLine) break;
      maskedLines[index] = nextLine;
    }
  }
  return diagnostics;
}

async function validateSourceAssets(script, file) {
  const entries = [
    ...(script.assets || []).map((asset) => ({ path: asset.path, file: asset.file || file, line: asset.line, column: asset.column })),
    ...(script.characters || []).filter((character) => !character.external).flatMap((character) => character.poses.map((pose) => ({ path: pose.path, file: pose.file || character.file || file, line: pose.line || character.line, column: pose.column || character.column }))),
  ];
  const diagnostics = [];
  for (const entry of entries) {
    try {
      await inside(ASSETS_ROOT, String(entry.path || '').replace(/^asset[\\/]/, ''));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      diagnostics.push({
        code: 'project-error', severity: 'error',
        message: `asset '${entry.path}' を読み込めません: ${reason}`,
        file: entry.file, line: Number(entry.line) || 1, column: Number(entry.column) || 1,
        endColumn: (Number(entry.column) || 1) + String(entry.path || '').length,
      });
    }
  }
  return diagnostics;
}

// エディタの入力に対して構文・型・資産参照などを調べ、診断情報を返す。
function sayTextDisplayUnits(text) {
  const visible = NovelDialogueText.parse(String(text).replace(/\{[^{}]*\}/g, '＊＊')).text;
  let units = 0;
  for (const ch of visible) {
    const cp = ch.codePointAt(0);
    units += (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xff61 && cp <= 0xff9f) ? 0.5 : 1;
  }
  return units;
}
function* walkSayStatements(statements) {
  for (const statement of statements || []) {
    if (!statement || typeof statement !== 'object') continue;
    yield statement;
    const branches = [];
    if (Array.isArray(statement.body)) branches.push(statement.body);
    if (Array.isArray(statement.otherwise)) branches.push(statement.otherwise);
    if (Array.isArray(statement.elseIf)) for (const branch of statement.elseIf) if (Array.isArray(branch?.body)) branches.push(branch.body);
    if (Array.isArray(statement.options)) for (const option of statement.options) if (Array.isArray(option?.body)) branches.push(option.body);
    for (const branch of branches) yield* walkSayStatements(branch);
  }
}
async function sayTextFitDiagnostics(ast, sourceFile, theme) {
  const message = theme?.dialog?.message || {};
  const width = Number(message.width), height = Number(message.height), baseSize = Number(message.size);
  if (!(width > 0) || !(height > 0) || !(baseSize > 0)) return [];
  const diagnostics = [];
  for (const statement of walkSayStatements(ast.body)) {
    if (statement.kind !== 'command' || statement.name !== 'say') continue;
    const textArg = statement.args?.[1];
    if (textArg?.kind !== 'literal' || typeof textArg.value !== 'string') continue;
    let scale = 1;
    const args = statement.args || [];
    for (let index = 2; index + 1 < args.length; index += 2) {
      if (args[index]?.kind === 'literal' && args[index].value === 'size') {
        const value = Number(args[index + 1]?.value);
        if (value > 0) scale = value;
      }
    }
    const size = baseSize * scale;
    const unitsPerLine = width / size;
    const maxLines = Math.floor(height / (size * 1.9));
    if (maxLines < 1) continue;
    const capacity = unitsPerLine * maxLines;
    const units = sayTextDisplayUnits(textArg.value);
    if (units > capacity) {
      diagnostics.push({
        code: 'say-text-overflow', severity: 'warning',
        message: `セリフが会話欄からはみ出す可能性があります（推定 ${Math.ceil(units)} / 収容 ${Math.floor(capacity)}）。改行・分割するか size を小さくしてください`,
        file: sourceFile, line: statement.line, column: statement.column, endLine: statement.endLine, endColumn: statement.endColumn,
      });
    }
  }
  return diagnostics;
}
const SAY_SCRIPT_KINDS = [
  [/[\p{Script=Han}仝々〆〇ヶ]/u, 1],
  [/\p{Script=Hiragana}/u, 2],
  [/[\p{Script=Katakana}ー]/u, 3],
  [/\p{Script=Latin}/u, 4],
];
function sayScriptKind(char) {
  for (const [pattern, kind] of SAY_SCRIPT_KINDS) if (pattern.test(char)) return kind;
  return 0;
}
function sayCleanText(raw) {
  const clean = [], map = [], protectedIndex = new Set();
  let i = 0;
  const pushChar = (char, rawStart, isProtected = false) => {
    map.push(rawStart);
    if (isProtected) protectedIndex.add(clean.length);
    clean.push(char);
  };
  const protectPrecedingWord = () => {
    const kind = sayScriptKind(clean.at(-1) || '');
    if (!kind) return;
    for (let k = clean.length - 1; k >= 0 && sayScriptKind(clean[k]) === kind; k--) protectedIndex.add(k);
  };
  while (i < raw.length) {
    const c = raw[i];
    if (c === '\\' && i + 1 < raw.length) {
      const escaped = raw[i + 1] === 'n' ? '\n' : raw[i + 1] === 't' ? '\t' : raw[i + 1];
      pushChar(escaped === '\n' || escaped === '\t' ? ' ' : escaped, i);
      i += 2; continue;
    }
    if (c === '{') {
      const end = raw.indexOf('}', i + 1);
      if (end > i) { pushChar('◯', i, true); i = end + 1; continue; }
    }
    if (c === '｜') { i++; continue; }
    if (c === '《') {
      const end = raw.indexOf('》', i + 1);
      if (end > i + 1) { protectPrecedingWord(); i = end + 1; continue; }
    }
    if (raw.startsWith('［＃', i)) {
      const end = raw.indexOf('］', i + 2);
      if (end > i + 2) { i = end + 1; continue; }
    }
    const ch = String.fromCodePoint(raw.codePointAt(i));
    pushChar(ch, i);
    i += ch.length;
  }
  return { clean: clean.join(''), map, protectedIndex };
}
function japaneseCleanToRaw(entry, cleanStart, cleanEnd) {
  const rawStart = entry.map[cleanStart];
  const rawEnd = cleanEnd < entry.clean.length ? entry.map[cleanEnd] : entry.raw.length;
  return [rawStart, rawEnd];
}
function japaneseRangeProtected(entry, cleanStart, cleanEnd) {
  for (let k = cleanStart; k < cleanEnd; k++) if (entry.protectedIndex.has(k)) return true;
  return false;
}
function japaneseSayEntries(ast) {
  const entries = [];
  for (const statement of walkSayStatements([...(ast.body || []), ...(ast.functions || []), ...(ast.scenes || [])])) {
    if (statement.kind !== 'command' || statement.name !== 'say') continue;
    const textArg = statement.args?.[1];
    if (textArg?.kind !== 'literal' || typeof textArg.value !== 'string' || !textArg.value.trim()) continue;
    const raw = textArg.value;
    const cleaned = sayCleanText(raw);
    entries.push({ statement, raw, clean: cleaned.clean, map: cleaned.map, protectedIndex: cleaned.protectedIndex, key: `t${entries.length}` });
  }
  return entries;
}
let japaneseGlossaryCache = { mtimeMs: -1, map: {} };
async function loadJapaneseGlossary() {
  const file = path.join(PROJECT_ROOT, 'setting', 'japanese-words.txt');
  try {
    const stat = await fs.stat(file);
    if (japaneseGlossaryCache.mtimeMs === stat.mtimeMs) return japaneseGlossaryCache.map;
    const text = await fs.readFile(file, 'utf8');
    const map = {};
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const [word, reading] = trimmed.split(/[\t ]+/);
      if (word) map[word] = String(reading || '').trim();
    }
    japaneseGlossaryCache = { mtimeMs: stat.mtimeMs, map };
    return map;
  } catch { return {}; }
}
function japaneseAnalyzeTexts(texts, glossary = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('python', [path.join(REPO_ROOT, 'tools', 'japanese_check.py')], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) { reject(new Error(err.trim() || `japanese_check.py exited ${code}`)); return; }
      try { resolve(JSON.parse(out)); } catch (error) { reject(error); }
    });
    child.stdin.end(JSON.stringify({ texts, glossary }));
  });
}
async function japaneseReading(text) {
  const glossary = await loadJapaneseGlossary();
  return new Promise((resolve, reject) => {
    const child = spawn('python', [path.join(REPO_ROOT, 'tools', 'japanese_check.py')], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) { reject(new Error(err.trim() || `japanese_check.py exited ${code}`)); return; }
      try { resolve(JSON.parse(out).reading ?? null); } catch (error) { reject(error); }
    });
    child.stdin.end(JSON.stringify({ reading: text, glossary }));
  });
}
const japaneseAnalysisCache = new Map();
const JAPANESE_CACHE_LIMIT = 40;
async function analyzeJapanese(source, sourceFile) {
  const { parse } = require('../dist');
  const ast = await resolveProjectScript(source, SCENES_ROOT, new Set(), sourceFile);
  const entries = japaneseSayEntries(ast);
  if (!entries.length) return { entries, results: {} };
  const texts = entries.map((entry) => ({ key: entry.key, text: entry.clean }));
  const cacheKey = crypto.createHash('sha1').update(JSON.stringify(texts)).digest('hex');
  if (japaneseAnalysisCache.has(cacheKey)) return japaneseAnalysisCache.get(cacheKey);
  const response = await japaneseAnalyzeTexts(texts, await loadJapaneseGlossary());
  const report = { entries, results: response.results || {} };
  if (japaneseAnalysisCache.size >= JAPANESE_CACHE_LIMIT) japaneseAnalysisCache.delete(japaneseAnalysisCache.keys().next().value);
  japaneseAnalysisCache.set(cacheKey, report);
  return report;
}
// 分析オフセット（clean 座標）→ ソース上の文字位置。sourceColumns は
// cooked 文字（UTF-16単位）ごとの 1-based 列を持つ。
function japaneseSourceCharWidth(char) {
  return (char === '\n' || char === '"' || char === '\\') ? 2 : char.length;
}
function japaneseSourceMarks(entry, items, kind) {
  return items.map((item) => japaneseOffsetMarks(entry, item.start, item.end, kind)).filter(Boolean);
}
function japaneseOffsetMarks(entry, cleanStart, cleanEnd, kind) {
  const textArg = entry.statement.args?.[1];
  const sourceColumns = textArg?.sourceColumns;
  const quoteColumn = Number(textArg?.column) || 1;
  const cooked = entry.raw;
  if (japaneseRangeProtected(entry, cleanStart, cleanEnd)) return null;
  const [rawStart, rawEnd] = japaneseCleanToRaw(entry, cleanStart, cleanEnd);
  if (!(rawEnd > rawStart)) return null;
  const lastIndex = rawEnd - 1;
  const column = sourceColumns?.[rawStart] ?? quoteColumn + 1 + rawStart;
  const endColumn = sourceColumns?.[lastIndex] !== undefined
    ? sourceColumns[lastIndex] + japaneseSourceCharWidth(cooked[lastIndex] || '')
    : quoteColumn + 1 + rawEnd;
  return {
    column, endColumn,
    word: cooked.slice(rawStart, rawEnd),
    kind,
  };
}
function japaneseDiagnostics(report, sourceFile) {
  const diagnostics = [];
  const pushMarked = (entry, loc, code, severity, message, items, kind) => {
    const marks = japaneseSourceMarks(entry, items, kind);
    diagnostics.push({ code, severity, message, ...loc, ...(marks.length ? { marks } : {}) });
  };
  for (const entry of report.entries) {
    const result = report.results[entry.key];
    if (!result || result.error) continue;
    const loc = { file: sourceFile, line: entry.statement.line, column: entry.statement.column, endLine: entry.statement.endLine, endColumn: entry.statement.endColumn };
    const unknown = result.unknown || [];
    for (const item of unknown.slice(0, 30)) {
      pushMarked(entry, loc, 'japanese-unknown', 'warning', `辞書にない語の可能性があります: '${item.word}'`, [item], 'unknown');
    }
    const unknownRest = unknown.length - 30;
    if (unknownRest > 0) pushMarked(entry, loc, 'japanese-unknown', 'warning', `辞書にない語の可能性があります（他 ${unknownRest} 件）`, unknown.slice(30), 'unknown');
    const halfwidth = result.halfwidth || [];
    for (const item of halfwidth.slice(0, 10)) {
      pushMarked(entry, loc, 'japanese-halfwidth', 'warning', `半角カタカナが含まれています: '${item.word}'`, [item], 'halfwidth');
    }
    const punct = result.punct || [];
    for (const item of punct.slice(0, 10)) {
      pushMarked(entry, loc, 'japanese-punct', 'info', `記号が連続しています: '${item.word}'`, [item], 'punct');
    }
    const notation = result.notation || [];
    for (const item of notation.slice(0, 10)) {
      pushMarked(entry, loc, 'japanese-notation', 'info', `表記ゆれ候補: '${item.word}' → '${item.suggestion}'`, [item], 'notation');
    }
    const misuse = result.misuse || [];
    for (const item of misuse.slice(0, 10)) {
      pushMarked(entry, loc, 'japanese-misuse', 'warning', `誤用の可能性があります: '${item.word}' → '${item.suggestion}'`, [item], 'misuse');
    }
    const dupes = result.dupes || [];
    for (const item of dupes.slice(0, 10)) {
      pushMarked(entry, loc, 'japanese-dupe', 'info', `同じ語が近接して繰り返されています: '${item.word}'`, [item], 'dupes');
    }
    const grammar = result.grammar || [];
    for (const item of grammar.slice(0, 10)) {
      pushMarked(entry, loc, 'japanese-grammar', 'warning', item.message || `文法上の問題の可能性: '${item.word}'`, [item], 'grammar');
    }
    if (result.style_mixed) {
      // 多数派と異なる文体の文末をマーク（丁寧語はその語、常体は文末内容語）
      const ends = result.style_ends || [];
      const counts = {};
      for (const e of ends) counts[e.style] = (counts[e.style] || 0) + 1;
      const majority = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
      const marks = majority
        ? ends.filter((e) => e.style !== majority)
            .map((e) => japaneseOffsetMarks(entry, e.start, e.end, 'style'))
            .filter(Boolean)
        : [];
      diagnostics.push({
        code: 'japanese-style', severity: 'info', message: result.style_mixed.message, ...loc,
        ...(marks.length ? { marks } : {}),
      });
    }
  }
  return diagnostics;
}
let textlintLinter = null;
async function getTextlintLinter() {
  if (!textlintLinter) {
    const { loadTextlintrc, createLinter } = require('textlint');
    const descriptor = await loadTextlintrc({ configFilePath: path.join(REPO_ROOT, '.textlintrc.json') });
    textlintLinter = createLinter({ descriptor });
  }
  return textlintLinter;
}
async function textlintDiagnostics(report, sourceFile) {
  const linter = await getTextlintLinter();
  const diagnostics = [];
  await Promise.all(report.entries.map(async (entry) => {
    try {
      const result = await linter.lintText(entry.clean, 'say.txt');
      for (const message of (result.messages || []).slice(0, 15)) {
        const loc = message?.loc;
        let start = Number(loc?.start?.offset);
        let end = Number(loc?.end?.offset);
        if (!Number.isFinite(start) && Number(loc?.start?.column) > 0) {
          // say.txt は単一行なので column(1-based) → clean オフセット
          start = loc.start.column - 1;
          end = Number(loc?.end?.column) > 0 ? loc.end.column - 1 : start + 1;
        }
        const mark = Number.isFinite(start) && Number.isFinite(end)
          ? japaneseOffsetMarks(entry, start, end, 'textlint')
          : null;
        diagnostics.push({
          code: 'japanese-textlint',
          severity: Number(message.severity) >= 2 ? 'warning' : 'info',
          message: String(message.message || '').split('\n')[0],
          file: sourceFile, line: entry.statement.line, column: entry.statement.column,
          endLine: entry.statement.endLine, endColumn: entry.statement.endColumn,
          ...(mark ? { marks: [mark] } : {}),
        });
      }
    } catch { /* textlint failures must not break validation */ }
  }));
  return diagnostics;
}
async function validate(source, name = '', analysis = null, includeProgram = false, japaneseCheck = true) {
  const sourceFile = name || 'current';
  const syntaxDiagnostics = collectSyntaxDiagnostics(source, sourceFile);
  if (syntaxDiagnostics.length) return { ok: false, diagnostics: syntaxDiagnostics, error: syntaxDiagnostics[0].message };
  try {
    const { parse } = require('../dist');
    const { analyzeScript } = require('../dist/checker/analyzer');
    const ast = await resolveProjectScript(source, SCENES_ROOT, new Set(), sourceFile);
    const sceneLocations = ast.scenes.filter(scene => !scene.file || scene.file === sourceFile)
      .map(scene => ({ name: scene.name, line: scene.line, endLine: scene.endLine }));
    const sourceAssetDiagnostics = await validateSourceAssets(ast, sourceFile);
    const projectAnalysis = analysis || await createProjectAnalysisContext();
    const globalVariables = await globalVariableTable(name, projectAnalysis);
    const characters = await globalCharacterTable(name, projectAnalysis);
    const context = projectContext(ast, globalVariables, characters, sourceFile);
    const staticDeclarations = globalVariables.staticDeclarations || [];
    const analysisScript = staticDeclarations.length
      ? { ...ast, globals: [...staticDeclarations, ...ast.globals], body: [...staticDeclarations, ...ast.body] }
      : ast;
    const diagnostics = analyzeScript(analysisScript, sourceFile, context.globals, context.characters);
    if (diagnostics.some((item) => item.severity === 'error') || sourceAssetDiagnostics.some((item) => item.severity === 'error')) {
      const combinedDiagnostics = [...diagnostics, ...sourceAssetDiagnostics].sort((left, right) => (left.line - right.line) || (left.column - right.column));
      return { ok: false, sceneLocations, diagnostics: combinedDiagnostics, error: combinedDiagnostics.find((item) => item.severity === 'error').message };
    }
    try {
      // Keep live IDE validation on the exact same compiler entry point as
      // /api/compile and the player loader.  This prevents the editor from
      // accepting a script that only the project compiler can reject.
      const program = await compileSource(source, sourceFile, projectAnalysis);
      const { checkCharacterEdges } = require('./character-edge-check');
      const { theme } = await playerUiTheme();
      diagnostics.push(...await checkCharacterEdges(program, theme.screen,
        asset => inside(ASSETS_ROOT, String(asset).replace(/^asset[\\/]/, '')), sourceFile));
      diagnostics.push(...await sayTextFitDiagnostics({ ...ast, body: [...(ast.body || []), ...(ast.functions || []), ...(ast.scenes || [])] }, sourceFile, theme));
      if (japaneseCheck) {
        try {
          const japaneseReport = await analyzeJapanese(source, sourceFile);
          diagnostics.push(...japaneseDiagnostics(japaneseReport, sourceFile));
          diagnostics.push(...await textlintDiagnostics(japaneseReport, sourceFile));
        } catch (error) { console.warn('[japanese-check]', error); }
      }
      return {
        ok: true, sceneLocations, diagnostics, statements: ast.body.length, instructions: program.globals.length,
        ...(includeProgram ? { program } : {}),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const projectDiagnostics = message.split(/\r?\n/).filter(Boolean).map((entry) => {
        const assetPath = entry.match(/(?:asset|\u30a2\u30bb\u30c3\u30c8)\s*'([^']+)'/)?.[1] || entry.match(/'(assets[\\/][^']+)'/)?.[1];
        const sourceLines = splitSourceLines(source);
        const assetLineIndex = assetPath ? sourceLines.findIndex((line) => line.includes(assetPath)) : -1;
        const assetLine = assetLineIndex >= 0 ? assetLineIndex + 1 : 0;
        const assetColumn = assetLineIndex >= 0 ? sourceLines[assetLineIndex].indexOf(assetPath) + 1 : 1;
        const line = Number(entry.match(/line\s+(\d+)/i)?.[1] || entry.match(/行\s*(\d+)/)?.[1] || assetLine || 1);
        const referencedPath = assetPath || entry.match(/'([^']+\.(?:tds|txt))'/i)?.[1];
        const referencedLineIndex = referencedPath ? sourceLines.findIndex((lineText) => lineText.includes(referencedPath)) : -1;
        const reportedLine = referencedLineIndex >= 0 ? referencedLineIndex + 1 : line;
        const locationLine = referencedLineIndex >= 0 ? sourceLines[referencedLineIndex] : '';
        const column = referencedLineIndex >= 0 ? locationLine.indexOf(referencedPath) + 1 : (line === assetLine ? assetColumn : 1);
        const endColumn = referencedPath ? column + referencedPath.length : column;
        return { code: 'project-error', severity: 'error', message: entry, file: sourceFile, line: reportedLine, column, endColumn };
      });
      diagnostics.push(...projectDiagnostics);
      return { ok: false, sceneLocations, diagnostics, error: message };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const projectResolutionError = error?.code === 'ENOENT' || error?.code === 'EISDIR' || /(?:lstat|realpath).*no such file|no such file.*(?:lstat|realpath)/i.test(message);
    const sourceLines = splitSourceLines(source);
    const includeLineIndex = sourceLines.findIndex((lineText) => /^\s*include\b/i.test(lineText));
    const includeTarget = includeLineIndex >= 0 ? sourceLines[includeLineIndex].match(/^\s*include\s+["']?([^\s"']+)/i)?.[1] : '';
    const located = error && typeof error === 'object' ? error : {};
    const token = located.token || {};
    const diagnosticFile = typeof located.file === 'string' && located.file ? located.file : sourceFile;
    const line = Number(token.line || located.line || message.match(/(?:at )?line\s+(\d+)/i)?.[1] || message.match(/(\d+)行/)?.[1] || (diagnosticFile === sourceFile && includeLineIndex >= 0 ? includeLineIndex + 1 : 1));
    const lineText = sourceLines[line - 1] || '';
    let column = located.startColumn || token.column || located.column;
    if (!column) {
      const messageColumn = Number(message.match(/column\s+(\d+)/i)?.[1] || message.match(/(\d+)列/)?.[1] || 0);
      column = diagnosticFile === sourceFile && includeTarget && lineText.includes(includeTarget)
        ? lineText.indexOf(includeTarget) + 1
        : messageColumn || (diagnosticFile === sourceFile && includeLineIndex >= 0 ? lineText.indexOf('include') + 1 : 1);
    }
    column = Number(column);
    const endColumn = Number(located.endColumn || token.sourceEndColumn || (diagnosticFile === sourceFile && includeTarget ? column + includeTarget.length : column));
    return { ok: false, diagnostics: [{ code: projectResolutionError ? 'project-error' : 'syntax-error', severity: 'error', message, file: diagnosticFile, line, column, endColumn }], error: message };
  }
}

async function compileSource(source, name = '', analysis = null, options = {}) {
  const projectAnalysis = analysis || await createProjectAnalysisContext();
  const [globalVariables, characters] = await Promise.all([
    globalVariableTable(name, projectAnalysis), globalCharacterTable(name, projectAnalysis),
  ]);
  return compileProject(source, ASSETS_ROOT, SCENES_ROOT, globalVariables, characters, name || 'current', options);
}

async function editorSymbols(source, name = '') {
  const sourceName = sceneName(name) || 'current';
  const script = await resolveProjectScript(source, SCENES_ROOT, new Set(), sourceName);
  const variables = [];
  const declaredLists = new Map();
  const indexListDeclarations = (statements = []) => {
    for (const statement of statements) {
      if (statement.kind === 'declare' && statement.type?.kind === 'list') {
        if (!declaredLists.has(statement.name)) declaredLists.set(statement.name, new Set());
        declaredLists.get(statement.name).add(statement.type.value);
      }
      if (statement.kind === 'if') { indexListDeclarations(statement.body); statement.elseIf.forEach((branch) => indexListDeclarations(branch.body)); indexListDeclarations(statement.otherwise); }
      else if (statement.kind === 'choice') statement.options.forEach((option) => indexListDeclarations(option.body));
      else if (statement.kind === 'for' || statement.kind === 'forEach' || statement.kind === 'while' || statement.kind === 'parallel') indexListDeclarations(statement.body);
    }
  };
  indexListDeclarations(script.globals);
  for (const fn of script.functions) {
    for (const parameter of fn.params || []) if (parameter.type?.kind === 'list') {
      if (!declaredLists.has(parameter.name)) declaredLists.set(parameter.name, new Set());
      declaredLists.get(parameter.name).add(parameter.type.value);
    }
    indexListDeclarations(fn.body);
  }
  for (const scene of script.scenes) indexListDeclarations(scene.body);
  const loopElementType = (expression) => {
    if (!expression) return 'unknown';
    if (expression.kind === 'list') {
      const item = expression.items[0];
      return !item ? 'unknown' : item.kind === 'float' ? 'float' : item.kind === 'literal'
        ? typeof item.value === 'string' ? 'str' : typeof item.value === 'boolean' ? 'bool' : 'int' : 'unknown';
    }
    if (expression.kind === 'call') {
      if (expression.name === 'text.split') return 'str';
      if (expression.name === 'list.append') return loopElementType(expression.args[0]);
      const fn = script.functions.find((item) => item.name === expression.name);
      if (fn?.returnType?.kind === 'list') return fn.returnType.value;
    }
    if (expression.kind === 'variable') {
      const types = declaredLists.get(expression.name);
      if (types?.size === 1) return [...types][0];
    }
    return 'unknown';
  };
  const visit = (statements, scope, container) => {
    for (const statement of statements || []) {
      if (statement.kind === 'declare') variables.push({
        name: statement.name, type: statement.type, constant: Boolean(statement.constant), global: Boolean(statement.global),
        initial: statement.initial, line: statement.nameLine || statement.line, column: statement.nameColumn || statement.column,
        scope, container, file: statement.file || sourceName,
      });
      else if (statement.kind === 'for') {
        variables.push({ name: statement.name, type: 'int', constant: true, scope: 'loop', container, line: statement.nameLine || statement.line, column: statement.nameColumn || statement.column, file: statement.file || sourceName });
        visit(statement.body, scope, container);
      } else if (statement.kind === 'forEach') {
        variables.push({ name: statement.name, type: loopElementType(statement.iterable), constant: true, scope: 'loop', container, line: statement.nameLine || statement.line, column: statement.nameColumn || statement.column, file: statement.file || sourceName });
        visit(statement.body, scope, container);
      } else if (statement.kind === 'if') {
        visit(statement.body, scope, container);
        for (const branch of statement.elseIf || []) visit(branch.body, scope, container);
        visit(statement.otherwise, scope, container);
      } else if (statement.kind === 'choice') for (const option of statement.options || []) visit(option.body, scope, container);
      else if (statement.kind === 'while' || statement.kind === 'parallel') visit(statement.body, scope, container);
    }
  };
  visit(script.globals, 'global', 'global');
  for (const fn of script.functions) {
    for (const param of fn.params || []) variables.push({ name: param.name, type: param.type, constant: false, global: false, parameter: true, line: param.line || fn.line, column: param.column || fn.column, scope: 'function', container: fn.name, file: fn.file || sourceName });
    visit(fn.body, 'function', fn.name);
  }
  for (const scene of script.scenes) visit(scene.body, 'scene', scene.name);
  return {
    functions: script.functions.map(fn => ({ name: fn.name, params: fn.params, returnType: fn.returnType, line: fn.line, column: fn.column, file: fn.file || sourceName })),
    structs: script.structs.map(item => ({ name: item.name, fields: Object.entries(item.fields).map(([name, type]) => ({ name, type, ...(item.fieldLocations?.[name] || {}) })), line: item.line, column: item.column, file: item.file || sourceName })),
    characters: script.characters.map(item => ({ name: item.name, properties: item.properties, poses: item.poses, line: item.line, column: item.column, file: item.file || sourceName })),
    assets: script.assets.map(item => ({ type: item.type, name: item.name, path: item.path, line: item.line, column: item.column, file: item.file || sourceName })),
    scenes: script.scenes.map(item => ({ name: item.name, line: item.line, endLine: item.endLine, file: item.file || sourceName })),
    includes: script.includes.map(item => ({ path: item.path, alias: item.alias, line: item.line, column: item.column, file: item.file || sourceName })),
    variables,
  };
}

async function configuredEntry(name) {
  const requested = sceneName(name);
  return sceneName(requested || (await readSceneConfig()).start_file || '');
}

async function invalidateBuildState(entry) {
  if (!entry) return;
  const stateName = `${path.basename(entry, path.extname(entry))}.build-state.json`;
  try {
    const statePath = await safeBuildPath(stateName);
    await fs.rm(statePath, { force: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

// 単一シーンだけでなくincludeや遷移先も解決し、実行用プロジェクトを組み立てる。
async function buildWholeProject(name) {
  const entry = await configuredEntry(name);
  // A failed rebuild must not leave the previous scenario snapshot marked as
  // current. The last complete package remains available as a rollback, while
  // Play sees that it needs a successful build before launching it.
  await invalidateBuildState(entry);
  const sceneFiles = await listScenes();
  if (!entry || !sceneFiles.includes(entry)) return {
    ok: false,
    build: true,
    fileCount: sceneFiles.length,
    diagnostics: [{ code: 'project-error', severity: 'error', message: '開始ファイルが見つかりません', file: entry || 'current', line: 1, column: 1 }],
    error: '開始ファイルが見つかりません',
  };

  const diagnostics = [];
  for (const file of sceneFiles) {
    const source = await readSceneSource(file);
    diagnostics.push(...collectSyntaxDiagnostics(source, file));
  }

  if (!diagnostics.length) {
    for (const file of sceneFiles) {
      const source = await readSceneSource(file);
      const report = await validate(source, file);
      diagnostics.push(...(report.diagnostics || []));
    }
  }

  if (!diagnostics.some((item) => item.severity === 'error')) {
    const startScreenBuildDiagnostics = require('./start-screen-build-check');
    const sources = new Map();
    const resolvedFunctionsByFile = new Map();
    for (const file of sceneFiles) {
      const source = await readSceneSource(file);
      sources.set(file, source);
      const resolved = await resolveProjectScript(source, SCENES_ROOT, new Set(), file);
      resolvedFunctionsByFile.set(file, resolved.functions);
    }
    diagnostics.push(...startScreenBuildDiagnostics(sources, entry, resolvedFunctionsByFile));
  }
  const uniqueDiagnostics = [...new Map(diagnostics.map((item) => [
    JSON.stringify([item.code, item.severity, item.file, item.line, item.column, item.endLine, item.endColumn, item.message]), item,
  ])).values()];
  const firstError = uniqueDiagnostics.find((item) => item.severity === 'error' || item.buildBlocking);
  if (firstError) return { ok: false, build: true, fileCount: sceneFiles.length, diagnostics: uniqueDiagnostics, error: firstError.message };

  try {
    const buildSnapshot = await readScenarioBuildSnapshot(entry);
    await ensureProjectDirectory(NATIVE_PACKAGES_ROOT, '.novel/build');
    const packageName = `${path.basename(entry, path.extname(entry))}.nsp.json`;
    const packagePath = await safeBuildPath(packageName, { createParents: true });
    const data = await pack(scenePath(entry), packagePath, {
      projectRoot: PROJECT_ROOT, scenesRoot: SCENES_ROOT, assetsRoot: ASSETS_ROOT,
      // Re-run the startup-flow guard against pack's own source snapshot. The
      // earlier pass supplies IDE diagnostics, but files may change before pack reads them.
      requireStartScreenFlow: true,
    });
    const verifiedSnapshot = await readScenarioBuildSnapshot(entry);
    if (JSON.stringify(buildSnapshot.files) !== JSON.stringify(verifiedSnapshot.files)) {
      throw new Error('Build 中にシナリオが変更されました。もう一度 Build を実行してください');
    }
    const statePath = await safeBuildPath(`${path.basename(entry, path.extname(entry))}.build-state.json`, { createParents: true });
    await fs.writeFile(statePath, `${JSON.stringify(buildSnapshot, null, 2)}\n`, 'utf8');
    return {
      ok: true, build: true, fileCount: sceneFiles.length, diagnostics: uniqueDiagnostics,
      name: packageName, path: `.novel/build/${packageName}`,
      instructions: Object.values(data.files || {}).reduce((count, program) => count + (program.globals?.length || 0) + (program.scenes || []).reduce((sum, scene) => sum + (scene.instructions?.length || 0), 0), 0),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false, build: true, fileCount: sceneFiles.length,
      diagnostics: [...uniqueDiagnostics, { code: 'project-error', severity: 'error', message, file: entry, line: Number(message.match(/line\s+(\d+)/i)?.[1] || 1), column: 1 }],
      error: message,
    };
  }
}

async function readScenarioBuildSnapshot(entry) {
  const files = {};
  for (const file of await listScenes()) {
    const source = await readSceneSource(file);
    files[file] = crypto.createHash('sha256').update(source, 'utf8').digest('hex');
  }
  return { version: 1, entry, files };
}

async function projectBuildStatus(name) {
  const entry = await configuredEntry(name);
  if (!entry) return { built: false, changedFiles: [], reason: 'entry-missing' };
  const stateName = `${path.basename(entry, path.extname(entry))}.build-state.json`;
  let previous;
  try {
    previous = JSON.parse(await fs.readFile(await safeBuildPath(stateName), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { built: false, changedFiles: [], reason: 'not-built' };
  }
  if (previous.version !== 1 || previous.entry !== entry || !previous.files || typeof previous.files !== 'object') {
    return { built: false, changedFiles: [], reason: 'build-state-invalid' };
  }
  const current = await readScenarioBuildSnapshot(entry);
  const changedFiles = [...new Set([...Object.keys(previous.files), ...Object.keys(current.files)])]
    .filter((file) => previous.files[file] !== current.files[file]).sort();
  return { built: changedFiles.length === 0, changedFiles, reason: changedFiles.length ? 'scenario-changed' : 'up-to-date' };
}

async function serveStatic(response, pathname) {
  if (pathname === '/shared/font-catalog.js' || /^\/shared\/fonts\/[A-Za-z0-9-]+\.(ttf|txt)$/.test(pathname)) {
    const name = path.basename(pathname);
    const { fonts } = require('../shared/font-catalog');
    if (name !== 'font-catalog.js' && !fonts.some(font => font.file === name || font.license === name)) { text(response, 404, 'Font not found'); return; }
    const file = path.join(REPO_ROOT, 'shared', name === 'font-catalog.js' ? name : `fonts/${name}`);
    response.writeHead(200, { 'Content-Type': name.endsWith('.ttf') ? 'font/ttf' : name.endsWith('.js') ? 'application/javascript' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
    response.end(await fs.readFile(file)); return;
  }
  if (pathname === '/asset' || pathname.startsWith('/asset/')) {
    let relative;
    try { relative = decodeURIComponent(pathname.slice('/asset/'.length)); }
    catch { text(response, 400, 'asset pathのpercent-encodingが正しくありません。'); return; }
    try {
      const requested = await safeAssetPath(relative);
      const stat = await fs.stat(requested);
      if (!stat.isFile()) {
        text(response, 404, '要求されたファイルが見つかりません');
        return;
      }
      const extension = path.extname(requested).toLowerCase();
      const contentType = CONTENT_TYPES[extension];
      if (!contentType) {
        text(response, 415, '対応していないメディア形式です');
        return;
      }
      response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
      response.end(await fs.readFile(requested));
    } catch (error) {
      if (error?.code === 'EPATHOUTSIDE') {
        text(response, 403, '作品のassetフォルダー外は参照できません');
        return;
      }
      if (error?.code === 'ENOENT') {
        text(response, 404, '要求されたファイルが見つかりません');
        return;
      }
      throw error;
    }
    return;
  }
  const relative = pathname === '/' ? 'start.html' : pathname.slice(1);
  if (!['start.html', 'start.js', 'start.css', 'theme.css', 'index.html', 'editor.js', 'ui-settings.js', 'styles.css', 'scrollbars.css', 'player.html', 'player.js', 'runtime.js', 'dialogue-text.js', 'screen-document.js', 'save-store.js', 'player.css', 'flow.html', 'flow.js', 'flow-layout.js', 'flow.css', 'engine.html', 'assets/desktop-icon.png', 'shared/formatter.js', 'docs/tds-language-and-editor-guide.md', 'docs/terminal-reference.md', 'docs/novelkit-api.md', 'docs/syntax-reference.md', 'vendor/prism/prism-core.min.js', 'vendor/prism/prism-markup.min.js', 'vendor/prism/prism-css.min.js', 'vendor/xterm/xterm.js', 'vendor/xterm/xterm.css', 'vendor/xterm/addon-fit.js', 'terminal.js'].includes(relative)) {
    text(response, 404, '要求されたファイルが見つかりません');
    return;
  }
  const extension = path.extname(relative);
  response.writeHead(200, { 'Content-Type': CONTENT_TYPES[extension], 'Cache-Control': 'no-store' });
  const root = relative.startsWith('shared/') || relative.startsWith('docs/') ? REPO_ROOT : EDIT_ROOT;
  response.end(await fs.readFile(path.join(root, relative)));
}

async function serveNativePackage(response, url) {
  const name = nativePackageName(url.searchParams.get('name'));
  if (!name) return json(response, 400, { error: 'Native package 名が正しくありません' });
  try {
    const file = await safeBuildPath(name);
    if (!file) return json(response, 403, { error: 'Native package の path が正しくありません' });
    const data = await fs.readFile(file);
    response.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    });
    response.end(data);
  } catch (error) {
    if (error?.code === 'EPATHOUTSIDE') return json(response, 403, { error: 'Native package の path が作品フォルダーの外を指しています。' });
    if (error?.code === 'ENOENT') return json(response, 404, { error: 'Native package が見つかりません。' });
    throw error;
  }
}

function handleApi(request, response, url) {
  const mode = request.method === 'POST' && url.pathname === '/api/project/open' ? 'exclusive' : 'shared';
  return withProjectContext(mode, () => handleApiInProjectContext(request, response, url));
}

// /api/* の操作をプロジェクト単位の読み書き制御の中で実行する。
async function handleApiInProjectContext(request, response, url) {
  if (request.method === 'GET' && url.pathname === '/api/standard-library') {
    try { return json(response, 200, { modules: await listStandardLibrary() }); }
    catch (error) { return json(response, 500, { error: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'GET' && url.pathname === '/api/standard-library-file') {
    try { return json(response, 200, await readStandardLibraryFile(url.searchParams.get('name') || '')); }
    catch (error) { return json(response, error?.code === 'ENOENT' ? 404 : 400, { error: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'GET' && url.pathname === '/api/scenes') {
    return json(response, 200, { scenes: await listScenes() });
  }
  if (request.method === 'GET' && url.pathname === '/api/files') return json(response, 200, { title: layout.title, projectRoot: PROJECT_ROOT, scenarioDir: layout.settings.scenario_dir, files: await listProjectFiles() });
  if (request.method === 'GET' && url.pathname === '/api/setting-file') {
    const name = String(url.searchParams.get('name') || '').replaceAll('\\', '/').replace(/^setting\//, '');
    try {
      const file = await safeSettingDocumentPath(name);
      const source = await fs.readFile(file, 'utf8');
      return json(response, 200, { name: `setting/${name}`, source, revision: sceneRevision(source) });
    } catch (error) { return json(response, error?.code === 'ENOENT' ? 404 : 400, { error: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'PUT' && url.pathname === '/api/setting-file') {
    const body = await readJson(request);
    const name = String(body.name || '').replaceAll('\\', '/').replace(/^setting\//, '');
    if (typeof body.source !== 'string') return json(response, 400, { error: '設定ファイルの本文が正しくありません。' });
    if (body.expectedRevision !== undefined && typeof body.expectedRevision !== 'string') return json(response, 400, { error: '設定ファイルのリビジョン値が正しくありません。' });
    if (Buffer.byteLength(body.source, 'utf8') > MAX_BODY_BYTES) return json(response, 413, { error: 'シナリオファイルは2MBを超えています。' });
    let settings = null;
      let jsonValue = null;
    try {
      if (name === 'setting.txt') {
        settings = parseSettings(body.source);
      } else if (path.posix.extname(name).toLowerCase() === '.json') {
          jsonValue = JSON.parse(body.source);
          if (name === 'game-screens.json') validateGameScreens(jsonValue);
          if (name === 'player-ui.json' && !(jsonValue?.version === 1 && jsonValue.screen && jsonValue.dialog?.message && jsonValue.dialog?.nameplate?.text && jsonValue.choices)) throw new Error('再生UIの設定が正しくありません');
      }
        if (name === 'player-ui.json') validatePlayerUiTheme(jsonValue);
      return await withProjectWriteLock(PROJECT_ROOT, async () => {
        const file = await safeSettingDocumentPath(name, { allowMissing: true });
        if (body.expectedRevision !== undefined) {
          let current;
          try { current = sceneRevision(await fs.readFile(file, 'utf8')); }
          catch (error) { if (error?.code === 'ENOENT') return json(response, 409, { error: '設定ファイルが外部で変更されました。再読み込みしてから保存してください。', code: 'SETTING_CONFLICT' }); throw error; }
          if (current !== body.expectedRevision) return json(response, 409, { error: '設定ファイルが外部で変更されました。再読み込みしてから保存してください。', code: 'SETTING_CONFLICT', revision: current });
        }
        if (settings) {
          await ensureProjectDirectory(path.resolve(PROJECT_ROOT, settings.scenario_dir), 'scenario_dir');
          await ensureProjectDirectory(path.resolve(PROJECT_ROOT, settings.asset_dir), 'asset_dir');
        }
        await safeSettingDocumentPath(name, { createParents: true });
        await fs.writeFile(file, body.source, 'utf8');
        if (settings) bindLayout(PROJECT_ROOT);
        return json(response, 200, { ok: true, name: `setting/${name}`, revision: sceneRevision(body.source) });
      });
    } catch (error) { return json(response, requestErrorStatus(error), { error: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'GET' && url.pathname === '/api/project/changes') return json(response, 200, await projectChangeTracker.changes(PROJECT_ROOT, String(url.searchParams.get('since') || '').slice(0, 500)));
  if (request.method === 'GET' && url.pathname === '/api/project') return json(response, 200, await projectInfo());
  if (request.method === 'PUT' && url.pathname === '/api/project/settings') {
    try {
      const body = await readJson(request);
      return json(response, 200, { ok: true, ...(await withProjectWriteLock(PROJECT_ROOT, () => updateProjectSettings(body))) });
    }
    catch (error) { return json(response, requestErrorStatus(error), { error: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'GET' && url.pathname === '/api/player-ui') {
    try { return json(response, 200, await playerUiTheme()); }
    catch (error) { return json(response, 400, { error: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'GET' && url.pathname === '/api/ui-preview-frames') {
    try {
      const { collectUiPreviewFrames } = require('../tools/ui-preview');
      const theme = await playerUiTheme();
      const analysis = await createProjectAnalysisContext();
      const result = await collectUiPreviewFrames({ entry: layout.settings.start_file, theme: theme.theme, load: async name => {
        const normalized = sceneName(name); if (!normalized) throw Error('シナリオのパスが不正です');
        const source = await fs.readFile(await safeScenePath(normalized), 'utf8');
        const program = await compileSource(source, normalized, analysis); program.sourceFile = normalized; return program;
      } });
      return json(response, 200, result);
    } catch (error) { return json(response, 400, { error: error.message }); }
  }
  if (request.method === 'PUT' && url.pathname === '/api/player-ui') {
    try {
      const body = await readJson(request);
      return json(response, 200, await withProjectWriteLock(PROJECT_ROOT, () => updatePlayerUiTheme(body.theme)));
    }
    catch (error) { return json(response, requestErrorStatus(error), { error: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'GET' && url.pathname === '/api/game-screens') {
    try { return json(response, 200, await gameScreens()); }
    catch (error) { return json(response, 400, { error: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'PUT' && url.pathname === '/api/game-screens') {
    try {
      const body = await readJson(request);
      return json(response, 200, await withProjectWriteLock(PROJECT_ROOT, () => updateGameScreens(body.screens, body.documents || {})));
    }
    catch (error) { return json(response, requestErrorStatus(error), { error: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'GET' && url.pathname === '/api/browse') {
    try { return json(response, 200, await browseDirectories(url.searchParams.get('path') || '')); }
    catch (error) { return json(response, 400, { error: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'POST' && url.pathname === '/api/project/open') {
    const body = await readJson(request);
    if (body.create !== undefined && typeof body.create !== 'boolean') return json(response, 400, { error: 'create は boolean で指定してください。' });
    if (body.emptyOnly !== undefined && typeof body.emptyOnly !== 'boolean') return json(response, 400, { error: 'emptyOnly は boolean で指定してください。' });
    try { return json(response, 200, { ok: true, ...(await openProjectFolder(body.path, body.create === true, body.emptyOnly === true)) }); }
    catch (error) {
      const payload = { error: error instanceof Error ? error.message : String(error) };
      if (error?.needsCreate) { payload.needsCreate = true; payload.projectRoot = error.projectRoot; payload.isEmpty = error.isEmpty; return json(response, 409, payload); }
      return json(response, 400, payload);
    }
  }
  if (request.method === 'DELETE' && url.pathname === '/api/file') {
    const body = await readJson(request); const name = String(body.path || '').replaceAll('\\', '/');
    if (!/^[A-Za-z0-9_./-]+$/.test(name) || name.split('/').some((part) => !part || part === '.' || part === '..')) return json(response, 400, { error: 'パスが正しくないか、使用できません' });
    try {
      const result = await withProjectWriteLock(PROJECT_ROOT, async () => {
        const assetPrefix = `${layout.settings.asset_dir}/`;
        const scenePrefix = `${layout.settings.scenario_dir}/`;
        const target = name.startsWith(assetPrefix)
          ? await safeAssetPath(name.slice(assetPrefix.length))
          : name.startsWith(scenePrefix)
            ? await safeScenePath(name.slice(scenePrefix.length))
            : null;
        if (!target) return { status: 400, error: 'パスが正しくないか、使用できません' };
        const info = await fs.lstat(target);
        if (!info.isFile()) return { status: 400, error: 'パスが正しくないか、使用できません' };
        await fs.unlink(target);
        await rebuildProjectIndexes();
        return { status: 200 };
      });
      if (result.status !== 200) return json(response, result.status, { error: result.error });
    } catch (error) {
      return json(response, error?.code === 'ENOENT' ? 404 : 400, { error: error instanceof Error ? error.message : String(error) });
    }
    return json(response, 200, { ok: true });
  }
  if (request.method === 'GET' && url.pathname === '/api/scene-graph') return json(response, 200, await sceneGraph());
  if (request.method === 'GET' && url.pathname === '/api/flow-domains') {
    const file = url.searchParams.get('file') || '';
    const scene = url.searchParams.get('scene') || '';
    const line = Number(url.searchParams.get('line'));
    const names = (url.searchParams.get('names') || '').split(',').filter((name) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)).slice(0, 128);
    if (!scene || !Number.isSafeInteger(line) || line < 1 || !names.length) return json(response, 400, { error: 'パスが正しくないか、使用できません' });
    try {
      const { analyzeStartDomains } = require('./flow-domains');
      const source = await readSceneSource(file);
      const ast = await resolveProjectScript(source, SCENES_ROOT, new Set(), file);
      const target = ast.scenes.find((item) => item.name === scene && (item.file || file) === file);
      if (!target || line < target.line || line > (target.endLine || target.line)) return json(response, 400, { error: 'パスが正しくないか、使用できません' });
      const configured = await readStaticVariables(DATA_ROOT);
      const analysis = await createProjectAnalysisContext();
      const [globalVariables, characters] = await Promise.all([
        globalVariableTable(file, analysis), globalCharacterTable(file, analysis),
      ]);
      const definitions = [...characters.values()].flatMap((character) => character.definition ? [character.definition] : []);
      const trustedConstraints = new Map(configured.table.constraints);
      if (trustedConstraints.size) {
        const { analyzeScript } = require('../dist/checker/analyzer');
        const context = projectContext(ast, globalVariables, characters, file);
        const constraintDiagnostics = analyzeScript({
          ...ast,
          globals: [...configured.declarations, ...ast.globals],
          body: [...configured.declarations, ...ast.body],
        }, file, context.globals, context.characters);
        for (const diagnostic of constraintDiagnostics) {
          if (diagnostic.code !== 'variable-constraint' || diagnostic.severity === 'info') continue;
          if (diagnostic.variable) trustedConstraints.delete(diagnostic.variable);
        }
      }
      // Scene Flow launches the selected file as a fresh runtime entry, so its
      // own globals are initialized before the selected scene and line.
      return json(response, 200, { domains: analyzeStartDomains(ast, scene, line, names, configured.declarations, true, trustedConstraints, definitions, [...globalVariables.keys()], globalVariables) });
    } catch (error) { return json(response, 400, { error: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'POST' && url.pathname === '/api/validate-flow') { const body = await readJson(request); return json(response, 200, await validateFlow(body.start, body.end)); }
  if (request.method === 'GET' && url.pathname === '/api/scene-config') {
    return json(response, 200, await readSceneConfig());
  }
  if (request.method === 'GET' && url.pathname === '/api/variables') {
    try { return json(response, 200, JSON.parse(await fs.readFile(await safeDataPath('variables.json', { createParents: true }), 'utf8'))); }
    catch (error) {
      if (error?.code === 'ENOENT') return json(response, 200, { variables: [] });
      if (error?.code === 'EPATHOUTSIDE' || error instanceof SyntaxError) return json(response, 400, { error: '作品の変数メタデータが正しくないか、作品フォルダーの外を指しています' });
      return json(response, 500, { error: '素材情報を読み込めませんでした。' });
    }
  }
  if (request.method === 'GET' && url.pathname === '/api/assets') {
    try { return json(response, 200, JSON.parse(await fs.readFile(await safeDataPath('assets.json', { createParents: true }), 'utf8'))); }
    catch (error) {
      if (error?.code === 'ENOENT') return json(response, 200, { assets: [] });
      if (error?.code === 'EPATHOUTSIDE' || error instanceof SyntaxError) return json(response, 400, { error: '作品の素材メタデータが正しくないか、作品フォルダーの外を指しています' });
      return json(response, 500, { error: '素材情報を読み込めませんでした。' });
    }
  }
  if (request.method === 'GET' && url.pathname === '/api/asset-info') {
    const name = String(url.searchParams.get('path') || '').replaceAll('\\', '/');
    const parts = name.split('/');
    if (!name.startsWith('asset/') || parts.some((part) => !part || part === '.' || part === '..')) {
      return json(response, 400, { error: 'パスが正しくないか、使用できません' });
    }
    try {
      const file = await safeAssetPath(name.slice('asset/'.length));
      const stat = await fs.stat(file);
      if (!stat.isFile()) return json(response, 404, { error: '素材ファイルが見つかりません。' });
      const extension = path.extname(file).toLowerCase();
      return json(response, 200, {
        path: name,
        extension: extension.slice(1),
        mimeType: CONTENT_TYPES[extension] || '',
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
      });
    } catch (error) {
      if (error?.code === 'EPATHOUTSIDE') return json(response, 403, { error: '素材パスが作品フォルダーの外を指しています。' });
      if (error?.code === 'ENOENT') return json(response, 404, { error: '素材ファイルが見つかりません。' });
      return json(response, 500, { error: '素材情報を読み込めませんでした。' });
    }
  }
  if (request.method === 'GET' && url.pathname === '/api/ui-assets') {
    return json(response, 200, { images: await listUiImageAssets() });
  }
  if (request.method === 'GET' && url.pathname === '/api/catalog') {
    return json(response, 200, await readCatalog());
  }
  if (request.method === 'GET' && url.pathname === '/api/scene') {
    const name = sceneName(url.searchParams.get('name'));
    if (!name) return json(response, 400, { error: 'パスが正しくないか、使用できません' });
    try {
      const target = await safeScenePath(name);
      const source = await fs.readFile(target, 'utf8');
      return json(response, 200, { name, source, revision: sceneRevision(source) });
    } catch (error) {
      if (error && error.code === 'ENOENT') return json(response, 404, { error: 'シナリオファイルが見つかりません。' });
      return json(response, 400, { error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (request.method === 'PUT' && url.pathname === '/api/scene') {
    const body = await readJson(request);
    const name = sceneName(String(body.name || '').replace(new RegExp(`^${layout.settings.scenario_dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`), ''));
    if (!name) return json(response, 400, { error: 'パスが正しくないか、使用できません' });
    if (typeof body.source !== 'string') return json(response, 400, { error: 'パスが正しくないか、使用できません' });
    if (Buffer.byteLength(body.source, 'utf8') > MAX_BODY_BYTES) return json(response, 413, { error: 'シナリオファイルは2MBを超えています。' });
    if (body.expectedRevision !== undefined && typeof body.expectedRevision !== 'string') return json(response, 400, { error: 'シナリオのリビジョン値が正しくありません' });
    try { await safeScenePath(name); }
    catch (error) { return json(response, 400, { error: error instanceof Error ? error.message : String(error) }); }
    return await withProjectWriteLock(PROJECT_ROOT, async () => {
      const target = await safeScenePath(name, { createParents: true });
      if (body.expectedRevision !== undefined) {
        try {
          const currentSource = await fs.readFile(target, 'utf8');
          const currentRevision = sceneRevision(currentSource);
          if (currentRevision !== body.expectedRevision) return json(response, 409, { error: 'シナリオファイルが外部で変更されました。再読み込みしてから保存してください。', code: 'SCENE_CONFLICT', revision: currentRevision });
        } catch (error) {
          if (error?.code !== 'ENOENT') return json(response, 400, { error: error instanceof Error ? error.message : String(error) });
          return json(response, 409, { error: 'シナリオファイルが外部で作成または削除されました。再読み込みしてから保存してください。', code: 'SCENE_CONFLICT' });
        }
      }
      try { await compileSource(body.source, name); }
      catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // 編集中の構文・型エラーでは保存を妨げず、既存変数の再宣言だけを拒否する。
        // プロジェクト全体の変数契約を壊さないよう、書き込み前に確認する。
        if (/既に宣言|再宣言/.test(message)) return json(response, 400, { error: message });
      }
      await fs.writeFile(target, body.source, 'utf8');
      await fs.mkdir(DATA_ROOT, { recursive: true });
      // 保存したシーンだけでなく、関連シーンの解析も実行して更新する。
      await rebuildProjectIndexes();
      return json(response, 200, { ok: true, name, revision: sceneRevision(body.source) });
    });
  }
  if (request.method === 'POST' && url.pathname === '/api/validate') {
    const body = await readJson(request);
    if (typeof body.source !== 'string') return json(response, 400, { error: '検証する本文がありません。' });
    return json(response, 200, await validate(body.source, sceneName(body.name || '') || '', null, true));
  }
  if (request.method === 'POST' && url.pathname === '/api/japanese-readings') {
    const body = await readJson(request);
    if (typeof body.source !== 'string') return json(response, 400, { error: 'sourceが必要です。' });
    try {
      const report = await analyzeJapanese(body.source, sceneName(body.name || '') || '');
      const lines = {};
      for (const entry of report.entries) {
        const list = [];
        for (const reading of (report.results[entry.key]?.readings || [])) {
          if (japaneseRangeProtected(entry, reading.start, reading.end)) continue;
          const [start, end] = japaneseCleanToRaw(entry, reading.start, reading.end);
          if (end > start) list.push({ start, end, word: entry.raw.slice(start, end), reading: reading.reading });
        }
        if (list.length) lines[entry.statement.line] = list;
      }
      return json(response, 200, { ok: true, lines });
    } catch (error) {
      return json(response, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (request.method === 'POST' && url.pathname === '/api/japanese-reading') {
    const body = await readJson(request);
    const text = String(body?.text ?? '');
    if (!text.trim()) return json(response, 200, { ok: true, reading: null });
    try { return json(response, 200, { ok: true, reading: await japaneseReading(text) }); }
    catch (error) { return json(response, 500, { error: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'POST' && url.pathname === '/api/japanese-analyze') {
    const body = await readJson(request);
    if (typeof body.source !== 'string') return json(response, 400, { error: 'sourceが必要です。' });
    try {
      const report = await analyzeJapanese(body.source, sceneName(body.name || '') || '');
      const lines = {};
      for (const entry of report.entries) {
        const result = report.results[entry.key];
        if (!result || result.error) continue;
        const tokens = (result.tokens || []).map((token) => {
          const [start, end] = japaneseCleanToRaw(entry, token.start, token.end);
          return { ...token, start, end, word: entry.raw.slice(start, end) };
        });
        const breaks = (result.bunsetsu || [])
          .map((position) => japaneseCleanToRaw(entry, position, position)[0])
          .filter((position) => position > 0 && position < entry.raw.length);
        lines[entry.statement.line] = { text: entry.raw, tokens, breaks };
      }
      return json(response, 200, { ok: true, lines });
    } catch (error) {
      return json(response, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (request.method === 'POST' && url.pathname === '/api/compile') {
    const body = await readJson(request);
    if (typeof body.source !== 'string') return json(response, 400, { error: 'sourceが必要です。' });
    try { return json(response, 200, { ok: true, program: await compileSource(body.source, sceneName(body.name || '') || '', null, { debug: body.debug === true }) }); }
    catch (error) { return json(response, 400, { ok: false, error: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'POST' && url.pathname === '/api/editor-symbols') {
    const body = await readJson(request);
    if (typeof body.source !== 'string') return json(response, 400, { error: 'sourceが必要です。' });
    if (Buffer.byteLength(body.source, 'utf8') > MAX_BODY_BYTES) return json(response, 413, { error: 'シナリオファイルは2MBを超えています。' });
    try { return json(response, 200, { symbols: await editorSymbols(body.source, body.name || '') }); }
    catch (error) { return json(response, 400, { error: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'POST' && url.pathname === '/api/native-build') {
    const body = await readJson(request);
    const name = sceneName(body.name);
    if (!name) return json(response, 400, { error: 'シナリオ名が正しくありません' });
    try {
      const sourceFile = await safeScenePath(name);
      await fs.access(sourceFile);
      await ensureProjectDirectory(NATIVE_PACKAGES_ROOT, '.novel/build');
      const packageName = `${path.basename(name, path.extname(name))}.nsp.json`;
      await withProjectWriteLock(PROJECT_ROOT, async () => pack(sourceFile, await safeBuildPath(packageName, { createParents: true }), {
        projectRoot: PROJECT_ROOT,
        scenesRoot: SCENES_ROOT,
        assetsRoot: ASSETS_ROOT,
      }));
      return json(response, 200, { ok: true, name: packageName, path: `.novel/build/${packageName}` });
    } catch (error) {
      return json(response, 400, { ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (request.method === 'POST' && url.pathname === '/api/native-play') {
    try {
      const body = await readJson(request);
      return json(response, 200, await playWithNativeEngine(body.name, body.debugStart ?? null));
    } catch (error) {
      return json(response, requestErrorStatus(error), { ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (request.method === 'GET' && url.pathname === '/api/native-play/state') {
    try {
      return json(response, 200, await nativeDebugPlayerState(url.searchParams.get('session')));
    } catch (error) {
      return json(response, 400, { ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (request.method === 'POST' && url.pathname === '/api/native-play/stop') {
    try {
      const body = await readJson(request);
      return json(response, 200, stopNativeDebugPlayer(body.session));
    } catch (error) {
      return json(response, requestErrorStatus(error), { ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (request.method === 'POST' && url.pathname === '/api/native-tools/build') {
    try { const result = await ensureNativeBuild(); return json(response, 200, { ok: true, stage: 'complete', output: result.output }); }
    catch (error) { return json(response, 200, { ok: false, stage: 'build', output: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'POST' && url.pathname === '/api/native-tools/test') {
    try { return json(response, 200, await runNativeTests()); }
    catch (error) { return json(response, 200, { ok: false, stage: 'build', output: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'POST' && url.pathname === '/api/native-tools/images') {
    try { return json(response, 200, await checkProjectImages()); }
    catch (error) { return json(response, 200, { ok: false, stage: 'image-check', output: error instanceof Error ? error.message : String(error) }); }
  }
  if (request.method === 'POST' && url.pathname === '/api/project-build') {
    const body = await readJson(request);
    return json(response, 200, await withProjectWriteLock(PROJECT_ROOT, () => buildWholeProject(body.name)));
  }
  if (request.method === 'POST' && url.pathname === '/api/project-build-status') {
    const body = await readJson(request);
    return json(response, 200, await projectBuildStatus(body.name));
  }
  return json(response, 404, { error: 'APIエンドポイントが見つかりません。' });
}

function requestOriginAllowed(request) {
  const fetchSite = request.headers['sec-fetch-site'];
  if (fetchSite !== undefined && !['same-origin', 'none'].includes(fetchSite)) return false;
  let host;
  try { host = new URL(`http://${request.headers.host || ''}`); }
  catch { return false; }
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host.hostname.toLowerCase())) return false;
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  if (origin === 'null') return false;
  try {
    const parsedOrigin = new URL(origin);
    return (parsedOrigin.protocol === 'http:' || parsedOrigin.protocol === 'https:')
      && parsedOrigin.origin === host.origin;
  } catch { return false; }
}

// 127.0.0.1だけで待ち受け、編集サーバーを外部ネットワークへ公開しない。
async function main() {
  console.log(`Project: ${PROJECT_ROOT}`);
  await prepareProject();
  if (process.env.NOVEL_TEMP_STARTUP_WORKSPACE !== '1') await rememberProject(PROJECT_ROOT);
  try {
    await fs.access(CATALOG_FILE);
  } catch {
    await fs.writeFile(CATALOG_FILE, '# GUIで使う素材候補。カンマ区切りで追加できます。\ncharacter = heroine\nbg = school\nbgm = peaceful\nse = door_open\nvoice = heroine_greeting\nvideo = opening\nimage = logo\nposition = left, center, right\n', 'utf8');
  }
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url || '/', `http://${request.headers.host || '127.0.0.1'}`);
      if (!requestOriginAllowed(request)) {
        json(response, 403, { error: 'このEditor serverへのcross-origin requestは許可されていません。' });
        return;
      }
      const operation = async () => {
        if (request.method === 'GET' && url.pathname === '/api/native-package') await serveNativePackage(response, url);
        else if (url.pathname.startsWith('/api/')) await handleApi(request, response, url);
        else if (request.method === 'GET') await serveStatic(response, url.pathname);
        else text(response, 405, 'Method not allowed');
      };
      if (request.method === 'GET' && url.pathname === '/api/native-package') await withProjectContext('shared', operation);
      else if (url.pathname.startsWith('/api/')) await operation();
      else await withProjectContext('shared', operation);
    } catch (error) {
      if (!Number.isInteger(error?.statusCode) || error.statusCode >= 500) console.error(error);
      json(response, error?.code === 'EPATHOUTSIDE' ? 403 : Number.isInteger(error?.statusCode) ? error.statusCode : 500, { error: error instanceof Error ? error.message : '予期しないserver errorが発生しました。' });
    }
  });
  const { WebSocketServer } = require('ws');
  const terminalWss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    let pathname = '';
    try { pathname = new URL(request.url || '/', `http://${request.headers.host || '127.0.0.1'}`).pathname; }
    catch { socket.destroy(); return; }
    if (pathname !== '/ws/terminal') { socket.destroy(); return; }
    const origin = request.headers.origin;
    if (origin) {
      try {
        const originHost = new URL(origin).host;
        if (originHost !== request.headers.host) { socket.destroy(); return; }
      } catch { socket.destroy(); return; }
    }
    terminalWss.handleUpgrade(request, socket, head, (ws) => handleTerminalConnection(ws));
  });
  listenOnAvailablePort(server, INITIAL_PORT);
}

function handleTerminalConnection(ws) {
  let ptyProcess = null;
  try {
    const pty = require('node-pty');
    const shell = process.platform === 'win32' ? 'powershell.exe' : (process.env.SHELL || '/bin/bash');
    const cwd = fsSync.existsSync(PROJECT_ROOT) ? PROJECT_ROOT : REPO_ROOT;
    ptyProcess = pty.spawn(shell, [], {
      name: 'xterm-256color', cols: 100, rows: 30, cwd, env: process.env,
    });
    // Send shell info to client for tab naming
    const shellName = process.platform === 'win32' ? 'pwsh' : shell.split('/').pop();
    try { ws.send(JSON.stringify({ type: 'shell-info', shell: shellName })); } catch {}
  } catch (error) {
    try { ws.send(`\x1b[31mターミナルを起動できません: ${error instanceof Error ? error.message : String(error)}\x1b[0m\r\n`); } catch {}
    try { ws.close(); } catch {}
    return;
  }
  ptyProcess.onData((data) => { if (ws.readyState === 1) ws.send(data); });
  ptyProcess.onExit(() => { try { ws.close(); } catch {} });
  ws.on('message', (data) => {
    const text = data.toString();
    if (text.startsWith('{')) {
      try {
        const message = JSON.parse(text);
        if (message?.type === 'resize') {
          ptyProcess.resize(Math.max(2, Number(message.cols) || 100), Math.max(1, Number(message.rows) || 30));
          return;
        }
      } catch { /* fall through to terminal input */ }
    }
    try { ptyProcess.write(text); } catch {}
  });
  ws.on('close', () => { try { ptyProcess.kill(); } catch {} });
}

function listenOnAvailablePort(server, port, attempts = 0) {
  const onListening = () => {
    server.off('error', onError);
    console.log(`Novel Script Editor: http://127.0.0.1:${server.address().port}`);
  };
  const onError = (error) => {
    server.off('listening', onListening);
    if (error && error.code === 'EADDRINUSE' && attempts < MAX_PORT_ATTEMPTS) {
      const nextPort = port + 1;
      console.warn(`ポート${port}は使用中です。ポート${nextPort}を試します。`);
      listenOnAvailablePort(server, nextPort, attempts + 1);
      return;
    }
    console.error(error);
    process.exitCode = 1;
  };
  server.once('error', onError);
  server.once('listening', onListening);
  server.listen(port, '127.0.0.1');
}

module.exports = { sceneGraph, validate, validateGraph, validateFlow, compileSource, buildWholeProject, projectBuildStatus, collectSyntaxDiagnostics, handleApi, serveStatic, analyzeJapanese, textlintDiagnostics };
if (require.main === module) main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
