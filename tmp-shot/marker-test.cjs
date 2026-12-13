const re = /(^|[^A-Za-z0-9])(f{1,2})([^\s]*)$/;
for (const s of ['ff躊躇', 'f躊躇', 'あf行ってみる', 'stuff', 'ff', 'a ff word', 'ff ', 'えf', 'say "ffテスト"']) {
  const m = re.exec(s);
  console.log(JSON.stringify(s), '=>', m ? JSON.stringify([m.index, m[1], m[2], m[3]]) : 'NO');
}
