'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { seedEmptyProject, entryFile } = require('./project-layout');
const { pack } = require('./pack');

function readNovel(source) {
  const episodes = [];
  let chapter = '', episode = null;
  for (const line of source.split(/\r?\n/)) {
    if (line.startsWith('## ')) chapter = line.slice(3);
    else if (line.startsWith('### ')) {
      const match = /^### (\d{3}) (.+)$/.exec(line);
      if (!match) throw Error(`Invalid episode heading: ${line}`);
      episode = { number:Number(match[1]), title:match[2], chapter, paragraphs:[] };
      episodes.push(episode);
    } else if (episode && line.trim()) {
      const split = line.indexOf('：');
      if (split < 1) throw Error(`Missing speaker: ${line}`);
      episode.paragraphs.push({ speaker:line.slice(0, split), text:line.slice(split + 1) });
    }
  }
  if (episodes.length !== 100 || episodes.some((item, index) => item.number !== index + 1 || item.paragraphs.length < 5)) throw Error('The novel must have 100 ordered episodes, each with at least five paragraphs.');
  if (new Set(episodes.map(item => item.chapter)).size !== 10) throw Error('The novel must have 10 chapters.');
  return episodes;
}
const quote = value => JSON.stringify(value);
const episodeFile = number => `episodes/episode_${String(number).padStart(3, '0')}.tds`;
const chapterFile = number => `chapters/chapter_${String(number).padStart(2, '0')}.tds`;

function readingMarkdown(source, episodes) {
  const lines = [source.split('\n## ')[0].trim(), ''];
  let chapter = '';
  for (const item of episodes) {
    if (item.chapter !== chapter) { chapter = item.chapter; lines.push(`## ${chapter}`, ''); }
    lines.push(`### ${String(item.number).padStart(3,'0')} ${item.title}`, '');
    for (const paragraph of item.paragraphs) lines.push(paragraph.speaker === '地の文' ? paragraph.text : `${paragraph.speaker}「${paragraph.text}」`, '');
  }
  return lines.join('\n');
}

async function generate() {
  const sourcePath = path.resolve(__dirname, '../stories/hoshi-post/novel.md');
  const source = fs.readFileSync(sourcePath, 'utf8');
  const episodes = readNovel(source);
  const now = new Date();
  const stamp = [now.getFullYear(), ...[now.getMonth()+1,now.getDate(),now.getHours(),now.getMinutes(),now.getSeconds()].map(value => String(value).padStart(2,'0'))].join('');
  const out = path.resolve(__dirname, '../release');
  fs.mkdirSync(out, {recursive:true});
  const root = path.join(out, `ReadingNovel-100-${stamp}`);
  fs.mkdirSync(root);
  const layout = seedEmptyProject(root);
  fs.mkdirSync(path.join(layout.scenesRoot, 'episodes'));
  fs.mkdirSync(path.join(layout.scenesRoot, 'chapters'));
  const chapters = [...new Set(episodes.map(item => item.chapter))];
  const speakers = [...new Set(episodes.flatMap(item => item.paragraphs.map(p => p.speaker)))].filter(name => name !== '地の文');
  const names = new Map(speakers.map((name, index) => [name, `speaker_${String(index+1).padStart(2,'0')}`]));
  let main = '# 返事のない星へ\n# 全100話・10章。物語本文は各話のファイルにあります。\n';
  for (const [name, id] of names) main += `character ${id} {\n  name = ${quote(name)}\n}\n`;
  main += 'scene main {\n  screen title\n  goto menu\n}\n\nscene menu {\n  choice "読む場所を選んでください。" {\n';
  main += `    "はじめから読む" {\n      goto ${quote(episodeFile(1))}\n    }\n`;
  for (let number = 1; number <= 10; number++) main += `    ${quote(chapters[number-1])} {\n      goto ${quote(chapterFile(number))}\n    }\n`;
  main += '  }\n}\n';
  fs.writeFileSync(path.join(layout.scenesRoot,'main.tds'),main);
  for (const item of episodes) {
    const lines = [`# ${item.chapter} / 第${item.number}話 ${item.title}`, 'scene story {', `  say narrator ${quote(`第${item.number}話　${item.title}`)}`];
    for (const paragraph of item.paragraphs) lines.push(`  say ${paragraph.speaker === '地の文' ? 'narrator' : names.get(paragraph.speaker)} ${quote(paragraph.text)}`);
    if (item.number < 100) lines.push(`  goto ${quote(episodeFile(item.number+1))}`);
    else lines.push('  choice "完結 ― 返事のない星へ" {', '    "タイトルへ戻る" {', '      goto "main.tds"', '    }', '    "はじめから読み直す" {', `      goto ${quote(episodeFile(1))}`, '    }', '  }');
    lines.push('}', '');
    fs.writeFileSync(path.join(layout.scenesRoot,episodeFile(item.number)),lines.join('\n'),{flag:'wx'});
  }
  for (let number = 1; number <= 10; number++) {
    const selected = episodes.slice((number-1)*10,number*10);
    const lines = [`# ${chapters[number-1]}`, 'scene chapter {', `  choice ${quote(chapters[number-1])} {`];
    for (const item of selected) lines.push(`    ${quote(`${item.number}. ${item.title}`)} {`, `      goto ${quote(episodeFile(item.number))}`, '    }');
    lines.push('    "タイトルへ" {','      goto "main.tds"','    }','  }','}','');
    fs.writeFileSync(path.join(layout.scenesRoot,chapterFile(number)),lines.join('\n'),{flag:'wx'});
  }
  fs.writeFileSync(layout.settingFile,'scenario_dir = senario\nasset_dir = asset\nstart_file = main.tds\ntitle = 返事のない星へ\n');
  const screenPath = path.join(layout.settingsRoot,'game-screens.json');
  const screens = JSON.parse(fs.readFileSync(screenPath,'utf8'));
  screens.screens.title.title = '返事のない星へ';
  screens.screens.title.description = '七年ぶりの手紙。その消印は、まだ来ていない明日だった。';
  screens.screens.title.items[0].label = '物語を読む';
  screens.screens.title.items[0].y = 230;
  fs.writeFileSync(screenPath,JSON.stringify(screens,null,2)+'\n');
  fs.writeFileSync(path.join(root,'物語.md'),readingMarkdown(source,episodes));
  const manifest = {title:'返事のない星へ',chapters:chapters.length,episodes:episodes.length,characters:speakers,
    paragraphCount:episodes.reduce((sum,item)=>sum+item.paragraphs.length,0),
    storyCharacters:episodes.reduce((sum,item)=>sum+item.paragraphs.reduce((n,p)=>n+p.text.length,0),0),
    files:episodes.map(item=>({number:item.number,title:item.title,chapter:item.chapter,file:episodeFile(item.number)}))};
  fs.writeFileSync(path.join(root,'STORY.json'),JSON.stringify(manifest,null,2)+'\n');
  fs.writeFileSync(path.join(root,'目次.csv'),'\uFEFF話数,章,タイトル,ファイル\n'+manifest.files.map(item=>`${item.number},${item.chapter},${item.title},${item.file}`).join('\n')+'\n');
  fs.writeFileSync(path.join(root,'README.md'),`# 返事のない星へ\n\n全10章・100話の日本語連作ファンタジー。七年前に失踪した父から、明日の日付で手紙が届いた。印刷所を辞めた凪と、配達員の灯が十の町を旅します。各話は短く、次の話へつながる一つの完結した物語です。\n\n本文は約${manifest.storyCharacters.toLocaleString('ja-JP')}文字、${manifest.paragraphCount}段落。共通文へ名前だけを差し替えた量産用本文は使っていません。\n\n## 読む\n\n- 普通に読む: 物語.mdを開くと、100話を順に読めます。\n- エディタで読む: 「ファイル」→「フォルダーを開く…」でこのフォルダーを選び、main.tdsをBuildしてBrowser/Nativeで再生してください。\n- タイトルから「物語を読む」→「はじめから読む」、または章を選べます。各話の終わりから次話へ自動的に続き、100話で完結します。再生中のSave/Loadで途中を保存できます。\n- シナリオを編集: senario/episodes/内に各話があり、目次.csvとSTORY.jsonから対応するファイルを確認できます。\n\n作品は独立したフォルダーです。Windows/Macで同じ作品を開けます。外部の画像・音声素材は不要です。エディタやプレイヤー本体はこのフォルダーに含みません。\n`);
  await pack(entryFile(layout),path.join(layout.buildRoot,'main.nsp.json'),{projectRoot:root,requireStartScreenFlow:true});
  console.log(JSON.stringify({root,title:manifest.title,chapters:10,episodes:100,paragraphs:manifest.paragraphCount,storyCharacters:manifest.storyCharacters},null,2));
  return root;
}
if (require.main === module) generate().catch(error=>{console.error(error);process.exitCode=1;});
module.exports = {readNovel,readingMarkdown,generate};
