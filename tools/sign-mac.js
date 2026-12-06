'use strict';
const { signAsync } = require('@electron/osx-sign');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  const app = path.resolve(process.argv[2]);
  if (process.platform !== 'darwin' || !app.endsWith('.app')) throw Error('A macOS .app path is required.');
  fs.accessSync(path.join(app, 'Contents/Info.plist'));
  await signAsync({ app, platform: 'darwin', identity: '-', identityValidation: false,
    type: 'development', preAutoEntitlements: false,
    optionsForFile: () => ({ hardenedRuntime: false, timestamp: 'none' }) });
  console.log('Applied local ad-hoc signature.');
})().catch(error => { console.error(error); process.exitCode = 1; });
