'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const net = require('node:net');

async function desktopSmoke(executable, fixture, env) {
  const socketServer = net.createServer();
  await new Promise(resolve => socketServer.listen(0, '127.0.0.1', resolve));
  const port = socketServer.address().port;
  await new Promise(resolve => socketServer.close(resolve));
  const desktopEnv = { ...env };
  delete desktopEnv.ELECTRON_RUN_AS_NODE;
  const child = spawn(executable, [`--user-data-dir=${path.join(fixture, 'profile')}`, `--remote-debugging-port=${port}`], { env: desktopEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', socket, childError;
  child.on('error', error => { childError = error; });
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  try {
    const deadline = Date.now() + 20000;
    let target;
    while (!target && Date.now() < deadline) {
      if (childError) throw childError;
      if (child.exitCode !== null) throw Error(`Mac desktop exited:\n${output}`);
      try {
        const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        target = targets.find(item => item.type === 'page' && item.url.includes('desktop=1'));
      } catch { /* The debug endpoint becomes available during startup. */ }
      if (!target) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(target, `Mac desktop did not open an editor window:\n${output}`);
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    let serial = 0;
    const evaluate = expression => new Promise((resolve, reject) => {
      const id = ++serial;
      const timer = setTimeout(() => { socket.removeEventListener('message', listener); reject(Error('Mac renderer did not respond')); }, 10000);
      const listener = event => {
        const result = JSON.parse(event.data);
        if (result.id !== id) return;
        clearTimeout(timer); socket.removeEventListener('message', listener);
        if (result.error || result.result.exceptionDetails) reject(Error(JSON.stringify(result)));
        else resolve(result.result.result.value);
      };
      socket.addEventListener('message', listener);
      socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    });
    let state;
    do {
      state = await evaluate(`({ready:!!document.querySelector('#editor')?.value,mac:document.documentElement.classList.contains('electron-mac'),background:document.querySelector('.topbar')&&getComputedStyle(document.querySelector('.topbar')).backgroundColor,padding:document.querySelector('.topbar')&&getComputedStyle(document.querySelector('.topbar')).paddingLeft})`);
      if (!state.ready) await new Promise(resolve => setTimeout(resolve, 100));
    } while (!state.ready && Date.now() < deadline);
    assert.equal(state.ready, true);
    assert.equal(state.mac, true);
    assert.equal(state.background, 'rgb(16, 16, 16)');
    assert.equal(state.padding, '84px');
    // The fixture is saved, so closing this owned test window is safe.
    await evaluate('setTimeout(()=>window.close(),0); true');
    console.log('PASS actual packaged Mac editor window, renderer startup and Mac dark titlebar spacing.');
  } finally {
    socket?.close();
    if (child.exitCode === null && child.pid) {
      await new Promise(resolve => { const timer = setTimeout(() => { child.kill(); resolve(); }, 5000); child.once('exit', () => { clearTimeout(timer); resolve(); }); });
    }
  }
}

(async () => {
  const app = path.resolve(process.argv[2]);
  const source = path.join(app, 'Contents/Resources/app');
  const executable = path.join(app, 'Contents/MacOS/NovelScriptEditor');
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-mac-smoke-'));
  const runtimeRequire = createRequire(path.join(source, 'package.json'));
  const project = runtimeRequire('./tools/project-layout').seedEmptyProject(path.join(fixture, 'project'));
  const sourceFile = path.join(project.scenesRoot, 'main.tds');
  fs.writeFileSync(sourceFile, 'scene main {\n  screen title\n  say narrator "Mac build smoke"\n  screen title\n}\n');
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT: '0', NOVEL_PROJECT_ROOT: project.projectRoot, NOVEL_SAVE_ROOT: path.join(fixture, 'saves'), NOVEL_EDITOR_RECENT_FILE: path.join(fixture, 'recent.json') };
  const child = spawn(executable, [path.join(source, 'Edit/server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  let spawnError;
  child.on('error', error => { spawnError = error; });
  try {
    const deadline = Date.now() + 20000;
    while (!/Novel Script Editor:\s*(http:\/\/127\.0\.0\.1:\d+)/.test(output)) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null || Date.now() > deadline) throw Error(`Packaged server startup failed:\n${output}`);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const url = output.match(/Novel Script Editor:\s*(http:\/\/127\.0\.0\.1:\d+)/)[1];
    assert.equal((await fetch(url)).status, 200);
    const build = await (await fetch(url + '/api/project-build', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'main.tds' }) })).json();
    assert.equal(build.ok, true, JSON.stringify(build));
    const native = path.join(source, 'native/build/Release/novel_player');
    const smoke = spawnSync(native, [path.join(project.buildRoot, 'main.nsp.json'), '--smoke'], { encoding: 'utf8', timeout: 20000, env: { ...process.env, NOVEL_SAVE_ROOT: path.join(fixture, 'saves'), SDL_AUDIODRIVER: 'dummy', SDL_VIDEODRIVER: 'dummy' } });
    assert.equal(smoke.status, 0, smoke.stderr || smoke.error?.message);
    assert.ok(JSON.parse(smoke.stdout.trim()));
    console.log('PASS packaged Mac server, project Build and Native SDL smoke (dummy video/audio).');
    await desktopSmoke(executable, fixture, env);
  } finally {
    if (child.exitCode === null && child.pid) {
      const stopped = new Promise(resolve => child.once('exit', resolve));
      child.kill();
      await stopped;
    }
    // This harness owns the mkdtemp directory and never touches user projects.
    if (path.dirname(fixture) !== os.tmpdir() || !path.basename(fixture).startsWith('novel-mac-smoke-')) throw Error('Unsafe smoke cleanup path');
    fs.rmSync(fixture, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
