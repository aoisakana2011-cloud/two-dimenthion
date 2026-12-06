'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { seedEmptyProject } = require('./project-layout');

// These are template-based Japanese samples for editing and playback checks.
const places = [
  ['灯台町', '岬の郵便局', '潮風が窓を鳴らし、港の灯りが一つずつ消えていく。', '港の時計塔', '灯台守'],
  ['雨音町', '傘屋の隣の郵便局', '雨粒が軒を渡り、石畳に薄い輪を描いている。', '屋根のある市場', '傘の修理職人'],
  ['花窓町', '温室前の郵便局', '曇ったガラス越しに、季節外れの花が開いていた。', '古い植物園', '庭師'],
  ['雪待町', '坂の上の郵便局', 'まだ雪は降らない。遠くの山だけが白かった。', '山の待合所', '除雪車の運転手'],
  ['風車町', '麦畑の郵便局', '風車の影が畑を横切り、穂先だけが遅れて揺れた。', '風車の見える丘', '製粉所の番人'],
  ['星見町', '天文台通りの郵便局', '夕暮れの空には、名前を知らない星が先に現れた。', '閉鎖された天文台', '星図の管理人'],
  ['水鏡町', '運河沿いの郵便局', '運河は建物の影を映し、船の跡だけをゆっくり消す。', '水門のそばの橋', '渡し舟の船頭'],
  ['古本町', '書店街の郵便局', '本屋の看板の下で、紙のにおいが夕風に混じった。', '時計の止まった図書館', '製本師'],
  ['木琴町', '劇場裏の郵便局', '閉じた劇場から、調律中の一音が聞こえてきた。', '小さな野外劇場', '楽器の修理人'],
  ['朝凪町', '終点駅の郵便局', '最終便を待つ駅には、まだ朝の光が残っていた。', '線路の終わる駅', '駅の案内係'],
];
const cases = [
  { title:'名前のない手紙', item:'宛名のない手紙', person:'結衣', need:'祖母に伝えそびれたお礼',
    incident:'差出人の欄には、小さな丸が一つだけ描かれていた。', clue:'便箋の端には、二人分のお茶の染みがあった。',
    truth:'結衣は住所を忘れたのではない。返事をもらえないことが怖くて、宛名を書けずにいた。',
    solution:'住所を教える代わりに、まず結衣自身の名前を一緒に書いた。', ending:'封筒に名前が入ると、手紙はようやく出発できた。' },
  { title:'止まった懐中時計', item:'針の止まった懐中時計', person:'拓人', need:'父と交わした待ち合わせ',
    incident:'時計は六時十二分を指したまま、かすかな音だけを立てていた。', clue:'裏蓋には時刻ではなく、待ち合わせた日の天気が刻まれていた。',
    truth:'拓人が取り戻したかったのは正確な時刻ではなく、待っていてくれた父の気持ちだった。',
    solution:'修理する前に、約束の場所へ時計を持っていくことにした。', ending:'時計はまだ止まっている。それでも拓人は、自分の時間を歩き始めた。' },
  { title:'青い傘の忘れ物', item:'青い傘', person:'澪', need:'雨の日に借りた親切',
    incident:'骨の一本だけが新しく、持ち手には古い傷が残っていた。', clue:'傘の内側に、持ち主ではない三つの名前が書かれていた。',
    truth:'傘は何度も貸し借りされてきた。澪が探していたのは所有者ではなく、親切の始まりだった。',
    solution:'返却を急がず、必要な人に貸すための小さな札を傘へ結んだ。', ending:'青い傘は、返される場所よりも、次に開かれる場所を手に入れた。' },
  { title:'白紙の星図', item:'白紙の星図', person:'千夏', need:'弟と見つけた星の名前',
    incident:'紙を光にかざしても、星は一つも見えなかった。', clue:'角度を変えると、鉛筆でなぞった小さなへこみが現れた。',
    truth:'千夏は星を消したのではない。弟が自由に続きを描けるよう、印を薄くしていた。',
    solution:'星の名前を答える代わりに、二人が見た方角を書き残した。', ending:'白紙だった星図には、星より先に、二人の立つ場所が描かれた。' },
  { title:'片方だけの手袋', item:'片方だけの手袋', person:'悠真', need:'遠くへ引っ越した友人との握手',
    incident:'右手の手袋には、左手の形に似た縫い直しがあった。', clue:'内側の布には、練習を重ねた握手の図が隠されていた。',
    truth:'悠真は別れの場で言葉が出なかった。友人は手袋を置くことで、次の握手を約束した。',
    solution:'もう片方を探す代わりに、再会の日まで大切に保管する箱を作った。', ending:'一つしかない手袋は、足りないものではなく、続きのある約束になった。' },
  { title:'音のないオルゴール', item:'音の出ないオルゴール', person:'奏', need:'母と歌った短い旋律',
    incident:'ぜんまいは回るのに、箱の中から旋律が聞こえてこなかった。', clue:'底板には、音符ではなく歌の最初の言葉が書かれていた。',
    truth:'奏は正しい音を探すうちに、自分の声で歌うことをやめていた。',
    solution:'修理人の前で、覚えている一小節だけを声に出してもらった。', ending:'箱はまだ静かだった。けれど部屋には、失われていなかった歌が戻った。' },
  { title:'一枚余った切符', item:'使われなかった切符', person:'陽菜', need:'約束した小さな旅',
    incident:'切符の行き先は、地図から消えた駅の名前だった。', clue:'日付の上から、小さな字で「いつか」と書き足されていた。',
    truth:'陽菜は旅の失敗を隠していたのではない。相手と新しい行き先を選び直すのが怖かった。',
    solution:'古い切符を捨てず、その隣に今の路線図を広げた。', ending:'行けなくなった場所の話から、二人は行ける場所の話へ進んだ。' },
  { title:'香りを忘れた種', item:'名前の消えた種袋', person:'朔', need:'家族で育てた庭の記憶',
    incident:'袋の印刷は薄れていたが、土の付いた指の跡が残っていた。', clue:'育て方の欄に、水やりではなく「朝、一緒に見る」と書かれていた。',
    truth:'朔が思い出せなかったのは花の種類ではない。忙しくなって見失った、家族の朝だった。',
    solution:'名前の判定を後回しにし、小さな鉢を食卓の近くへ置いた。', ending:'芽が出る前から、食卓には庭のための時間が戻ってきた。' },
  { title:'未完成の絵葉書', item:'描きかけの絵葉書', person:'莉央', need:'先生へ見せたい今の景色',
    incident:'絵の空だけが白く、建物には何度も描き直した線があった。', clue:'下書きには、遠近法の練習よりも楽しそうな人の姿が多かった。',
    truth:'莉央は上手に描こうとして、先生に見せたかった人々の姿を消してしまった。',
    solution:'正しい空の色を選ぶ前に、下書きの人たちを絵へ戻した。', ending:'絵葉書は完璧にならなかった。その代わり、誰へ送る絵なのかがはっきりした。' },
  { title:'古い鍵の行き先', item:'小さな古い鍵', person:'律', need:'閉じたままの工房への挨拶',
    incident:'鍵の歯は滑らかで、長い間使われたことが分かった。', clue:'鍵札の裏には、扉の番号ではなく持ち主の好きな言葉があった。',
    truth:'律は工房を開ける許可ではなく、そこで働いた人に別れを告げる勇気を探していた。',
    solution:'扉を無理に開けず、鍵札の言葉を写した手紙を郵便受けへ入れた。', ending:'鍵は扉を開けなかった。しかし律の中にあった、閉じた挨拶を開いた。' },
];

function quote(value) { return JSON.stringify(value); }
function say(speaker, text) { return `  say ${speaker} ${quote(text)}`; }
function block(name, lines, next) { return [`scene ${name} {`, ...lines, ...(next ? [`  goto ${next}`] : []), '}', ''].join('\n'); }
function episode(number) {
  const place = places[Math.floor((number - 1) / 10) % places.length];
  const plot = cases[(number - 1) % cases.length];
  const [town, office, weather, landmark, witness] = place;
  const title = `${town}・${plot.title}`;
  const text = (...pairs) => pairs.map(([speaker, line]) => say(speaker, line));
  let source = `# 第${number}話 ${title}\n# 日本語の量産サンプル。画像・音声アセットは不要です。\n\n`;
  source += block('arrival', [
    '  set route = 0',
    ...text(['narrator', `第${number}話「${title}」`], ['narrator', weather],
      ['narrator', `${office}の閉店間際、配達鞄をしまおうとしていた。`],
      ['postmaster', 'もう一件だけ、相談を聞いてもらえるかな。'],
      ['courier', '届け先が分かれば、明日の便に間に合わせます。'],
      ['postmaster', '住所だけでは届かないものもある。まず話を聞いておいで。'],
      ['narrator', `受付の机には、${plot.item}が置かれていた。`],
      ['visitor', `${plot.person}といいます。これを、どうすればいいのか分からなくて。`],
      ['courier', 'なくしたものを探したい、という相談でしょうか。'],
      ['visitor', `${plot.need}を、もう一度ちゃんと考えたいんです。`],
      ['narrator', plot.incident], ['courier', '急いで答えを決めず、一緒に確かめてみましょう。']),
  ], 'observe');
  source += block('observe', [
    ...text(['narrator', `${landmark}へ向かう途中、相談の品をもう一度見せてもらった。`],
      ['courier', 'どこで手に入れたのか、覚えていますか。'],
      ['visitor', '覚えています。でも、そこから話すと長くなりそうで。'],
      ['courier', '長い話に、短い答えを急いで付けなくても大丈夫です。'],
      ['narrator', plot.clue], ['postmaster', '小さな跡にも、それが残った理由がある。'],
      ['visitor', 'この跡は気付いていました。見るたび、別の意味に思えて。'],
      ['courier', '持ち主に聞く前に、自分で決め付けてしまったのかもしれません。'],
      ['narrator', `${town}の通りは、昼間よりもゆっくり歩く人が多かった。`],
      ['narrator', '私は鞄の口を閉じ、相談の品が揺れないよう両手で支えた。']),
    `  choice ${quote('最初に何を確かめますか？')} {`,
    `    ${quote('品物に残った手掛かりを調べる')} {`,
    '      set route = 1', '      say courier "残っている跡から、順番にたどってみましょう。"', '      goto investigate', '    }',
    `    ${quote('依頼人の気持ちを先に聞く')} {`,
    '      set route = 2', '      say courier "今、いちばん伝えたいことを聞かせてください。"', '      goto investigate', '    }', '  }',
  ]);
  source += block('investigate', [
    '  if route == 1 {', '    say narrator "残された跡を、紙に写しながら整理した。"',
    '    say visitor "こんなふうに見直すのは、初めてです。"', '  } else {',
    '    say narrator "品物をしまい、しばらく相手の言葉を待った。"',
    '    say visitor "答えを求められないと、少し話しやすいですね。"', '  }',
    ...text(['narrator', `${landmark}では、${witness}が片付けをしていた。`],
      ['witness', 'その品なら、見覚えがあるよ。ただ、持ち主の話は本人から聞くといい。'],
      ['courier', '私たちは、渡す方法を探しているところです。'],
      ['witness', '相手のことを考えるのと、相手の答えを決めるのは違うからね。'],
      ['visitor', '断られる場面ばかり、先に想像していました。'],
      ['courier', '想像した返事は、まだ届いていない返事です。'],
      ['narrator', '依頼人はうなずいた。言い直したい言葉があるようだった。'],
      ['visitor', '本当は、なくしたものを取り戻したいだけではないんです。'],
      ['narrator', plot.truth], ['courier', 'それなら、この相談の届け先はまだ選べます。'],
      ['narrator', '夕方の鐘が鳴った。誰も、話を打ち切ろうとはしなかった。']),
  ], 'resolve');
  source += block('resolve', [
    ...text(['postmaster', '届けられるのは品物だけじゃない。言葉や、待つ時間もそうだよ。'],
      ['courier', '大きなことを一度に変える必要はありません。'],
      ['visitor', '今できることを、一つだけ選んでもいいですか。'],
      ['courier', 'その一つを、明日の自分が続けられる形にしましょう。']),
    `  choice ${quote('最後の一歩をどう支えますか？')} {`,
    `    ${quote('伝える言葉を一緒に整える')} {`,
    '      set route = route + 10', '      say courier "うまい言葉より、あなたの言葉を書きましょう。"',
    '      say visitor "消してしまった一文を、もう一度書いてみます。"', '    }',
    `    ${quote('相手が動き出すまでそばにいる')} {`,
    '      set route = route + 20', '      say courier "準備ができるまで、ここで待っています。"',
    '      say visitor "待ってもらえるなら、自分で選んでみたいです。"', '    }', '  }',
    ...text(['narrator', plot.solution], ['visitor', '思っていたより、小さな一歩ですね。'],
      ['courier', '小さければ、今日のうちに始められます。'],
      ['witness', '続きができたら、また知らせておくれ。'],
      ['narrator', '相談の品をしまう手は、来たときより少し落ち着いていた。'],
      ['visitor', '明日まで待つ理由が、怖さだけではなくなりました。']),
  ], 'ending');
  source += block('ending', [
    '  set delivered = delivered + 1',
    ...text(['narrator', `${office}へ戻ると、受付の灯りだけが残っていた。`],
      ['postmaster', '届けられそうかな。'], ['courier', '届くかどうかは相手次第です。でも、送り出す準備はできました。'],
      ['postmaster', 'それなら今日は、そこまでで十分だ。'], ['narrator', plot.ending]),
    '  if route < 20 {', '    say narrator "依頼人は、書き終えた言葉を大切に持ち帰った。"',
    '  } else {', '    say narrator "依頼人は、自分で決めた出発の時間を教えてくれた。"', '  }',
    ...text(['courier', '同じ相談でも、届け方は一つではないんですね。'],
      ['postmaster', 'だから、一通ずつ名前を確かめるんだ。'],
      ['narrator', `${town}の夜道に、さっきまで知らなかった足音が増えていた。`],
      ['narrator', '今日届けたものを記録し、私は明日のために鞄を整えた。']),
    `  choice ${quote('この短編を読み終えました。')} {`,
    `    ${quote('次の短編へ')} {`, `      goto ${quote(number < 100 ? `episodes/episode_${String(number + 1).padStart(3, '0')}.tds` : 'main.tds')}`, '    }',
    `    ${quote('章の一覧へ')} {`, `      goto ${quote(`chapters/chapter_${String(Math.ceil(number / 10)).padStart(2, '0')}.tds`)}`, '    }',
    `    ${quote('タイトルへ')} {`, '      goto "main.tds"', '    }', '  }',
  ]);
  return { title, source, town, person: plot.person };
}

function generate() {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const outputDirectory = path.resolve(__dirname, '../release');
  fs.mkdirSync(outputDirectory, { recursive:true });
  const root = path.join(outputDirectory, `ScenarioSamples-100-${stamp}`);
  fs.mkdirSync(root, { recursive: false });
  const layout = seedEmptyProject(root);
  fs.mkdirSync(path.join(layout.scenesRoot, 'episodes'));
  fs.mkdirSync(path.join(layout.scenesRoot, 'chapters'));
  fs.writeFileSync(layout.settingFile, 'scenario_dir = senario\nasset_dir = asset\nstart_file = main.tds\ntitle = 星灯りの郵便局・短編100本\n');
  const entries = [];
  let scenarioLines = 0, dialogueLines = 0;
  for (let number = 1; number <= 100; number++) {
    const item = episode(number);
    const file = `episodes/episode_${String(number).padStart(3, '0')}.tds`;
    fs.writeFileSync(path.join(layout.scenesRoot, file), item.source, { flag:'wx' });
    scenarioLines += item.source.split('\n').length - 1;
    dialogueLines += (item.source.match(/^\s*say /gm) || []).length;
    entries.push({ number, title: item.title, file, chapter: Math.ceil(number / 10) });
  }
  let main = '# 星灯りの郵便局・短編100本\n# delivered は再読も含めた読了回数、route は現在の短編の選択結果です。\nint delivered = 0\nint route = 0\n';
  for (const [id, name] of [['courier','配達員'],['postmaster','局長'],['visitor','依頼人'],['witness','町の人']]) main += `character ${id} {\n  name = ${quote(name)}\n}\n`;
  main += block('main', ['  screen title', '  goto menu']);
  const menu = [say('narrator', '星灯りの郵便局。100本の独立した短編を、どこからでも読むことができます。'),
    '  say narrator "これまでの読了回数: {delivered}"', '  choice "読む章を選んでください。" {'];
  for (let chapter = 1; chapter <= 10; chapter++) {
    const file = `chapters/chapter_${String(chapter).padStart(2, '0')}.tds`;
    const [town] = places[chapter - 1];
    menu.push(`    ${quote(`第${chapter}章 ${town}（${(chapter - 1) * 10 + 1}〜${chapter * 10}話）`)} {`, `      goto ${quote(file)}`, '    }');
    const items = [say('narrator', `${town}の郵便局には、十の相談が届いています。`), '  choice "短編を選んでください。" {'];
    for (const entry of entries.filter(item => item.chapter === chapter)) items.push(`    ${quote(`${entry.number}. ${entry.title}`)} {`, `      goto ${quote(entry.file)}`, '    }');
    items.push('    "タイトルへ" {', '      goto "main.tds"', '    }', '  }');
    fs.writeFileSync(path.join(layout.scenesRoot, file), block('chapter', items), { flag:'wx' });
  }
  menu.push('  }');
  main += block('menu', menu);
  fs.writeFileSync(path.join(layout.scenesRoot, 'main.tds'), main);
  const screensFile = path.join(layout.settingsRoot, 'game-screens.json');
  const screens = JSON.parse(fs.readFileSync(screensFile, 'utf8'));
  screens.screens.title.title = '星灯りの郵便局';
  screens.screens.title.items[0].label = '短編を読む';
  fs.writeFileSync(screensFile, JSON.stringify(screens, null, 2) + '\n');
  const metadata = { title:'星灯りの郵便局', purpose:'template-based editor/playback samples', episodeCount:100, sceneCount:512, fileCount:111, episodeSourceLines:scenarioLines, episodeDialogueLines:dialogueLines, entries };
  fs.writeFileSync(path.join(root, 'SCENARIOS.json'), JSON.stringify(metadata, null, 2) + '\n');
  fs.writeFileSync(path.join(root, 'シナリオ一覧.csv'), '\uFEFF話数,章,タイトル,ファイル\n' + entries.map(item => `${item.number},${item.chapter},${item.title},${item.file}`).join('\n') + '\n');
  fs.writeFileSync(path.join(root, 'README.md'), `# 星灯りの郵便局・短編100本\n\n日本語のテンプレート量産サンプルです。10の町×10の相談で100本。外部の画像・音声は使いません。\n\nエディタの「ファイル」→「フォルダーを開く…」から、このフォルダーを選んでください。main.tdsをBuildしてBrowser/Nativeで再生すると、タイトル→章→短編と進みます。各短編には5シーン、2つの二択、条件分岐、次の短編／章一覧／タイトルへの移動があります。最後まで読むとタイトルへ戻れます。\n\n- 短編100本、章メニュー10本、main.tdsの合計111ファイル\n- 短編のソース${scenarioLines.toLocaleString('ja-JP')}行、セリフ${dialogueLines.toLocaleString('ja-JP')}行\n- 全512シーン\n- delivered: 読了回数（再読も加算）\n- route: 短編内の選択結果（短編に入るとリセット）\n- シナリオ一覧.csv／SCENARIOS.json: 全話のタイトルとパス\n\n既存のTitle作品とMacビルドキットは変更していません。Macでも同じ作品フォルダーを開けます。画面・音声の演出素材を網羅するサンプルではありません。\n`);
  console.log(JSON.stringify({ root, ...metadata, entries:undefined }, null, 2));
}

if (require.main === module) generate();
module.exports = { episode, generate };
