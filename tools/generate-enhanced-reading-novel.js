'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { seedEmptyProject, entryFile } = require('./project-layout');
const { pack } = require('./pack');
const { readNovel, readingMarkdown } = require('./generate-reading-novel');
const q = JSON.stringify;
const episodeFile = n => `episodes/episode_${String(n).padStart(3,'0')}.tds`;
const chapterFile = n => `chapters/chapter_${String(n).padStart(2,'0')}.tds`;

function expandedEpisodes(original, addition) {
  const chunks = addition.split(/^### /m).slice(1);
  if (chunks.length !== 100) throw Error('100 authored additions are required');
  const result = [];
  original.forEach((old, index) => {
    const [heading,...lines] = chunks[index].trim().split(/\r?\n/);
    const match = /^(\d{3}) (.+)$/.exec(heading);
    if (!match || Number(match[1]) !== index+1) throw Error('Expansion order mismatch');
    const paragraphs = lines.filter(s=>s.trim()).map(line=>{
      const at = line.indexOf('：');
      if (at<1) throw Error(`Missing speaker: ${line}`);
      return {speaker:line.slice(0,at),text:line.slice(at+1)};
    });
    if (paragraphs.length<5) throw Error('Expansion is too short');
    result.push({...old,number:index*2+1}, {number:index*2+2,title:match[2],chapter:old.chapter,paragraphs});
  });
  const texts=result.flatMap(e=>e.paragraphs.map(p=>p.text));
  if(new Set(texts).size!==texts.length) throw Error('Duplicate paragraph');
  return result;
}

async function generate() {
  const sourceRoot = path.resolve(__dirname,'../stories/hoshi-post');
  const source = fs.readFileSync(path.join(sourceRoot,'novel.md'),'utf8');
  // Keep the original 100-episode source and its generator intact.
  const expansionPath=path.join(sourceRoot,'expansion.md');
  const expansion=fs.readFileSync(expansionPath,'utf8');
  const episodes=expandedEpisodes(readNovel(source),expansion);
  const now=new Date();
  const stamp=[now.getFullYear(),...[now.getMonth()+1,now.getDate(),now.getHours(),now.getMinutes(),now.getSeconds()].map(n=>String(n).padStart(2,'0'))].join('');
  const root=path.resolve(__dirname,`../release/ReadingNovel-200-UIDeluxe-${stamp}`);
  fs.mkdirSync(root,{recursive:true});
  const layout=seedEmptyProject(root);
  for(const folder of ['episodes','chapters']) fs.mkdirSync(path.join(layout.scenesRoot,folder));
  const chapters=[...new Set(episodes.map(e=>e.chapter))];
  const speakers=[...new Set(episodes.flatMap(e=>e.paragraphs.map(p=>p.speaker)))].filter(n=>n!=='地の文');
  const names=new Map(speakers.map((name,i)=>[name,`speaker_${String(i+1).padStart(2,'0')}`]));
  let main='# 砂糖より甘い、きみの隣 長編版\n';
  for(const [name,id] of names) main+=`character ${id} {\n  name = ${q(name)}\n${name==='ひな'?'  pose normal = \"asset/ui/hina.png\"\n':''}${name==='春斗'?'  pose normal = \"asset/ui/haruto.png\"\n':''}}\n`;
  main+='scene main {\n  screen title\n  goto menu\n}\nscene menu {\n  choice "読む場所を選んでください。" {\n';
  main+=`    "はじめから読む" {\n      goto ${q(episodeFile(1))}\n    }\n`;
  chapters.forEach((chapter,i)=>{main+=`    ${q(chapter)} {\n      goto ${q(chapterFile(i+1))}\n    }\n`;});
  main+='  }\n}\n';
  fs.writeFileSync(path.join(layout.scenesRoot,'main.tds'),main);
  for(const e of episodes) {
    const backdrops=['classroom-spring.png','cafe-strawberry.png','hydrangea-rain.png','festival-summer.png','rooftop-starlight.png','aquarium-date.png','classroom-spring.png','hydrangea-rain.png','cafe-strawberry.png','sweet-rooftop-title.png']; const chapterIndex=chapters.indexOf(e.chapter); const bg=backdrops[chapterIndex]||'classroom-spring.png'; const lines=[`# ${e.chapter} / 第${e.number}話 ${e.title}`,`asset bg scene_bg = \"asset/ui/${bg}\"`,'scene story {','  bg scene_bg','  show speaker_01.normal far_left','  show speaker_02.normal far_right',`  say narrator ${q(`第${e.number}話　${e.title}`)}`];
    for(const p of e.paragraphs) lines.push(`  say ${p.speaker==='地の文'?'narrator':names.get(p.speaker)} ${q(p.text)}`);
    if(e.number<episodes.length) lines.push(`  goto ${q(episodeFile(e.number+1))}`);
    else lines.push('  choice "完結 ― 砂糖より甘い、きみの隣" {','    "タイトルへ戻る" {','      goto "main.tds"','    }','    "はじめから読み直す" {',`      goto ${q(episodeFile(1))}`,'    }','  }');
    lines.push('}','');
    fs.writeFileSync(path.join(layout.scenesRoot,episodeFile(e.number)),lines.join('\n'));
  }
  chapters.forEach((chapter,i)=>{
    const lines=[`# ${chapter}`,'scene chapter {',`  choice ${q(chapter)} {`];
    for(const e of episodes.filter(e=>e.chapter===chapter)) lines.push(`    ${q(`${e.number}. ${e.title}`)} {`,`      goto ${q(episodeFile(e.number))}`,'    }');
    lines.push('    "タイトルへ" {','      goto "main.tds"','    }','  }','}','');
    fs.writeFileSync(path.join(layout.scenesRoot,chapterFile(i+1)),lines.join('\n'));
  });
  const uiRoot=path.join(sourceRoot,'ui');
  fs.mkdirSync(path.join(layout.assetsRoot,'ui'),{recursive:true});
  fs.cpSync(path.join(uiRoot,'assets'),path.join(layout.assetsRoot,'ui'),{recursive:true});
  fs.mkdirSync(path.join(layout.settingsRoot,'screens'),{recursive:true});
  for(const name of fs.readdirSync(uiRoot).filter(n=>/\.(html|css|txt)$/.test(n))) fs.copyFileSync(path.join(uiRoot,name),path.join(layout.settingsRoot,'screens',name));
  const pages=Array.from({length:10},(_,i)=>`<button class="page-button" data-action="slot-page" data-target="${i}">${String(i+1).padStart(2,'0')}</button>`).join('');
  for(const mode of ['save','load']) {
    const html=`<main class="page">
  <div class="veil" aria-hidden="true"></div>
  <small class="kicker">H O S H I   P O S T　／　物語のしおり</small>
  <h1 class="heading">${mode==='save'?'しおりを挟む':'しおりから読む'}</h1>
  <div class="top-rule" aria-hidden="true"></div>
  <nav class="top-nav"><button class="button nav-button" data-action="save">保存</button><button class="button nav-button" data-action="load">読込</button><button class="button nav-button" data-action="open-screen" data-target="system">読書設定</button></nav>
  <nav class="pages">${pages}</nav>
  <div class="slot-grid" data-role="${mode}-slots" data-count="6">
    <button class="slot-card"><span class="slot-number" data-slot-field="number"></span><span class="slot-status" data-slot-field="status"></span><div class="slot-placeholder">しおり</div><img class="slot-thumbnail" data-slot-field="thumbnail" alt=""><span class="slot-speaker" data-slot-field="speaker"></span><span class="slot-text" data-slot-field="text"></span><span class="slot-date" data-slot-field="saved-at"></span></button>
  </div>
  <small class="slot-help">6枠 × 10ページ、最大60件。枠を選んでから、右の${mode==='save'?'「ここに保存する」':'「ここから読む」'}を押してください。</small>
  <aside class="slot-aside"><strong class="aside-title">選んだしおり</strong><p class="slot-summary">選んだ枠は金色で表示されます。内容と日時を確かめて、下のボタンで決定してください。</p><button class="button primary slot-commit" data-action="slot-commit">${mode==='save'?'ここに保存する':'ここから読む'}</button><button class="button slot-copy" data-action="slot-copy">空き枠へ複製</button><button class="button slot-move" data-action="slot-move">空き枠へ移動</button><button class="button slot-lock" data-action="slot-lock">保護 ／ 解除</button><button class="button slot-delete" data-action="slot-delete">しおりを削除</button><small class="aside-note">保護したしおりは削除・移動できません。削除は2回押して確定します。</small></aside>
  <footer class="footer"><button class="button back" data-action="back">戻る</button><small class="footer-note">読んだ場所と画面を保存して、あとから続きを開けます。</small><button class="button home" data-action="open-screen" data-target="title">タイトルへ</button></footer>
</main>\n`;
    fs.writeFileSync(path.join(layout.settingsRoot,'screens',`${mode}.html`),html);
    // Persist the templates beside the other reusable artwork and screen sources.
    fs.writeFileSync(path.join(uiRoot,`${mode}.html`),html);
  }
  // Bake all fixed menu-button labels into PNG button art so Browser and
  // Native show the same image-based controls without runtime text painting.
  execFileSync(process.platform==='win32'?'python':'python3',[path.join(uiRoot,'make-button-art.py'),uiRoot],{stdio:'inherit'});
  for(const name of fs.readdirSync(uiRoot).filter(n=>/\.html$/.test(n))) fs.copyFileSync(path.join(uiRoot,name),path.join(layout.settingsRoot,'screens',name));
  fs.copyFileSync(path.join(uiRoot,'shared.css'),path.join(layout.settingsRoot,'screens','shared.css'));
  fs.cpSync(path.join(uiRoot,'assets'),path.join(layout.assetsRoot,'ui'),{recursive:true});
  const screens={version:1,scaleMode:'contain',initial:'title',saveId:'sugar-sweet-romcom-v1',stylesheet:'screens/shared.css',controlSettings:'screens/ui-controls.txt',defaultBackground:'ui/sweet-rooftop-title.png',screens:{}};
  for(const id of ['title','pause','save','load','log','system','about']) screens.screens[id]={template:`screens/${id}.html`,background:'ui/sweet-rooftop-title.png',...(id==='save'||id==='load'?{role:`${id}-slots`,slotPages:10}:{})};
  fs.writeFileSync(path.join(layout.settingsRoot,'game-screens.json'),q(screens,null,2)+'\n');
  const theme=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../Title/setting/player-ui.json'),'utf8'));
  theme.screen={width:1280,height:720,backdrop:{bottomFog:{enabled:false,color:[7,15,25,255],height:180}}};
  theme.dialog={image:'ui/dialog-panel.png',opacity:1,x:48,y:500,width:1184,height:190,message:{x:32,y:50,width:1120,height:66,size:22,color:[255,242,235,255]},nameplate:{x:28,y:10,width:188,height:34,image:'ui/nameplate.png',text:{x:12,y:0,width:164,height:34,size:17,color:[255,214,165,255]}}};
  theme.choices={x:72,y:620,width:1136,height:66,itemHeight:29,gap:4,image:'ui/choice.png',activeImage:'ui/choice-active.png',text:{x:22,y:2,width:1092,height:25,size:17,color:[255,242,235,255]}};
  theme.controls={enabled:true,anchor:'stage',buttons:['save','load'].map((action,i)=>({action,label:action==='save'?String.fromCodePoint(0x4fdd,0x5b58):String.fromCodePoint(0x8aad,0x8fbc),display:'image',image:`ui/button-art/control-${action}.png`,hoverImage:`ui/button-art/control-${action}-active.png`,x:968+i*130,y:482,width:116,height:36,fontSize:13,borderRadius:4,color:'#fff2eb',hoverColor:'#fff6df',backgroundColor:'#502a3b',hoverBackgroundColor:'#783d58',borderColor:'#995b70',hoverBorderColor:'#f3a2b1'}))};
  fs.writeFileSync(path.join(layout.settingsRoot,'player-ui.json'),q(theme,null,2)+'\n');
  fs.writeFileSync(layout.settingFile,'scenario_dir = senario\nasset_dir = asset\nstart_file = main.tds\ntitle = 砂糖より甘い、きみの隣\nnative_ui_theme = player-ui.json\n');
  const intro='# 砂糖より甘い、きみの隣\n\n幼なじみのひなと春斗。両片思いをこじらせた二人が、文化祭、雨の日、夏祭り、修学旅行を通して友達から恋人へ。高校最後の春から卒業後までを描く、全10章・200話の甘すぎるラブコメディ。';
  fs.writeFileSync(path.join(root,'物語.md'),readingMarkdown(intro,episodes));
  const manifest={title:'砂糖より甘い、きみの隣',edition:'甘々ラブコメ・長編版',chapters:10,episodes:200,characters:speakers,paragraphCount:episodes.reduce((n,e)=>n+e.paragraphs.length,0),storyCharacters:episodes.reduce((n,e)=>n+e.paragraphs.reduce((m,p)=>m+p.text.length,0),0),files:episodes.map(e=>({number:e.number,title:e.title,chapter:e.chapter,file:episodeFile(e.number)}))};
  fs.writeFileSync(path.join(root,'STORY.json'),q(manifest,null,2)+'\n');
  fs.writeFileSync(path.join(root,'目次.csv'),'\uFEFF話数,章,タイトル,ファイル\n'+manifest.files.map(e=>`${e.number},${e.chapter},${e.title},${e.file}`).join('\n')+'\n');
  fs.writeFileSync(path.join(root,'README.md'),`# 砂糖より甘い、きみの隣 長編・UI改良版\n\n全10章・200話、本文${manifest.storyCharacters.toLocaleString('ja-JP')}文字、${manifest.paragraphCount}段落。幼なじみのひなと春斗が友達から恋人へ、そして卒業後の未来を選ぶまでを描く完全新作です。全200話を新しい筋書きと人物で書き直しました。\n\n「物語.md」は200話をまとめた読み物です。\n\nNovelScriptEditorの「ファイル → フォルダーを開く」でこのフォルダーを選び、main.tdsをBuildしてBrowser／Nativeで再生してください。タイトルの「物語を読む」から、先頭または章を選べます。各章の一覧はスクロールできます。\n\n再生中のSAVE／LOADは60件のしおりに対応。枠を選択して右側の確定ボタンを押します。保存画像・本文・日時が表示されます。削除は2回押して確定。保護した記録は削除や移動ができません。\n\nEscで読書メニュー、F1で読書設定、F2で保存、F3で読込、F10で履歴を開きます。セーブデータは旧作と別管理です。通常のしおりから続けてください。\n\nキービジュアル、舞台背景6点、キャラクター立ち絵2点、ボタン・会話枠などのUI画像を新規制作して同梱しています。外部画像は不要です。WindowsとMacで同じ作品を開けます。エディタ・プレイヤー本体は別途必要です。Macでの実行は今回未検証です。\n`);
  await pack(entryFile(layout),path.join(layout.buildRoot,'main.nsp.json'),{projectRoot:root,requireStartScreenFlow:true});
  console.log(q({root,...manifest,files:undefined,characters:undefined},null,2));
  return root;
}
if(require.main===module) generate().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={expandedEpisodes,generate};
