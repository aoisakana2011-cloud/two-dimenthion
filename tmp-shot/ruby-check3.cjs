const base = 'http://127.0.0.1:4173';
const f = async (u, o) => (await fetch(base + u, o)).json();
(async () => {
  const cases = {
    undeclared: 'scene main {\n  say akari "｜hello《こんにちは》"\n}\n',
    choicePrompt: 'scene main {\n  choice "｜選択《せんたく》" {\n    "yes" { say narrator "y" }\n  }\n}\n',
    escapes: 'scene main {\n  say narrator "a\\"b\\n｜x《y》"\n}\n',
  };
  for (const [name, source] of Object.entries(cases)) {
    const v = await f('/api/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 't.tds', source }) });
    console.log(name, '=> ok:', v.ok, 'err:', v.error || '-', 'diag:', (v.diagnostics || []).map(d => d.message).join(' | ') || '-');
  }
})().catch(e => console.log('ERR', e));
