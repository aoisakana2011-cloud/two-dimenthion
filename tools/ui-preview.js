'use strict';
const { Runtime } = require('../Edit/runtime');

// Evaluate the normal runtime without media playback or file writes. The
// initial route follows the first option; each captured frame is a real say
// or choice boundary, with the same scene state used by save/load.
async function collectUiPreviewFrames({ entry, load, theme, maxFrames = 100 }) {
  const frames = [];
  const stop = Symbol('preview limit');
  let instructions = 0, speaker = '', dialogOpacityExplicit = false;
  const layerOverrides = {};
  const capture = (runtime, text, choices = [], opacity) => {
    if (frames.length >= maxFrames) throw stop;
    const state = JSON.parse(JSON.stringify(runtime.sceneState));
    if (opacity !== undefined) state.ui.dialogOpacity = opacity;
    frames.push({ id: String(frames.length), file: runtime.currentSourceFile || entry, scene: runtime.currentSceneName, line: runtime.currentLine, speaker, text, choices,
      dialogOpacityExplicit: dialogOpacityExplicit || opacity !== undefined, layerOverrides: { ...layerOverrides },
      state, program: { assets: runtime.program.assets, characters: runtime.program.characters } });
  };
  const runtime = new Runtime({
    start: async () => {}, load,
    beforeInstruction: () => { if (++instructions > 20000) throw stop; },
    command: async (name, args, rt, operation) => {
      if (name === 'dialog' && args[0] === 'opacity') dialogOpacityExplicit = true;
      if (name === 'layer') layerOverrides[args[0]] = rt.sceneState.layers[args[0]];
      if (name !== 'say') return;
      speaker = ['none', 'narrator'].includes(args[0]) ? '' : args[0];
      if (speaker) { try { speaker = rt.get(speaker)?.name || speaker; } catch {} }
      capture(rt, await rt.textAsync(args[1]), [], operation?.dialogOpacityTemporary ? operation.dialogOpacity : undefined);
    },
    choice: async (prompt, choices) => { capture(runtime, prompt, choices); return 0; },
  });
  runtime.configurePresentationDefaults(theme);
  let warning = '';
  try { await runtime.run(await load(entry)); }
  catch (error) {
    if (error === stop) warning = 'プレビューの上限に達しました。最初の経路を表示しています。';
    else if (frames.length) warning = error.message;
    else throw error;
  }
  return { frames, warning };
}
module.exports = { collectUiPreviewFrames };
