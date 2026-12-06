'use strict';
const { DEFAULT_CANVAS } = require('../Edit/screen-document');
const { DEFAULT_PRESENTATION_DEFAULTS } = require('../Edit/runtime');
const DEFAULT_PLAYER_UI_THEME = Object.freeze({
  version: 1,
  font: 'shippori-mincho',
  screen: {
    width: DEFAULT_CANVAS.width,
    height: DEFAULT_CANVAS.height,
    backdrop: { bottomFog: { enabled: false, color: [255, 250, 253, 255], height: 300 } },
  },
  dialog: {
    image: '', opacity: DEFAULT_PRESENTATION_DEFAULTS.dialog.opacity, x: 48, y: 500, width: 1184, height: 190,
    message: { x: 28, y: 48, width: 1128, height: 112, size: 24, color: [255, 255, 255, 255] },
    nameplate: {
      x: 24, y: -46, width: 240, height: 40, image: '',
      text: { x: 0, y: 0, width: 240, height: 40, size: 22, color: [255, 255, 255, 255] },
    },
  },
  choices: {
    x: 330, y: 220, width: 620, height: 240, itemHeight: 48, gap: 10, image: '', activeImage: '',
    text: { x: 24, y: 0, width: 572, height: 48, size: 20, color: [255, 255, 255, 255] },
  },
  layers: { background: 0, video: 1, character: 2, image: 3, fog: 4, dialogue: 5, controls: 6, menu: 7 },
  audio: { ...DEFAULT_PRESENTATION_DEFAULTS.audio },
});
module.exports = { DEFAULT_PLAYER_UI_THEME };
