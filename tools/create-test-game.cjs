'use strict';
// Reproducible story/UI source. Image prompts and audio synthesis are kept with the project.
const fs = require('node:fs');
const path = require('node:path');
const { seedEmptyProject } = require('./project-layout');
const root = path.resolve(__dirname, '..', 'stories', 'test');
if (fs.existsSync(root)) throw Error('stories/test already exists; refusing to overwrite a project');
const layout = seedEmptyProject(root);
const write = (name, content) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive:true }); fs.writeFileSync(file, content, 'utf8'); };
write('setting/setting.txt', 'scenario_dir = senario\nasset_dir = asset\nstart_file = main.tds\ntitle = test\nnative_ui_theme = player-ui.json\n');
const theme = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../Title/setting/player-ui.json'), 'utf8'));
theme.dialog.opacity = .9;
theme.dialog.message.size = 25;
theme.dialog.message.color = [242,246,243,255];
theme.dialog.nameplate.text.color = [164,223,218,255];
theme.audio = { bgm:.38, se:.5, voice:1 };
write('setting/player-ui.json', JSON.stringify(theme, null, 2)+'\n');
write('setting/game-screens.json', JSON.stringify({ version:1, initial:'title', saveId:'test-coastal-bookshop-v1', stylesheet:'screens/shared.css', screens:{ title:{ background:'bg/sea.png', template:'screens/title.html' }, about:{background:'bg/bookshop.png',template:'screens/about.html'} } },null,2)+'\n');
write('setting/screens/title.html', `<main class="title-screen">
  <div class="shade"></div><div class="title-copy"><p class="overline">A SUMMER STORY</p><h1>test</h1><p class="subtitle">ヒロイン四原則と、夏のしおり</p><p class="tagline">探していた人は、条件の外にいた。</p></div>
  <nav class="title-menu" aria-label="タイトルメニュー"><button id="test-start" data-action="start">はじめから</button><button data-action="continue">つづきから</button><button data-action="load">ロード</button><button data-action="open-screen" data-target="about">作品について</button><button data-action="quit">終了</button></nav>
  <p class="title-footer">永井宗助の、ある夏の三日間。</p>
</main>`);
write('setting/screens/about.html', `<main class="about-screen"><div class="shade"></div><section class="about-copy"><h1>test</h1><p>ヒロイン四原則と、夏のしおり</p><p>あなたが探しているのは、理想のヒロインですか。</p><p>それとも、目の前にいるひとりの人ですか。</p><p>短編恋愛ノベル ／ 選択肢3回＋寄り道 ／ 結末3種</p><p>原案・冒頭：ユーザー提供文<br>続編・構成・UI・音楽：本プロジェクト用に制作<br>背景・立ち絵：AI生成のオリジナル素材</p><p>クリック・Enter：読み進める<br>選択肢：クリック ／ Esc：メニュー<br>セーブ・ロード：メニューから</p><button data-action="back">タイトルへ戻る</button></section></main>`);
write('setting/screens/shared.css', `.title-screen,.about-screen{position:absolute;inset:0;color:#eff9f5;font-family:"Yu Mincho",serif}.shade{position:absolute;inset:0;background:linear-gradient(90deg,rgba(7,30,39,.88) 0%,rgba(7,30,39,.62) 42%,rgba(7,30,39,.08) 100%)}.title-copy{position:absolute;left:100px;top:85px;width:680px}.overline{font-size:14px;letter-spacing:5px;color:#aed9d6}h1{margin:12px 0 6px;font-family:Georgia,serif;font-size:142px;font-weight:400;letter-spacing:6px;line-height:1.15}.subtitle{font-size:25px;letter-spacing:3px}.tagline{margin-top:25px;font-size:17px;color:#c5dfda}.title-menu{position:absolute;left:108px;top:410px;width:320px;display:flex;flex-direction:column;gap:8px}.title-menu button,.about-copy button{height:42px;padding:7px 14px;border:0;border-left:2px solid #86c6c4;background:rgba(8,37,46,.72);color:#f1fbf7;font-size:18px;text-align:left}.title-menu button:hover,.title-menu button:focus,.about-copy button:hover{background:rgba(58,110,116,.9);color:#fff}.title-menu button:disabled{opacity:.35}.title-footer{position:absolute;left:106px;bottom:30px;color:#b8d7d1;font-size:12px;letter-spacing:2px}.about-copy{position:absolute;left:95px;top:45px;width:950px}.about-copy h1{font-size:70px}.about-copy p{font-size:19px;line-height:1.7;margin:14px 0}.about-copy button{width:260px;margin-top:14px}`);

const scenes = [];
const scene = (name, content) => scenes.push(`scene ${name} {\n${content.trim().split('\n').map(line=>'  '+line).join('\n')}\n}`);
const lines = text => text.trim().split('\n').filter(Boolean).map(line => {
  const match = line.match(/^【([^】]+)】(.*)$/);
  return `say ${match ? JSON.stringify(match[1])+' '+JSON.stringify(match[2]) : 'narrator '+JSON.stringify(line)}`;
}).join('\n');
scene('main', `hide shiori\nbg sea\nplay bgm summer\nscreen title\nset trust = 0\ngoto intro`);
scene('intro', `bg street fade 650\n${lines(`
永井宗助が３０分くらい前に家を出た理由は、｜嫁《ヒロイン》を探すためだった。見つからない理由はわからなくもない。小笠原気団が、来日してから東の祖国に帰ろうとしないのだ。
たぶん、東の海まで歩き続けてもみつからないだろう。ただ、なんとなく行ってみることにした。後付けの理由をつけるなら、その進行方向には本屋がある。猛暑の中のオアシスだった。
ここで少し、嫁《ヒロイン》の条件をおさらいしよう。以下の内容は『ヒロイン四原則』というあるギャルゲーマー《永井宗助》の言葉である。
Ⅰヒロインはやさしい人を好きになってしまう特殊体質であること。
Ⅱ道行く人が目にとめるくらいの美貌をもっていること。
Ⅲあたりまえの常識を持つこと。
Ⅳ色物ではないこと。
残念ながら僕、永井宗助は、常識が通じない、又は色物のヒロインは好まない体質である。とても難しいことを求めてはいない、ⅠとⅡを除けば、ほとんどの人が当てはまるのであるから。
道中は同じような家が並んだ。集合住宅ではないから、似ていない気もしてきた。曲がり角を右に曲がった。潮の香がする方が目的地だった。
そういえば頭の中の言葉数が少なくなっているような気がした。無心というより呆けている感じだった。海に行くのだから呆けていてはいけない。
僕の意識は、飲み物を探そうとバッグを地面において自分も腰を下ろしたところまでだった。
【？？？】これ飲んで。
意識が戻った。目は空けていない。状況によると僕は熱中症で倒れたらしい。僕の当初の目的は不本意ながらも遂行されたようだった。
普通こういう時は敬語なのではなかろうか。その声は聞いたことのない｜嫁《ヒロイン》の声だった。女子大生くらいの落ち着いた声だった。
なぜか、今朝のスマホゲームのガチャを引くような、ババ抜きのような、緊迫した空気がした。声が聞こえなくなったタイミングで、僕はそのガチャを引くことにした。
`)}\nshow shiori.normal center fade 500\n${lines(`
結果は強いて言うなら、あたりといった感じだった。それこそ、先ほどの『ヒロイン四原則』を参照すると、Ⅱには文句の付け所がなかった。
Ⅰは付属品みたいなものだろう。ⅢとⅣについては、人助けをする女神のような彼女にとって、心配するまでもない。はずだった……。
【？？？】飲めそう？　無理しないで。人を呼んだから、まだ立たないでね。
女神は、僕の恋愛フラグよりずっと現実的なものを心配していた。
【宗助】あの、あなたは……。
【？？？】名前より先に、自分の具合を教えて。
彼女は僕の顔をのぞき込んだ。僕が想像していた出会いの台詞は、どれもこの場には役に立たなかった。
その日は人の手を借りて診療所へ行き、家族に迎えに来てもらった。僕が覚えていたのは、彼女の手にあった紺色の文庫本と、肩越しの『汀書房』という看板だった。
ヒロイン捜索の初日は、母に叱られて終わった。反論できる材料は、一つもなかった。
`)}\nhide shiori fade 350\ngoto next_day`);
scene('next_day', `bg street crossfade 700\n${lines(`
翌日の夕方。僕は帽子をかぶり、水筒を持ち、昨日よりずっと短い距離を歩いた。
目的は嫁探し、ではない。助けてもらった礼を言うためだ。少なくとも、家を出るときにはそう説明した。
汀書房は、潮風に押されて少し斜めになったような、小さな本屋だった。入口のガラスに『涼んでいってください。本は買っても買わなくても』と貼ってある。
その二行目だけが、手書きだった。
`)}\nplay se bell\nbg bookstore crossfade 700\nplay bgm pages\nshow shiori.normal right fade 500\n${lines(`
【？？？】あ。今日はちゃんと帽子をかぶってる。
彼女はレジの向こうで、紺色の文庫本から顔を上げた。白いブラウス、深い青緑のスカート。昨日と同じ落ち着いた声。
『運命の再会』と呼ぶには、僕が看板を覚えてここへ来たという事実が邪魔だった。
【宗助】昨日は、その……。
`)}\nchoice "最初に何を伝える？" {\n  "助けてくれたお礼を言う" {\n    set trust = trust + 1\n    goto thanks\n  }\n  "運命の出会いだった、と言ってみる" {\n    goto destiny\n  }\n}`);
scene('thanks', `${lines(`
【宗助】助けてくれて、ありがとうございました。ちゃんとお礼を言えていなかったので。
【？？？】うん。元気になったならよかった。
彼女はそこで、初めて安心したように笑った。僕の見込みより、ずっと小さくて静かなイベントだった。でも、なぜか昨日より嬉しかった。
【？？？】水瀬栞。ここの店番をしています。
【宗助】永井宗助です。
【栞】じゃあ、永井さん。今日は倒れる前に椅子に座ってね。
`)}\ngoto introduction`);
scene('destiny', `${lines(`
【宗助】こういう再会って、運命というやつでは。
【？？？】昨日、看板を見てたよね。
【宗助】……見ました。
【？？？】なら、道を覚えていたんだと思う。
正論は、イベントCGより解像度が高かった。
【？？？】水瀬栞。ここの店番。名前を知らないまま運命にされると、ちょっと困るから。
【宗助】永井宗助です。いまの台詞は、なかったことに。
【栞】記憶力はいいほうなの。
`)}\ngoto introduction`);
scene('introduction', `${lines(`
店内は、紙と木と、少しだけ潮のにおいがした。冷房の風は弱いのに、外よりずっと呼吸が楽だった。
【栞】今日はお客さん？　それとも、お礼だけ？
【宗助】お客さん、の予定です。おすすめはありますか。
彼女は僕の背後の棚を見て、それから僕を見た。
【栞】どんな話が読みたい？
美人の店員に『どんな話が読みたい？』と聞かれて、僕の脳内には膨大な候補が並んだ。どれも、口にするとまずい気がした。
【宗助】こう、まともなヒロインが出てくる話を。
【栞】まとも。
彼女は文庫本を閉じた。いまの反復には、疑問符が三つくらい含まれていた。
ここで四原則を説明しなければ、伝わらない。僕はそう判断した。判断に必要だった知性は、冷房の風で流されていたらしい。
やさしい人を好きになること。美人であること。常識があること。色物ではないこと。
彼女は途中で遮らず、最後まで聞いた。それだけで僕は少し自信を持った。持つべきではなかった。
【栞】なるほど。最初の条件だと、私の祖母は、あなたのヒロインになれないね。
【宗助】お祖母さん？
【栞】やさしい人が好きだけど、やさしいだけで誰かを好きになるわけじゃないから。
僕はレジの脇の写真を見た。日焼けした年配の女性が、この店の前で笑っている。
【栞】二つ目は、見る人が違うと変わりそう。三つ目と四つ目は……永井さんの常識が、私と同じか、まだ知らないし。
【宗助】そんなに厳しく検討される予定では。
【栞】本の相談だと思ったので。
四原則は、書店員による校閲を受けていた。
`)}\nchoice "栞に、どんな本を頼む？" {\n  "栞さん自身が好きな本を教えてほしい" {\n    set trust = trust + 1\n    goto favorite_book\n  }\n  "理想のヒロインが出る恋愛小説を探したい" {\n    goto ideal_book\n  }\n  "今日は帰って、また落ち着いて来る" {\n    goto ending_detour\n  }\n}`);
scene('favorite_book', `${lines(`
【宗助】条件は、いったん置いておきます。栞さん自身が好きな本なら、どれですか。
【栞】私が？
初めて、彼女が返事をするまでに間があった。棚の位置を全部覚えていそうなのに、その質問の答えは棚になかったらしい。
【栞】これ。恋愛ものではないけれど。
差し出されたのは、表紙に小さな灯台がある文庫本だった。題名は『岬の手紙』。背表紙には、紙が柔らかくなるまで読まれた跡がある。
【栞】亡くなったお母さんに手紙を書き続ける子の話。返事は来ないけど、最後に、宛先だけが変わるの。
【宗助】それ、最後まで言ってしまっていません？
【栞】あ。
彼女は口元を押さえた。女神にも、ネタバレに対する防御力はなかった。
【栞】……なぜ変わるのかは言ってないから。
【宗助】いま、かなり興味が湧きました。
【栞】慰めで買わなくていいよ。
【宗助】本当です。宛先が変わる理由を、読んで確かめたくなったので。
栞は、手の中の本をもう一度見た。それから、確かに少し嬉しそうにした。
`)}\ngoto bookmark`);
scene('ideal_book', `${lines(`
【宗助】やっぱり、理想のヒロインが出てくる恋愛小説で。
【栞】承知しました。主人公に、よくないところがあってもいい？
【宗助】更生しますか。
【栞】最後まで読んで決めて。
彼女が選んだのは『岬の手紙』という文庫本だった。裏表紙には、恋愛の文字が見当たらない。
【宗助】これは、恋愛小説なんですか。
【栞】誰かを好きになる話ではあるよ。誰を、どういうふうに、かは伏せておくけど。
【宗助】条件検索とは違う感じがします。
【栞】本屋だから。検索にないものを、少し混ぜられる。
言い負かされた気がした。それでも、本を棚へ戻したいとは思わなかった。
`)}\ngoto bookmark`);
scene('bookmark', `play se paper\n${lines(`
栞は会計をして、本に白いしおりを挟んだ。端に『汀書房』と小さく印刷されている。
その裏には、青いインクで一行だけ書いてあった。『最後の一行を、急がないこと。』
【宗助】これ、全部の本につけるんですか。
【栞】ううん。たまに。読みながら思いついたことを。
【宗助】注意書きみたいですね。
【栞】注意書きだよ。帯の煽り文句は、だいたい急かすから。
店の外を、夕方のバスが通った。ガラス越しの光が本棚を斜めに切った。
【栞】祖母が入院していて。この夏だけ、私が代わりに店を見てるの。
【宗助】それで、店番を。
【栞】大学の課題よりは楽だろう、と思って引き受けたんだけど。全然そんなことなかった。
彼女は、レジの下に積まれた伝票を見た。そんな場所にまで物語の続きがあるとは、僕は考えていなかった。
【栞】おすすめを聞かれると、正解を渡さなきゃいけない気がする。読んでもらえなかったら、祖母のお店まで嫌われるような気がして。
【宗助】さっき、かなり自信満々に見えました。
【栞】本棚に隠れて練習したから。
その告白は、僕のヒロイン像から少しはみ出していた。落ち着いて見える人は、最初から落ち着いているのだと思っていた。
【栞】明日、閉店前に祖母へ持っていく本を選ぶんだけど。もし読み終わっていたら、感想を聞かせて。
【宗助】一冊を、一晩で？
【栞】無理なら途中でいい。最後の一行を急がないこと、だから。
外へ出ると、熱はまだ残っていた。昨日と同じ道を、今日は家に向かって歩いた。
ヒロインを探しに来たはずなのに、鞄の中には一冊の本しか増えていない。損をした気は、しなかった。
`)}\nhide shiori fade 400\ngoto third_day`);
scene('third_day', `bg street crossfade 650\nplay bgm summer\n${lines(`
三日目の夕方。僕は同じ道を歩いていた。今度は、鞄の中に読んだ本を入れて。
『岬の手紙』は、僕が期待した話とは違った。誰かが現れて、全部を解決してはくれなかった。
主人公は、自分で書いた手紙を読み返して、相手の話を一度も聞いていなかったことに気づく。宛先が変わるのは、そのあとだった。
最後の一行まで読んでから、しおりを戻した。その短い動作が、昨日より少し長く感じられた。
`)}\nplay se bell\nbg bookstore crossfade 500\nshow shiori.normal right fade 350\n${lines(`
【栞】早かったね。
【宗助】読みました。最後まで。
【栞】どうだった？
僕は面白かった、と言いかけた。便利な言葉だ。でも、それだけでは、しおりに書かれた一行に返事をしたことにならない。
【宗助】主人公は、返事をもらうために書いていたんですね。相手のためだと思いながら。
栞は黙った。僕は、間違った読書感想を提出した学生みたいな気持ちになった。
【栞】……私は、返事が欲しいこと自体は、悪くないと思った。
【宗助】でも、それで相手に何かを求めすぎると。
【栞】うん。それは、少し違う。
同じ本を読んだのに、同じ答えにはならなかった。不思議と、僕はその違いを嬉しいと思った。
栞は持っていく本を三冊、紙袋に入れた。祖母が好きな紀行文と、短編集と、猫の写真集だった。
【宗助】恋愛小説は？
【栞】祖母は猫に厳しいので、まず審査をお願いするの。
【宗助】僕の四原則より、難関そうです。
栞が笑った。初めて、返事を考えるより先に、僕も笑っていた。
`)}\nplay se paper\n${lines(`
閉店の札を裏返すと、彼女は海沿いの道を指した。バス停まで、少しだけ遠回りになる道だった。
【栞】日が落ちる前なら、今日は歩いても大丈夫そう。無理はしないで。
【宗助】今日はちゃんと、帰れる体力を残してあります。
【栞】昨日もそう言えていたら、よかったね。
`)}\nbg sea crossfade 800\nshow shiori.normal center\nplay bgm evening\n${lines(`
東の海は、二日前からずっとそこにあった。探していたときには辿り着かなかった場所へ、探すのをやめた日に来ていた。
夕日を背にした栞は、紙袋を両手で持ち直した。
【栞】四原則の話。まだ、有効？
僕は海を見た。返事を用意するには、水平線は少し長すぎた。
`)}\nchoice "彼女にどう答える？" {\n  "条件より、栞さんの話をもっと聞きたい" {\n    set trust = trust + 1\n    goto answer\n  }\n  "理想はあるけれど、まだよくわからない" {\n    goto answer\n  }\n}`);
scene('answer', `if trust >= 2 {\n  goto ending_name\n} else {\n  goto ending_bookmark\n}`);
scene('ending_name', `${lines(`
【宗助】条件に合うかどうかより、栞さんの話を、もっと聞きたいです。
口にしたら、驚くほど普通の言葉だった。これを言うために、四つもの原則が必要だったのだろうか。
【栞】じゃあ、聞いて。私は、やさしくしてもらっただけで誰かを好きになったりはしない。
【宗助】はい。
【栞】人に見られるのも、いつも平気なわけじゃない。常識も、たぶん違うところがある。好きな本を最後から読むこともある。
【宗助】最後の一行を急がない人が？
【栞】急がないことと、先に読むことは、別です。
彼女の反論には、昨日の僕みたいな、少し苦しい理屈があった。その苦しさまで含めて、僕は目の前の人を知りたいと思った。
【栞】それでも？
【宗助】それでも。……いや、それだから、かもしれません。
波が堤防の下で崩れた。彼女はすぐには返事をしなかった。僕も、次の台詞で埋めなかった。
【栞】じゃあ、明日。本の話の続きをしに来て。
【宗助】買わなくても、いいんですか。
【栞】入口に書いてあるでしょう。
僕は、店のガラスに貼られた二行を思い出した。涼んでいってください。本は買っても買わなくても。
【栞】ただし、来る前に連絡して。祖母のところへ行って、いない日もあるから。
彼女はスマートフォンを取り出した。僕は、人生で初めて連絡先の入力欄を前にして、ガチャという言葉を思い浮かべなかった。
名前の欄には、水瀬栞、と入れた。ヒロイン、ではなく。
【宗助】僕のほうは、永井宗助で。
【栞】知ってる。三日前から。
その三日間を、僕はもう一度、最初から読みたくなった。けれど今日の栞を、昨日の栞で上書きするのは惜しかった。
ヒロイン四原則は、その日の夜、ノートの余白へ追いやられた。かわりに書いた五つ目の条件は、条件の形をしていなかった。
『相手の続きを、勝手に決めないこと。』
翌日、僕は海ではなく、本屋へ向かった。探しに行くのではない。会いに行くためだった。
―― END 1 / ヒロインでない、あなた
`)}\nhide shiori fade 400\ngoto main`);
scene('ending_bookmark', `${lines(`
【宗助】まだ、よくわかりません。理想がなくなったわけでもなくて。
栞は頷いた。がっかりしたのか、安心したのか、僕には判別できなかった。
【栞】じゃあ、まだ読んでいる途中だね。
【宗助】採点を保留してもらえるんですか。
【栞】私は、採点してないよ。
それは、少しだけ痛い返事だった。点数をつけていたのは、いつも僕のほうだったのだから。
【栞】私も永井さんのこと、まだほとんど知らない。好きな本も、今日まで知らなかったし。
【宗助】好きなゲームなら、かなり話せます。
【栞】じゃあ今度、一つだけ教えて。どうして好きなのかも。
海沿いのバス停に、白いバスが近づいてきた。僕は彼女の紙袋を持とうとして、先に尋ねた。
【宗助】持ちましょうか。
【栞】ありがとう。でも、これは私が持っていく本だから。
彼女はそう言って、袋の持ち手を少しだけ上げた。その断り方を、僕は覚えておこうと思った。
帰り道、文庫本を開くと、白いしおりが落ちそうになった。『最後の一行を、急がないこと。』
この夏が恋になるかどうかは、まだわからない。そういう終わり方も、案外、悪くなかった。
明日、話すゲームを一つ選ぼう。できれば、ヒロイン以外の好きなところも説明できるものを。
―― END 2 / つづきのしおり
`)}\nhide shiori fade 400\ngoto main`);
scene('ending_detour', `${lines(`
【宗助】すみません。今日は、頭の整理をしてから出直します。
【栞】うん。気をつけて帰ってね。
彼女は僕に、水筒を持ってきたか確認した。僕は鞄を持ち上げて見せた。
【栞】それなら安心。
それだけだった。引き留める台詞も、次の約束もない。扉のベルが鳴って、僕は店の外に出た。
でも、いつでも帰れるということは、いつでも自分で入り直せるということでもある。
ヒロインの条件を考える前に、まず自分がどういう客だったかを考えたほうがいいのかもしれない。
家に帰ったら、昨日のお礼の続きから考えてみよう。少なくとも、倒れた僕を助けた彼女に、僕の原則へ従う義務はなかった。
僕は遠回りをせず家へ帰った。今日の物語は短い。それでも、読み飛ばした一日ではなかった。
―― END 3 / プロローグの外
`)}\nhide shiori fade 400\ngoto main`);
const declarations = `asset bg street = "asset/bg/street.png"
asset bg bookstore = "asset/bg/bookshop.png"
asset bg sea = "asset/bg/sea.png"
asset bgm summer = "asset/bgm/summer.wav"
asset bgm pages = "asset/bgm/pages.wav"
asset bgm evening = "asset/bgm/evening.wav"
asset se bell = "asset/se/bell.wav"
asset se paper = "asset/se/paper.wav"
character shiori {
  name = "水瀬栞"
  pose normal = "asset/char/shiori.png"
}
global int trust = 0
`;
write('senario/main.tds', declarations+'\n'+scenes.join('\n\n')+'\n');
write('setting/story-notes.md', '# test\n\n副題：ヒロイン四原則と、夏のしおり。\n\n提供された冒頭を導入に採用。読みやすさのため段落を会話単位へ分割し、句読点を一部調整。続編・人名「水瀬栞」・架空の書籍「岬の手紙」・店「汀書房」は本作品用の創作。熱中症の場面は人を呼び診療所で診てもらった後、翌日の再会へ移る。\n\nEND 1：信頼2以上。END 2：信頼1以下。END 3：本選びで帰る。全エンディングはタイトルへ戻る。\n\n声素材・動画は使用しない。必要な画像4点とBGM3点、SE2点を新規生成する。タイトルとメニューは編集可能なHTML/CSS。\n');
console.log(root);
