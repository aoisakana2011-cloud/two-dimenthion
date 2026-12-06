'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { packager } = require('@electron/packager');
const root = path.resolve(__dirname, '..');

function ignore(filePath) {
  const absolute = path.resolve(filePath);
  const inside = absolute === root || absolute.startsWith(`${root}${path.sep}`);
  const relative = (inside ? path.relative(root, absolute) : filePath.replace(/^[\\/]+/, '')).replaceAll('\\', '/');
  if (!relative) return false;
  if (relative === 'tools/mac-build-kit' || relative.startsWith('tools/mac-build-kit/')) return true;
  if (relative === 'native' || relative === 'native/build' || relative === 'native/build/Release') return false;
  if (relative.startsWith('native/build/Release/')) {
    const file = relative.slice('native/build/Release/'.length);
    return !(file === 'novel_player' || file === 'check_image' || file === 'engine_data' || file.startsWith('engine_data/'));
  }
  return !['Edit', 'dist', 'shared', 'std', 'docs', 'node_modules', 'tools'].some(name => relative === name || relative.startsWith(`${name}/`))
    && !['package.json', 'README.md', 'syntax-draft.md'].includes(relative);
}

async function main() {
  if (process.platform !== 'darwin') throw Error('Mac packaging must run on macOS.');
  const arch = process.env.NOVEL_MAC_ARCH || process.arch;
  if (!['arm64', 'x64'].includes(arch)) throw Error(`Unsupported architecture: ${arch}`);
  const out = process.env.NOVEL_EDITOR_PACKAGE_OUT;
  if (!out) throw Error('NOVEL_EDITOR_PACKAGE_OUT is required.');
  for (const name of ['novel_player', 'check_image']) fs.accessSync(path.join(root, 'native/build/Release', name));
  const paths = await packager({ dir: root, out, platform: 'darwin', arch,
    name: 'Novel Script Editor', executableName: 'NovelScriptEditor', appVersion: require('../package.json').version,
    appBundleId: 'com.novelscript.editor', appCategoryType: 'public.app-category.developer-tools',
    icon: path.join(root, 'Edit/assets/desktop-icon.icns'), asar: false, prune: true, overwrite: false,
    ignore, osxSign: false, osxNotarize: false });
  fs.writeFileSync(path.join(out, 'app-path.json'), JSON.stringify({ app: path.join(paths[0], 'Novel Script Editor.app') }));
  console.log(`Created macOS application in ${paths[0]}`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
