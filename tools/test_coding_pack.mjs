// Deep tests for the Coding pack: every JavaScript verify case in the pack
// is actually executed (here in the test harness, never in the app), plus a
// battery of ja/en requests through the real engine.
// Run after tools/build_coding_pack.mjs: node tools/test_coding_pack.mjs
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const require = createRequire(import.meta.url);
const KnowledgeData = require(join(root, 'src/knowledge-core.js'));
const ComfyEngine = require(join(root, 'src/engine.js'));

let pass = 0, fail = 0;
const failures = [];
const check = (name, cond, detail) => {
  if (cond) pass++;
  else { fail++; failures.push(`${name}: ${detail || ''}`); }
};

const text = readFileSync(join(root, 'packs/coding/Workbench.cpack'), 'utf8');
const raw = JSON.parse(text);
const parsed = ComfyEngine.parseCpack(text);
check('parse', parsed.ok, parsed.error);
const pack = parsed.pack;
console.log('summary', JSON.stringify(parsed.summary),
  'manifest', raw.manifest.version, 'format', raw.version);

// ---- execute every JS verify case declared in the pack ----
const fill = (pat, str) => {
  const name = pat.defaultName || 'main';
  const pascal = name.replace(/^./, c => c.toUpperCase());
  const snake = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  return String(str)
    .replace(/\{\{\s*namePascal\s*\}\}/g, pascal)
    .replace(/\{\{\s*nameSnake\s*\}\}/g, snake)
    .replace(/\{\{\s*nameKebab\s*\}\}/g, snake.replace(/_/g, '-'))
    .replace(/\{\{\s*name\s*\}\}/g, name)
    .replace(/\{\{\s*text\s*\}\}/g, pat.defaultText || 'Hello')
    .replace(/\{\{\s*m\s*\}\}/g, String(pat.defaultM ?? pat.defaultN ?? 10))
    .replace(/\{\{\s*n\s*\}\}/g, String(pat.defaultN ?? 10));
};
let verifyCases = 0;
for (const pat of raw.engine.patterns) {
  const cases = [pat.verify, ...(pat.verifyCases || [])].filter(Boolean);
  if (!cases.length) continue;
  check(`verify-lang-${pat.id}`, pat.lang === 'javascript',
    `verify on non-JS pattern (${pat.lang})`);
  if (pat.lang !== 'javascript') continue;
  if (!pat.template) continue;
  const code = fill(pat, pat.template);
  for (const c of cases) {
    verifyCases++;
    let got, err = null;
    try { got = Function(code + ';return (' + fill(pat, c.call) + ')')(); }
    catch (e) { err = String(e); }
    check(`verify-${pat.id}`, !err &&
      JSON.stringify(got) === JSON.stringify(c.expect),
      `call=${fill(pat, c.call)} got=${JSON.stringify(got)} expect=${JSON.stringify(c.expect)} ${err || ''}`);
  }
}
console.log('verify cases executed:', verifyCases);

// ---- request battery through the real engine ----
const fresh = () => ComfyEngine.createEngine({
  entries: KnowledgeData.entries, packs: [pack] });
const execVerify = (r) => {
  if (!r.verify || r.verify.lang !== 'javascript') return null;
  const cases = r.verify.cases || [r.verify];
  return cases.map(c =>
    Function(r.verify.code + ';return (' + c.call + ')')());
};
function ask(name, q, { intent = 'code', includes = [], excludes = [],
                         verifyOk = false } = {}) {
  const r = fresh().reply(q);
  let ok = Array.isArray(intent) ? intent.includes(r.intent) : r.intent === intent;
  const probs = [];
  if (!ok) probs.push(`intent=${r.intent}`);
  for (const s of includes)
    if (!r.text.includes(s)) { ok = false; probs.push(`missing「${s}」`); }
  for (const s of excludes)
    if (r.text.includes(s)) { ok = false; probs.push(`has「${s}」`); }
  if (verifyOk) {
    const got = execVerify(r);
    const cases = r.verify ? (r.verify.cases || [r.verify]) : [];
    if (!got || got.some((v, i) =>
        JSON.stringify(v) !== JSON.stringify(cases[i].expect))) {
      ok = false; probs.push(`verify got=${JSON.stringify(got)}`);
    }
  }
  check(name, ok, `Q=${q}\nA=${r.text.slice(0, 600)}\n${probs.join(',')}`);
  return r;
}

// composition: basics, parameterized, take/median, generic multiplier
ask('compose-ja', '偶数だけ取り出して2倍にして合計する関数を書いて',
  { includes: ['.filter(n => n % 2 === 0).map(n => n * 2)'], verifyOk: true });
ask('compose-param-ja', '10より大きいものだけ残して5を足して合計する関数を書いて',
  { includes: ['n > 10', 'n + 5'], verifyOk: true });
ask('compose-param-en',
  'write a function that keeps numbers over 10, adds 5 to each, and returns the sum',
  { includes: ['n > 10', 'n + 5'], verifyOk: true });
ask('compose-mul-k', '偶数だけ残して4倍して合計する関数を書いて',
  { includes: ['n * 4'], verifyOk: true });
ask('compose-take-median', '降順に並べて最初の3個だけ取って中央値を求める関数を書いて',
  { includes: ['slice(0, 3)', 'medianOf'], verifyOk: true });
ask('compose-py-param', 'Pythonで3の倍数だけ残して2乗して合計するコードを書いて',
  { includes: ['```python', 'n % 3 == 0', 'n * n'] });
ask('compose-reverse-unique', '重複を除いて逆順にして個数を返す関数を書いて',
  { includes: ['new Set', 'reverse()'], verifyOk: true });

// patterns across languages (scaffolds and specifics)
ask('pat-react-todo', 'ReactでTodoアプリ作って', { includes: ['```tsx'] });
ask('pat-ts', 'TypeScriptで型付きのfetch関数を書いて',
  { includes: ['```typescript'] });
ask('pat-sql', 'SQLでユーザーごとの注文件数を集計するクエリを書いて',
  { includes: ['```sql'] });
ask('pat-python-fastapi', 'PythonでFastAPIのAPIを書いて',
  { includes: ['```python', 'FastAPI'] });
ask('pat-css-center', 'CSSで中央寄せのコードを書いて',
  { includes: ['```css', 'justify-content: center'] });
ask('pat-html-todo', '単一HTMLでTodoアプリ作って', { includes: ['```html'] });
ask('pat-binary-search', '二分探索の関数を書いて', { verifyOk: true });

// diagnostics: pasted code and error messages
ask('diag-innerhtml',
  'このコードを説明して\n```js\nel.innerHTML = userInput;\n```',
  { intent: 'code-review', includes: ['innerHTML'] });
ask('diag-error',
  "TypeError: Cannot read properties of undefined (reading 'name') なぜ起きる？",
  { intent: 'code-review', includes: ['undefined'] });
ask('diag-cors', 'CORSエラーが出る。なぜ？直し方を教えて',
  { intent: 'code-review', includes: ['CORS'] });
ask('diag-sql', 'このコードをレビューして\n```js\nconst q = "SELECT * FROM users WHERE id = " + id;\n```',
  { intent: 'code-review', includes: ['SQL'] });

// latest knowledge (2026-12-17 snapshot)
ask('know-ts7', 'TypeScript 7とは？', { intent: ['fact','definition'], includes: ['Go'] });
ask('know-python314', 'Python 3.14とは？', { intent: ['fact','definition'], includes: ['3.14'] });
ask('know-node26', 'Node.js 26とは？', { intent: ['fact','definition'], includes: ['26'] });
ask('know-temporal', 'Temporalとは？', { intent: ['fact','definition'], includes: ['Temporal'] });
ask('know-react19', 'React 19とは？', { intent: ['fact','definition'], includes: ['19'] });

// v2: apps, PeerJS, string composition, error catalog, traceback
ask('app-peerjs-chat', 'PeerJSでチャットアプリ作って',
  { includes: ['peerjs@1.5.5', 'new Peer'] });
ask('app-peerjs-file', 'PeerJSファイル転送アプリ作って',
  { includes: ['peerjs@1.5.5'] });
ask('app-peerjs-video', 'PeerJSビデオ通話アプリ作って',
  { includes: ['getUserMedia'] });
ask('app-pwa-multifile', 'PWAアプリ雛形を作って',
  { includes: ['manifest', 'sw.js'] });
ask('app-next-auth', 'Next.js認証アプリ作って',
  { includes: ['httpOnly'] });
ask('app-kanban', 'カンバンボードアプリ作って', { includes: ['```html'] });
ask('pat-peerjs-basic', 'PeerJSの基本接続コードを書いて',
  { includes: ['Peer'] });
ask('compose-string', '空文字を除いて前後の空白を除いて大文字にする関数を書いて',
  { includes: ['trim()', 'toUpperCase()'], verifyOk: true });
ask('diag-peer-unavailable',
  'PeerJSで peer-unavailable エラーが出る。なぜ？',
  { intent: 'code-review', includes: ['相手Peer'] });
ask('diag-keyerror-traceback',
  'Traceback (most recent call last):\n  File "app.py", line 12, in <module>\n    print(d["x"])\nKeyError: \'x\'\nなぜ起きる？',
  { intent: 'code-review', includes: ['app.py:12', 'KeyError'] });
ask('diag-max-update-depth',
  'Error: Maximum update depth exceeded なぜ起きる？直し方を教えて',
  { intent: 'code-review', includes: ['無限ループ', '修正後'] });
ask('know-peerjs', 'PeerJSとは？',
  { intent: ['fact', 'definition'], includes: ['PeerJS'] });

// v2.2.0 fix round: paraphrases, spec additions, staples, code fixing.
// The full 44-case probe battery lives in tools/probe_coding.mjs.
ask('v22-max-paraphrase', '配列の中で一番大きい数字を返すやつちょうだい',
  { includes: ['Math.max'], excludes: ['複数の値を順番に並べて保持'] });
ask('v22-min-paraphrase', '数字の配列から最小のものを取り出すコードちょうだい',
  { includes: ['Math.min'] });
ask('v22-counter-screen', 'ボタン押したらカウントが増える画面を作って',
  { includes: ['<button', 'count'] });
ask('v22-counter-en', 'write a counter app with increment and decrement buttons',
  { includes: ['count', '<button'] });
ask('v22-memo-localstorage', 'localStorageに保存できるメモアプリを単一HTMLで作って',
  { includes: ['localStorage', 'メモ', 'textarea'], excludes: ['<h1>Hello</h1>'] });
ask('v22-quiz-timer', 'タイマー付きで、スコアをlocalStorageに保存するクイズアプリを作って',
  { includes: ['クイズ', 'localStorage', 'setInterval', 'TIME_LIMIT'] });
ask('v22-peer-cancel', 'PeerJSでファイル転送に進捗バーとキャンセルボタンを付けたアプリを作って',
  { includes: ['new Peer', 'progress', 'キャンセル', "kind: 'cancel'"] });
ask('v22-budget-chart', '家計簿アプリに月別グラフとCSVエクスポートを付けて作って',
  { includes: ['家計簿', 'csv', 'canvas', '月別グラフ'] });
ask('v22-py-csv-read', 'PythonでCSVを読み込むコードを書いて',
  { includes: ['```python', 'csv', 'DictReader'] });
ask('v22-py-csv-write', 'PythonでCSVファイルへ書き出すコードを書いて',
  { includes: ['```python', 'csv', 'DictWriter'] });
ask('v22-email-validation', 'メールアドレスの形式をチェックする正規表現を書いて',
  { includes: ['@', 'test('], verifyOk: true });
ask('v22-date-format', '日付をYYYY-MM-DD形式に整形する関数を書いて',
  { includes: ['getFullYear', 'padStart'], verifyOk: true });
ask('v22-date-not-calc', '今日の日付を2026-12-17みたいな形にする関数を書いて',
  { includes: ['getFullYear'], excludes: ['答えは1997'] });
ask('v22-const-reassign', 'このコード直して: const a=[1,2]; a.push(3); a = [4];',
  { intent: 'code-review', includes: ['constへの再代入', 'let'] });
ask('v22-const-compound', 'このコード直して: const total = 0; total += 5;',
  { intent: 'code-review', includes: ['再代入', 'let'] });
ask('v22-refactor-bool',
  'このコードをリファクタリングして: function f(x){if(x>0){return true}else{return false}}',
  { intent: 'code-review', includes: ['return x > 0'] });
ask('v22-refactor-negate',
  'リファクタして: function g(x){if(x===null){return false}else{return true}}',
  { intent: 'code-review', includes: ['return x !== null'] });
ask('v22-error-plus-test',
  'このエラー直して、ついでにテストも書いて: ReferenceError: foo is not defined',
  { intent: 'code-review', includes: ['is not defined', 'test('] });
ask('v22-unknown-any', 'TypeScriptのunknownとanyの違いは？',
  { intent: ['fact', 'definition', 'compare'], includes: ['unknown', 'any', '型ガード'] });
ask('v22-unknown-any-paraphrase', 'anyとunknownはどう違うの？TypeScriptの話',
  { intent: ['fact', 'definition', 'compare'], includes: ['unknown', 'any'] });
ask('v22-next-auth-billing',
  '既存のNext.jsプロジェクトに認証と課金を追加する手順をコード付きで',
  { includes: ['認証', '課金', 'webhook'], excludes: ['WCAG'] });
// spec addition the scaffold cannot meet must be disclosed, not ignored
ask('v22-unmet-feature-note', 'クイズアプリにダークモードと検索機能を付けて作って',
  { includes: ['クイズ', '正直に言うと', 'ダークモード', '検索'] });
// a generic skeleton must not pose as a specific unknown app
ask('v22-generic-scaffold-guard', '単一HTMLで将棋アプリ作って',
  { includes: ['持っていない'], excludes: ['<h1>Hello</h1>'] });
ask('v22-honest-unknown-spec', '将棋の合法手判定を実装して',
  { includes: ['持っていない'] });

// ---- v2.3: app assembly from declarative parts ----
ask('v23-assemble-reading',
  '読書記録アプリに検索と星評価とダークモードを付けて作って',
  { includes: ['部品を組み立て', 'id="search"', 'stars(', 'darkBtn', '著者'] });
ask('v23-assemble-workout',
  '筋トレ記録アプリに月別グラフとCSVエクスポートを付けて',
  { includes: ['monthlyChart', 'exportCsv', '種目'] });
ask('v23-assemble-unknown-sleep',
  '睡眠記録アプリに検索とグラフとリマインダーを付けて作って',
  { includes: ['睡眠', 'id="search"', 'canvas', 'notifyBtn'] });
ask('v23-assemble-bookmark-en',
  'build a bookmark manager with search, tags and dark mode',
  { includes: ['Assembled from parts', 'Tags', 'darkBtn'] });
ask('v23-assemble-negation',
  '読書記録アプリに検索なしでダークモードを付けて作って',
  { includes: ['darkBtn'], excludes: ['id="search"'] });
ask('v23-assemble-unmet-part',
  '家計簿アプリに認証と課金を付けて作って',
  { includes: ['家計簿', '正直に言うと', '認証'] });
ask('v23-assemble-no-unrequested-parts', 'Todoアプリ作って',
  { includes: ['Todoリスト'], excludes: ['canvas', 'csvBtn'] });
// ---- v2.3: composition additions ----
ask('v23-compose-chunk', '3個ずつに分割して個数を返す関数を書いて',
  { includes: ['Array.from', 'slice(i * 3'], verifyOk: true });
ask('v23-compose-flatten', '平坦化して合計する関数を書いて',
  { includes: ['.flat()'], verifyOk: true });
ask('v23-compose-join', '大文字にしてカンマで結合して返す関数を書いて',
  { includes: ['toUpperCase()', "join(', ')"], verifyOk: true });
ask('v23-compose-round-k', '小数第2位まで丸めて合計する関数を書いて',
  { includes: ['10 ** 2'], verifyOk: true });
ask('v23-compose-sort-length',
  '文字数の短い順に並び替えてカンマで結合する関数を書いて',
  { includes: ['String(a).length'], verifyOk: true });
// ---- v2.3: patterns / diagnostics / refactor / explain ----
ask('v23-pattern-stack', 'スタックを実装して',
  { includes: ['class Stack'] });
ask('v23-pattern-priority-queue', '優先度付きキューを実装して',
  { includes: ['PriorityQueue'], excludes: ['class Queue {'] });
ask('v23-diag-missing-await',
  'このコード直して: const res = fetch(url); const data = res.json();',
  { intent: 'code-review', includes: ['await'] });
ask('v23-refactor-template-literal',
  "このコードをリファクタリングして: const s = 'hello ' + name + '!';",
  { intent: 'code-review', includes: ['`hello ${name}!`'] });
ask('v23-explain-code',
  'このコードを説明して: const xs = [1, 2];\nfor (const x of xs) {\n  console.log(x);\n}',
  { intent: 'code-review', includes: ['行ごとの説明', '繰り返し'] });

// core-only honesty: no pack, no composition, no diagnostics
{
  const e = ComfyEngine.createEngine({ entries: KnowledgeData.entries });
  const r = e.reply('10より大きいものだけ残して5を足して合計する関数を書いて');
  check('core-only-no-compose', !r.text.includes('n > 10'), r.text.slice(0, 300));
  const r2 = e.reply('読書記録アプリに検索と星評価を付けて作って');
  check('core-only-no-assemble', !r2.text.includes('部品を組み立て'),
    r2.text.slice(0, 300));
}

console.log(`pass=${pass} fail=${fail}`);
for (const f of failures) console.log('FAIL', f);
process.exit(fail ? 1 : 0);
