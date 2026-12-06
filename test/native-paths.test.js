'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { nativeExecutable } = require('../tools/native-paths');

test('Native runtime filenames follow the target OS for editor playback and image checks', () => {
  const root = path.resolve('example-project');
  for (const name of ['novel_player', 'check_image']) {
    assert.equal(nativeExecutable(root, name, 'win32'), path.join(root, 'native/build/Release', name + '.exe'));
    assert.equal(nativeExecutable(root, name, 'darwin'), path.join(root, 'native/build/Release', name));
  }
});
