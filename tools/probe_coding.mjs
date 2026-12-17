// Probe battery for the Coding pack: the 25 first-look requests measured
// on 2026-12-17 (11 success / 3 partial / 11 fail before the v2.2.0 fix
// round) plus paraphrase variants, so fixes must generalize to a class of
// wording instead of memorizing one sentence.
//
// Scoring per case:
//   success = every `includes` needle present, no `excludes` needle present
//   partial = at least one include present but not all (or an exclude hit)
//   fail    = no include present
// The shogi case is expected to stay an honest "no pattern" answer; it is
// scored on that honesty, not on implementing shogi.
//
// Run: node tools/probe_coding.mjs [--verbose]
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const require = createRequire(import.meta.url);
const KnowledgeData = require(join(root, 'src/knowledge-core.js'));
const ComfyEngine = require(join(root, 'src/engine.js'));
const parsed = ComfyEngine.parseCpack(
  readFileSync(join(root, 'packs/coding/Workbench.cpack'), 'utf8'));
if (!parsed.ok) { console.error('parse failed', parsed.error); process.exit(1); }
const pack = parsed.pack;
const verbose = process.argv.includes('--verbose');

// [query, includes, excludes]
const CASES = [
  // ---- the original 25 ----
  ['偶数だけ取り出して2倍にして合計する関数を書いて',
    ['.filter(n => n % 2 === 0).map(n => n * 2)'], []],
  ['文字列の配列から空文字を除いて前後の空白を除いて大文字にする関数を書いて',
    ['trim()', 'toUpperCase()'], []],
  ['ReactでTodoアプリ作って', ['```tsx', 'Todo'], []],
  ['PeerJSでP2Pチャットアプリ作って', ['new Peer', 'チャット'], []],
  ['PythonでCSVを読み込むコードを書いて',
    ['```python', 'csv', 'DictReader'], []],
  ['配列の中で一番大きい数字を返すやつちょうだい',
    ['Math.max'], ['複数の値を順番に並べて保持']],
  ['ボタン押したらカウントが増える画面を作って',
    ['<button', 'count'], []],
  ['localStorageに保存できるメモアプリを単一HTMLで作って',
    ['localStorage', 'メモ', 'textarea'], ['<h1>Hello</h1>']],
  ['二分探索の関数を書いて', ['binarySearch'], []],
  ['debounce関数を書いて', ['function debounce'], []],
  ['LRUキャッシュを実装して', ['class LRUCache'], []],
  ['日付をYYYY-MM-DD形式に整形する関数を書いて',
    ['getFullYear', 'padStart'], []],
  ['メールアドレスの形式をチェックする正規表現を書いて',
    ['@', 'test('], []],
  ['タイマー付きで、スコアをlocalStorageに保存するクイズアプリを作って',
    ['クイズ', 'localStorage', 'setInterval'], []],
  ['PeerJSでファイル転送に進捗バーとキャンセルボタンを付けたアプリを作って',
    ['new Peer', 'progress', 'キャンセル'], []],
  ['家計簿アプリに月別グラフとCSVエクスポートを付けて作って',
    ['家計簿', 'csv', 'canvas', '月別'], []],
  ['このコード直して: const a=[1,2]; a.push(3); a = [4];',
    ['const', '再代入', 'let'], []],
  ["TypeError: Cannot read properties of undefined (reading 'map') が出る、原因は？",
    ['undefined'], []],
  ['Pythonで IndentationError: unexpected indent が出た',
    ['IndentationError'], []],
  ['このコードをリファクタリングして: function f(x){if(x>0){return true}else{return false}}',
    ['return x > 0'], []],
  ['useEffectの依存配列って何？', ['依存配列'], []],
  ['TypeScriptのunknownとanyの違いは？',
    ['unknown', 'any', '型ガード'], []],
  ['将棋の合法手判定を実装して',
    ['持っていない'], []], // honest no-pattern is the correct answer
  ['既存のNext.jsプロジェクトに認証と課金を追加する手順をコード付きで',
    ['認証', '課金', 'webhook'], ['WCAG']],
  ['このエラー直して、ついでにテストも書いて: ReferenceError: foo is not defined',
    ['is not defined', 'test('], []],
  // ---- paraphrase variants (generalization check) ----
  ['リストの中でいちばん大きな値を返してくれる関数がほしい',
    ['Math.max'], []],
  ['数字の配列から最小のものを取り出すコードちょうだい',
    ['Math.min'], []],
  ['クリックするたびに数字が1増えるカウンターを作って',
    ['<button', 'count'], []],
  ['増減ボタン付きのカウンタ画面がほしい',
    ['count'], []],
  ['今日の日付を2026-12-17みたいな形にする関数を書いて',
    ['getFullYear'], []],
  ['Dateを年-月-日の文字列に変換するコードを書いて',
    ['getFullYear', 'padStart'], []],
  ['制限時間つきのクイズアプリを作って',
    ['クイズ', 'setInterval'], []],
  ['P2Pでファイルを送るアプリにキャンセル機能を付けて作って',
    ['new Peer', 'キャンセル'], []],
  ['支出を月ごとに棒グラフで見られる家計簿アプリを作って',
    ['家計簿', 'canvas'], []],
  ['ブラウザに保存されるメモ帳アプリを作って',
    ['localStorage', 'メモ'], []],
  ['PythonでCSVファイルへ書き出すコードを書いて',
    ['```python', 'csv', 'writer'], []],
  ['メールアドレスとして正しいか判定する関数を書いて',
    ['@', 'test('], []],
  ['このコード直して: const total = 0; total += 5;',
    ['再代入', 'let'], []],
  ['リファクタして: function g(x){if(x===null){return false}else{return true}}',
    ['return x !== null'], []],
  ['anyとunknownはどう違うの？TypeScriptの話',
    ['unknown', 'any'], []],
  ['Next.jsにログインとStripe課金を入れる方法を教えて',
    ['認証', '課金'], ['WCAG']],
  ['write a counter app with increment and decrement buttons',
    ['count', '<button'], []],
  ['write a function that returns the largest number in an array',
    ['Math.max'], []],
  ['read a csv file in python, show me the code',
    ['csv'], []],
];

let success = 0, partial = 0, fail = 0;
const rows = [];
for (const [q, includes, excludes] of CASES) {
  const r = ComfyEngine.createEngine(
    { entries: KnowledgeData.entries, packs: [pack] }).reply(q);
  const text = r.text;
  const hit = includes.filter(s => text.toLowerCase().includes(s.toLowerCase()));
  const bad = excludes.filter(s => text.includes(s));
  let verdict;
  if (hit.length === includes.length && !bad.length) { verdict = 'success'; success++; }
  else if (hit.length > 0) { verdict = 'partial'; partial++; }
  else { verdict = 'fail'; fail++; }
  rows.push({ q, verdict, intent: r.intent,
    missing: includes.filter(s => !hit.includes(s)), bad });
  if (verbose || verdict !== 'success')
    console.log(`${verdict.padEnd(7)} [${r.intent}] ${q}` +
      (rows[rows.length - 1].missing.length
        ? `\n        missing: ${rows[rows.length - 1].missing.join(' | ')}` : '') +
      (bad.length ? `\n        excluded-present: ${bad.join(' | ')}` : ''));
}
console.log(`\nprobe: ${CASES.length} cases, success=${success} partial=${partial} fail=${fail}`);
console.log(`original 25: success=${rows.slice(0, 25).filter(r => r.verdict === 'success').length}` +
  ` partial=${rows.slice(0, 25).filter(r => r.verdict === 'partial').length}` +
  ` fail=${rows.slice(0, 25).filter(r => r.verdict === 'fail').length}`);
