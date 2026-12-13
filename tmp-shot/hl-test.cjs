const s = 'say akari "｜hello《こんにちは》 and 青空《あおぞら》 ［＃太字］x［＃太字終わり］ and {name}《なまえ》"';
const esc = v => v.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const notation = h => h.replace(/｜([^｜《》［\n]*)《([^》\n]*)》|［＃([^］\n]*)］|《([^》\n]+)》/g, (m, base, reading, annotation, lone) => {
  if (annotation !== undefined) return `<span class="hl-annotation">［＃${annotation}］</span>`;
  const mark = t => `<span class="hl-ruby-mark">${t}</span>`;
  const rs = `<span class="hl-ruby-reading">${reading ?? lone}</span>`;
  return base !== undefined
    ? `${mark('｜')}<span class="hl-ruby-base">${base}</span>${mark('《')}${rs}${mark('》')}`
    : `${mark('《')}${rs}${mark('》')}`;
});
const value = notation(esc(s)).replace(/\{([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)(\(\))?\}/g, '<span class="hl-interpolation">{$1$2}</span>');
console.log(value);
