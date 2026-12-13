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
  const c = await f('/api/compile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'ruby-test.tds', source: src }) });
  const scene = (c.program?.scenes || []).find(s => s.name === 'main');
  console.log(JSON.stringify(scene?.body ?? scene, null, 1).slice(0, 3000));
})().catch(e => console.log('ERR', e));
