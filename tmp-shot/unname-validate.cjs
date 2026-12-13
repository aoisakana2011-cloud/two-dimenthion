const fs = require('fs');
const base = 'http://127.0.0.1:4173';
const f = async (u, o) => (await fetch(base + u, o)).json();
(async () => {
  const source = fs.readFileSync('C:/Users/Owner/Desktop/UNNAME/senario/main.tds', 'utf8');
  const v = await f('/api/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'main.tds', source }) });
  console.log('ok:', v.ok, 'error:', v.error || '-');
  for (const d of v.diagnostics || []) console.log(` [${d.severity}] ${d.code} L${d.line}:${d.column} ${d.message}`);
  const g = await f('/api/scene-graph');
  const node = g.nodes.find(n => n.id === 'main.tds');
  console.log('graph node:', node ? { err: node.error, scenes: node.sceneLocations, vars: (node.variables || []).map(x => x.name) } : 'missing');
})().catch(e => console.log('ERR', e));
