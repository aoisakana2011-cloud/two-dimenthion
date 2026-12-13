const base = 'http://127.0.0.1:4173';
const f = async (u, o) => (await fetch(base + u, o)).json();
(async () => {
  const src = [
    'character akari {',
    '  name = "あかり"',
    '}',
    'scene main {',
    '  say akari "｜hello《こんにちは》"',
    '  say akari "［＃太字］bold text［＃太字終わり］ and 青空《あおぞら》"',
    '  say narrator "plain"',
    '}',
    '',
  ].join('\n');
  const v = await f('/api/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'ruby-test.tds', source: src }) });
  console.log('ok:', v.ok);
  console.log('diagnostics:', JSON.stringify(v.diagnostics, null, 1).slice(0, 2000));
  console.log('error:', v.error || '(none)');
  const c = await f('/api/compile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'ruby-test.tds', source: src }) });
  console.log('compile ok:', c.ok, c.error || '');
  if (c.program) {
    const texts = [];
    JSON.stringify(c.program, (k, val) => { if (k === 'text' || k === 'line') texts.push(val); return val; });
    console.log('program keys:', Object.keys(c.program));
    const say = JSON.stringify(c.program).match(/say[^}]*"text":"((?:[^"\\]|\\.)*)"/g);
    console.log('say texts:', say);
  }
})().catch(e => console.log('ERR', e));
