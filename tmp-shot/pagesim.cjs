const fs = require('fs');
const src = fs.readFileSync('C:/Users/Owner/Desktop/UNNAME/senario/main.tds', 'utf8');
const S = new Set([...'。！？!?…‥']);
function units(ch){const cp=ch.codePointAt(0);return (cp>=0x20&&cp<=0x7e)||(cp>=0xff61&&cp<=0xff9f)?0.5:1;}
function sayLineInfo(line){const m=/^(\s*)say(?:\s+|$)(?:"((?:[^"\\]|\\.)*)"|([A-Za-z_][A-Za-z0-9_]*)\s+"((?:[^"\\]|\\.)*)")([^\n]*)$/.exec(line);if(!m)return null;const q=line.indexOf('"');let e=-1;for(let i=q+1;i<line.length;i++){if(line[i]==='\\'){i++;continue}if(line[i]==='"'){e=i;break}}if(e<0)return null;return{contentStart:q+1,contentEnd:e,raw:line.slice(q+1,e)};}
function layout(raw,cap){
  // strip ruby/annotations crudely: remove 《...》 readings and ｜ marks and ［＃...］
  let text=raw.replace(/｜([^《］]*)《[^》]*》/g,'$1').replace(/《[^》]*》/g,'').replace(/［＃[^］]*］/g,'').replace(/\{[^}]*\}/g,'＊＊');
  const segs=[];let s=0,u=0;
  for(let i=0;i<text.length;){const cp=text.codePointAt(i);const ch=String.fromCodePoint(cp);const len=ch.length;u+=units(ch);if(S.has(ch)){segs.push({start:s,units:u});s=i+len;u=0;}i+=len;}
  if(s<text.length)segs.push({start:s,units:u});
  const splits=[],longs=[];let page=0;
  for(const g of segs){if(g.units>cap){longs.push(g.start);page=g.units;continue}if(page>0&&page+g.units>cap){splits.push(g.start);page=g.units}else page+=g.units;}
  return{splits,longs,total:text.length};
}
const cap=94;const lines=src.split(/\r\n|[\r\n]/);let ns=0,nl=0;
lines.forEach((line,i)=>{const info=sayLineInfo(line);if(!info)return;ns++;const r=layout(info.raw,cap);nl+=r.longs.length;if(r.splits.length||r.longs.length)console.log('L'+(i+1),'splits',r.splits.length,'longs',r.longs.length);});
console.log('say lines',ns);
