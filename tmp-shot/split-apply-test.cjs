// Simulate applySaySplit on a sample UNNAME-like line.
const editor = { value: 'scene main {\n  say narrator "あいうえおかきくけこ。さしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん。がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ"\n  goto main\n}\n', scrollLeft: 0, scrollTop: 0 };
// pretend marker for line index 1, breakRaw = 40
const marker = { lineIndex: 1, contentStart: 15, contentEnd: 15 + 80, breakRaw: 40 };
// recompute contentStart/contentEnd like sayLineInfo would
const line0 = editor.value.split('\n')[1];
const quoteIndex = line0.indexOf('"');
let contentEnd = -1;
for (let i = quoteIndex + 1; i < line0.length; i++) { if (line0[i] === '\\') { i++; continue; } if (line0[i] === '"') { contentEnd = i; break; } }
marker.contentStart = quoteIndex + 1; marker.contentEnd = contentEnd; marker.breakRaw = 40;

let lineStart = 0;
for (let i = 0; i < marker.lineIndex; i++) { lineStart = editor.value.indexOf('\n', lineStart) + 1; if (lineStart === 0) { console.log('FAIL start'); process.exit(1); } }
const lineBreakIndex = editor.value.indexOf('\n', lineStart);
const breakStart = lineBreakIndex < 0 ? editor.value.length : (editor.value[lineBreakIndex - 1] === '\r' ? lineBreakIndex - 1 : lineBreakIndex);
const line = editor.value.slice(lineStart, breakStart);
const segA = line.slice(marker.contentStart, marker.contentStart + marker.breakRaw);
const segB = line.slice(marker.contentStart + marker.breakRaw, marker.contentEnd);
const prefix = line.slice(0, marker.contentStart);
let suffix = line.slice(marker.contentEnd + 1), comment = '';
const hashIndex = suffix.indexOf('#');
if (hashIndex >= 0) { comment = suffix.slice(hashIndex); suffix = suffix.slice(0, hashIndex); }
const separator = editor.value.includes('\r\n') ? '\r\n' : '\n';
const parts = [`${prefix}${segA}"${suffix}`, `${prefix}${segB}"${suffix}${comment}`];
console.log(parts.join('\n'));
