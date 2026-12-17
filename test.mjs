// Headless tests for the ComfyPrism conversation Core (PrismCore).
// Factual knowledge lives in packs; the Core is tested on understanding,
// dialogue state, memory, repair, honesty without a pack, and pack search
// once a cartridge is inserted. Legacy knowledge-era tests are archived at
// packs/archive-2026-12-16/test-legacy-knowledge-era.mjs.
import { createRequire } from 'module';
import { readFileSync, existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const KnowledgeData = require(join(here, 'src/knowledge-core.js'));
const ComfyEngine = require(join(here, 'src/engine.js'));

let pass = 0, fail = 0;
const failures = [];
const metrics = { paraphrase: [0, 0], unknown: [0, 0], memory: [0, 0], repair: [0, 0] };
function check(name, cond, detail, metric) {
  if (metric) { metrics[metric][1]++; if (cond) metrics[metric][0]++; }
  if (cond) pass++;
  else { fail++; failures.push(`${name}: ${detail || ''}`); }
}
function fresh(storage, packs) {
  return ComfyEngine.createEngine({ entries: KnowledgeData.entries, storage, packs });
}
function expect(name, eng, q, { intent, includes = [], excludes = [] } = {}, metric) {
  const r = eng.reply(q);
  let ok = true; const probs = [];
  if (intent && r.intent !== intent) { ok = false; probs.push(`intent=${r.intent}!=${intent}`); }
  for (const s of includes) if (!r.text.includes(s)) { ok = false; probs.push(`missing「${s}」`); }
  for (const s of excludes) if (r.text.includes(s)) { ok = false; probs.push(`should not include「${s}」`); }
  check(name, ok, `Q=${q} A=${r.text} ${probs.join(',')}`, metric);
  return r;
}

// --- core shape: no factual knowledge built in ---
{
  check('core-entries-small', KnowledgeData.entries.length <= 60,
    `entries=${KnowledgeData.entries.length}`);
  const cats = new Set(KnowledgeData.entries.map(e => e.category));
  check('core-categories', [...cats].every(c => c === 'ComfyPrism' || c === '雑談'),
    [...cats].join(','));
  const e = fresh();
  check('core-stats', e.stats().builtin === KnowledgeData.entries.length &&
    e.stats().packEntries === 0, JSON.stringify(e.stats()));
}

// --- greetings / slang wobble (paraphrase robustness) ---
for (const q of ['やほ', 'やっほー', 'おす', 'こんにちわ', 'おはよ', 'ちわ']) {
  expect('greet-' + q, fresh(), q, { intent: 'greeting' }, 'paraphrase');
}
{
  expect('thanks-wobble', fresh(), 'あんがと', { intent: 'chat', excludes: ['あんこ'] }, 'paraphrase');
  expect('hello-no-helium', fresh(), 'hello', { intent: 'greeting', excludes: ['helium', 'ヘリウム'] }, 'paraphrase');
  expect('how-are-u', fresh(), 'how are u', { intent: 'chat' }, 'paraphrase');
}

// --- preference paraphrases + recall (the 音楽が好きなんです family) ---
for (const q of ['音楽が好きです', '音楽が好きなんです', '音楽が好きなんですけど',
                 '音楽が好きなんだよね', '私は音楽が好きなんです', '音楽大好きかも',
                 '音楽が好きかもしれない']) {
  const e = fresh();
  expect('like-' + q, e, q, { includes: ['音楽'] }, 'paraphrase');
  expect('like-recall-' + q, e, '私の好きなものは？', { intent: 'recall', includes: ['音楽'] }, 'memory');
  check('like-not-name-' + q, !e.getProfile().name, JSON.stringify(e.getProfile()), 'memory');
}
for (const q of ['I like music', 'music is my thing', "I'm into music",
                 "I'm a big fan of music", 'I really love music']) {
  const e = fresh();
  expect('like-en-' + q, e, q, { includes: ['Music'] }, 'paraphrase');
  expect('like-en-recall-' + q, e, 'what do i like?', { intent: 'recall', includes: ['music'] }, 'memory');
}

// --- preference reason, negation, change of mind ---
{
  const e = fresh();
  e.reply('音楽が好きなんですけど');
  expect('like-reason-only', e, '理由はリズムが気持ちいいから', { includes: ['音楽', 'リズム'] }, 'memory');
  expect('like-reason-recall', e, 'なぜ音楽が好きなの？', { intent: 'recall', includes: ['リズム'] }, 'memory');
  expect('like-reason-inline', fresh(), '映画が好き。理由は物語に没頭できるから', { includes: ['映画', '物語'] }, 'memory');
  const e3 = fresh();
  expect('neg-pref', e3, '納豆は好きじゃない', { includes: ['納豆'] }, 'paraphrase');
  expect('neg-pref-recall', e3, '私の嫌いなものは？', { includes: ['納豆'] }, 'memory');
  expect('mind-change', e3, 'やっぱり納豆が好き', { includes: ['納豆'] }, 'repair');
  expect('mind-change-recall', e3, '私の好きなものは？', { includes: ['納豆'] }, 'memory');
  const e4 = fresh();
  expect('neg-pref-en', e4, "i'm not really into jazz", { includes: ['jazz'] }, 'paraphrase');
  expect('mind-change-en', e4, 'actually i like jazz now', { includes: ['Jazz'], excludes: ['jazz now'] }, 'repair');
}

// --- repair / correction updates memory ---
{
  const e = fresh();
  e.reply('私は音楽が好きです');
  expect('repair-content', e, '違う、映画だよ', { includes: ['映画'] }, 'repair');
  expect('repair-memory', e, '私の好きなものは？', { includes: ['映画'], excludes: ['音楽'] }, 'memory');
  const e2 = fresh();
  e2.reply('hello');
  expect('repair-en', e2, 'no wait, I meant the studio', { includes: ['studio'] }, 'repair');
}

// --- emotion with cause, open question grounding ---
{
  const e = fresh();
  expect('emotion-cause', e, '仕事が大変で疲れた', { includes: ['仕事'] });
  const r = e.reply('うん');
  check('openq-short', r.intent === 'chat' && !r.text.includes('見つからなかった'), r.text);
  expect('emotion-cause-en', fresh(), 'i am stressed because of work', { includes: ['work'] });
}

// --- goals / plans / profile memory ---
{
  const mem = {};
  const storage = { get: k => mem[k], set: (k, v) => { mem[k] = v; } };
  const e = fresh(storage);
  expect('name', e, '私の名前は土屋です', { includes: ['土屋'] }, 'memory');
  expect('goal', e, '私の目標は曲を完成させること', { includes: ['曲を完成させる'] }, 'memory');
  expect('goal-recall', e, '私の目標は？', { intent: 'recall', includes: ['曲を完成させる'] }, 'memory');
  expect('plan', e, '明日は友達と会う', { includes: ['明日'] }, 'memory');
  const e2 = fresh(storage);
  expect('persist-name', e2, '私の名前は？', { includes: ['土屋'] }, 'memory');
  expect('persist-goal', e2, '私の目標は？', { includes: ['曲を完成させる'] }, 'memory');
  const e3 = fresh();
  expect('goal-en', e3, 'my goal is to finish a track', { includes: ['finish a track'] }, 'memory');
  expect('goal-en-recall', e3, 'what is my goal?', { intent: 'recall', includes: ['finish a track'] }, 'memory');
  expect('plan-en', e3, 'tomorrow i am going to the studio', { includes: ['studio'] }, 'memory');
}

// --- topic shift / return / clarify ---
{
  const e = fresh();
  e.reply('音楽が好きなんです');
  expect('topic-return', e, 'さっきの音楽の話に戻って', { intent: 'followup', includes: ['音楽'] });
  expect('clarify-word', fresh(), '音楽', { intent: 'chat', includes: ['音楽'] });
  expect('clarify-objectless', fresh(), '知りたい', { intent: 'chat', includes: ['何'] });
}

// --- honesty without a pack; pack cartridge restores facts ---
{
  expect('unknown-ja', fresh(), 'フランスの首都は？',
    { intent: 'unknown', includes: ['パック'], excludes: ['パリ'] }, 'unknown');
  expect('unknown-en', fresh(), 'What is the capital of Australia?',
    { intent: 'unknown', includes: ['pack'], excludes: ['Canberra'] }, 'unknown');
  const geoPath = join(here, 'packs/archive-2026-12-16/jsonl/地理.jsonl');
  if (existsSync(geoPath)) {
    const lines = readFileSync(geoPath, 'utf8').split('\n').filter(Boolean)
      .map(l => JSON.parse(l));
    const france = lines.filter(x => x.title === 'フランス');
    check('archive-france', france.length === 1, `found=${france.length}`);
    const withPack = fresh(null, [{ name: 'geo-test', entries: france }]);
    expect('pack-fact', withPack, 'フランスの首都は？', { includes: ['パリ'] });
    check('pack-stats', withPack.stats().packEntries === 1, JSON.stringify(withPack.stats()));
  } else {
    check('archive-exists', false, geoPath);
  }
}

// --- self knowledge reflects Core + pack model ---
{
  expect('self-ja', fresh(), '自己紹介して', { includes: ['ComfyPrism', 'パック'] });
  expect('self-en', fresh(), 'Who are you?', { includes: ['ComfyPrism', 'pack'] });
  expect('self-count', fresh(), 'how many knowledge entries do you have?',
    { includes: ['Core', 'pack'] });
  expect('self-how', fresh(), 'どうやって動いてるの？', { includes: ['Core'] });
}

// --- retained capabilities: calc / code / teach ---
{
  expect('calc', fresh(), '12かける8は？', { intent: 'calc', includes: ['96'] });
  expect('calc-en', fresh(), 'what is 12 times 8?', { intent: 'calc', includes: ['96'] });
  const r = fresh().reply('Write a function that reverses a string');
  check('code', r.intent === 'code' && r.text.includes('reverseString'), r.text.slice(0, 120));
  const e = fresh();
  expect('teach', e, '私の好きな色は青だよ', { includes: ['青'] }, 'memory');
  expect('teach-recall', e, '私の好きな色は？', { includes: ['青'] }, 'memory');
  expect('forget', e, '私の好きな色を忘れて', { includes: ['忘れ'] });
}

// --- analysis trace is present and honest ---
{
  const r = fresh().reply('音楽が好きなんですけど');
  check('trace-analysis', !!(r.trace && r.trace.analysis &&
    r.trace.analysis.acts.includes('preference')), JSON.stringify(r.trace && r.trace.analysis));
}

// --- .cpack coding pack: composition, patterns, knowledge, safety ---
{
  const cpackPath = join(here, 'packs/coding/Workbench.cpack');
  check('cpack-exists', existsSync(cpackPath), cpackPath + ' (run node tools/build_coding_pack.mjs)');
  if (existsSync(cpackPath)) {
    const text = readFileSync(cpackPath, 'utf8');
    const raw = JSON.parse(text); // single JSON.parse must suffice
    check('cpack-format', raw.format === 'comfyprism.cpack' && raw.version === 2 &&
      raw.manifest.id === 'coding' && raw.manifest.name.ja && raw.manifest.name.en,
      JSON.stringify(raw.manifest));
    const parsed = ComfyEngine.parseCpack(text);
    check('cpack-parse', parsed.ok && parsed.summary.entries >= 900 &&
      parsed.summary.patterns >= 100 && parsed.summary.ops >= 40 &&
      parsed.summary.diagnostics >= 30,
      JSON.stringify(parsed.summary || parsed.error));
    const pack = parsed.pack;
    const withPack = () => fresh(null, [pack]);
    const st = withPack().stats();
    check('cpack-stats', st.packEntries >= 900 && st.packPatterns >= 100 &&
      st.packOps >= 40 && st.packDiagnostics >= 30 &&
      st.builtinPatterns === 43, JSON.stringify(st));

    const execVerify = (r) => {
      if (!r.verify || r.verify.lang !== 'javascript') return null;
      return Function(r.verify.code + ';return (' + r.verify.call + ')')();
    };
    // compositional generation, Japanese
    const ja = withPack().reply('偶数だけ取り出して2倍にして合計する関数を書いて');
    check('cpack-compose-ja', ja.intent === 'code' &&
      ja.text.includes('.filter(n => n % 2 === 0).map(n => n * 2)') &&
      ja.text.includes('.reduce(') && ja.verify && ja.verify.expect === 28 &&
      execVerify(ja) === 28, ja.text);
    // compositional generation, English (same operations, same code)
    const en = withPack().reply(
      'write a function that keeps even numbers, doubles them, and returns the sum');
    check('cpack-compose-en', en.intent === 'code' &&
      en.text.includes('.filter(n => n % 2 === 0).map(n => n * 2)') &&
      en.verify && execVerify(en) === en.verify.expect, en.text);
    // compositional generation, Python (unique -> sort descending)
    const py = withPack().reply('Pythonで重複を除いて降順に並べるコードを書いて');
    check('cpack-compose-py', py.intent === 'code' &&
      py.text.includes('```python') &&
      py.text.includes('sorted(list(dict.fromkeys(numbers)), reverse=True)') &&
      py.verify && py.verify.lang === 'python' &&
      JSON.stringify(py.verify.expect) === '[6,4,3,2,1,-5]', py.text);
    // longer chain: filter -> map -> sort -> terminal, order preserved
    const chain = withPack().reply(
      '奇数だけ残して2乗して昇順に並べて平均を求める関数を書いて');
    check('cpack-compose-chain', chain.intent === 'code' &&
      chain.text.indexOf('.filter(') < chain.text.indexOf('.map(') &&
      chain.text.indexOf('.map(') < chain.text.indexOf('.sort(') &&
      chain.verify && execVerify(chain) === chain.verify.expect, chain.text);
    // declarative pack pattern (priority over built-ins), ja + en
    const pat = withPack().reply('文字列を反転する関数を書いて');
    check('cpack-pattern-ja', pat.intent === 'code' &&
      pat.text.includes('reverseString') && pat.verify &&
      execVerify(pat) === 'cba', pat.text);
    const css = withPack().reply('write code to center a div with css');
    check('cpack-pattern-css', css.intent === 'code' &&
      css.text.includes('```css') && css.text.includes('justify-content: center'),
      css.text);
    // pack knowledge answers in both languages
    expect('cpack-knowledge-ja', withPack(), 'Pythonとは？',
      { includes: ['1991'] });
    expect('cpack-knowledge-en', withPack(), 'What is Python?',
      { includes: ['1991'] });
    expect('cpack-knowledge-fn-en', withPack(), 'What is a function?',
      { includes: ['function'] });
    // Core only: pack composition is disabled (built-in single pattern only)
    const coreOnly = withPack();
    coreOnly.setPacks([]);
    const co = coreOnly.reply('偶数だけ取り出して2倍にして合計する関数を書いて');
    check('cpack-core-only', !co.text.includes('.reduce(') &&
      !co.text.includes('.map(n => n * 2)') &&
      coreOnly.stats().packPatterns === 0 && coreOnly.stats().packOps === 0,
      co.text);
    // setPacks re-insertion restores composition
    coreOnly.setPacks([pack]);
    const back = coreOnly.reply('偶数だけ取り出して2倍にして合計する関数を書いて');
    check('cpack-reinsert', back.text.includes('.reduce('), back.text);
    // backup round-trip keeps the declarative engine (prism sanitize)
    const Backup = require(join(here, 'src/prism.js'));
    const restored = Backup.sanitizeData({ packs: [pack] });
    check('cpack-backup-roundtrip', restored.packs.length === 1 &&
      restored.packs[0].engine.patterns.length >= 100 &&
      restored.packs[0].engine.diagnostics.length >= 30 &&
      restored.packs[0].manifest.id === 'coding',
      JSON.stringify(restored.packs[0] && restored.packs[0].manifest));
  }
  // invalid packs and unsafe declarative items are rejected / dropped
  check('cpack-reject-format',
    ComfyEngine.parseCpack('{"format":"nope","version":1}').ok === false, '');
  check('cpack-reject-version', ComfyEngine.parseCpack(JSON.stringify({
    format: 'comfyprism.cpack', version: 99, manifest: {},
    knowledge: [{ title: 'x', body: 'y' }] })).ok === false, '');
  check('cpack-reject-json', ComfyEngine.parseCpack('not json').ok === false, '');
  const evil = ComfyEngine.parseCpack(JSON.stringify({
    format: 'comfyprism.cpack', version: 1,
    manifest: { id: 'evil', name: { en: 'Evil' } },
    knowledge: [{ title: 'x', body: 'y' }],
    engine: {
      patterns: [
        { id: 'bad-verify', lang: 'javascript',
          triggers: { ja: ['悪い検証'] }, template: 'function {{name}}() { return 1; }',
          defaultName: 'f', explain: { ja: 'x', en: 'x' },
          verify: { call: 'f(); fetch("https://example.com")', expect: 1 } },
        { id: 'bad-trigger', lang: 'javascript',
          triggers: { ja: [{ re: '(a+)+$' }] }, template: 'function g() {}',
          explain: { ja: 'x', en: 'x' } },
        { id: 'arrow-verify', lang: 'javascript',
          triggers: { ja: ['矢印検証'] }, template: 'function {{name}}(fn) { return fn(1); }',
          defaultName: 'h', explain: { ja: 'x', en: 'x' },
          verify: { call: 'h(x => x + 1)', expect: 2 } },
      ],
      pipelines: [{ id: 'p', ops: [
        { id: 'bad-expr', kind: 'map', semantics: 'double',
          triggers: { ja: ['悪い式'] },
          expr: { js: 'fetch(n)', py: 'n * 2' },
          label: { ja: 'x', en: 'x' } },
      ] }],
    },
  }));
  check('cpack-evil-parse', evil.ok === true, JSON.stringify(evil));
  if (evil.ok) {
    // bad-verify pattern survives but without verify; bad-trigger pattern
    // and bad-expr op are dropped entirely
    check('cpack-evil-dropped', evil.summary.patterns === 2 &&
      evil.summary.ops === 0, JSON.stringify(evil.summary));
    const e = fresh(null, [evil.pack]);
    const r1 = e.reply('悪い検証の関数を書いて');
    check('cpack-evil-verify-stripped', r1.intent === 'code' && !r1.verify, r1.text);
    const r2 = e.reply('矢印検証の関数を書いて');
    check('cpack-evil-arrow-stripped', r2.intent === 'code' && !r2.verify, r2.text);
  }
}

// --- v1.1: provenance, manifest hints, per-selection index cache ---
{
  const pack = {
    name: 'TestPack', manifest: { id: 'testpack',
      name: { en: 'TestPack', ja: 'TestPack' }, version: '1.0.0' },
    entries: [{ title: 'フランス', keywords: ['フランス', '首都'],
      body: 'フランスの首都はパリである。ヨーロッパの国である。',
      triples: [['フランス', '首都', 'パリ']], category: '地理', attrs: {},
      en: { t: 'France', b: 'The capital of France is Paris.', a: ['France'],
        f: { capital: 'Paris' } } }],
  };
  const e = fresh(null, [pack]);
  const r = e.reply('フランスの首都は？');
  check('v11-source-pack', r.source && r.source.pack === 'TestPack' &&
    r.source.title === 'フランス', JSON.stringify(r.source));
  const parsed = ComfyEngine.parseCpack(JSON.stringify({
    format: 'comfyprism.cpack', version: 2,
    manifest: { id: 'hinted', name: { en: 'Hinted' },
      examples: { ja: ['例の質問'], en: ['Example question'] },
      topics: ['首都', 'capital'] },
    knowledge: [{ title: 'x', body: 'y' }],
  }));
  check('v11-manifest-hints', parsed.ok &&
    parsed.pack.manifest.examples.ja[0] === '例の質問' &&
    parsed.pack.manifest.topics.includes('capital'),
    JSON.stringify(parsed.pack && parsed.pack.manifest));
  // setPacks with a cached index restores instead of rebuilding
  const idx = e.exportIndex();
  const gen = e.indexGeneration();
  e.setPacks([], null);
  const genAfterClear = e.indexGeneration();
  e.setPacks([pack], idx);
  check('v11-index-cache-restore', e.indexGeneration() === genAfterClear &&
    genAfterClear > gen, `gen=${gen} clear=${genAfterClear} now=${e.indexGeneration()}`);
  const r2 = e.reply('フランスの首都は？');
  check('v11-index-cache-answer', r2.text.includes('パリ'), r2.text);
  const detail = e.entryDetail('フランス', 'TestPack');
  check('v11-entry-detail', detail && detail.body.includes('パリ') &&
    detail.category === '地理', JSON.stringify(detail));
  // async pack loading reports progress and answers afterwards
  const e2 = fresh(null, []);
  const ticks = [];
  const added = await e2.setPacksAsync([pack], null,
    (done, total) => ticks.push([done, total]));
  check('v11-async-setpacks', added === 1 && ticks.length >= 1 &&
    e2.reply('フランスの首都は？').text.includes('パリ'),
    `added=${added} ticks=${ticks.length}`);
}
// --- v1.1 power-up: iterative app editing with the real Workbench ---
{
  const wbPath = join(here, 'packs/coding/Workbench.cpack');
  if (existsSync(wbPath)) {
    const parsed = ComfyEngine.parseCpack(readFileSync(wbPath, 'utf8'));
    const e = fresh(null, [parsed.pack]);
    e.setSettings({ language: 'ja' });
    const r1 = e.reply('読書記録アプリ作って');
    check('v11-app-assemble', r1.intent === 'code' &&
      r1.text.includes('id="search"'), r1.intent);
    const r2 = e.reply('ダークモードも付けて');
    check('v11-app-edit-add', r2.intent === 'code' &&
      r2.text.includes('ダークモードを足した'), r2.text.slice(0, 80));
    const r3 = e.reply('検索は外して');
    check('v11-app-edit-remove', r3.intent === 'code' &&
      !r3.text.includes('id="search"'), r3.text.slice(0, 80));
    const r4 = e.reply('こんにちは');
    check('v11-app-edit-chat-safe', r4.intent === 'greeting', r4.intent);
  }
}

// --- built HTML: single file, offline, core-sized ---
{
  const htmlPath = join(here, '..', 'your_files', 'ComfyPrism_v1.1.html');
  if (existsSync(htmlPath)) {
    const html = readFileSync(htmlPath, 'utf8');
    check('html-size', html.length < 1024 * 1024, `bytes=${html.length}`);
    check('html-no-external', !/src="https?:|href="https?:/.test(html), 'external ref found');
    check('html-no-cards', !html.includes('id="cards"') &&
      !html.includes('Music is my thing'), 'suggestion cards should be gone');
    check('html-pack-selector', html.includes('Select pack') &&
      html.includes('Search packs...') && html.includes('Core only') &&
      html.includes('Drop .cpack files anywhere'), 'pack selector missing');
    check('html-cpack-import', html.includes('accept=".cpack,.jsonl,.json,.txt"') &&
      html.includes('parseCpack') && html.includes('generators'),
      'cpack import missing from built HTML');
    const blocks = [...html.matchAll(/<script type="application\/vnd\.comfyprism\+json" data-knowledge-chunk="\d+">([\s\S]*?)<\/script>/g)];
    check('html-chunks', blocks.length >= 1, `blocks=${blocks.length}`);
    if (blocks.length) {
      const data = JSON.parse(blocks.map(b => b[1]).join('').replace(/<\\\//g, '</'));
      check('html-embedded-core', data.entries.length === KnowledgeData.entries.length,
        `embedded=${data.entries.length}`);
    }
  } else {
    check('html-exists', false, htmlPath + ' (run node build.mjs)');
  }
}

console.log(`pass=${pass} fail=${fail}`);
for (const [k, [a, b]] of Object.entries(metrics))
  console.log(`metric ${k}: ${a}/${b} = ${b ? Math.round(a / b * 100) : 100}%`);
if (failures.length) {
  console.log('FAILURES:');
  for (const f of failures) console.log(' - ' + f);
  process.exit(1);
}
