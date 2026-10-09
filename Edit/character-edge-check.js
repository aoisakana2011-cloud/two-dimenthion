'use strict';

const fs = require('node:fs/promises');
const { inflateSync } = require('node:zlib');
const { Runtime } = require('./runtime');

// Inspect the actual source boundary, not the transparent image rectangle.
// Unsupported PNG encodings are left unclassified rather than guessed opaque.
function pngEdges(data) {
  if (!data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return null;
  let width, height, depth, type, interlace, paletteAlpha;
  const chunks = [];
  for (let at = 8; at + 12 <= data.length;) {
    const length = data.readUInt32BE(at), tag = data.toString('ascii', at + 4, at + 8);
    if (at + 12 + length > data.length) return null;
    const chunk = data.subarray(at + 8, at + 8 + length);
    if (tag === 'IHDR') { width = chunk.readUInt32BE(0); height = chunk.readUInt32BE(4); depth = chunk[8]; type = chunk[9]; interlace = chunk[12]; }
    if (tag === 'IDAT') chunks.push(chunk);
    if (tag === 'tRNS') paletteAlpha = chunk;
    at += length + 12;
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (![1, 2, 4, 8, 16].includes(depth) || interlace || !channels || !width || !height || width * height > 40_000_000) return null;
  if (depth < 8 && type !== 0 && type !== 3 || depth === 16 && type === 3) return null;
  const stride = Math.ceil(width * channels * depth / 8), filterBytes = Math.max(1, Math.ceil(channels * depth / 8));
  const raw = inflateSync(Buffer.concat(chunks), { maxOutputLength: (stride + 1) * height });
  if (raw.length !== (stride + 1) * height) return null;
  let prior = Buffer.alloc(stride);
  const edges = { top: [], bottom: [], left: [], right: [] };
  const opaque = (row, x) => {
    const sample = channel => {
      const bit = (x * channels + channel) * depth;
      if (depth === 16) return row.readUInt16BE(bit / 8);
      if (depth === 8) return row[bit / 8];
      return row[Math.floor(bit / 8)] >> (8 - depth - bit % 8) & (1 << depth) - 1;
    };
    if (type === 6 || type === 4) return sample(channels - 1) >= (depth === 16 ? 16 * 257 : 16);
    if (type === 3) return (paletteAlpha?.[sample(0)] ?? 255) >= 16;
    if (paletteAlpha && type === 0) return sample(0) !== paletteAlpha.readUInt16BE(0);
    if (paletteAlpha && type === 2) return [0, 1, 2].some(channel => sample(channel) !== paletteAlpha.readUInt16BE(channel * 2));
    return true;
  };
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1), filter = raw[start], row = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
    if (filter > 4) return null;
    for (let x = 0; x < stride; x++) {
      const a = x >= filterBytes ? row[x - filterBytes] : 0, b = prior[x], c = x >= filterBytes ? prior[x - filterBytes] : 0;
      let predictor = 0;
      if (filter === 1) predictor = a;
      if (filter === 2) predictor = b;
      if (filter === 3) predictor = Math.floor((a + b) / 2);
      if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      row[x] = (row[x] + predictor) & 255;
    }
    if (opaque(row, 0)) edges.left.push(y);
    if (opaque(row, width - 1)) edges.right.push(y);
    if (y === 0 || y === height - 1) for (let x = 0; x < width; x++) if (opaque(row, x)) edges[y === 0 ? 'top' : 'bottom'].push(x);
    prior = row;
  }
  // Contiguous opaque segments avoid false alarms across transparent gaps.
  for (const name of Object.keys(edges)) {
    const segments = [];
    for (const value of edges[name]) {
      const last = segments.at(-1);
      if (last && last[1] === value) last[1] = value + 1;
      else segments.push([value, value + 1]);
    }
    edges[name] = segments;
  }
  return { width, height, edges };
}

function jpegEdges(data) {
  if (data[0] !== 255 || data[1] !== 216) return null;
  for (let at = 2; at + 4 < data.length;) {
    if (data[at++] !== 255) return null;
    while (data[at] === 255) at++;
    const marker = data[at++];
    if (marker === 217 || marker === 218) return null;
    if (marker === 1 || marker >= 208 && marker <= 215) continue;
    const length = data.readUInt16BE(at);
    if (length < 2 || at + length > data.length) return null;
    if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) && length >= 8) {
      const height = data.readUInt16BE(at + 3), width = data.readUInt16BE(at + 5);
      return { width, height, edges: { top: [[0, width]], bottom: [[0, width]], left: [[0, height]], right: [[0, height]] } };
    }
    at += length;
  }
  return null;
}

const imageCache = new Map();
async function sourceEdges(file) {
  const stat = await fs.stat(file);
  const stamp = `${stat.mtimeMs}:${stat.size}`;
  if (imageCache.get(file)?.stamp === stamp) return imageCache.get(file).value;
  let value = null;
  try { const data = await fs.readFile(file); value = pngEdges(data) || jpegEdges(data); } catch { /* Unknown format. */ }
  if (imageCache.size > 256) imageCache.clear();
  imageCache.set(file, { stamp, value });
  return value;
}

function exposedEdges(actor, camera, image, screen) {
  const { width: w, height: h } = screen;
  const scale = Math.min(w / image.width, h / image.height), width = image.width * scale, height = image.height * scale;
  let center = ({ far_left: .08, left: .26, center: .5, right: .74, far_right: .92 }[actor.slot] ?? .5) * w;
  if (actor.slot === 'far_left') center = Math.max(center, width / 2);
  if (actor.slot === 'far_right') center = Math.min(center, w - width / 2);
  const zoom = camera.zoom, x = center - width / 2 + (actor.offsetX || 0), y = h - height + (actor.offsetY || 0);
  const tx = value => camera.focusX + (value - camera.focusX) * zoom;
  const ty = value => camera.focusY + (value - camera.focusY) * zoom;
  const intersects = (a, b, max) => Math.max(a, 0) < Math.min(b, max);
  return Object.entries(image.edges).filter(([edge, segments]) => {
    const horizontal = edge === 'top' || edge === 'bottom';
    const fixed = horizontal ? ty(y + (edge === 'bottom' ? height : 0)) : tx(x + (edge === 'right' ? width : 0));
    const limit = horizontal ? h : w;
    if (fixed <= 1 || fixed >= limit - 1) return false;
    return segments.some(([a, b]) => horizontal ? intersects(tx(x + a * scale), tx(x + b * scale), w) : intersects(ty(y + a * scale), ty(y + b * scale), h));
  }).map(([edge]) => edge);
}

// Use the shared interpreter's placement and numeric semantics without media,
// waits, file loads or UI. Explore choice alternatives with explicit budgets.
async function checkCharacterEdges(program, screen, resolveAsset, file) {
  const images = new Map();
  for (const character of program.characters || []) for (const pose of character.poses || []) {
    try { images.set(`${character.name}.${pose.name}`, await sourceEdges(await resolveAsset(pose.path))); } catch { /* Asset diagnostics report missing files. */ }
  }
  if (![...images.values()].some(Boolean)) return [];
  const warnings = new Map(), labels = { top: '上端', bottom: '下端', left: '左端', right: '右端' };
  const stop = Symbol('analysis budget');
  let totalSteps = 0;
  for (const scene of program.scenes || []) {
    const pending = [[]], seen = new Set();
    let runs = 0;
    while (pending.length && runs++ < 16 && totalSteps < 32000) {
      const choices = pending.shift(), key = JSON.stringify(choices);
      if (seen.has(key)) continue;
      seen.add(key);
      let steps = 0, choiceIndex = 0, currentInstruction;
      const callSites = new Map();
      const prior = new Map();
      const inspect = (name, args, rt, operation, concurrent = null) => {
        if (!['show', 'hide', 'move', 'camera', 'clear'].includes(name)) return;
        const camera = rt.sceneState.camera;
        for (const [id, actor] of Object.entries(rt.sceneState.characters)) {
          if (!actor.visible) { prior.delete(id); continue; }
          const only = rt.sceneState.visualOnly;
          if (only && (only.kind !== 'character' || only.id !== id)) continue;
          const image = images.get(`${id}.${actor.pose}`);
          if (!image) continue;
          const exposed = new Set();
          const cameraMotion = (concurrent?.find(item => item.operation.camera)?.operation || operation).camera;
          const moveMotion = concurrent?.find(item => item.operation.move?.targetKind === 'character' && item.operation.move.target === id)?.operation.move
            || (operation.move?.targetKind === 'character' && operation.move.target === id ? operation.move : null);
          const duration = concurrent ? Math.max(0, ...concurrent.map(item => item.operation.camera?.durationMs || item.operation.move?.durationMs || item.operation.transition?.durationMs || 0)) : 0;
          for (let index = 0; index <= 16; index++) {
            const t = index / 16;
            const cameraT = duration && cameraMotion ? Math.min(1, duration * t / (cameraMotion.durationMs || 1)) : t;
            const moveT = duration && moveMotion ? Math.min(1, duration * t / (moveMotion.durationMs || 1)) : t;
            const view = cameraMotion ? Object.fromEntries(['zoom', 'focusX', 'focusY'].map(k => [k, cameraMotion.from[k] + (cameraMotion.to[k] - cameraMotion.from[k]) * cameraT])) : camera;
            const placed = moveMotion ? { ...actor, offsetX: moveMotion.fromX + (moveMotion.toX - moveMotion.fromX) * moveT, offsetY: moveMotion.fromY + (moveMotion.toY - moveMotion.fromY) * moveT } : actor;
            for (const edge of exposedEdges(placed, view, image, screen)) exposed.add(edge);
          }
          const added = [...exposed].filter(edge => !prior.get(id)?.has(edge));
          const location = !currentInstruction?.file || currentInstruction.file === file
            ? currentInstruction : [...callSites].filter(([depth]) => depth < rt.functionCallDepth).sort((a, b) => b[0] - a[0])[0]?.[1];
          if (added.length && location) {
            const line = location.line || 1, column = location.column || 1;
            warnings.set(`${line}:${column}:${id}`, {
              code: 'character-image-edge-visible', severity: 'warning', file: location.file || file, line, column,
              message: `この演出で ${id}.${actor.pose} の画像${added.map(edge => labels[edge]).join('・')}が画面内に露出します。画像の切れ目が見える可能性があります。`,
            });
          }
          const finalCamera = cameraMotion?.to || camera;
          const finalActor = moveMotion ? { ...actor, offsetX: moveMotion.toX, offsetY: moveMotion.toY } : actor;
          prior.set(id, new Set(exposedEdges(finalActor, finalCamera, image, screen)));
        }
      };
      const rt = new Runtime({
        beforeInstruction(instruction, runtime) {
          currentInstruction = instruction;
          for (const depth of callSites.keys()) if (depth >= runtime.functionCallDepth) callSites.delete(depth);
          if ((!instruction.file || instruction.file === file) && instruction.op === 'call') callSites.set(runtime.functionCallDepth, instruction);
          if (++steps > 8000 || ++totalSteps > 32000) throw stop;
        },
        command: inspect,
        parallel: async (prepared, runtime) => {
          const group = currentInstruction;
          for (let index = 0; index < prepared.length; index++) {
            currentInstruction = group.body[index];
            const item = prepared[index];
            inspect(item.name, item.args, runtime, item.operation, prepared);
          }
          currentInstruction = group;
        },
        start: async () => {},
        choice: async (_prompt, options) => {
          const index = choiceIndex++, selected = choices[index] ?? 0;
          if (choices.length <= index && index < 8) for (let option = 1; option < options.length && pending.length < 32; option++) pending.push([...choices.slice(0, index), ...Array(Math.max(0, index - choices.length)).fill(0), option]);
          return selected;
        },
      });
      try { await rt.run(program, { scene: scene.name }); } catch { /* Stop at unresolved values, transfers or the budget. */ }
    }
  }
  return [...warnings.values()];
}

module.exports = { checkCharacterEdges, pngEdges, exposedEdges };
