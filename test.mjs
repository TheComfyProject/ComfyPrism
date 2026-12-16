// Headless conversation tests for the ComfyPrism engine + embedded-knowledge decode.
import { createRequire } from 'module';
import { readFileSync, existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const KnowledgeData = require(join(here, 'src/knowledge.js'));
const ComfyEngine = require(join(here, 'src/engine.js'));

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; }
  else { fail++; failures.push(`${name}: ${detail || ''}`); }
}
function freshEngine(storage) {
  return ComfyEngine.createEngine({ entries: KnowledgeData.entries, storage });
}
function ask(eng, q) { return eng.reply(q); }
function expect(name, eng, q, { intent, includes = [], excludes = [] } = {}) {
  const r = ask(eng, q);
  let ok = true; const probs = [];
  if (intent && r.intent !== intent) { ok = false; probs.push(`intent=${r.intent}!=${intent}`); }
  for (const s of includes) if (!r.text.includes(s)) { ok = false; probs.push(`missing「${s}」`); }
  for (const s of excludes) if (r.text.includes(s)) { ok = false; probs.push(`should not include「${s}」`); }
  check(name, ok, `Q=${q} A=${r.text} ${probs.join(',')}`);
  return r;
}

// --- basic intents ---
{
  const e = freshEngine();
  expect('greeting', e, 'こんにちは', { intent: 'greeting' });
  expect('fact-capital', e, 'フランスの首都は？', { intent: 'fact', includes: ['パリ'] });
  expect('fact-capital-reverse', e, 'パリはどこの首都？', { includes: ['フランス'] });
  expect('fact-prefecture', e, '愛知県の県庁所在地は？', { includes: ['名古屋市'] });
  expect('fact-element-symbol', e, '鉄の元素記号は？', { includes: ['Fe'] });
  expect('fact-height', e, '富士山の標高は？', { includes: ['3,776'] });
  expect('definition-house', e, 'ハウスって何？', { intent: 'definition', includes: ['シカゴ', '四つ打ち'] });
  expect('definition-dna', e, 'DNAって何？', { includes: ['二重らせん'] });
  expect('definition-variable', e, '変数って何？', { includes: ['名前'] });
  expect('music-bpm', e, 'BPMって何？', { includes: ['1分間'] });
  expect('music-chain', e, 'ディープハウスって何の仲間？',
    { includes: ['ディープハウス → ハウス → ダンスミュージック'] });
  expect('single-char-entity', e, '月って何？', { includes: ['衛星'] });
  expect('date', e, '今日は何日？', { includes: ['今日は'] });
  expect('self', e, '君の名前は？', { includes: ['ComfyPrism'] });
  expect('mechanism', e, 'どうやって動いてるの？', { includes: ['BM25'] });
  expect('thanks', e, 'ありがとう', { intent: 'chat' });
}

// --- why / how / conditional ---
{
  const e = freshEngine();
  expect('why-warming', e, 'なぜ地球温暖化が進むの？',
    { intent: 'why', includes: ['二酸化炭素の増加', '温室効果の強化', '地球温暖化'] });
  expect('why-seasons', e, 'どうして季節があるの？', { intent: 'why', includes: ['自転軸'] });
  expect('how-compose', e, 'どうやって曲を作るの？', { intent: 'how', includes: ['作曲'] });
  expect('how-programming', e, 'プログラミングってどうやって始めるの？',
    { intent: 'how', includes: ['プログラミング'] });
  expect('conditional', e, 'もし温室効果が強くなったらどうなる？',
    { intent: 'conditional', includes: ['条件', '断定はできない'] });
}

// --- compare ---
{
  const e = freshEngine();
  expect('compare-planets', e, '木星と土星どっちが大きい？',
    { intent: 'compare', includes: ['木星の方が大きい', '139,820'] });
  expect('compare-mountains', e, '富士山とエベレストどっちが高い？',
    { intent: 'compare', includes: ['エベレストの方が高い'] });
  expect('compare-elements', e, '鉄と金の原子番号どっちが大きい？',
    { intent: 'compare', includes: ['金の方が大きい', '79'] });
  expect('compare-rivers', e, 'ナイル川とアマゾン川どっちが長い？',
    { intent: 'compare', includes: ['ナイル川の方が長い'] });
  expect('compare-genres', e, 'ハウスとテクノの違いは？',
    { intent: 'compare', includes: ['シカゴ', 'デトロイト'] });
}

// --- calc ---
{
  const e = freshEngine();
  expect('calc-mul', e, '12かける8は？', { intent: 'calc', includes: ['96'] });
  expect('calc-paren', e, '(3+5)*2を計算して', { intent: 'calc', includes: ['16', '3 + 5 = 8'] });
  expect('calc-japanese-div', e, '100を4で割ると？', { intent: 'calc', includes: ['25'] });
  expect('calc-zero-div', e, '100を0で割ると？', { intent: 'calc', includes: ['0で割る'] });
  expect('calc-power', e, '2の10乗を計算して', { intent: 'calc', includes: ['1024'] });
}

// --- conversation state / anaphora ---
{
  const e = freshEngine();
  ask(e, 'ハウスって何？');
  expect('follow-sore', e, 'それは？', { intent: 'followup', includes: ['ハウス', 'ディープハウス'] });
  expect('follow-more', e, 'もっと詳しく', { intent: 'followup', includes: ['ハウス'] });
  const e2 = freshEngine();
  ask(e2, '地球温暖化って何？');
  expect('follow-why', e2, 'なんで？', { intent: 'why', includes: ['温室効果'] });
  const e3 = freshEngine();
  expect('follow-no-topic', e3, 'それは？', { includes: ['直前の話題がまだない'] });
}

// --- teach / recall / forget / persistence ---
{
  const mem = {};
  const storage = { get: k => mem[k], set: (k, v) => { mem[k] = v; } };
  const e = freshEngine(storage);
  expect('teach', e, '私の好きな色は青だよ', { intent: 'teach', includes: ['私の好きな色は青'] });
  expect('recall-value', e, '私の好きな色は？', { includes: ['青'] });
  expect('recall-list', e, '覚えてる？', { intent: 'recall', includes: ['私の好きな色は青'] });
  const eReloaded = freshEngine(storage);
  expect('persistence', eReloaded, '私の好きな色は？', { includes: ['青'] });
  expect('teach-update', e, '私の好きな色は赤だよ', { intent: 'teach' });
  expect('recall-updated', e, '私の好きな色は？', { includes: ['赤'], excludes: ['青である'] });
  expect('forget', e, '私の好きな色を忘れて', { intent: 'forget', includes: ['忘れた'] });
  expect('forget-nonexistent', e, '存在しないものを忘れて', { intent: 'forget', includes: ['なかった'] });
}

// --- unknown / opinion honesty ---
{
  const e = freshEngine();
  expect('unknown', e, '火星の地下都市の人口は？',
    { intent: 'unknown', includes: ['知ったかぶりはしない'] });
  expect('opinion', e, 'ハウスってどう思う？', { intent: 'opinion', includes: ['好みはない'] });
}

// --- knowledge pack addition ---
{
  const e = freshEngine();
  const added = e.addEntries([{
    title: 'テスト用語', keywords: ['テスト用語'], body: 'テスト用語はパック取り込みの検証用である。追加後に検索できることを確認する。',
    triples: [['テスト用語', 'is-a', '検証']], category: '追加パック', attrs: {},
  }]);
  check('pack-add-count', added === 1, `added=${added}`);
  expect('pack-query', e, 'テスト用語って何？', { includes: ['検証用'] });
}

// --- English layer + hello/helium regression ---
{
  const e = freshEngine();
  expect('en-hello', e, 'hello', { intent: 'greeting', excludes: ['ヘリウム', 'helium', 'Helium'] });
  expect('en-hi', e, 'hi', { intent: 'greeting', excludes: ['ヘリウム'] });
  expect('en-hey', e, 'hey', { intent: 'greeting', excludes: ['ヘリウム', 'helium'] });
  expect('en-hell-not-helium', e, 'hell', { intent: 'unknown', excludes: ['ヘリウム', 'Helium'] });
  expect('en-help', e, 'help', { includes: ['remember that'] });
  expect('en-good-morning', e, 'good morning', { intent: 'greeting' });
  expect('en-thanks', e, 'thank you', { includes: ['welcome'] });
  expect('en-bye', e, 'bye', { intent: 'chat' });
  expect('en-how-are-you', e, 'how are you', { includes: ['knowledge entries'] });
  expect('en-who-are-you', e, 'who are you', { includes: ['ComfyPrism', 'no trained LLM'] });
  expect('en-what-can-you-do', e, 'what can you do', { includes: ['compare'] });
  expect('en-house', e, 'what is house music?', { intent: 'definition', includes: ['Chicago'], excludes: ['シカゴ'] });
  expect('en-techno', e, 'what is techno?', { includes: ['Detroit'], excludes: ['デトロイト'] });
  expect('en-deep-house', e, 'tell me about deep house', { includes: ['house'] });
  expect('en-capital-france', e, 'What is the capital of France?', { intent: 'fact', includes: ['Paris'] });
  expect('en-capital-fragment', e, 'capital of France', { includes: ['Paris'] });
  expect('en-capital-japan', e, 'what is the capital of Japan?', { includes: ['Tokyo'] });
  expect('en-capital-reverse', e, "which country's capital is Paris?", { includes: ['France'] });
  expect('en-where-france', e, 'where is France?', { includes: ['Europe'] });
  expect('en-helium', e, 'what is helium?', { includes: ['Helium', 'atomic number 2'] });
  expect('en-symbol', e, 'what is the symbol for iron?', { includes: ['Fe'] });
  expect('en-atomic-number', e, 'what is the atomic number of gold?', { includes: ['79'] });
  expect('en-compare-planets', e, 'which is bigger, Jupiter or Saturn?',
    { intent: 'compare', includes: ['Jupiter is bigger'] });
  expect('en-compare-mountains', e, 'which is taller, Mount Fuji or Everest?',
    { intent: 'compare', includes: ['taller'] });
  expect('en-calc-times', e, '12 times 8', { intent: 'calc', includes: ['96'] });
  expect('en-calc-divided', e, 'what is 100 divided by 4?', { intent: 'calc', includes: ['25'] });
  expect('en-calc-plus', e, 'what is 3 plus 5?', { intent: 'calc', includes: ['8'] });
  expect('en-unknown', e, 'what is quantum chromodynamics?',
    { intent: 'unknown', includes: ['knowledge'] });
  expect('en-nonsense', e, 'asdf', { intent: 'unknown' });
  expect('en-opinion', e, 'what do you think about house music?',
    { intent: 'opinion', includes: ['preferences'] });
  const e2 = freshEngine();
  ask(e2, 'what is house music?');
  expect('en-follow-why', e2, 'why?', { intent: 'why', includes: ['House'] });
  expect('en-follow-more', e2, 'tell me more', { intent: 'followup', includes: ['house'] });
  const e3 = freshEngine();
  expect('en-follow-no-topic', e3, 'tell me more', { includes: ['no previous topic'] });
  const mem = {};
  const storage = { get: k => mem[k], set: (k, v) => { mem[k] = v; } };
  const e4 = freshEngine(storage);
  expect('en-teach', e4, 'remember that my favorite color is blue',
    { intent: 'teach', includes: ['my favorite color is blue'] });
  expect('en-recall', e4, 'what is my favorite color?', { includes: ['blue'] });
  expect('en-recall-list', e4, 'what do you remember?', { intent: 'recall', includes: ['blue'] });
  expect('en-forget', e4, 'forget my favorite color', { intent: 'forget', includes: ['forgot'] });
  expect('en-after-forget', e4, 'what is my favorite color?', { intent: 'unknown' });
  expect('en-name-teach', e4, 'my name is Taro', { intent: 'teach' });
  expect('en-name-recall', e4, 'what is my name?', { includes: ['Taro'] });
  // Japanese nonsense must not pull unrelated topics
  expect('ja-nonsense-hiragana', e, 'あいうえお', { intent: 'unknown' });
  expect('ja-nonsense-katakana', e, 'ぽよぽよ', { intent: 'unknown' });
  expect('ja-short-nonsense', e, 'あい', { intent: 'unknown' });
  // knowledge scale
  check('knowledge-count', KnowledgeData.entries.length >= 1500,
    `entries=${KnowledgeData.entries.length}`);
  const enCount = KnowledgeData.entries.filter(x => x.en && x.en.b).length;
  check('knowledge-en-coverage', enCount >= 1200, `en=${enCount}`);
  const titles = KnowledgeData.entries.map(x => x.title);
  check('knowledge-no-dup-titles', new Set(titles).size === titles.length,
    `dups=${titles.length - new Set(titles).size}`);
}

// --- code generation ---
{
  const e = freshEngine();
  const codeCases = [
    ['code-ja-sort', '配列をソートするコードを書いて', ['```javascript', 'sortNumbers', 'a - b']],
    ['code-ja-fizzbuzz', 'FizzBuzzのコードを書いて', ['FizzBuzz', 'i % 15']],
    ['code-ja-debounce', 'debounce関数を書いて', ['debounce', 'clearTimeout']],
    ['code-ja-fetch', 'fetchでデータを取得するコードを書いて', ['fetch', 'res.ok']],
    ['code-ja-center', 'divを中央寄せするCSSを書いて', ['```css', 'justify-content: center']],
    ['code-ja-html', '単一HTMLの雛形を作って', ['```html', '<!DOCTYPE html>']],
    ['code-ja-python-sort', 'Pythonでソートするコードを書いて', ['```python', 'sorted(']],
    ['code-ja-loop-sum', '1から50までの合計を求めるコードを書いて', ['i <= 50']],
    ['code-ja-name-param', '足し算の関数を書いて、関数名はtasu', ['function tasu(a, b)']],
    ['code-en-sort', 'write code to sort an array', ['```javascript', 'sortNumbers']],
    ['code-en-debounce', 'write a debounce function', ['function debounce']],
    ['code-en-python-hello', 'write hello world in Python', ['```python', 'print(']],
    ['code-en-center', 'write CSS to center a div', ['```css', 'align-items: center']],
    ['code-en-factorial', 'write code for factorial', ['factorial', 'result *= i']],
    ['code-en-name-param', 'write an add function named plus', ['function plus(a, b)']],
    ['code-unknown', '量子コンピュータのシミュレータのコードを書いて', ['パターン']],
  ];
  for (const [name, q, includes] of codeCases)
    expect(name, e, q, { intent: 'code', includes });
  // execution verification of generated JS (test-side eval of our templates)
  let verified = 0;
  for (const q of ['配列をソートするコードを書いて', 'write code for factorial',
      '素数判定の関数を書いて', 'write a fizzbuzz function',
      '文字列を反転するコードを書いて', '平均を求めるコードを書いて']) {
    const r = e.reply(q);
    check('code-verify-spec:' + q, !!r.verify, `no verify spec for ${q}: ${r.text.slice(0, 80)}`);
    if (r.verify) {
      const value = new Function(`${r.verify.code}; return (${r.verify.call});`)();
      check('code-verify-run:' + q,
        JSON.stringify(value) === JSON.stringify(r.verify.expect),
        `${r.verify.call} = ${JSON.stringify(value)} != ${JSON.stringify(r.verify.expect)}`);
      verified++;
    }
  }
  check('code-verify-count', verified >= 6, `verified=${verified}`);
  // definition questions must not be hijacked by codegen
  expect('code-not-definition', e, 'ソートって何？', { excludes: ['```'] });
  expect('code-not-definition-en', e, 'what is a function?', { excludes: ['```'] });
}

// --- embedded knowledge decode (built HTML) ---
{
  const htmlPath = (existsSync(join(here, '..', 'your_files', 'ComfyPrism_v1.1.1-alpha.html')) ? join(here, '..', 'your_files', 'ComfyPrism_v1.1.1-alpha.html') : join(here, 'ComfyPrism.html'));
  if (existsSync(htmlPath)) {
    const html = readFileSync(htmlPath, 'utf8');
    const blocks = [...html.matchAll(/<script type="application\/vnd\.comfyprism\+json" data-knowledge-chunk="\d+">([\s\S]*?)<\/script>/g)]
      .map(m => m[1]);
    check('embedded-chunks', blocks.length >= 2, `chunks=${blocks.length}`);
    // regression (v1.1.1): lastDebug must be declared, or send() throws in
    // strict mode after computing the reply and the composer locks up
    check('ui-lastdebug-declared', /let lastDebug = null;/.test(html));
    const data = JSON.parse(blocks.join(''));
    check('embedded-count', data.entries.length === KnowledgeData.entries.length,
      `embedded=${data.entries.length} source=${KnowledgeData.entries.length}`);
    const entries = data.entries.map(([title, kw, body, triples, cat, attrs, en]) => {
      const entry = {
        id: 'seed-' + title, title, keywords: kw.map(i => data.dict[i]), body,
        triples: triples.map(([s, p, o]) => [s, data.dict[p], o]),
        category: data.dict[cat], attrs: attrs || {},
      };
      if (en) {
        entry.en = { t: en[0], b: en[1], a: (en[2] || []).map(i => data.dict[i]) };
        if (en[3]) {
          entry.en.f = {};
          for (const [k, v] of en[3]) entry.en.f[data.dict[k]] = data.dict[v];
        }
      }
      return entry;
    });
    const e = ComfyEngine.createEngine({ entries });
    expect('embedded-query', e, 'ディープハウスって何の仲間？',
      { includes: ['ディープハウス → ハウス → ダンスミュージック'] });
    expect('embedded-en-hello', e, 'hello', { intent: 'greeting', excludes: ['ヘリウム', 'Helium'] });
    expect('embedded-en-capital', e, 'capital of France', { includes: ['Paris'] });
    // build embeds the knowledge fingerprint the index cache is keyed by;
    // it must match the fingerprint of the decoded entries exactly
    check('embedded-fingerprint',
      html.includes(ComfyEngine.indexFingerprint([entries])) &&
      !html.includes('__KNOWLEDGE_FINGERPRINT__'),
      'embedded fingerprint missing or mismatched');
    check('no-external-refs', !/https?:\/\//.test(html.replace(/<!--[\s\S]*?-->/g, '')),
      'external URL found');
    check('no-cdn', !/<img|src="https?:|href="https?:/.test(html) &&
      [...html.matchAll(/<link[^>]*href="([^"]*)"/g)].every(m => m[1].startsWith('data:')),
      'external resource tag found');
  } else {
    check('embedded-html-exists', false, 'ComfyPrism_v1.1.1-alpha.html not built yet');
  }
}


// --- index cache export / restore (startup speed) ---
// Each sub-check runs in its own function scope: a full engine index is
// tens of MB, and retaining several at once pushes the test process OOM.
{
  const queries = ['フランスの首都は？', 'ハウスって何？', 'What is deep house?',
    '木星と土星どっちが大きい？', '月って何？', 'hello'];
  (() => {
    const cold = freshEngine();
    let exported = cold.exportIndex();
    const warm = ComfyEngine.createEngine({ entries: KnowledgeData.entries,
      prebuiltIndex: structuredClone(exported) });
    exported = null;
    check('index-restore-no-rebuild', warm.indexGeneration() === 0,
      `generation=${warm.indexGeneration()}`);
    check('index-restore-terms',
      warm.stats().indexTerms === cold.stats().indexTerms &&
      warm.stats().dictTerms === cold.stats().dictTerms,
      `warm=${warm.stats().indexTerms}/${warm.stats().dictTerms} cold=${cold.stats().indexTerms}/${cold.stats().dictTerms}`);
    let same = true;
    for (const q of queries) {
      const a = cold.reply(q), b = warm.reply(q);
      if (a.text !== b.text || a.intent !== b.intent) same = false;
    }
    check('index-restore-answers', same, 'restored engine answers differ');
    // mutation after restore rebuilds and keeps working
    expect('index-restore-teach', warm, '私の好きな色は青だよ', { intent: 'teach' });
    expect('index-restore-recall', warm, '私の好きな色は？', { includes: ['青'] });
    const added = warm.addEntries([{ title: '復元後用語', keywords: ['復元後用語'],
      body: '復元後用語は索引復元後の追加検証用である。', triples: [],
      category: '追加パック', attrs: {} }]);
    check('index-restore-add', added === 1, `added=${added}`);
    expect('index-restore-add-query', warm, '復元後用語って何？', { includes: ['検証用'] });
  })();
  (() => {
    // corrupt / mismatched cache falls back to a rebuild
    const fallback = ComfyEngine.createEngine({ entries: KnowledgeData.entries,
      prebuiltIndex: { v: 999 } });
    check('index-restore-fallback', fallback.indexGeneration() > 0,
      `generation=${fallback.indexGeneration()}`);
    expect('index-restore-fallback-query', fallback, 'ハウスって何？',
      { includes: ['シカゴ'] });
  })();
  (() => {
    // initial packs are indexed without a separate addEntries rebuild,
    // and survive an export/restore round-trip
    const packs = [{ name: 'test', entries: [{ title: '初期パック用語',
      keywords: ['初期パック用語'], body: '初期パック用語は起動時パックの検証用である。',
      triples: [], category: '追加パック', attrs: {} }] }];
    const withPacks = ComfyEngine.createEngine(
      { entries: KnowledgeData.entries, packs });
    check('index-initial-packs', withPacks.stats().packEntries === 1,
      `packEntries=${withPacks.stats().packEntries}`);
    expect('index-initial-packs-query', withPacks, '初期パック用語って何？',
      { includes: ['検証用'] });
    let exported = withPacks.exportIndex();
    const packsWarm = ComfyEngine.createEngine({ entries: KnowledgeData.entries,
      packs, prebuiltIndex: structuredClone(exported) });
    exported = null;
    check('index-initial-packs-restore', packsWarm.indexGeneration() === 0,
      `generation=${packsWarm.indexGeneration()}`);
    expect('index-initial-packs-restore-query', packsWarm, '初期パック用語って何？',
      { includes: ['検証用'] });
  })();
  // fingerprint changes when indexed content changes, stable otherwise
  const fp1 = ComfyEngine.indexFingerprint([KnowledgeData.entries], ['']);
  const fp2 = ComfyEngine.indexFingerprint([KnowledgeData.entries], ['']);
  const changed = KnowledgeData.entries.map((e, i) =>
    i === 0 ? { ...e, body: e.body + '追記。' } : e);
  const fp3 = ComfyEngine.indexFingerprint([changed], ['']);
  const fp4 = ComfyEngine.indexFingerprint([KnowledgeData.entries], ['learned']);
  check('index-fingerprint', fp1 === fp2 && fp1 !== fp3 && fp1 !== fp4,
    `${fp1} ${fp3} ${fp4}`);
}

// --- conversation quality (aizuchi, statements, topic return) ---
// Function scopes so each engine index can be collected (see index-cache note).
{
  (() => {
    const e = freshEngine();
    expect('conv-aizuchi', e, 'うん', { intent: 'chat' });
    expect('conv-empathy-reaction', e, 'それは大変だね', { intent: 'chat' });
    expect('conv-busy-statement', e, '仕事が忙しくてさ', { intent: 'chat' });
    expect('conv-intention', e, 'じゃあそれ見てみる', { intent: 'chat' });
    expect('conv-farewell-tomorrow', e, 'また明日', { intent: 'chat' });
    expect('conv-opinion-topic', e, 'ところで音楽好き？', { intent: 'opinion' });
    const like = e.reply('アクションが好き');
    check('conv-like-grammar', !like.text.includes('なのです覚えました'), like.text);
  })();
  (() => {
    const e = freshEngine();
    e.reply('おすすめの映画ある？');
    e.reply('東京は？');
    const back = e.reply('さっきの映画の話に戻って');
    check('conv-topic-return', back.intent === 'followup' &&
      !back.text.includes('見つからなかった'), back.text);
  })();
  (() => {
    const e = freshEngine();
    e.reply('今日は疲れた');
    const why = e.reply('なんで？');
    check('conv-why-no-topic', !why.text.includes('直前の話題がまだない'), why.text);
    expect('conv-en-that-sounds', e, 'that sounds tough', { intent: 'chat' });
    expect('conv-en-see-you-tomorrow', e, 'see you tomorrow', { intent: 'chat' });
    expect('conv-en-what-do-you-think', e, 'what do you think?', { intent: 'chat' });
  })();
}

// --- v0.3 UI static checks + conversation reset ---
{
  const htmlPath = (existsSync(join(here, '..', 'your_files', 'ComfyPrism_v1.1.1-alpha.html')) ? join(here, '..', 'your_files', 'ComfyPrism_v1.1.1-alpha.html') : join(here, 'ComfyPrism.html'));
  const html = readFileSync(htmlPath, 'utf8');
  // developer-facing surface removed
  for (const gone of ['中身の正直な話', 'ヘルプと設計の話', '知識パック取り込み',
      'サンプルパックを保存', '覚えたことを全部忘れる', '外部通信',
      '推論過程を見せる', '知識チャンク', 'このHTML1ファイルで完結',
      'btn-import', 'btn-sample', 'btn-forget', 'btn-help', 'pack-file',
      'stat-learned', 'stat-size', 'side-fab', 'cache-status']) {
    check('ui-removed:' + gone, !html.includes(gone), 'still present in built HTML');
  }
  // English product surface + reasoning toggle present
  for (const present of ['Show reasoning', 'New chat', 'What can I help with?',
      'Message ComfyPrism', 'knowledge entries', 'Runs offline',
      'Who are you, and how do you work?', 'Write a function that reverses a string',
      'What is the capital of Australia?', 'Tell me more',
      'id="sidebar"', 'id="hamburger"', 'id="reasoning-toggle"']) {
    check('ui-present:' + present, html.includes(present), 'missing from built HTML');
  }
  // exactly one Japanese suggestion card
  const cardQs = [...html.matchAll(/q: '([^']+)'/g)].map(m => m[1]);
  check('ui-cards-count', cardQs.length === 4, `cards=${cardQs.length}`);
  check('ui-cards-japanese-max-1',
    cardQs.filter(q => /[\u3040-\u30ff\u4e00-\u9fff]/.test(q)).length <= 1,
    JSON.stringify(cardQs));
  // reasoning default OFF: toggle not pre-checked, panels hidden by default CSS
  check('ui-reasoning-default-off',
    !/id="reasoning-toggle"[^>]*checked/.test(html) &&
    /\.reasoning\{[^}]*display:none/.test(html) &&
    /body\.show-reasoning \.reasoning\{display:block/.test(html),
    'reasoning toggle/panel default state wrong');
  // responsive drawer + no horizontal chip rail
  check('ui-drawer', /@media \(max-width:860px\)/.test(html) &&
    /#sidebar\.open/.test(html) && /translateX\(-102%\)/.test(html),
    'drawer CSS missing');
  check('ui-no-chip-rail', !html.includes('class="chips"'), 'old chip rail still present');
  // history persistence wired
  check('ui-history', html.includes('comfyprism.chats.v1') &&
    html.includes('resetConversation'), 'chat history wiring missing');

  // engine: reset clears follow-up topic; restoreTopic brings it back
  const e = freshEngine();
  e.reply('what is house music?');
  e.resetConversation();
  const afterReset = e.reply('why?');
  check('reset-clears-topic', afterReset.text.includes('no previous topic'),
    afterReset.text);
  check('restore-topic', e.restoreTopic('House music') === true, 'restore failed');
  const afterRestore = e.reply('tell me more');
  check('restore-followup', afterRestore.intent === 'followup', afterRestore.intent);
}


// --- v0.4: knowledge scale, smalltalk, settings, dark mode, developer ---
{
  const entries = KnowledgeData.entries;
  check('v04-knowledge-5000', entries.length >= 5000, `entries=${entries.length}`);
  const cats = entries.reduce((acc, e) => { acc[e.category] = (acc[e.category] || 0) + 1; return acc; }, {});
  const catNames = Object.keys(cats);
  check('v04-categories-25', catNames.length >= 25, `categories=${catNames.length} ${catNames.join(',')}`);
  const maxShare = Math.max(...Object.values(cats)) / entries.length;
  check('v04-category-share', maxShare <= 0.2, `maxShare=${(maxShare * 100).toFixed(1)}%`);
  const titles = entries.map(e => e.title);
  check('v04-no-dup-titles', new Set(titles).size === titles.length,
    `dup=${titles.length - new Set(titles).size}`);
  const enCover = entries.filter(e => e.en && e.en.b).length / entries.length;
  check('v04-en-coverage', enCover >= 0.99, `en=${(enCover * 100).toFixed(1)}%`);

  // everyday conversation, Japanese + English (30+ cases)
  const e = freshEngine();
  const jaChat = ['おはよう', 'こんばんは', '元気？', 'ありがとう', 'ごめん', '疲れた',
    '眠い', 'お腹すいた', '暇だな', '忙しい', '嬉しい', '悲しい', '今日の天気は？',
    '週末の予定は？', '趣味は何？', '私の趣味は読書です', '応援して', 'すごい',
    'そうだね', '今日は映画を見た', 'またね'];
  for (const q of jaChat) {
    const r = e.reply(q);
    check('v04-ja-chat:' + q, ['chat', 'greeting'].includes(r.intent) && r.text.length > 3,
      `intent=${r.intent} text=${r.text}`);
  }
  const enChat = ['good morning', 'good evening', 'how are you', 'thank you', 'sorry',
    'I am tired', 'I am hungry', 'I am bored', 'I am busy', 'I am happy', 'I am sad',
    'wish me luck', 'wow', 'lol', 'I went to the park today', 'bye'];
  for (const q of enChat) {
    const r = e.reply(q);
    check('v04-en-chat:' + q, ['chat', 'greeting'].includes(r.intent) && r.text.length > 3 &&
      !/[\u3040-\u30ff\u4e00-\u9fff]/.test(r.text),
      `intent=${r.intent} text=${r.text}`);
  }

  // anti-repetition: same greeting, different replies
  const eRep = freshEngine();
  const greetings = [0, 1, 2, 3].map(() => eRep.reply('こんにちは').text);
  check('v04-greeting-variety', new Set(greetings).size === greetings.length,
    JSON.stringify(greetings));
  const hellos = [0, 1, 2, 3].map(() => eRep.reply('hello').text);
  check('v04-hello-variety', new Set(hellos).size === hellos.length,
    JSON.stringify(hellos));
  const thanks = [0, 1, 2].map(() => eRep.reply('ありがとう').text);
  check('v04-thanks-variety', new Set(thanks).size === thanks.length,
    JSON.stringify(thanks));

  // settings actually affect the engine
  const eShort = ComfyEngine.createEngine({ entries, settings: { answerLength: 'short' } });
  const eLong = ComfyEngine.createEngine({ entries, settings: { answerLength: 'detailed' } });
  const shortAns = eShort.reply('重力って何？').text;
  const longAns = eLong.reply('重力って何？').text;
  check('v04-answer-length', shortAns.length < longAns.length,
    `short=${shortAns.length} long=${longAns.length}`);
  const eSet = freshEngine();
  eSet.setSettings({ answerLength: 'short', language: 'english' });
  check('v04-set-settings', eSet.getSettings().answerLength === 'short' &&
    eSet.getSettings().language === 'en', JSON.stringify(eSet.getSettings()));
  const forcedEn = eSet.reply('富士山って何？').text;
  check('v04-language-en', /Mount Fuji/.test(forcedEn) &&
    !/[\u3040-\u30ff\u4e00-\u9fff]/.test(forcedEn), forcedEn);
  const eJa = ComfyEngine.createEngine({ entries, settings: { language: 'japanese' } });
  const forcedJa = eJa.reply('what is gravity?').text;
  check('v04-language-ja', /重力/.test(forcedJa), forcedJa);

  // developer-facing engine APIs
  const stats = e.stats();
  check('v04-stats-index', stats.total === entries.length && stats.indexTerms > 0,
    JSON.stringify(stats).slice(0, 160));
  const eLearn = freshEngine();
  eLearn.reply('私の好きな色は青だよ');
  check('v04-clear-learned', eLearn.clearLearned() === 1 &&
    eLearn.learnedList().length === 0, 'clearLearned failed');
  const dbg = e.reply('富士山の高さは？');
  check('v04-trace-entities', Array.isArray(dbg.trace.entities) &&
    dbg.trace.entities.length >= 1, JSON.stringify(dbg.trace.entities));

  // UI: cards without house, dark mode, settings, developer section
  const html = readFileSync((existsSync(join(here, '..', 'your_files', 'ComfyPrism_v1.1.1-alpha.html')) ? join(here, '..', 'your_files', 'ComfyPrism_v1.1.1-alpha.html') : join(here, 'ComfyPrism.html')), 'utf8');
  const cardQs = [...html.matchAll(/q: '([^']+)'/g)].map(m => m[1]);
  check('v04-cards-no-house', cardQs.length === 4 &&
    !cardQs.some(q => /house|ハウス/i.test(q)), JSON.stringify(cardQs));
  for (const present of ['data-theme', 'prefers-color-scheme', 'comfyprism.settings.v1',
      'Answer length', 'Streaming speed', 'Enter to send', 'Font size',
      'Developer', 'ComfySettings', '富士山の高さはどれくらい']) {
    check('v04-ui-present:' + present, html.includes(present), 'missing from built HTML');
  }
  check('v04-dark-css', /data-theme=.dark./.test(html), 'dark theme CSS missing');
  // dark mode is neutral charcoal, not navy: background/surface/text/line
  // variables are neutral grays (channel spread <= 8) and actually dark,
  // the old navy palette is gone from the dark block, light stays as-is,
  // and theme switching / system following / no-flash boot remain wired
  const darkBlock = (html.match(/:root\[data-theme="dark"\]\{([^}]*)\}/) || [])[1] || '';
  const darkVar = (name) => {
    const m = darkBlock.match(new RegExp('--' + name + ':(#[0-9A-Fa-f]{6})'));
    return m ? [1, 3, 5].map(i => parseInt(m[1].slice(i, i + 2), 16)) : null;
  };
  for (const name of ['paper', 'sidebar', 'surface', 'surface-hover', 'ink',
      'muted', 'placeholder', 'line', 'line-soft', 'user-bubble',
      'history-hover', 'code-bg', 'reasoning-bg',
      // accent surfaces are neutral too: switch, send, segmented, focus,
      // markers, cursor — no cobalt/navy anywhere in dark mode
      'accent', 'accent-hover', 'accent-fg', 'accent-text', 'accent-border',
      'accent-tint', 'switch-on', 'switch-off', 'switch-knob',
      'switch-knob-on', 'focus-ring', 'marker', 'marker-line', 'cursor',
      'copy-hover']) {
    const rgb = darkVar(name);
    check('v04-dark-neutral:' + name,
      !!rgb && Math.max(...rgb) - Math.min(...rgb) <= 8,
      JSON.stringify(rgb));
  }
  const paperRgb = darkVar('paper');
  check('v04-dark-paper-near-black',
    !!paperRgb && Math.max(...paperRgb) <= 0x1C, JSON.stringify(paperRgb));
  const inkRgb = darkVar('ink');
  check('v04-dark-ink-white',
    !!inkRgb && Math.min(...inkRgb) >= 0xE8, JSON.stringify(inkRgb));
  check('v04-dark-no-navy-palette',
    !/#0E1428|#121A33|#182242|#1D2A52|#22315E|#2A3766|#0B1735/.test(darkBlock),
    'old navy dark palette still present');
  // no cobalt value survives in ANY dark-scoped rule (variables or the
  // per-component overrides that used to recolor switch/send/segmented)
  const darkRules = [...html.matchAll(/:root\[data-theme="dark"\][^{]*\{([^}]*)\}/g)]
    .map(m => m[1]).join('\n');
  check('v04-dark-no-cobalt-anywhere',
    !/#1E3A7A|#12234D|#2E4A96|#3A5CAE|#8FB0E8/i.test(darkRules) &&
    !/:root\[data-theme="dark"\]\s*(#send|\.segmented|\.switch)/.test(html),
    'cobalt still present in a dark rule');
  // amber in dark is only the reasoning panel's left edge
  check('v04-dark-amber-only-reasoning-line',
    (darkBlock.match(/#E8A020/gi) || []).length === 1 &&
    darkBlock.includes('--reasoning-line:#E8A020'),
    'amber used beyond the reasoning line in dark');
  // switch ON (the reported screenshot): near-white track, near-black knob,
  // clearly distinct from the mid-gray OFF track with its white knob
  const switchOn = darkVar('switch-on'), knobOn = darkVar('switch-knob-on');
  const switchOff = darkVar('switch-off'), knobOff = darkVar('switch-knob');
  check('v04-dark-switch-on-neutral-contrast',
    !!switchOn && Math.min(...switchOn) >= 0xE8 &&
    !!knobOn && Math.max(...knobOn) <= 0x2A &&
    !!switchOff && Math.max(...switchOff) <= 0x55 &&
    !!knobOff && Math.min(...knobOff) >= 0xE8 &&
    html.includes('.switch input:checked + .slider{background:var(--switch-on);}') &&
    html.includes('background:var(--switch-knob-on);'),
    JSON.stringify({ switchOn, knobOn, switchOff, knobOff }));
  // send + segmented selected use the neutral accent pair in dark
  const accent = darkVar('accent'), accentFg = darkVar('accent-fg');
  check('v04-dark-accent-pair-contrast',
    !!accent && Math.min(...accent) >= 0xE8 &&
    !!accentFg && Math.max(...accentFg) <= 0x2A &&
    html.includes('background:var(--accent); color:var(--accent-fg);'),
    JSON.stringify({ accent, accentFg }));
  check('v04-light-unchanged',
    html.includes('--paper:#FFFDF8') && html.includes('--sidebar:#F6F0DF') &&
    html.includes('--ink:#1C2440') &&
    html.includes('--accent:#1E3A7A') && html.includes('--switch-on:#1E3A7A') &&
    html.includes('--switch-knob-on:#E8A020'),
    'light theme variables changed');
  check('v04-theme-wiring',
    html.includes("matchMedia('(prefers-color-scheme: dark)')") &&
    html.includes("setAttribute('data-theme'") &&
    html.includes('Apply the saved theme before first paint') &&
    html.includes('data-setting="theme"'),
    'theme switching / system / no-flash wiring missing');
  check('v04-dark-logo-outline',
    /:root\[data-theme="dark"\] \.logo-mark\{border-color:#3D3D3D;?\}/.test(html),
    'dark logo outline missing');
  // suggestion cards must actually work end to end
  const eCard = freshEngine();
  expect('v04-card-about', eCard, 'Who are you, and how do you work?',
    { includes: ['ComfyPrism'] });
  expect('v04-card-photosynthesis', eCard, 'Explain how photosynthesis works',
    { includes: ['Photosynthesis'] });
  expect('v04-card-reverse', eCard, 'Write a function that reverses a string',
    { intent: 'code', includes: ['reverseString'] });
  expect('v04-card-australia', eCard, 'What is the capital of Australia?',
    { includes: ['Canberra'] });
  expect('v04-card-fuji', eCard, '富士山の高さはどれくらい？',
    { includes: ['3,776'] });
  expect('v04-symbol-title', eCard, 'Array.prototype.mapとは',
    { includes: ['map'] });
  expect('v04-word-meaning', eCard, 'appleの意味は',
    { includes: ['りんご'] });
}


// --- rename to ComfyPrism: branding, logo, storage migration ---
{
  const html = readFileSync((existsSync(join(here, '..', 'your_files', 'ComfyPrism_v1.1.1-alpha.html')) ? join(here, '..', 'your_files', 'ComfyPrism_v1.1.1-alpha.html') : join(here, 'ComfyPrism.html')), 'utf8');
  for (const present of ['<title>ComfyPrism</title>', 'Message ComfyPrism…',
      'Offline Cognitive System', "I'm ComfyPrism",
      'rel="icon"', 'rel="apple-touch-icon"',
      'data:image/svg+xml,', 'data:image/png;base64,',
      'comfyprism.settings.v1', 'comfyprism.chats.v1', 'comfyprism.learned',
      "indexedDB.open('comfyprism'", 'LEGACY_KEYS', 'removeWithLegacy']) {
    check('rename-present:' + present, html.includes(present), 'missing from built HTML');
  }
  check('rename-no-old-display-name', !html.includes('ComfyMind'),
    'old display name still in built HTML');
  // lowercase old name may only appear in legacy storage-migration code
  const legacyHits = [...html.matchAll(/comfymind/g)].length;
  const allowedHits = [...html.matchAll(
    /comfymind\.(settings\.v1|chats\.v1|learned|showReasoning)|'comfymind'|\('comfymind'\)/g)].length;
  check('rename-legacy-only-in-migration', legacyHits === allowedHits && legacyHits > 0,
    `legacyHits=${legacyHits} allowed=${allowedHits}`);
  // inline logo svg present (prism + spectrum colors)
  check('rename-logo-inline', html.includes('#FF5A5A') && html.includes('#8B6FF0') &&
    (html.match(/<svg[^>]*viewBox="0 0 512 512"/g) || []).length >= 2,
    'inline logo svg missing');
  // official logo is B: black tile, thin prism geometry, amber apex dot,
  // continuous spectrum wedge; old A geometry must not remain in the app
  check('logo-b-official-inline',
    html.includes('fill="#0A0A12"') &&
    html.includes('points="256,132 146,388 366,388"') &&
    html.includes('points="321,284 503,300 503,316"') &&
    html.includes('cx="256" cy="132"') && html.includes('#FFB040'),
    'official B logo geometry missing from built HTML');
  check('logo-a-absent-from-app',
    !html.includes('points="252,118 138,382 366,382"') &&
    !html.includes('cx="197" cy="253"') &&
    !html.includes('fill="#1E3A7A"/><g clip-path'),
    'old A logo geometry still in built HTML');
  // favicon is the simplified small-size B variant (larger prism geometry)
  const faviconDecoded = decodeURIComponent(
    (html.match(/data:image\/svg\+xml,([^"]+)/) || [])[1] || '');
  check('logo-favicon-simple-b',
    faviconDecoded.includes('points="256,96 112,400 400,400"') &&
    faviconDecoded.includes('fill="#0A0A12"'),
    'favicon is not the simplified B variant');
  // black tile edge stays visible in both themes via the logo-mark border
  check('logo-mark-border', /\.logo-mark\{[^}]*border:1px solid var\(--line\)/.test(html),
    'logo-mark border missing');
  // self-introduction uses the new name in both languages
  const e = freshEngine();
  expect('rename-self-ja', e, '君の名前は？', { includes: ['ComfyPrism'], excludes: ['ComfyMind'] });
  expect('rename-self-en', e, 'who are you', { includes: ['ComfyPrism'], excludes: ['ComfyMind'] });
  // learned facts: legacy key is read, new key is written
  const mem = { 'comfymind.learned': JSON.stringify([
    { id: 'learned-x', title: '私の好きな色', keywords: ['私の好きな色'],
      body: '私の好きな色は青だよ。', triples: [], category: '学習' }]) };
  const storage = { get: k => mem[k], set: (k, v) => { mem[k] = v; } };
  const eLegacy = freshEngine(storage);
  check('rename-learned-legacy-read', eLegacy.learnedList().length === 1,
    `learned=${eLegacy.learnedList().length}`);
  eLegacy.reply('私の好きな食べ物は寿司だよ');
  check('rename-learned-new-key-written',
    typeof mem['comfyprism.learned'] === 'string' &&
    JSON.parse(mem['comfyprism.learned']).length === 2,
    JSON.stringify(Object.keys(mem)));
  // logo asset set exists with correct PNG dimensions
  const logoDir = existsSync(join(here, '..', 'your_files', 'comfyprism-logo')) ? join(here, '..', 'your_files', 'comfyprism-logo') : join(here, 'assets');
  const pngSize = (name) => {
    const b = readFileSync(join(logoDir, name));
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  };
  for (const name of ['comfyprism-logo.svg', 'comfyprism-logo-ui.svg',
      'comfyprism-favicon.svg', 'comfyprism-logo-dark.svg',
      'comfyprism-mark.svg', 'comfyprism-mark-light.svg',
      'comfyprism-logo-mono.svg', 'comfyprism-mark-mono.svg',
      'comfyprism-lockup.svg', 'comfyprism-lockup-dark.svg',
      'comfyprism-alt-a.svg', 'comfyprism-alt-a-512.png',
      'comfyprism-alt-c.svg', 'comfyprism-alt-c-512.png', 'favicon.ico',
      'comfyprism-logo-compare.png', 'comfyprism-logo-final.png',
      'comfyprism-lockup.png', 'comfyprism-lockup-dark.png',
      'comfyprism-mark-512.png', 'comfyprism-mark-light-512.png',
      'comfyprism-logo-mono-512.png', 'comfyprism-logo-dark-512.png']) {
    check('logo-exists:' + name, existsSync(join(logoDir, name)), 'missing logo file');
  }
  // B is the primary: primary SVG is the black-tile B geometry, A is only an
  // alternate file, and no stale alt-b files remain
  const primarySvg = readFileSync(join(logoDir, 'comfyprism-logo.svg'), 'utf8');
  const altASvg = readFileSync(join(logoDir, 'comfyprism-alt-a.svg'), 'utf8');
  check('logo-primary-is-b',
    primarySvg.includes('fill="#0A0A12"') &&
    primarySvg.includes('points="256,132 146,388 366,388"') &&
    primarySvg.includes('stroke="#3A3A3A"'),
    'primary logo SVG is not official B');
  check('logo-alt-a-kept',
    altASvg.includes('fill="#1E3A7A"') &&
    altASvg.includes('points="252,118 138,382 366,382"'),
    'alternate A logo not preserved');
  check('logo-no-stale-alt-b',
    !existsSync(join(logoDir, 'comfyprism-alt-b.svg')) &&
    !existsSync(join(logoDir, 'comfyprism-alt-b-512.png')),
    'stale alt-b files remain');
  // primary PNG is not the A render (different bytes from the alternate)
  check('logo-primary-png-not-a',
    !readFileSync(join(logoDir, 'comfyprism-logo-512.png'))
      .equals(readFileSync(join(logoDir, 'comfyprism-alt-a-512.png'))),
    'primary PNG identical to alternate A');
  for (const size of [512, 256, 128, 64, 32, 16]) {
    const [w, h] = pngSize(`comfyprism-logo-${size}.png`);
    check(`logo-png-${size}`, w === size && h === size, `${w}x${h}`);
  }
  const [aw, ah] = pngSize('apple-touch-icon.png');
  check('logo-apple-touch', aw === 180 && ah === 180, `${aw}x${ah}`);
  const [lw, lh] = pngSize('comfyprism-lockup.png');
  check('logo-lockup-size', lw === 1560 && lh === 512, `${lw}x${lh}`);
  const [dw, dh] = pngSize('comfyprism-lockup-dark.png');
  check('logo-lockup-dark-size', dw === 1560 && dh === 512, `${dw}x${dh}`);
  for (const name of ['comfyprism-mark-512.png', 'comfyprism-mark-light-512.png',
      'comfyprism-logo-mono-512.png', 'comfyprism-logo-dark-512.png',
      'comfyprism-alt-a-512.png', 'comfyprism-alt-c-512.png']) {
    const [w, h] = pngSize(name);
    check('logo-png512:' + name, w === 512 && h === 512, `${w}x${h}`);
  }
  const readme = readFileSync(join(here, 'README.md'), 'utf8');
  check('rename-readme', readme.includes('ComfyPrism') && !readme.includes('ComfyMind'),
    'README still uses old name');
}


// --- v0.5: tone, self-knowledge, profile, slang, .prism, favicon, shell ---
{
  const entries = KnowledgeData.entries;
  check('v05-knowledge-grew', entries.length >= 5880, `entries=${entries.length}`);
  check('v05-self-knowledge-entries',
    entries.filter(e => e.category === 'ComfyPrism').length >= 16,
    `self=${entries.filter(e => e.category === 'ComfyPrism').length}`);

  // default tone is polite Japanese (no tameguchi markers) from turn one
  const eTone = freshEngine();
  for (const q of ['こんにちは', '自己紹介して', 'ありがとう', '疲れた', '富士山の高さは？',
      '量子コンピュータの誤り訂正符号の閾値は？', '配列をソートするコードを書いて']) {
    const r = eTone.reply(q);
    check('v05-polite-default:' + q,
      !/だよ。|だね。|俺は|そっち|やあ。/.test(r.text) && r.trace.tone === 'polite',
      `tone=${r.trace.tone} text=${r.text.slice(0, 100)}`);
  }
  // casual user speech gradually softens auto tone
  const eCasual = freshEngine();
  eCasual.reply('やっほー');
  eCasual.reply('まじか、すごいじゃん');
  eCasual.reply('草、わろた');
  const softened = eCasual.reply('ありがと');
  check('v05-tone-adapts', ['friendly', 'casual'].includes(softened.trace.tone),
    `tone=${softened.trace.tone}`);
  // pinned tone settings win over adaptation
  const ePolite = ComfyEngine.createEngine({ entries, settings: { tone: 'polite' } });
  ePolite.reply('やっほー、まじか');
  check('v05-tone-pinned-polite', ePolite.reply('こんにちは').trace.tone === 'polite',
    'pinned polite not honored');
  const eCasualSet = ComfyEngine.createEngine({ entries, settings: { tone: 'casual' } });
  check('v05-tone-pinned-casual', eCasualSet.reply('こんにちは').trace.tone === 'casual',
    'pinned casual not honored');
  const eToneSet = freshEngine();
  eToneSet.setSettings({ tone: 'friendly' });
  check('v05-tone-set-settings', eToneSet.getSettings().tone === 'friendly',
    JSON.stringify(eToneSet.getSettings()));

  // self-knowledge: 20+ questions, Japanese + English, all answered as chat
  const eSelf = freshEngine();
  const selfJa = [
    ['自己紹介して', 'ComfyPrism'], ['あなたは誰？', 'ComfyPrism'],
    ['名前の由来は？', 'プリズム'], ['ロゴの意味は？', '琥珀'],
    ['作ったのは誰？', 'TheComfyProject'], ['何歳？', 'v1.1.1-alpha'],
    ['ChatGPTと何が違うの？', 'LLM'], ['どうやって動いてるの？', 'BM25'],
    ['何ができるの？', '比較'], ['できないことは？', '知らない'],
    ['プライバシーは大丈夫？', 'ブラウザ'], ['オフラインなの？', 'オフライン'],
    ['感情はある？', '感情'], ['疲れる？', '疲れ'],
    ['好きなものは？', '好み'], ['どこに住んでるの？', '場所'],
    ['何語を話せる？', '英語'], ['知識いくつ持ってる？', '件'],
    ['今の設定は？', '口調'], ['バージョンは？', '1.1.1-alpha'],
    ['コードは書ける？', 'パターン'], ['目的は何？', '目的'],
  ];
  for (const [q, inc] of selfJa) {
    const r = eSelf.reply(q);
    check('v05-self-ja:' + q, r.intent !== 'unknown' && r.text.includes(inc),
      `intent=${r.intent} text=${r.text.slice(0, 100)}`);
  }
  const selfEn = [
    ['who are you', 'ComfyPrism'], ['introduce yourself', 'ComfyPrism'],
    ['why are you called ComfyPrism?', 'prism'], ['what does your logo mean?', 'amber'],
    ['who made you?', 'TheComfyProject'], ['how old are you?', '1.1.1-alpha'],
    ['are you an LLM?', 'LLM'], ['how do you work?', 'BM25'],
    ['what can you do?', 'compare'], ["what can't you do?", 'knowledge'],
    ['what about privacy?', 'browser'], ['are you offline?', 'offline'],
    ['do you have feelings?', 'feelings'], ['do you get tired?', 'tired'],
    ['what do you like?', 'preferences'], ['where do you live?', 'home'],
    ['how many knowledge entries do you have?', 'entries'],
    ['what version are you?', '1.1.1-alpha'], ['can you write code?', 'patterns'],
  ];
  for (const [q, inc] of selfEn) {
    const r = eSelf.reply(q);
    check('v05-self-en:' + q, r.intent !== 'unknown' &&
      r.text.toLowerCase().includes(inc.toLowerCase()) &&
      !/[\u3040-\u30ff\u4e00-\u9fff]/.test(r.text),
      `intent=${r.intent} text=${r.text.slice(0, 100)}`);
  }
  // self-introduction varies across repeats
  const intros = [0, 1, 2, 3].map(() => eSelf.reply('自己紹介して').text);
  check('v05-intro-variety', new Set(intros).size >= 3, JSON.stringify(intros.map(t => t.slice(0, 30))));

  // profile memory across turns + persistence
  const memP = {};
  const storageP = { get: k => memP[k], set: (k, v) => { memP[k] = v; } };
  const eProf = freshEngine(storageP);
  eProf.reply('私の名前はタロウです');
  expect('v05-profile-name', eProf, '私の名前は？', { includes: ['タロウ'] });
  eProf.reply('映画が好きです');
  eProf.reply('京都に住んでいます');
  eProf.reply('私の趣味は読書です');
  expect('v05-profile-likes', eProf, '何が好きって言った？', { includes: ['映画'] });
  expect('v05-profile-about-me', eProf, '私のこと覚えてる？',
    { includes: ['タロウ', '京都', '読書'] });
  const eProfReload = freshEngine(storageP);
  expect('v05-profile-persisted', eProfReload, '私の名前は？', { includes: ['タロウ'] });
  const eProfEn = freshEngine();
  eProfEn.reply('my name is Alex');
  eProfEn.reply('I like jazz');
  expect('v05-profile-en-name', eProfEn, 'what is my name?', { includes: ['Alex'] });
  expect('v05-profile-en-likes', eProfEn, 'what do i like?', { includes: ['jazz'] });

  // context continuation + correction + games
  const eCtx = freshEngine();
  eCtx.reply('重力って何？');
  expect('v05-follow-sorede', eCtx, 'それで？', { intent: 'followup' });
  expect('v05-follow-example', eCtx, '例えば？', { intent: 'followup' });
  expect('v05-correction', eCtx, '違う', { intent: 'chat', includes: ['すみません'] });
  expect('v05-joke', eCtx, 'ジョーク言って', { intent: 'chat' });
  const eRiddle = freshEngine();
  eRiddle.reply('なぞなぞ出して');
  const riddleAns = eRiddle.reply('時計');
  check('v05-riddle', riddleAns.text.includes('正解'), riddleAns.text);
  const eShiri = freshEngine();
  eShiri.reply('しりとりしよう');
  const shiri = eShiri.reply('ごりら');
  check('v05-shiritori', shiri.text.includes('らくだ'), shiri.text);
  expect('v05-recommend', freshEngine(), '映画のおすすめは？', { intent: 'opinion' });
  expect('v05-recommend-en', freshEngine(), 'recommend a movie', { intent: 'opinion' });

  // slang: Japanese 15+, English 15+, none may fall into unknown
  const eSlang = freshEngine();
  const slangJa = ['やっほー', 'やっほーー', 'おっす', 'ちわ', 'ども', 'あざす',
    'ありがと', 'りょ', 'おっけー', 'まじか', 'すごーい', 'えぐい', '草', 'わろた',
    'なるほどね', 'へー', 'いいね', '最高', 'ねむ', 'はらへった', 'ひま', '暇すぎ',
    'おつ', 'だるい', 'めんどい', 'うれしい', 'たのしい', 'w', 'www', '😂'];
  for (const q of slangJa) {
    const r = eSlang.reply(q);
    check('v05-slang-ja:' + q, r.intent !== 'unknown' && r.text.length > 2,
      `intent=${r.intent} text=${r.text.slice(0, 80)}`);
  }
  const slangEn = ['how are u', 'how r u', 'hows it going', 'whats up', "what's up",
    'sup', 'yo', 'heya', 'hiya', 'thx', 'thanks a lot', 'idk', 'dunno', 'lol',
    'lmao', 'omg', 'cool', 'awesome', 'nice', 'yep', 'yeah', 'nah', 'nope', 'okie',
    'alright', 'im tired', 'so sleepy', 'hungry af', 'btw hello'];
  for (const q of slangEn) {
    const r = eSlang.reply(q);
    check('v05-slang-en:' + q, r.intent !== 'unknown' && r.text.length > 2 &&
      !/[\u3040-\u30ff\u4e00-\u9fff]/.test(r.text),
      `intent=${r.intent} text=${r.text.slice(0, 80)}`);
  }
  check('v05-slang-how-are-u-intent',
    freshEngine().reply('how are u').text.includes('knowledge entries'),
    'how are u not treated as how-are-you');

  // .prism backup: export -> wipe -> import round trip at the data layer
  const Prism = require(join(here, 'src/prism.js'));
  const data = {
    settings: { theme: 'dark', tone: 'casual', answerLength: 'short', language: 'ja',
      fontSize: 'large', streaming: false, showReasoning: true, enterToSend: false },
    chats: [{ id: 'c1', title: 'Test', createdAt: 1, messages: [
      { role: 'user', text: 'hello' }, { role: 'assistant', text: 'hi', intent: 'greeting' }] }],
    learned: [{ id: 'l1', title: '私の好きな色', keywords: ['私の好きな色'],
      body: '私の好きな色は青である。', triples: [['私の好きな色', 'である', '青']],
      category: '学習', attrs: {} }],
    profile: { name: 'タロウ', likes: ['映画'], favorites: { '食べ物': '寿司' } },
    packs: [{ name: 'pack.jsonl', importedAt: 2, entries: [
      { title: 'テスト用語', keywords: [], body: '検証用である。', triples: [], category: '追加パック', attrs: {} }] }],
    localStorage: { 'comfyprism.settings.v1': '{"theme":"dark"}', 'evil.key': 'x' },
  };
  const backup = Prism.createBackup(data, { exportedAt: '2026-12-16T17:48:00.000Z' });
  check('v05-prism-format', backup.format === 'comfyprism-backup' && backup.schema === 1 &&
    typeof backup.checksum === 'string', JSON.stringify(backup).slice(0, 120));
  check('v05-prism-filename', /\.prism$/.test(Prism.backupFilename(new Date(2026, 11, 16, 17, 48))),
    Prism.backupFilename(new Date(2026, 11, 16, 17, 48)));
  const parsed = Prism.parseBackup(JSON.stringify(backup));
  check('v05-prism-parse-ok', parsed.ok === true, JSON.stringify(parsed).slice(0, 160));
  if (parsed.ok) {
    const d = parsed.backup.data;
    check('v05-prism-roundtrip',
      d.settings.theme === 'dark' && d.settings.tone === 'casual' &&
      d.chats.length === 1 && d.chats[0].messages.length === 2 &&
      d.learned.length === 1 && d.profile.name === 'タロウ' &&
      d.packs.length === 1 && d.packs[0].entries.length === 1 &&
      !('evil.key' in d.localStorage),
      JSON.stringify(d).slice(0, 200));
    check('v05-prism-summary', parsed.summary.chats === 1 && parsed.summary.learned === 1 &&
      parsed.summary.packEntries === 1, JSON.stringify(parsed.summary));
    // restore into a fresh engine (simulating wiped browser data)
    const eRestored = freshEngine();
    eRestored.setLearned(d.learned);
    eRestored.setProfile(d.profile);
    eRestored.setPacks(d.packs);
    expect('v05-prism-restored-learned', eRestored, '私の好きな色は？', { includes: ['青'] });
    expect('v05-prism-restored-profile', eRestored, '私の名前は？', { includes: ['タロウ'] });
    expect('v05-prism-restored-pack', eRestored, 'テスト用語って何？', { includes: ['検証用'] });
  }
  check('v05-prism-reject-garbage', Prism.parseBackup('not json').ok === false, 'garbage accepted');
  check('v05-prism-reject-wrong-format',
    Prism.parseBackup(JSON.stringify({ format: 'other', schema: 1, data: {} })).ok === false,
    'wrong format accepted');
  check('v05-prism-reject-future-schema',
    Prism.parseBackup(JSON.stringify({ ...backup, schema: 99 })).ok === false,
    'future schema accepted');
  const tampered = JSON.parse(JSON.stringify(backup));
  tampered.data.profile.name = '別人';
  check('v05-prism-reject-tampered', Prism.parseBackup(JSON.stringify(tampered)).ok === false,
    'tampered backup accepted');
  const merged = Prism.mergeData(
    { settings: { theme: 'light' }, chats: [{ id: 'c0', title: 'Old', createdAt: 0, messages: [] }],
      learned: [], profile: { likes: ['音楽'] }, packs: [], localStorage: {} },
    backup.data);
  check('v05-prism-merge', merged.chats.length === 2 && merged.learned.length === 1 &&
    merged.profile.likes.includes('音楽') && merged.profile.likes.includes('映画') &&
    merged.settings.theme === 'dark', JSON.stringify(merged).slice(0, 200));
  // chat command triggers export action
  const backupReply = freshEngine().reply('バックアップして');
  check('v05-backup-chat-action', backupReply.action === 'export-backup',
    JSON.stringify(backupReply.action));
  const backupReplyEn = freshEngine().reply('export backup');
  check('v05-backup-chat-action-en', backupReplyEn.action === 'export-backup',
    JSON.stringify(backupReplyEn.action));

  // built HTML: favicon set, shell fixed, backup UI, tone setting
  const html = readFileSync((existsSync(join(here, '..', 'your_files', 'ComfyPrism_v1.1.1-alpha.html')) ? join(here, '..', 'your_files', 'ComfyPrism_v1.1.1-alpha.html') : join(here, 'ComfyPrism.html')), 'utf8');
  const pngLinks = [...html.matchAll(/<link rel="(?:shortcut )?icon" type="image\/png"[^>]*href="data:image\/png;base64,([^"]+)"/g)];
  check('v05-favicon-png-links', pngLinks.length >= 2, `png favicon links=${pngLinks.length}`);
  for (const [i, m] of pngLinks.entries()) {
    const buf = Buffer.from(m[1], 'base64');
    check('v05-favicon-png-signature:' + i,
      buf.length > 100 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47,
      `bytes=${buf.length}`);
  }
  const svgIcon = decodeURIComponent((html.match(/data:image\/svg\+xml,([^"]+)/) || [])[1] || '');
  check('v05-favicon-svg-valid', svgIcon.startsWith('<svg') && svgIcon.includes('viewBox="0 0 512 512"'),
    svgIcon.slice(0, 60));
  // logo beam starts at the left frame; spectrum ends at the right frame
  const beamXs = [...html.matchAll(/<line x1="(\d+)" y1="\d+" x2="\d+" y2="\d+" stroke="#FFF6E9"/g)]
    .map(m => Number(m[1]));
  check('v05-logo-beam-inside', beamXs.length >= 2 && beamXs.every(x => x >= 9 && x <= 40),
    `beam x1 values=${beamXs.join(',')}`);
  const wedgeXs = [...html.matchAll(/points="321,284 (\d+),\d+ \d+,\d+"/g)].map(m => Number(m[1]));
  check('v05-logo-spectrum-inside', wedgeXs.length >= 6 && wedgeXs.every(x => x <= 503),
    `wedge x values=${wedgeXs.join(',')}`);
  const logoDir = existsSync(join(here, '..', 'your_files', 'comfyprism-logo')) ? join(here, '..', 'your_files', 'comfyprism-logo') : join(here, 'assets');
  for (const name of ['comfyprism-logo.svg', 'comfyprism-logo-ui.svg', 'comfyprism-favicon.svg',
      'comfyprism-logo-dark.svg', 'comfyprism-logo-mono.svg', 'comfyprism-mark.svg',
      'comfyprism-lockup.svg']) {
    const svg = readFileSync(join(logoDir, name), 'utf8');
    const xs = [...svg.matchAll(/<line x1="(\d+)"/g)].map(m => Number(m[1]));
    check('v05-logo-asset-beam-inside:' + name, xs.every(x => x >= 9), `x1=${xs.join(',')}`);
  }
  // app shell: page never scrolls, only the conversation area does
  check('v05-shell-fixed',
    /html,body\{height:100%; overflow:hidden/.test(html) &&
    /height:100dvh; max-height:100dvh; overflow:hidden/.test(html) &&
    /position:fixed; inset:0/.test(html) &&
    /#scroll\{[^}]*overflow-y:auto; overflow-x:hidden/.test(html) &&
    /@media \(max-height:780px\)/.test(html),
    'shell scroll design missing');
  for (const present of ['Data &amp; backup', 'Export .prism', 'Import .prism',
      'backup-replace-btn', 'backup-merge-btn', 'data-setting="tone"',
      'ComfyPrismBackup', 'comfyprism.profile.v1', 'v1.1.1-alpha', 'Offline Cognitive System']) {
    check('v05-ui-present:' + present, html.includes(present), 'missing from built HTML');
  }
  check('v10alpha-no-old-version', !html.includes('v0.5') && !html.includes('0.5.0'),
    'old version string remains');
  check('v10alpha-tagline-case', !html.includes('offline cognitive system'),
    'lowercase tagline remains');
  check('v05-no-external-refs', !/https?:\/\//.test(html.replace(/<!--[\s\S]*?-->/g, '')),
    'external URL found');
}

console.log(`PASS ${pass} / FAIL ${fail} / TOTAL ${pass + fail}`);
for (const f of failures) console.log('FAIL:', f);
process.exit(fail ? 1 : 0);
