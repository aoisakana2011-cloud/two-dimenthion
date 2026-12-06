/* Inline dialogue notation, based on https://www.aozora.gr.jp/annotation/ . */
'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NovelDialogueText = factory();
}(typeof globalThis === 'object' ? globalThis : this, () => {
  const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const dots = ['傍点', '白ゴマ傍点', '丸傍点', '白丸傍点', '黒三角傍点', '白三角傍点', '二重丸傍点', '蛇の目傍点', 'ばつ傍点'];
  const lines = ['傍線', '二重傍線', '鎖線', '破線', '波線'];
  function styleFor(value) {
    const left = value.startsWith('左に');
    const name = left ? value.slice(2) : value;
    if (dots.includes(name)) return { key: `dot-${dots.indexOf(name)}${left ? '-left' : ''}`, end: value };
    if (lines.includes(name)) return { key: `line-${lines.indexOf(name)}${left ? '-left' : ''}`, end: value };
    const simple = { 太字: 'bold', 斜体: 'italic', 上付き小文字: 'sup', 下付き小文字: 'sub', 行右小書き: 'sup', 行左小書き: 'sub', 罫囲み: 'box', 横組み: 'horizontal', 縦中横: 'horizontal' };
    if (!left && simple[name]) return { key: simple[name], end: name };
    const size = /^([０-９0-9]+)段階(大きな文字|小さな文字)$/.exec(name);
    if (!left && size) {
      const level = Number(size[1].replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
      if (Number.isSafeInteger(level) && level > 0) return { key: `size-${size[2] === '大きな文字' ? 'up' : 'down'}-${Math.min(3, level)}`, end: size[2] };
    }
    return null;
  }
  function scriptKind(char) {
    if (/[\p{Script=Han}仝々〆〇ヶ]/u.test(char)) return 1;
    if (/\p{Script=Hiragana}/u.test(char)) return 2;
    if (/[\p{Script=Katakana}ー]/u.test(char)) return 3;
    if (/\p{Script=Latin}/u.test(char)) return 4;
    return 0;
  }
  function parse(input) {
    const source = String(input ?? ''), glyphs = [], issues = [], stack = [];
    let rubyId = 0;
    const append = value => { for (const text of value) glyphs.push({ text, styles: stack.map(frame => frame.style.key) }); };
    const annotate = (start, end, reading, left = false) => {
      const id = ++rubyId;
      for (let j = start; j < end; j++) Object.assign(glyphs[j], { ruby: reading, rubyId: id, rubyLeft: left });
    };
    const rangeFor = target => {
      const chars = Array.from(target);
      for (let start = glyphs.length - chars.length; start >= 0; start--) {
        if (chars.every((char, j) => glyphs[start + j].text === char)) return [start, start + chars.length];
      }
      return null;
    };
    const apply = (range, style) => { for (let j = range[0]; j < range[1]; j++) glyphs[j].styles.push(style.key); };
    for (let i = 0; i < source.length;) {
      if (source.startsWith('［＃', i)) {
        const end = source.indexOf('］', i + 2);
        if (end >= 0 && !source.slice(i, end).includes('\n')) {
          const raw = source.slice(i, end + 1), command = source.slice(i + 2, end);
          const close = command.replace(/^ここで/, '');
          const frame = stack.at(-1);
          if (frame && close === `${frame.style.end}終わり`) { stack.pop(); i = end + 1; continue; }
          const reference = /^「(.+)」(の左に|に|は)(.+)$/.exec(command);
          if (reference) {
            const range = rangeFor(reference[1]);
            const side = reference[2] === 'の左に' ? '左に' : '';
            const style = styleFor(side + reference[3]);
            const reading = /^「(.+)」の(?:ルビ|注記)$/.exec(reference[3]);
            if (range && style) { apply(range, style); i = end + 1; continue; }
            if (range && reading && glyphs.slice(...range).every(glyph => !glyph.ruby)) { annotate(...range, reading[1], !!side); i = end + 1; continue; }
          } else {
            const style = styleFor(command.replace(/^ここから/, ''));
            if (style && (source.includes(`［＃${style.end}終わり］`, end + 1) || source.includes(`［＃ここで${style.end}終わり］`, end + 1))) {
              stack.push({ style }); i = end + 1; continue;
            }
          }
          issues.push({ offset: i, annotation: raw });
          append(raw); i = end + 1; continue;
        }
      }
      if (source[i] === '｜') {
        const open = source.indexOf('《', i + 1), end = source.indexOf('》', open + 1);
        if (open > i + 1 && end > open + 1 && !/[\n［｜]/.test(source.slice(i + 1, end))) {
          const start = glyphs.length;
          append(source.slice(i + 1, open)); annotate(start, glyphs.length, source.slice(open + 1, end));
          i = end + 1; continue;
        }
      }
      if (source[i] === '《' && glyphs.length) {
        const end = source.indexOf('》', i + 1), kind = scriptKind(glyphs.at(-1).text);
        if (kind && !glyphs.at(-1).ruby && end > i + 1 && !source.slice(i + 1, end).includes('\n')) {
          let start = glyphs.length - 1;
          while (start > 0 && !glyphs[start - 1].ruby && scriptKind(glyphs[start - 1].text) === kind) start--;
          annotate(start, glyphs.length, source.slice(i + 1, end)); i = end + 1; continue;
        }
      }
      const char = String.fromCodePoint(source.codePointAt(i));
      append(char); i += char.length;
    }
    return { glyphs, text: glyphs.map(glyph => glyph.text).join(''), issues };
  }
  function render(input, limit = Infinity) {
    const document = typeof input === 'object' && input?.glyphs ? input : parse(input);
    const glyphs = document.glyphs;
    const count = Math.max(0, Math.min(glyphs.length, limit));
    const decorated = glyph => glyph.styles.reduce((html, style) => `<span class="dialogue-${style}">${html}</span>`, escape(glyph.text));
    let html = '';
    for (let i = 0; i < count;) {
      const glyph = glyphs[i];
      if (glyph.rubyId) {
        let end = i + 1;
        while (end < glyphs.length && glyphs[end].rubyId === glyph.rubyId) end++;
        const base = glyphs.slice(i, Math.min(count, end)).map(decorated).join('');
        html += `<ruby${glyph.rubyLeft ? ' class="dialogue-ruby-left"' : ''}>${base}<rt>${end <= count ? escape(glyph.ruby) : ''}</rt></ruby>`;
        i = end;
      } else { html += decorated(glyph); i++; }
    }
    return html;
  }
  function renderStreaming(input) {
    const document = typeof input === 'object' && input?.glyphs ? input : parse(input);
    const decorate = glyph => glyph.styles.reduce((html, style) => `<span class="dialogue-${style}">${html}</span>`, escape(glyph.text));
    const character = index => `<span data-stream-index="${index}" style="visibility:hidden">${decorate(document.glyphs[index])}</span>`;
    let html = '';
    for (let i = 0; i < document.glyphs.length;) {
      const glyph = document.glyphs[i];
      if (!glyph.rubyId) { html += character(i++); continue; }
      let end = i + 1;
      while (end < document.glyphs.length && document.glyphs[end].rubyId === glyph.rubyId) end++;
      let base = ''; for (let j = i; j < end; j++) base += character(j);
      html += `<ruby${glyph.rubyLeft ? ' class="dialogue-ruby-left"' : ''}>${base}<rt data-stream-end="${end}" style="visibility:hidden">${escape(glyph.ruby)}</rt></ruby>`;
      i = end;
    }
    return html;
  }
  return Object.freeze({ parse, render, renderStreaming });
}));
