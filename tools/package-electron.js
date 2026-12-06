'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { packager } = require('@electron/packager');

const root = path.resolve(__dirname, '..');
const output = path.resolve(process.env.NOVEL_EDITOR_PACKAGE_OUT || path.join(root, 'release'));
const packageInfo = require('../package.json');
const nativePlayer = path.join(root, 'native', 'build', 'Release', 'novel_player.exe');

function findMsvcRuntime() {
  if (process.env.NOVEL_EDITOR_MSVC_RUNTIME_DIR) return path.resolve(process.env.NOVEL_EDITOR_MSVC_RUNTIME_DIR);
  const nativeDirectory = path.dirname(nativePlayer);
  if (['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'].every(name => fs.existsSync(path.join(nativeDirectory, name)))) return nativeDirectory;
  const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  if (fs.existsSync(vswhere)) {
    const installation = execFileSync(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], { encoding: 'utf8', windowsHide: true }).trim();
    const redist = path.join(installation, 'VC', 'Redist', 'MSVC');
    if (installation && fs.existsSync(redist)) {
      const versions = fs.readdirSync(redist).filter(name => /^\d/.test(name)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const version of versions) {
        const architecture = path.join(redist, version, 'x64');
        if (!fs.existsSync(architecture)) continue;
        const crt = fs.readdirSync(architecture).find(name => /^Microsoft\.VC\d+\.CRT$/.test(name));
        if (crt) return path.join(architecture, crt);
      }
    }
  }
  throw new Error('配布用のMSVC x64 Runtimeが見つかりません。NOVEL_EDITOR_MSVC_RUNTIME_DIRにCRT DLLのフォルダーを指定してください。');
}

function completeRuntime(appPath, runtimeDirectory) {
  const packagedNative = path.join(appPath, 'resources', 'app', 'native', 'build', 'Release');
  for (const name of fs.readdirSync(runtimeDirectory).filter(name => /^(?:msvcp|vcruntime|concrt|vccorlib).*\.dll$/i.test(name))) {
    fs.copyFileSync(path.join(runtimeDirectory, name), path.join(packagedNative, name));
  }
  for (const name of ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll']) {
    if (!fs.existsSync(path.join(packagedNative, name))) throw new Error(`配布用Runtimeが不足しています: ${name}`);
  }
  // Preserve the notices supplied with the native libraries.
  const share = path.join(root, 'native', 'vcpkg_installed', 'x64-windows', 'share');
  const notices = path.join(appPath, 'ThirdPartyLicenses', 'Native');
  if (fs.existsSync(share)) {
    for (const library of fs.readdirSync(share)) {
      const copyright = path.join(share, library, 'copyright');
      if (!fs.existsSync(copyright)) continue;
      fs.mkdirSync(notices, { recursive: true });
      fs.copyFileSync(copyright, path.join(notices, `${library}.txt`));
    }
  }
}

function ignorePath(filePath) {
  const resolvedPath = path.resolve(filePath);
  const rootPrefix = `${root}${path.sep}`;
  const isInsideRoot = resolvedPath === root || resolvedPath.toLowerCase().startsWith(rootPrefix.toLowerCase());
  const relative = (isInsideRoot ? path.relative(root, resolvedPath) : filePath.replace(/^[\\/]+/, ''))
    .replaceAll('\\', '/');
  if (!relative || relative === '..' || relative.startsWith('../')) return false;

  const excludedRoots = ['.git', '.vscode', 'release', 'build', 'test', 'src', 'llama.cpp', 'Title', 'tmp-shot'];
  if (excludedRoots.some((name) => relative === name || relative.startsWith(`${name}/`))) return true;

  if (relative === 'native' || relative === 'native/build' || relative === 'native/build/Release') return false;
  if (relative.startsWith('native/build/Release/')) {
    // Keep the prebuilt player, DLLs, image checker, and engine_data together.
    // Windows resolves the runtime DLLs beside the distributed executable.
    const nativeFile = relative.slice('native/build/Release/'.length);
    return !(nativeFile === 'engine_data' || nativeFile.startsWith('engine_data/')
      || nativeFile === 'novel_player.exe' || nativeFile === 'check_image.exe'
      || nativeFile.endsWith('.dll'));
  }
  if (relative.startsWith('native/')) return true;

  return ['package-lock.json', 'npm-shrinkwrap.json', '.gitignore', 'tsconfig.json',
    'AUDIT-2026-09-08.md', 'EDITOR_AUDIT_PROGRESS.md'].includes(relative);
}

async function main() {
  if (!fs.existsSync(nativePlayer)) {
    throw new Error('Native Player が見つかりません。先に npm.cmd run native:build を実行してください。');
  }
  const runtimeDirectory = findMsvcRuntime();

  const appPaths = await packager({
    dir: root,
    out: output,
    name: 'Novel Script Editor',
    executableName: 'NovelScriptEditor',
    platform: 'win32',
    arch: 'x64',
    appVersion: packageInfo.version,
    icon: path.join(root, 'Edit', 'assets', 'desktop-icon.ico'),
    asar: false,
    prune: true,
    overwrite: true,
    ignore: ignorePath,
    win32metadata: {
      CompanyName: 'Novel Script',
      FileDescription: 'Novel Script Editor',
      ProductName: 'Novel Script Editor',
      InternalName: 'NovelScriptEditor',
    },
  });

  for (const appPath of appPaths) completeRuntime(appPath, runtimeDirectory);

  console.log(`Windows版エディターを作成しました: ${path.join(appPaths[0], 'NovelScriptEditor.exe')}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
