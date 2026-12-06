(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NovelFonts = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  const fonts = [
    { id: 'shippori-mincho', name: 'しっぽり明朝', file: 'ShipporiMincho-Regular.ttf', license: 'shipporimincho-OFL.txt', kind: '明朝' },
    { id: 'zen-kaku-gothic', name: 'ZEN角ゴシック New', file: 'ZenKakuGothicNew-Regular.ttf', license: 'zenkakugothicnew-OFL.txt', kind: 'ゴシック' },
    { id: 'zen-maru-gothic', name: 'ZEN丸ゴシック', file: 'ZenMaruGothic-Regular.ttf', license: 'zenmarugothic-OFL.txt', kind: '丸ゴシック' },
    { id: 'klee-one', name: 'クレー One', file: 'KleeOne-Regular.ttf', license: 'kleeone-OFL.txt', kind: '手書き' },
    { id: 'biz-ud-gothic', name: 'BIZ UDゴシック', file: 'BIZUDGothic-Regular.ttf', license: 'bizudgothic-OFL.txt', kind: 'UDゴシック' },
    { id: 'kaisei-decol', name: '解星デコール', file: 'KaiseiDecol-Regular.ttf', license: 'kaiseidecol-OFL.txt', kind: '装飾明朝' },
  ];
  function family(id) { return fonts.some(font => font.id === id) ? `"Novel-${id}"` : ''; }
  const loaded = new Map();
  function load(ids = fonts.map(font => font.id)) {
    return Promise.all(fonts.filter(font => ids.includes(font.id)).map(font => {
      if (loaded.has(font.id)) return loaded.get(font.id);
      const ready = (async () => {
      const face = new FontFace(`Novel-${font.id}`, `url("/shared/fonts/${font.file}")`);
      await face.load(); document.fonts.add(face);
      })();
      loaded.set(font.id, ready); return ready;
    }));
  }
  function loadTheme(theme) { return load([theme?.font, theme?.dialog?.message?.font, theme?.dialog?.nameplate?.text?.font, theme?.choices?.text?.font]); }
  return { fonts, family, load, loadTheme };
});
