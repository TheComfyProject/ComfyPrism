// Probe battery for part-assembled apps (coding v2.3.0): combinations
// that were never prepared as finished templates must come out with the
// requested fields and parts actually present in the generated HTML,
// the generated script must parse, and a few assembled apps are run
// against a minimal DOM stub to simulate add / save / search / stats /
// chart / CSV / undo flows.
//
// Run: node tools/probe_app_assembly.mjs [--verbose]
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import vm from 'vm';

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
const ask = (q) => ComfyEngine.createEngine(
  { entries: KnowledgeData.entries, packs: [pack] }).reply(q);

// [query, includes, excludes] — needles are UI/logic traces of the part,
// not just words from the request.
const CASES = [
  ['読書記録アプリに検索と星評価とダークモードを付けて作って',
    ['id="search"', 'stars(', '★', 'darkBtn', 'body.dark', '著者', '部品を組み立て'], []],
  ['筋トレ記録アプリに月別グラフとCSVエクスポートを付けて',
    ['monthlyChart', '月別グラフ', 'csvBtn', 'exportCsv', '種目', 'セット数'], []],
  ['買い物リストにカテゴリと合計金額を付けて作って',
    ['カテゴリ', '合計', 'renderStats', '品名'], []],
  ['在庫管理アプリに検索と並び替えを付けて',
    ['id="search"', 'id="sort"', '在庫', '個数'], []],
  ['体重記録アプリにグラフを付けて作って',
    ['canvas', '月別グラフ', '体重'], []],
  ['build a bookmark manager with search, tags and dark mode',
    ['id="search"', 'Tags', 'darkBtn', 'Bookmark Manager', 'Assembled from parts'], []],
  ['睡眠記録アプリに検索とグラフとリマインダーを付けて作って',
    ['id="search"', 'canvas', 'reminder', 'notifyBtn', '睡眠'], []],
  ['植物管理アプリに画像添付と検索を付けて作って',
    ['FileReader', 'image/*', 'id="search"', '植物'], []],
  ['Todoアプリに期限と優先度と進捗バーと元に戻す機能とページングを付けて作って',
    ['期限', '優先度', 'progressFill', 'undoBtn', 'pageNext'], []],
  ['家計簿アプリにカレンダー表示と印刷用スタイルと共有ボタンとバックアップを付けて作って',
    ['cal-grid', '@media print', 'shareBtn', 'jsonBtn', '家計簿'], []],
  ['メモアプリに検索ハイライトとCSVインポートとCSVエクスポートを付けて作って',
    ['appendHighlighted', '"mark"', 'csvFile', 'importCsv', 'exportCsv', 'textarea'], []],
  ['習慣記録アプリに連続記録とタイマーと通知機能を付けて作って',
    ['連続記録', 'timerStart', 'Notification', '習慣'], []],
  ['レシピ管理アプリに画像添付と星評価とダークモードと並び替えを付けて作って',
    ['FileReader', 'stars(', 'darkBtn', 'id="sort"', '料理名'], []],
  ['コレクション管理アプリに検索とカテゴリ別グラフと合計金額を付けて作って',
    ['id="search"', 'categoryChart', 'カテゴリ別グラフ', '合計'], []],
  ['英単語帳アプリに検索と進捗バーを付けて作って',
    ['単語', '意味', 'id="search"', 'progressFill'], []],
  ['連絡先管理アプリに検索と並び替えと共有ボタンを付けて作って',
    ['メール', '電話番号', 'id="search"', 'shareBtn'], []],
  // parts that were not requested must not be emitted
  ['Todoアプリ作って', ['Todoリスト', 'localStorage'], ['canvas', 'csvBtn']],
  ['読書記録アプリ作って', ['読書記録'], ['csvBtn', 'darkBtn']],
  // negation: 検索なし means no search part
  ['読書記録アプリに検索なしでダークモードを付けて作って',
    ['darkBtn'], ['id="search"']],
  // a part the pack does not have is admitted, not faked
  ['家計簿アプリに認証と課金を付けて作って',
    ['家計簿', '正直に言うと', '認証'], []],
];

let success = 0, partial = 0, fail = 0;
const generated = new Map();
for (const [q, includes, excludes] of CASES) {
  const r = ask(q);
  generated.set(q, r.text);
  const hit = includes.filter(s => r.text.includes(s));
  const bad = excludes.filter(s => r.text.includes(s));
  // generated script must parse
  let syntaxOk = true;
  const scriptM = r.text.match(/<script>\n([\s\S]*?)\n<\/script>/);
  if (scriptM) {
    try { new vm.Script(scriptM[1]); } catch (e) { syntaxOk = false; }
  } else if (includes.includes('部品を組み立て') ||
             includes.includes('Assembled from parts')) syntaxOk = false;
  let verdict;
  if (hit.length === includes.length && !bad.length && syntaxOk) {
    verdict = 'success'; success++;
  } else if (hit.length > 0) { verdict = 'partial'; partial++; }
  else { verdict = 'fail'; fail++; }
  if (verbose || verdict !== 'success')
    console.log(`${verdict.padEnd(7)} ${q}` +
      (hit.length < includes.length
        ? `\n        missing: ${includes.filter(s => !hit.includes(s)).join(' | ')}` : '') +
      (bad.length ? `\n        excluded-present: ${bad.join(' | ')}` : '') +
      (syntaxOk ? '' : '\n        generated script does not parse'));
}
console.log(`\nassembly probe: ${CASES.length} cases, ` +
  `success=${success} partial=${partial} fail=${fail}`);

// ---- DOM simulation of assembled apps ----
class El {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.doc = doc;
    this.children = [];
    this.listeners = {};
    this.style = {};
    this.dataset = {};
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.files = [];
    this._text = '';
    this._classes = new Set();
    this.classList = {
      add: (c) => this._classes.add(c),
      remove: (c) => this._classes.delete(c),
      contains: (c) => this._classes.has(c),
      toggle: (c) => {
        if (this._classes.has(c)) { this._classes.delete(c); return false; }
        this._classes.add(c); return true;
      },
    };
  }
  set id(v) { this._id = v; this.doc.byId.set(v, this); }
  get id() { return this._id; }
  set className(v) {
    this._classes = new Set(String(v).split(/\s+/).filter(Boolean));
  }
  get className() { return [...this._classes].join(' '); }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() {
    return this._text + this.children.map(c => c.textContent).join('');
  }
  set innerHTML(v) { if (v === '') { this.children = []; this._text = ''; } }
  get innerHTML() { return ''; }
  appendChild(child) { this.children.push(child); return child; }
  append(...kids) { kids.forEach(k => this.appendChild(k)); }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  dispatch(type) {
    for (const fn of this.listeners[type] || [])
      fn({ target: this, preventDefault() {}, key: '' });
  }
  click() { this.dispatch('click'); }
  focus() {}
  setAttribute() {}
  getContext() {
    return this.doc.ctx;
  }
}
function runApp(replyText) {
  const html = replyText.match(/```html\n([\s\S]*?)\n```/)[1];
  const script = html.match(/<script>\n([\s\S]*?)\n<\/script>/)[1];
  const doc = {
    byId: new Map(),
    listeners: {},
    ctxCalls: [],
    createElement(tag) { return new El(tag, doc); },
    createTextNode(text) {
      const el = new El('#text', doc);
      el._text = text;
      return el;
    },
    getElementById(id) { return doc.byId.get(id) || null; },
    addEventListener(type, fn) { (doc.listeners[type] ||= []).push(fn); },
  };
  doc.ctx = {
    clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
    fillRect(...a) { doc.ctxCalls.push(['fillRect', ...a]); },
    fillText(...a) { doc.ctxCalls.push(['fillText', ...a]); },
  };
  doc.body = new El('body', doc);
  doc.title = '';
  for (const m of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"/g)) {
    const el = new El(m[1], doc);
    el.id = m[2];
    if (m[1] === 'canvas') { el.width = 720; el.height = 240; }
  }
  const store = new Map();
  const blobs = [];
  const sandbox = {
    document: doc,
    localStorage: {
      getItem: (k) => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    console, confirm: () => true, navigator: {},
    Blob: class { constructor(parts) { this.parts = parts; blobs.push(this); } },
    URL: { createObjectURL: () => 'blob:stub', revokeObjectURL() {} },
    FileReader: class { readAsDataURL() {} },
    setInterval, clearInterval, setTimeout, clearTimeout,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(script).runInContext(sandbox);
  return { doc, store, blobs, $: (id) => doc.getElementById(id) };
}
let simPass = 0, simFail = 0;
const simCheck = (name, cond) => {
  if (cond) simPass++;
  else { simFail++; console.log('SIM FAIL: ' + name); }
};
// reading log: add with rating, save, search filter
{
  const app = runApp(generated.get(CASES[0][0]));
  app.$('field-title').value = '吾輩は猫である';
  app.$('field-author').value = '夏目漱石';
  app.$('field-rating').value = '5';
  app.$('submitBtn').click();
  const saved = JSON.parse(app.store.get('assembled-reading') || '[]');
  simCheck('reading: saved to localStorage', saved.length === 1);
  simCheck('reading: rating saved as number', saved[0] && saved[0].rating === 5);
  simCheck('reading: list shows title and stars',
    app.$('list').textContent.includes('吾輩は猫である') &&
    app.$('list').textContent.includes('★★★★★'));
  app.$('search').value = '猫';
  app.$('search').dispatch('input');
  simCheck('reading: search hit keeps item',
    app.$('list').textContent.includes('吾輩は猫である'));
  app.$('search').value = '犬';
  app.$('search').dispatch('input');
  simCheck('reading: search miss shows no-match',
    !app.$('list').textContent.includes('吾輩は猫である'));
}
// budget: add expense, stats total, monthly chart drawn, CSV export
{
  const app = runApp(ask('家計簿アプリに月別グラフとCSVエクスポートを付けて作って').text);
  app.$('field-date').value = new Date().toISOString().slice(0, 10);
  app.$('field-category').value = '食費';
  app.$('field-amount').value = '1200';
  app.$('field-title').value = '昼食';
  app.$('submitBtn').click();
  simCheck('budget: stats show total 1,200',
    app.$('stats').textContent.includes('合計') &&
    app.$('stats').textContent.includes('1,200'));
  simCheck('budget: monthly chart drew bars',
    app.doc.ctxCalls.some(c => c[0] === 'fillRect'));
  app.$('csvBtn').click();
  simCheck('budget: CSV export contains the row',
    app.blobs.length === 1 &&
    app.blobs[0].parts.join('').includes('食費'));
  // delete with confirm, then the list is empty again
  const delBtn = app.$('list').children[0].children
    .flatMap(c => c.children).find(c => c.textContent === '削除');
  delBtn.click();
  simCheck('budget: delete empties the list',
    JSON.parse(app.store.get('assembled-budget') || '[]').length === 0);
}
// todo with undo: add then undo restores the empty state
{
  const app = runApp(generated.get(CASES[8][0]));
  app.$('field-title').value = '牛乳を買う';
  app.$('submitBtn').click();
  simCheck('todo: added', JSON.parse(app.store.get('assembled-todo') || '[]').length === 1);
  app.$('undoBtn').click();
  simCheck('todo: undo removes the add',
    JSON.parse(app.store.get('assembled-todo') || '[]').length === 0);
  simCheck('todo: progress bar present', !!app.$('progressFill'));
}
console.log(`simulation: pass=${simPass} fail=${simFail}`);
if (fail || partial || simFail) process.exit(1);
