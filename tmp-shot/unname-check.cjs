const base = 'http://127.0.0.1:4173';
const f = async (u, o) => (await fetch(base + u, o)).json();
(async () => {
  const p = await f('/api/project');
  console.log('project:', JSON.stringify(p).slice(0, 300));
  const g = await f('/api/scene-graph');
  console.log('nodes:', JSON.stringify(g.nodes.map(n => ({ id: n.id, vars: (n.variables || []).map(v => v.name), scenes: n.sceneLocations, err: n.error }))));
  const scene = await f('/api/scene?name=' + encodeURIComponent('main.tds'));
  const v = await f('/api/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'main.tds', source: scene.source }) });
  console.log('validate ok:', v.ok, 'vars:', (v.program?.variables || []).map(x => x.name), 'diag:', (v.diagnostics || []).length);
  const s2 = await f('/api/scene?name=' + encodeURIComponent('first_day.tds'));
  const v2 = await f('/api/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'first_day.tds', source: s2.source }) });
  console.log('first_day ok:', v2.ok, 'vars:', JSON.stringify((v2.program?.variables || []).map(x => ({ name: x.name, scope: x.scope, defs: x.definitions?.length }))));
})().catch(e => console.log('ERR', e));
