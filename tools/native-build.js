'use strict';
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const native = path.join(root, 'native');
const toolchain = path.join(native, '.vcpkg', 'scripts', 'buildsystems', 'vcpkg.cmake');
function finish(result, stage) {
  if (result.error) {
    console.error(`Could not start CMake during ${stage}: ${result.error.message}`);
    process.exitCode = 1;
  } else if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
  } else {
    process.exitCode = 0;
  }
}
const mac = process.platform === 'darwin';
const architecture = process.env.NOVEL_MAC_ARCH || process.arch;
if (mac && !['arm64', 'x64'].includes(architecture)) throw new Error(`Unsupported Mac architecture: ${architecture}`);
const configureArguments = ['-S', native, '-B', path.join(native, 'build'), `-DCMAKE_TOOLCHAIN_FILE=${toolchain}`, `-DVCPKG_INSTALLED_DIR=${path.join(native, 'vcpkg_installed')}`,
  `-DVCPKG_TARGET_TRIPLET=${mac ? `${architecture}-osx-dynamic` : 'x64-windows'}`];
if (mac) configureArguments.push('-G', 'Ninja', '-DCMAKE_BUILD_TYPE=Release',
  `-DVCPKG_HOST_TRIPLET=${architecture}-osx`, `-DCMAKE_OSX_ARCHITECTURES=${architecture === 'arm64' ? 'arm64' : 'x86_64'}`,
  `-DCMAKE_RUNTIME_OUTPUT_DIRECTORY=${path.join(native, 'build', 'Release')}`);
const configure = spawnSync('cmake', configureArguments, { stdio: 'inherit' });
if (configure.status !== 0) finish(configure, 'configure');
else {
  const build = spawnSync('cmake', ['--build', path.join(native, 'build'), '--config', 'Release'], { stdio: 'inherit' });
  finish(build, 'build');
}
