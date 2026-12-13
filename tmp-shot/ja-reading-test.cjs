const { spawn } = require('child_process');
const path = require('path');
function reading(text) {
  return new Promise((resolve, reject) => {
    const child = spawn('python', [path.join(__dirname, '..', 'tools', 'japanese_check.py')], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', d => out += d);
    child.stderr.on('data', d => err += d);
    child.on('close', c => c === 0 ? resolve(JSON.parse(out)) : reject(new Error(err)));
    child.stdin.end(JSON.stringify({ reading: text }));
  });
}
(async () => {
  for (const t of ['躊躇', '未知造語XYZ', '行ってみる', 'hello']) {
    console.log(JSON.stringify(t), '=>', JSON.stringify(await reading(t)));
  }
})().catch(e => console.log('ERR', e));
