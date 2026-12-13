// Headless simulation of refreshSplitMarkers on UNNAME main.tds
const fs = require('fs');
const src = fs.readFileSync('C:/Users/Owner/Desktop/UNNAME/senario/main.tds', 'utf8');

function splitCellUnits(char) {
  const cp = char.codePointAt(0);
  return (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xff61 && cp <= 0xff9f) ? 0.5 : 1;
}
function sayTextCells(raw) {
  const cells = [];
  let i = 0;
  while (i < raw.length) {
    const c = raw[i];
    if (c === '\\' && i + 1 < raw.length) { const e = raw[i + 1] === 'n' ? ' ' : raw[i + 1] === 't' ? ' ' : raw[i + 1]; cells.push({ rawStart: i, rawEnd: i + 2, units: splitCellUnits(e) }); i += 2; continue; }
    if (c === '{') { const end = raw.indexOf('}', i + 1); if (end > i) { cells.push({ rawStart: i, rawEnd: end + 1, units: 2 }); i = end + 1; continue; } }
    if (c === '｜') { const open = raw.indexOf('《', i + 1), end = open > i + 1 ? raw.indexOf('》', open + 1) : -1; if (open > i + 1 && end > open + 1 && !/[\n［｜]/.test(raw.slice(i + 1, end))) { for (let j = i + 1; j < open;) { const ch = String.fromCodePoint(raw.codePointAt(j)); cells.push({ rawStart: j, rawEnd: j + ch.length, units: splitCellUnits(ch) }); j += ch.length; } i = end + 1; continue; } }
    if (c === '《') { const end = raw.indexOf('》', i + 1); if (end > i + 1 && !raw.slice(i + 1, end).includes('\n')) { i = end + 1; continue; } }
    if (raw.startsWith('［＃', i)) { const end = raw.indexOf('］', i + 2); if (end > i + 2 && !raw.slice(i, end).includes('\n')) { i = end + 1; continue; } }
    const ch = String.fromCodePoint(raw.codePointAt(i));
    cells.push({ rawStart: i, rawEnd: i + ch.length, units: splitCellUnits(ch) });
    i += ch.length;
  }
  return cells;
}
function sayBreakPositions(cells, capacity) {
  const breaks = [];
  let used = 0;
  for (let i = 0; i < cells.length; i++) {
    if (used + cells[i].units <= capacity) { used += cells[i].units; continue; }
    let breakCell = i, look = 0;
    for (let j = i - 1; j > 0 && look < 12; j--) {
      look += cells[j].units;
      const before = cells[j].rawStart > 0 ? cells.rawText[cells[j].rawStart - 1] : '';
      if ('。、，．！？!?…‥・：；」』）〉》'.includes(before) || before === ' ') { breakCell = j; break; }
    }
    breaks.push(cells[breakCell].rawStart);
    used = 0;
    for (let j = breakCell; j <= i; j++) used += cells[j].units;
  }
  return breaks;
}
function sayLineInfo(line) {
  const match = /^(\s*)say(?:\s+|$)(?:"((?:[^"\\]|\\.)*)"|([A-Za-z_][A-Za-z0-9_]*)\s+"((?:[^"\\]|\\.)*)")([^\n]*)$/.exec(line);
  if (!match) return null;
  const quoteIndex = line.indexOf('"');
  let contentEnd = -1;
  for (let i = quoteIndex + 1; i < line.length; i++) { if (line[i] === '\\') { i++; continue; } if (line[i] === '"') { contentEnd = i; break; } }
  if (contentEnd < 0) return null;
  const suffix = line.slice(contentEnd + 1);
  const scaleMatch = /(?:^|\s)size\s+(\d+(?:\.\d+)?)/.exec(suffix);
  return { contentStart: quoteIndex + 1, contentEnd, raw: line.slice(quoteIndex + 1, contentEnd), scale: scaleMatch ? Number(scaleMatch[1]) : 1 };
}

const metrics = { width: 1128, height: 112, size: 24 };
const lines = src.split(/\r\n|[\r\n]/);
let markerCount = 0, sayLines = 0;
for (let index = 0; index < lines.length; index++) {
  const info = sayLineInfo(lines[index]);
  if (!info) continue;
  sayLines++;
  const cells = sayTextCells(info.raw); cells.rawText = info.raw;
  const size = metrics.size * (info.scale > 0 ? info.scale : 1);
  const capacity = (metrics.width / size) * Math.max(0, Math.floor(metrics.height / (size * 1.9)));
  const breaks = sayBreakPositions(cells, capacity);
  if (breaks.length) { markerCount += breaks.length; if (markerCount < 10) console.log('line', index + 1, 'breaks', breaks.length, 'units~', cells.reduce((s,c)=>s+c.units,0).toFixed(0)); }
}
console.log('sayLines:', sayLines, 'totalMarkers:', markerCount);
