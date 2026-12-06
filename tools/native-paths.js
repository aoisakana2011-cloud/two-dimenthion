'use strict';
const path = require('node:path');

function nativeExecutable(root, name, platform = process.platform) {
  return path.join(root, 'native', 'build', 'Release', `${name}${platform === 'win32' ? '.exe' : ''}`);
}

module.exports = { nativeExecutable };
