// ComfyPrism engine: retrieval + statistics + rules. No pretrained LLM weights.
// Pipeline: normalize -> dictionary longest-match + char n-gram tokenize ->
// BM25 over inverted index -> intent (Naive Bayes + rules) -> graph reasoning
// over triples -> template-varied generation with honest confidence.
const ComfyEngine = (() => {
  'use strict';
  const APP_VERSION = '1.1.1-alpha';

  const norm = (s) => String(s || '')
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .toLowerCase().replace(/\s+/g, '');
  // Spaced normalization keeps word boundaries. English matching must use
  // this: with spaces stripped and substring matching, the element symbol
  // "He" matched inside "hello" and the bot answered about helium (v0.1 bug).
  const normSpaced = (s) => String(s || '')
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .toLowerCase().replace(/\s+/g, ' ').trim();
  const isAsciiTerm = (s) => /^[a-z0-9][a-z0-9 .+#-]*$/.test(s);
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Whole-word match for ASCII terms in spaced text. Never substring.
  const wordBoundaryRe = (term) =>
    new RegExp('(^|[^a-z0-9])' + escapeRe(term) + '([^a-z0-9]|$)');
  // "Everest" should match "Mount Everest", "Fuji" -> "Mount Fuji", etc.
  const nameVariants = (raw) => {
    const out = [raw];
    const stripped = String(raw).replace(/^(Mount|Lake|River|the)\s+/i, '');
    if (stripped !== raw && stripped.length >= 3) out.push(stripped);
    return out;
  };
  // Index format version: bump when index construction semantics change,
  // so a cached index from an older build is never restored.
  const INDEX_VERSION = 1;
  // Fingerprint of everything the index is built from (entry text fields,
  // triples, categories, English layer, plus caller-supplied extras such as
  // the raw learned-facts storage string). Used to key the disposable
  // IndexedDB index cache: any change misses the cache and rebuilds.
  function indexFingerprint(lists, extras) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57, count = 0;
    const feed = (raw) => {
      const str = raw == null ? '' : String(raw);
      for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
      }
      h1 = Math.imul(h1 ^ 0x1f, 2654435761);
      h2 = Math.imul(h2 ^ 0x1f, 1597334677);
    };
    for (const list of lists || []) {
      for (const e of list || []) {
        if (!e) continue;
        count++;
        feed(e.title); feed(e.body); feed(e.category);
        for (const k of e.keywords || []) feed(k);
        for (const tr of e.triples || []) { feed(tr[0]); feed(tr[1]); feed(tr[2]); }
        if (e.en) {
          feed(e.en.t); feed(e.en.b);
          for (const a of e.en.a || []) feed(a);
          if (e.en.f) for (const [k, v] of Object.entries(e.en.f)) { feed(k); feed(v); }
        }
      }
    }
    for (const x of extras || []) feed(x);
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    const hex = (h2 >>> 0).toString(16).padStart(8, '0') +
      (h1 >>> 0).toString(16).padStart(8, '0');
    return 'idx' + INDEX_VERSION + ':' + count + ':' + hex;
  }
  function sanitizePackEntry(e, idOverride, fallbackId) {
    return { id: idOverride || e.id || fallbackId, title: String(e.title),
      keywords: Array.isArray(e.keywords) ? e.keywords.map(String) : [],
      body: String(e.body),
      triples: Array.isArray(e.triples)
        ? e.triples.filter(t => Array.isArray(t) && t.length === 3) : [],
      category: e.category ? String(e.category) : '追加パック',
      attrs: (e.attrs && typeof e.attrs === 'object') ? e.attrs : {},
      en: (e.en && typeof e.en === 'object') ? {
        t: e.en.t ? String(e.en.t) : null,
        b: e.en.b ? String(e.en.b) : null,
        a: Array.isArray(e.en.a) ? e.en.a.map(String) : [],
        f: (e.en.f && typeof e.en.f === 'object') ? e.en.f : undefined,
      } : undefined };
  }
  function sanitizePackEntries(packs) {
    const out = [];
    for (const pack of Array.isArray(packs) ? packs : [])
      for (const e of (pack && pack.entries) || []) {
        if (!e || !e.title || !e.body) continue;
        out.push(sanitizePackEntry(e, null, 'pack-' + out.length));
      }
    return out;
  }
  const EN_STOP = new Set(['the','a','an','is','are','was','were','be','been','am',
    'what','where','who','whom','when','why','how','which','whose','do','does','did',
    'can','could','will','would','should','you','your','yours','i','me','my','mine',
    'it','its','this','that','these','those','of','in','on','at','to','for','from',
    'with','and','or','but','if','then','than','tell','about','please','know','there',
    'here','have','has','had','get','got','make','made','much','many','more','most',
    'very','really','just','like','called','name','mean','means','meant']);
  function detectLang(text) {
    // Japanese question markers win even for ASCII-heavy queries like
    // "Array.prototype.mapとは" (otherwise misread as English).
    if (/とは|って何|ってなに|の意味|について|教えて/.test(String(text))) return 'ja';
    const jp = (String(text).match(/[ぁ-んァ-ヶ一-龥]/g) || []).length;
    const en = (String(text).match(/[a-zA-Z]/g) || []).length;
    if (en > 0 && jp === 0) return 'en';
    if (en > jp * 3 && en >= 4) return 'en';
    return 'ja';
  }

  const STOP = new Set(['は','が','を','に','の','と','も','へ','で','か','ね','よ','だ','です','ます',
    'って','とは','について','教えて','ください','何','なに','なん','どう','なぜ','なんで','いつ','どこ','だれ','誰',
    'これ','それ','あれ','この','その','あの','こと','もの','ため','から','まで','より','ほど','くらい','ある','いる','する','なる','できる']);

  // Keep spaces so English stays word-tokenized ("house music" must not
  // collapse into "housemusic"); Japanese runs are unaffected.
  // Manual run scan instead of regex match + per-run test: identical output,
  // measurably cheaper when indexing every entry at startup. `emit` receives
  // each gram; ngrams() collects them, countNgrams() folds them into a tf map
  // without building the intermediate array.
  function scanNgrams(text, emit) {
    const t = normSpaced(text).replace(/[、。？?！!・「」『』（）()]/g, '');
    const L = t.length;
    let i = 0;
    while (i < L) {
      const c = t.charCodeAt(i);
      const ascii = (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
      if (!ascii && c < 128) { i++; continue; }
      let j = i + 1;
      if (ascii) {
        while (j < L) {
          const d = t.charCodeAt(j);
          if (!((d >= 97 && d <= 122) || (d >= 48 && d <= 57))) break;
          j++;
        }
        emit(t.slice(i, j));
      } else {
        while (j < L && t.charCodeAt(j) >= 128) j++;
        const run = t.slice(i, j);
        if (run.length === 1) emit(run);
        else {
          for (let k = 0; k + 2 <= run.length; k++) emit(run.slice(k, k + 2));
          for (let k = 0; k + 3 <= run.length; k++) emit(run.slice(k, k + 3));
        }
      }
      i = j;
    }
  }
  function ngrams(text) {
    const out = [];
    scanNgrams(text, g => out.push(g));
    return out;
  }
  function countNgrams(text, tf, w) {
    scanNgrams(text, g => tf.set(g, (tf.get(g) || 0) + w));
  }

  // ---------- Naive Bayes intent classifier (char n-gram features) ----------
  const INTENT_EXAMPLES = {
    greeting: ['こんにちは','おはよう','こんばんは','やあ','元気ですか','はじめまして','よろしく'],
    fact: ['フランスの首都はどこ','富士山の高さは','水素の元素記号は','地球の直径は','いつ起きたの'],
    why: ['なぜ空は青いの','なんで地震が起きるの','どうして季節があるの','理由を教えて'],
    how: ['どうやって作るの','作り方を教えて','どうすれば上達する','手順を知りたい'],
    compare: ['どっちが大きい','AとBの違いは','どちらが速い','比べて教えて'],
    calc: ['3たす5は','12かける8','100割る4','計算して'],
    opinion: ['どう思う','どっちが好き','おすすめは','かっこいいと思う'],
    chat: ['疲れた','眠い','暇だな','ありがとう','すごいね','なるほど','へえ'],
    teach: ['覚えておいて','これはテストだよ','私の名前はタロウです'],
    recall: ['さっき教えたこと覚えてる','前に言ったこと思い出して'],
    definition: ['ハウスって何','変数とは','重力について教えて','DNAってなに'],
  };
  const nb = (() => {
    const docCount = {}, featCount = {}, totalFeat = {};
    let docs = 0; const vocab = new Set();
    for (const [intent, examples] of Object.entries(INTENT_EXAMPLES)) {
      docCount[intent] = examples.length; docs += examples.length;
      featCount[intent] = {}; totalFeat[intent] = 0;
      for (const ex of examples) for (const f of ngrams(ex)) {
        featCount[intent][f] = (featCount[intent][f] || 0) + 1;
        totalFeat[intent]++; vocab.add(f);
      }
    }
    return {
      classify(text) {
        const feats = ngrams(text);
        const scores = {};
        for (const intent of Object.keys(docCount)) {
          let s = Math.log(docCount[intent] / docs);
          for (const f of feats)
            s += Math.log(((featCount[intent][f] || 0) + 1) / (totalFeat[intent] + vocab.size));
          scores[intent] = s;
        }
        const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
        return { intent: ranked[0][0], ranked: ranked.slice(0, 3) };
      }
    };
  })();

  // ---------- Arithmetic parser (recursive descent, no eval) ----------
  function parseCalc(raw) {
    let expr = normSpaced(raw)
      .replace(/\bdivided by\b/g, '/').replace(/\bmultiplied by\b/g, '*')
      .replace(/\bplus\b/g, '+').replace(/\bminus\b/g, '-')
      .replace(/\btimes\b/g, '*').replace(/\bover\b/g, '/')
      .replace(/\bto the power of\b/g, '^')
      .replace(/\s+/g, '')
      .replace(/([0-9.]+)を([0-9.]+)で割る/g, '$1/$2')
      .replace(/([0-9.]+)に([0-9.]+)を足す/g, '$1+$2')
      .replace(/([0-9.]+)から([0-9.]+)を引く/g, '$1-$2')
      .replace(/([0-9.]+)に([0-9.]+)を掛ける/g, '$1*$2')
      .replace(/たす|足す|プラス/g, '+').replace(/ひく|引く|マイナス/g, '-')
      .replace(/かける|掛ける/g, '*').replace(/わる|割る/g, '/')
      .replace(/[×x]/g, '*').replace(/÷/g, '/').replace(/（/g, '(').replace(/）/g, ')')
      .replace(/の[0-9]+乗/g, m => '^' + m.slice(1, -1));
    const m = expr.match(/[(0-9][0-9+\-*/().%^ ]*[0-9)]|[0-9]/);
    if (!m) return null;
    expr = m[0].replace(/\s/g, '');
    if (!/[+\-*/%^]/.test(expr)) return null;
    let pos = 0; const steps = [];
    const peek = () => expr[pos];
    function parseExpr() {
      let v = parseTerm();
      while (peek() === '+' || peek() === '-') {
        const op = expr[pos++]; const r = parseTerm();
        const nv = op === '+' ? v + r : v - r;
        steps.push(`${fmt(v)} ${op} ${fmt(r)} = ${fmt(nv)}`); v = nv;
      }
      return v;
    }
    function parseTerm() {
      let v = parseFactor();
      while (peek() === '*' || peek() === '/' || peek() === '%') {
        const op = expr[pos++]; const r = parseFactor();
        if ((op === '/' || op === '%') && r === 0) throw new Error('zero-div');
        const nv = op === '*' ? v * r : op === '/' ? v / r : v % r;
        steps.push(`${fmt(v)} ${op === '*' ? '×' : op === '/' ? '÷' : '%'} ${fmt(r)} = ${fmt(nv)}`); v = nv;
      }
      return v;
    }
    function parseFactor() {
      let v = parseAtom();
      if (peek() === '^') { pos++; const r = parseFactor(); const nv = Math.pow(v, r);
        steps.push(`${fmt(v)} ^ ${fmt(r)} = ${fmt(nv)}`); v = nv; }
      return v;
    }
    function parseAtom() {
      if (peek() === '(') { pos++; const v = parseExpr();
        if (peek() !== ')') throw new Error('paren'); pos++; return v; }
      if (peek() === '-') { pos++; return -parseAtom(); }
      if (peek() === '+') { pos++; return parseAtom(); }
      const num = /^[0-9]*\.?[0-9]+/.exec(expr.slice(pos));
      if (!num) throw new Error('num');
      pos += num[0].length; return parseFloat(num[0]);
    }
    const fmt = (v) => Math.abs(v - Math.round(v)) < 1e-9
      ? String(Math.round(v)) : String(Math.round(v * 1e10) / 1e10);
    try {
      const value = parseExpr();
      if (pos !== expr.length || !isFinite(value)) return null;
      return { expr, value, steps, fmt };
    } catch (e) {
      if (e.message === 'zero-div') return { error: 'zero-div', expr };
      return null;
    }
  }

  function createEngine(opts) {
    const storage = opts.storage || null;
    const baseEntries = (opts.entries || []).slice();
    let entries = baseEntries.slice();
    let packEntries = sanitizePackEntries(opts.packs);
    let learned = [];
    let profile = {};
    if (storage) {
      try { profile = JSON.parse(storage.get('comfyprism.profile.v1') || '{}') || {}; }
      catch (e) { profile = {}; }
    }
    if (storage) {
      try { learned = JSON.parse(storage.get('comfyprism.learned') || storage.get('comfymind.learned') || '[]'); } catch (e) { learned = []; }
    }
    entries = baseEntries.concat(learned, packEntries);

    // ---- index ----
    // Candidate indexes: a query only ever tests dictionary terms / names
    // that could possibly match it, instead of scanning the whole dictionary
    // (13k terms) and every entry title/keyword (32k names) per question.
    // ASCII terms are keyed by their first word token (a whole-word match
    // implies that token appears in the query); non-ASCII terms by their
    // first two characters (a substring match implies that bigram appears).
    // Candidates are then checked with the exact original predicates and
    // processed in the original order, so results are unchanged.
    let postings, compactPostings, docNorm, byTitle, exactByName, byCategory;
    let dictAsciiByToken, dictJpByBigram, nameAsciiByToken, nameJpByBigram, dictTermCount = 0;
    let parentOf, causeFwd, causeBack, capitalTriples, elementBySymbol, entryByEnCapital;
    let indexGeneration = 0;
    const descRe = (d) => d.re || (d.re = wordBoundaryRe(d.spaced || d.term));
    function rebuild() {
      indexGeneration++;
      postings = new Map(); compactPostings = null; byTitle = new Map(); exactByName = new Map();
      byCategory = new Map();
      dictAsciiByToken = new Map(); dictJpByBigram = new Map();
      nameAsciiByToken = new Map(); nameJpByBigram = new Map();
      parentOf = new Map(); causeFwd = new Map(); causeBack = new Map();
      capitalTriples = []; elementBySymbol = new Map(); entryByEnCapital = new Map();
      const docLen = [];
      const dict = new Set();
      let nameOrder = 0;
      // Titles/keywords/aliases repeat a lot across entries (32,801 short
      // fields, 13,778 unique), so cache their analysis and n-grams for
      // the duration of this rebuild.
      const analyzeCache = new Map();
      const analyze = (raw) => {
        let a = analyzeCache.get(raw);
        if (!a) {
          const spaced = normSpaced(raw);
          a = { spaced, needle: spaced.replace(/ /g, ''), ascii: isAsciiTerm(spaced) };
          analyzeCache.set(raw, a);
        }
        return a;
      };
      const gramsCache = new Map();
      const countShort = (text, tf, w) => {
        let grams = gramsCache.get(text);
        if (!grams) { grams = ngrams(text); gramsCache.set(text, grams); }
        for (const g of grams) tf.set(g, (tf.get(g) || 0) + w);
      };
      const pushIndex = (map, key, value) => {
        const list = map.get(key);
        if (list) list.push(value); else map.set(key, [value]);
      };
      const addDict = (a) => {
        if (!a.spaced) return;
        // Short ASCII terms (element symbols like "he", "i", "k") never go
        // into the dictionary: substring/word matching them is what turned
        // "hello" into helium. They stay reachable via exact-token search.
        if (a.ascii && a.needle.length < 3) return;
        if (!a.ascii && a.needle.length < 2) return;
        dict.add(a.spaced);
      };
      // Name descriptors drive both the search title/keyword boost and
      // findEntities. Regexes compile lazily on first candidate check, so
      // startup does not pay for thousands of patterns nobody queries.
      const addName = (a, i, kind) => {
        if (!a.spaced) return;
        if (kind === 'name' && !exactByName.has(a.needle))
          exactByName.set(a.needle, entries[i]);
        if (a.ascii && a.needle.length < 3) return;
        const hitLen = a.ascii ? a.spaced.length
          : (a.needle.length >= 2 ? a.needle.length : 1);
        if (kind === 'keyword' && hitLen < 3) return;
        const d = { i, kind, order: nameOrder++, spaced: a.spaced,
          needle: a.needle, ascii: a.ascii, hitLen,
          entLen: a.ascii ? a.spaced.length : a.needle.length, re: null };
        if (a.ascii) pushIndex(nameAsciiByToken, a.spaced.match(/[a-z0-9]+/)[0], d);
        else pushIndex(nameJpByBigram,
          a.needle.length >= 2 ? a.needle.slice(0, 2) : a.needle, d);
      };
      entries.forEach((e, i) => {
        const titleA = analyze(e.title);
        byTitle.set(titleA.needle, e);
        const tf = new Map();
        countShort(e.title, tf, 4);
        for (const k of e.keywords || []) {
          countShort(k, tf, 3);
          const ka = analyze(k);
          addDict(ka);
          addName(ka, i, 'keyword');
        }
        addDict(titleA);
        addName(titleA, i, 'name');
        countNgrams(e.body, tf, 1);
        if (e.en) {
          if (e.en.t) {
            const enA = analyze(e.en.t);
            byTitle.set(enA.needle, e);
            countShort(e.en.t, tf, 4);
            addDict(enA);
            for (const v of nameVariants(e.en.t)) addName(analyze(v), i, 'name');
          }
          for (const a of e.en.a || []) {
            countShort(a, tf, 3);
            const aa = analyze(a);
            addDict(aa);
            addName(aa, i, 'name');
          }
          if (e.en.b) countNgrams(e.en.b, tf, 1);
          if (e.en.f) {
            for (const v of Object.values(e.en.f)) countShort(String(v), tf, 2);
            if (e.en.f.capital) {
              const key = norm(e.en.f.capital);
              if (!entryByEnCapital.has(key)) entryByEnCapital.set(key, e);
            }
          }
        }
        pushIndex(byCategory, e.category, i);
        for (const tr of e.triples || []) {
          const [subj, pred, obj] = tr;
          if ((pred === 'is-a' || pred === 'part-of') && !parentOf.has(subj))
            parentOf.set(subj, obj);
          if (pred === 'cause') {
            if (!causeFwd.has(subj)) causeFwd.set(subj, obj);
            if (!causeBack.has(obj)) causeBack.set(obj, subj);
          }
          if (pred === '元素記号' && !elementBySymbol.has(obj))
            elementBySymbol.set(obj, e);
          if (pred === '首都' || pred === '県庁所在地' || pred === '州都')
            capitalTriples.push({ s: subj, p: pred, o: obj, normO: norm(obj), e });
        }
        let len = 0;
        for (const [t, c] of tf) {
          len += c;
          // Flat [doc, tf, doc, tf, ...] posting lists: cheaper to build
          // and scan than a Map per term.
          let post = postings.get(t);
          if (!post) { post = []; postings.set(t, post); }
          post.push(i, c);
        }
        docLen.push(len);
      });
      const avgLen = docLen.reduce((a, b) => a + b, 0) / Math.max(1, docLen.length);
      const k1 = 1.2, b = 0.75;
      docNorm = docLen.map(len => k1 * (1 - b + b * len / avgLen));
      const terms = [...dict].sort((a, b2) => b2.length - a.length);
      dictTermCount = terms.length;
      compactifyPostings();
      let asciiOrder = 0, jpOrder = 0;
      for (const term of terms) {
        if (isAsciiTerm(term)) {
          const d = { term, order: asciiOrder++, re: null, grams: null };
          pushIndex(dictAsciiByToken, term.match(/[a-z0-9]+/)[0], d);
        } else {
          const needle = term.replace(/ /g, '');
          const d = { term, needle, order: jpOrder++, grams: null };
          pushIndex(dictJpByBigram, needle.slice(0, 2), d);
        }
      }
    }
    // Convert the Map-of-arrays postings built during rebuild into the
    // compact typed-array form and drop the Map. The Map form is fastest
    // to build, but at 15k entries it holds well over 100MB of small
    // arrays; the compact form is a few MB and searches just as fast.
    // Each (doc, tf) pair packs into one Uint32 (doc << 8 | tf) when it
    // fits; tf is a weighted gram count and stays far below 256.
    function compactifyPostings() {
      if (!postings) return;
      let packed = entries.length < 16777216;
      if (packed) {
        for (const post of postings.values()) {
          for (let i = 1; i < post.length; i += 2)
            if (post[i] > 255) { packed = false; break; }
          if (!packed) break;
        }
      }
      const termIndex = new Map();
      const offsets = new Int32Array(postings.size + 1);
      let total = 0, id = 0;
      for (const [term, post] of postings) {
        termIndex.set(term, id);
        total += packed ? post.length / 2 : post.length;
        offsets[++id] = total;
      }
      const data = packed ? new Uint32Array(total) : new Int32Array(total);
      id = 0;
      for (const post of postings.values()) {
        let pos = offsets[id++];
        if (packed) {
          for (let i = 0; i < post.length; i += 2)
            data[pos++] = (post[i] << 8) | post[i + 1];
        } else {
          for (let i = 0; i < post.length; i++) data[pos++] = post[i];
        }
      }
      compactPostings = { termIndex, offsets, data, packed };
      postings = null;
    }
    // Serialize the built index in a compact form (joined strings + typed
    // arrays, entry references as indices) so the UI can cache it in
    // IndexedDB and skip the rebuild on the next launch. A naive object
    // graph of the index is ~8.5MB and structured-cloning it costs almost
    // as much as rebuilding; typed arrays and single joined strings clone
    // as plain memory copies. The knowledge itself always comes from the
    // HTML; this cache is disposable and fingerprint-checked by the caller.
    const encodeStrings = (arr) => ({
      text: arr.join(''),
      lens: Int32Array.from(arr, (x) => x.length),
    });
    const decodeStrings = (enc) => {
      const out = new Array(enc.lens.length);
      let pos = 0;
      for (let i = 0; i < enc.lens.length; i++) {
        out[i] = enc.text.slice(pos, pos + enc.lens[i]);
        pos += enc.lens[i];
      }
      return out;
    };
    // Candidate map (key -> descriptors) as keys + offsets + descriptor
    // strings + flat numeric fields.
    const encodeCand = (map, getString, getNums) => {
      const keys = [], strings = [], nums = [], offsets = [0];
      for (const [key, list] of map) {
        keys.push(key);
        for (const d of list) { strings.push(getString(d)); nums.push(...getNums(d)); }
        offsets.push(strings.length);
      }
      return { keys: encodeStrings(keys), offsets: Int32Array.from(offsets),
        strings: encodeStrings(strings), nums: Int32Array.from(nums) };
    };
    const decodeCand = (enc, stride, makeDesc) => {
      const keys = decodeStrings(enc.keys);
      const strings = decodeStrings(enc.strings);
      const map = new Map();
      for (let k = 0; k < keys.length; k++) {
        const list = [];
        for (let i = enc.offsets[k]; i < enc.offsets[k + 1]; i++)
          list.push(makeDesc(strings[i], enc.nums, i * stride));
        map.set(keys[k], list);
      }
      return map;
    };
    const encodeEntryMap = (map, entryIndex) => {
      const keys = [], idx = [];
      for (const [k, e] of map) { keys.push(k); idx.push(entryIndex.get(e)); }
      return { keys: encodeStrings(keys), idx: Int32Array.from(idx) };
    };
    const decodeEntryMap = (enc) => {
      const keys = decodeStrings(enc.keys);
      const map = new Map();
      for (let i = 0; i < keys.length; i++) map.set(keys[i], entries[enc.idx[i]]);
      return map;
    };
    const encodeStringMap = (map) => ({
      keys: encodeStrings([...map.keys()]),
      vals: encodeStrings([...map.values()]),
    });
    const decodeStringMap = (enc) => {
      const keys = decodeStrings(enc.keys), vals = decodeStrings(enc.vals);
      const map = new Map();
      for (let i = 0; i < keys.length; i++) map.set(keys[i], vals[i]);
      return map;
    };
    function exportIndex() {
      const entryIndex = new Map(entries.map((e, i) => [e, i]));
      let postingsEnc;
      if (compactPostings) {
        postingsEnc = {
          terms: encodeStrings([...compactPostings.termIndex.keys()]),
          offsets: compactPostings.offsets.slice(),
          data: compactPostings.data.slice(),
          packed: compactPostings.packed,
        };
      } else {
        // Pack each (doc, tf) pair into one Uint32 (doc << 8 | tf) when
        // it fits; tf is a weighted gram count and stays far below 256
        // in practice. Falls back to flat Int32 pairs if it ever does not.
        const terms = [], offsets = [0], data = [];
        let packed = entries.length < 16777216;
        for (const [term, post] of postings) {
          terms.push(term);
          if (packed) {
            for (let i = 0; i < post.length; i += 2) {
              if (post[i + 1] > 255) { packed = false; break; }
              data.push((post[i] << 8) | post[i + 1]);
            }
            if (!packed) { data.length = 0; offsets.length = 1; }
          }
          if (!packed) {
            // rebuild offsets/data unpacked from scratch
            terms.length = 0; offsets.length = 1; data.length = 0;
            for (const [t2, post2] of postings) {
              terms.push(t2);
              for (const n of post2) data.push(n);
              offsets.push(data.length);
            }
            break;
          }
          offsets.push(data.length);
        }
        postingsEnc = { terms: encodeStrings(terms),
          offsets: Int32Array.from(offsets),
          data: packed ? Uint32Array.from(data) : Int32Array.from(data),
          packed };
      }
      const nameNums = (d) => [d.i, d.kind === 'keyword' ? 1 : 0, d.order,
        d.ascii ? 1 : 0, d.hitLen, d.entLen];
      const catKeys = [], catOffsets = [0], catIdx = [];
      for (const [cat, list] of byCategory) {
        catKeys.push(cat);
        for (const i of list) catIdx.push(i);
        catOffsets.push(catIdx.length);
      }
      return {
        v: INDEX_VERSION,
        dictTermCount,
        docNorm: Float64Array.from(docNorm),
        postings: postingsEnc,
        dictAscii: encodeCand(dictAsciiByToken, d => d.term, d => [d.order]),
        dictJp: encodeCand(dictJpByBigram, d => d.term, d => [d.order]),
        nameAscii: encodeCand(nameAsciiByToken, d => d.spaced, nameNums),
        nameJp: encodeCand(nameJpByBigram, d => d.spaced, nameNums),
        byTitle: encodeEntryMap(byTitle, entryIndex),
        exactByName: encodeEntryMap(exactByName, entryIndex),
        byCategory: { keys: encodeStrings(catKeys),
          offsets: Int32Array.from(catOffsets), idx: Int32Array.from(catIdx) },
        parentOf: encodeStringMap(parentOf),
        causeFwd: encodeStringMap(causeFwd),
        causeBack: encodeStringMap(causeBack),
        capitalTriples: capitalTriples.map(c => ({ s: c.s, p: c.p, o: c.o,
          normO: c.normO, i: entryIndex.get(c.e) })),
        elementBySymbol: encodeEntryMap(elementBySymbol, entryIndex),
        entryByEnCapital: encodeEntryMap(entryByEnCapital, entryIndex),
      };
    }
    function restoreIndex(data) {
      try {
        if (!data || data.v !== INDEX_VERSION) return false;
        if (!ArrayBuffer.isView(data.docNorm) ||
            data.docNorm.length !== entries.length) return false;
        if (!data.postings || !ArrayBuffer.isView(data.postings.data) ||
            !data.postings.terms || typeof data.postings.terms.text !== 'string')
          return false;
        const terms = decodeStrings(data.postings.terms);
        const termIndex = new Map();
        for (let i = 0; i < terms.length; i++) termIndex.set(terms[i], i);
        postings = null;
        compactPostings = { termIndex, offsets: data.postings.offsets,
          data: data.postings.data, packed: !!data.postings.packed };
        docNorm = data.docNorm;
        dictAsciiByToken = decodeCand(data.dictAscii, 1,
          (term, nums, o) => ({ term, order: nums[o] }));
        dictJpByBigram = decodeCand(data.dictJp, 1,
          (term, nums, o) => ({ term, needle: term.replace(/ /g, ''), order: nums[o] }));
        const makeName = (spaced, nums, o) => ({ i: nums[o],
          kind: nums[o + 1] ? 'keyword' : 'name', order: nums[o + 2],
          spaced, needle: spaced.replace(/ /g, ''), ascii: !!nums[o + 3],
          hitLen: nums[o + 4], entLen: nums[o + 5] });
        nameAsciiByToken = decodeCand(data.nameAscii, 6, makeName);
        nameJpByBigram = decodeCand(data.nameJp, 6, makeName);
        byTitle = decodeEntryMap(data.byTitle);
        exactByName = decodeEntryMap(data.exactByName);
        {
          const cats = decodeStrings(data.byCategory.keys);
          byCategory = new Map();
          for (let k = 0; k < cats.length; k++)
            byCategory.set(cats[k],
              [...data.byCategory.idx.slice(data.byCategory.offsets[k],
                data.byCategory.offsets[k + 1])]);
        }
        parentOf = decodeStringMap(data.parentOf);
        causeFwd = decodeStringMap(data.causeFwd);
        causeBack = decodeStringMap(data.causeBack);
        capitalTriples = data.capitalTriples.map(c => ({ s: c.s, p: c.p,
          o: c.o, normO: c.normO, e: entries[c.i] }));
        elementBySymbol = decodeEntryMap(data.elementBySymbol);
        entryByEnCapital = decodeEntryMap(data.entryByEnCapital);
        dictTermCount = data.dictTermCount || 0;
        return true;
      } catch (e) {
        return false;
      }
    }
    if (!(opts.prebuiltIndex && restoreIndex(opts.prebuiltIndex))) rebuild();

    // Descriptors that could match this query, via the candidate indexes.
    function asciiCandidates(map, tSpaced, out) {
      const tokens = tSpaced.match(/[a-z0-9]+/g) || [];
      for (const token of new Set(tokens)) {
        const list = map.get(token);
        if (list) for (const d of list) out.add(d);
      }
      return out;
    }
    function jpCandidates(map, t, out, singleChar) {
      const seen = new Set();
      for (let i = 0; i < t.length; i++) {
        if (singleChar && !seen.has(t[i])) {
          seen.add(t[i]);
          const list = map.get(t[i]);
          if (list) for (const d of list) out.add(d);
        }
        if (i + 2 <= t.length) {
          const key = t.slice(i, i + 2);
          if (seen.has(key)) continue;
          seen.add(key);
          const list = map.get(key);
          if (list) for (const d of list) out.add(d);
        }
      }
      return out;
    }
    function nameCandidates(t, tSpaced) {
      const out = new Set();
      asciiCandidates(nameAsciiByToken, tSpaced, out);
      jpCandidates(nameJpByBigram, t, out, true);
      return out;
    }

    function tokenize(text) {
      const t = norm(text);
      const tSpaced = normSpaced(text);
      const terms = new Map();
      const bump = (term, w) => terms.set(term, (terms.get(term) || 0) + w);
      // ASCII dictionary terms: whole-word match only (word boundaries).
      const asciiCands = [...asciiCandidates(dictAsciiByToken, tSpaced, new Set())]
        .sort((a, b) => a.order - b.order);
      for (const d of asciiCands) {
        if (descRe(d).test(tSpaced)) {
          bump(d.term, 3);
          if (!d.grams) d.grams = ngrams(d.term).filter(g => !EN_STOP.has(g));
          for (const g of d.grams) bump(g, 1);
        }
      }
      // Japanese dictionary longest-match (greedy, longest terms first;
      // candidate order preserves the original dictionary order exactly)
      const jpCands = [...jpCandidates(dictJpByBigram, t, new Set(), false)]
        .sort((a, b) => a.order - b.order);
      const consumed = new Array(t.length).fill(false);
      for (const d of jpCands) {
        const needle = d.needle;
        let idx = t.indexOf(needle);
        while (idx >= 0) {
          let free = true;
          for (let i = idx; i < idx + needle.length; i++) if (consumed[i]) { free = false; break; }
          if (free) {
            for (let i = idx; i < idx + needle.length; i++) consumed[i] = true;
            bump(needle, 3);
            if (!d.grams) d.grams = ngrams(d.term);
            for (const g of d.grams) bump(g, 1);
          }
          idx = t.indexOf(needle, idx + 1);
        }
      }
      for (const g of ngrams(text))
        if (!STOP.has(g) && !EN_STOP.has(g)) bump(g, 1);
      return terms;
    }

    function search(text, limit) {
      const q = tokenize(text);
      const scores = new Map();
      const N = entries.length, k1 = 1.2;
      for (const [term, qw] of q) {
        let post, start, end;
        if (compactPostings) {
          const id = compactPostings.termIndex.get(term);
          if (id === undefined) continue;
          post = compactPostings.data;
          start = compactPostings.offsets[id];
          end = compactPostings.offsets[id + 1];
        } else {
          post = postings.get(term);
          if (!post) continue;
          start = 0; end = post.length;
        }
        const packed = compactPostings && compactPostings.packed;
        const df = packed ? (end - start) : (end - start) / 2;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        for (let p = start; p < end; p += packed ? 1 : 2) {
          const doc = packed ? post[p] >>> 8 : post[p];
          const tf = packed ? post[p] & 255 : post[p + 1];
          const denom = tf + docNorm[doc];
          scores.set(doc, (scores.get(doc) || 0) + qw * idf * tf * (k1 + 1) / denom);
        }
      }
      // Exact title / keyword containment boost. ASCII names match on word
      // boundaries only, never as substrings. Only candidate names are
      // tested; per entry the earliest matching name wins, as before, and
      // boosts are applied in entry order so score ties break identically.
      const t = norm(text);
      const tSpaced = normSpaced(text);
      const titleHit = new Map(); // entry index -> {order, hit}
      const keywordHit = new Set();
      for (const d of nameCandidates(t, tSpaced)) {
        const matched = d.ascii ? descRe(d).test(tSpaced)
          : d.needle.length >= 2 ? t.includes(d.needle)
          : singleTitleAt(t, d.needle) >= 0;
        if (!matched) continue;
        if (d.kind === 'keyword') { keywordHit.add(d.i); continue; }
        const prev = titleHit.get(d.i);
        if (!prev || d.order < prev.order) titleHit.set(d.i, { order: d.order, hit: d.hitLen });
      }
      const boosted = [...new Set([...titleHit.keys(), ...keywordHit])]
        .sort((a, b) => a - b);
      for (const i of boosted) {
        const th = titleHit.get(i);
        if (th) scores.set(i, (scores.get(i) || 0) + 12 + th.hit);
        else scores.set(i, (scores.get(i) || 0) + 4);
      }
      return [...scores.entries()]
        .map(([i, score]) => ({ entry: entries[i], score }))
        .sort((a, b2) => b2.score - a.score)
        .slice(0, limit || 5);
    }

    const singleTitleAt = (t, title) => {
      // 1文字タイトルは、前後が漢字でない位置にあるときだけ実体とみなす（何月の月などを除外）
      let idx = t.indexOf(title);
      while (idx >= 0) {
        const before = idx > 0 ? t[idx - 1] : '';
        const after = idx + 1 < t.length ? t[idx + 1] : '';
        if (!/[一-龥]/.test(before) && !/[一-龥]/.test(after)) return idx;
        idx = t.indexOf(title, idx + 1);
      }
      return -1;
    };
    function findEntities(text) {
      const t = norm(text);
      const tSpaced = normSpaced(text);
      const bestByEntry = new Map();
      for (const d of nameCandidates(t, tSpaced)) {
        if (d.kind !== 'name') continue;
        let idx = -1;
        if (d.ascii) {
          const m = descRe(d).exec(tSpaced);
          if (m) idx = m.index + m[1].length;
        } else {
          idx = d.needle.length >= 2 ? t.indexOf(d.needle) : singleTitleAt(t, d.needle);
        }
        if (idx < 0) continue;
        const prev = bestByEntry.get(d.i);
        if (!prev || d.entLen > prev.len ||
            (d.entLen === prev.len && d.order < prev.order))
          bestByEntry.set(d.i, { e: entries[d.i], i: d.i, idx, len: d.entLen, order: d.order });
      }
      // Entry order first, then stable longest-first, as the full scan did.
      const cands = [...bestByEntry.values()].sort((a, b) => a.i - b.i);
      cands.sort((a, b) => b.len - a.len);
      const found = [];
      const used = []; // spans in the spaced text (JP spans approximated by index)
      for (const c of cands) {
        if (used.some(([s, en]) => c.idx < en && c.idx + c.len > s)) continue;
        used.push([c.idx, c.idx + c.len]);
        found.push(c.e);
      }
      return found;
    }
    const enName = (title) => {
      const e = byTitle.get(norm(title));
      if (e && e.en && e.en.t) return e.en.t;
      return isAsciiTerm(normSpaced(title)) ? title : null;
    };
    const enChain = (titles) => titles.map(enName).filter(Boolean);

    // ---- knowledge graph ----
    // First-match graph edges are indexed in rebuild() (parentOf / causeFwd /
    // causeBack); walking a chain is a map lookup per step instead of
    // rescanning every triple in the knowledge base per step.
    function ancestors(title) {
      const chain = [title]; const seen = new Set([title]);
      let cur = title;
      for (let depth = 0; depth < 6; depth++) {
        const next = parentOf.get(cur);
        if (next === undefined || seen.has(next)) break;
        chain.push(next); seen.add(next); cur = next;
      }
      return chain;
    }
    function causeChain(title, direction) {
      const chain = []; const seen = new Set([title]);
      let cur = title;
      for (let depth = 0; depth < 5; depth++) {
        const next = direction === 'back' ? causeBack.get(cur) : causeFwd.get(cur);
        if (next === undefined || seen.has(next)) break;
        chain.push(next); seen.add(next); cur = next;
      }
      return chain;
    }

    // ---- conversation state ----
    const state = { lastEntry: null, lastEntities: [], turn: 0, saidIds: new Set(),
      userName: profile.name || null, lang: 'ja', recentLines: [], casualScore: 0,
      lastUserText: null, lastAnswerText: null, pendingRiddle: null, shiritori: null,
      topicHistory: [],
      contextProvider: null,
      settings: (() => {
        const merged = Object.assign({ answerLength: 'balanced', language: 'auto', tone: 'auto' },
          (opts && opts.settings) || {});
        if (merged.language === 'english') merged.language = 'en';
        if (merged.language === 'japanese') merged.language = 'ja';
        return merged;
      })() };
    // Anti-repetition: never serve the same canned line twice in a row, and
    // avoid lines used recently in this session when alternatives exist.
    const pick = (arr, seedStr) => {
      const fresh = arr.filter(x => x === '' || !state.recentLines.includes(x));
      const pool = fresh.length ? fresh : arr;
      let h = 0; const s = String(seedStr) + state.turn + state.recentLines.length;
      for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
      const chosen = pool[h % pool.length];
      if (chosen !== '') {
        state.recentLines.push(chosen);
        if (state.recentLines.length > 60) state.recentLines.splice(0, state.recentLines.length - 60);
      }
      return chosen;
    };
    const answerLen = () => state.settings.answerLength || 'balanced';
    const sentences = (body) => body.split('。').map(s => s.trim()).filter(Boolean).map(s => s + '。');

    function persistLearned() {
      if (storage) storage.set('comfyprism.learned', JSON.stringify(learned));
    }
    function persistProfile() {
      if (storage) storage.set('comfyprism.profile.v1', JSON.stringify(profile));
    }
    function syncEntries() {
      entries = baseEntries.concat(learned, packEntries);
      rebuild();
    }

    function composeAnswer(entry, intent, query, trace) {
      const parts = [];
      const len = answerLen();
      const lead = pick(['', '', '', 'うん、', '知ってる範囲だと、', 'えっとね、'], query);
      const body = sentences(entry.body);
      if (intent === 'how') {
        parts.push(pick([`${entry.title}について、手順や要点として整理するとこうなる。`,
          `${entry.title}の進め方だね。要点はこんな感じ。`,
          `やり方としては、${entry.title}はこう組み立てるのが基本になる。`], query + 'how'));
        (len === 'short' ? body.slice(0, 2) : body)
          .forEach((s, i) => parts.push(pick([`${i + 1}つ目、`, `${i + 1}. `, ''], query + 'n' + i) + s));
      } else if (intent === 'why') {
        const back = causeChain(entry.title, 'back');
        if (back.length) {
          const chain = [...back].reverse().concat(entry.title);
          parts.push(pick([`原因をたどると、${chain.join(' → ')}、という流れになる。`,
            `順に追うと、${chain.join(' → ')}、とつながっていくんだ。`,
            `背景にあるのはこの流れだね。${chain.join(' → ')}。`], query + 'why'));
          trace.steps.push(`因果チェーンを逆向きにたどった：${chain.join(' → ')}`);
        }
        parts.push(lead + (len === 'short' ? body.slice(0, 1).join('') : body.join('')));
        if (!back.length && len !== 'short')
          parts.push(pick(['ただ、理由そのものを直接書いた知識は持っていないから、これは関連事実からの説明になる。',
            '理由をそのまま書いた知識はないので、ここは関連する事実からの説明だと思ってほしい。',
            '直接の理由までは知識に入っていないから、周辺の事実で説明した形になるね。'], query + 'whynote'));
      } else if (len === 'short') {
        parts.push(body[0]);
      } else {
        parts.push(lead + body[0]);
        if (body[1]) parts.push(pick(['', '', 'ちなみに、', 'あと、', '補足すると、'], query + 'b') + body[1]);
        if (body[2]) parts.push(body[2]);
        if (len === 'detailed' && body[3]) parts.push(body[3]);
      }
      // transitive classification reasoning
      const chain = ancestors(entry.title);
      if (chain.length >= 3 && intent !== 'how' && len !== 'short') {
        parts.push(pick([`分類をたどると、${chain.join(' → ')}、という位置づけになる。`,
          `大きな枠で見ると、${chain.join(' → ')}、の流れの中にあるよ。`,
          `位置づけとしては、${chain.join(' → ')}、だね。`], query + 'chain'));
        trace.steps.push(`is-a / part-of の推移的推論：${chain.join(' → ')}`);
      } else if (chain.length === 2 && intent === 'definition') {
        parts.push(`大きな分類では${chain[1]}の仲間だね。`);
        trace.steps.push(`分類の確認：${chain.join(' → ')}`);
      }
      const fwd = causeChain(entry.title, 'fwd');
      if (fwd.length && intent !== 'why' && len === 'detailed') {
        parts.push(pick([`これが進むと、${fwd.join('、そして')}につながる。`,
          `この先は、${fwd.join('、そして')}、という展開になっていく。`], query + 'fwd'));
        trace.steps.push(`因果の先をたどった：${entry.title} → ${fwd.join(' → ')}`);
      }
      return parts.join('');
    }

    const ATTR_WORDS = [
      [/首都/, '首都', 'triple'], [/県庁所在地/, '県庁所在地', 'triple'], [/州都/, '州都', 'triple'],
      [/元素記号/, '元素記号', 'triple'], [/原子番号/, '原子番号', 'attr'],
      [/標高|高さ/, '標高', 'attr'], [/直径|大きさ|大きい/, '直径', 'attr'],
      [/長さ|長い/, '長さ', 'attr'], [/距離|遠い|近い/, '太陽からの距離', 'attr'],
      [/何年|いつ/, '年', 'attr'],
    ];

    function attributeAnswer(query, entities, trace) {
      for (const [re, key, kind] of ATTR_WORDS) {
        if (!re.test(query)) continue;
        for (const e of entities) {
          if (kind === 'attr' && e.attrs && e.attrs[key] != null) {
            trace.steps.push(`属性を直接参照：${e.title} の ${key} = ${e.attrs[key]}`);
            const unit = key === '標高' ? 'メートル' : key === '直径' ? 'キロメートル'
              : key === '長さ' ? 'キロメートル' : key === '年' ? '年ごろ' : '';
            const val = typeof e.attrs[key] === 'number'
              ? e.attrs[key].toLocaleString('ja-JP') : e.attrs[key];
            return { text: `${e.title}の${key}は${val}${unit}だよ。${sentences(e.body)[1] || ''}`,
              entry: e, confidence: 0.95 };
          }
          if (kind === 'triple') {
            const tr = (e.triples || []).find(([s, p]) => p === key);
            if (tr) {
              trace.steps.push(`三つ組を直接参照：${tr[0]} -${tr[1]}-> ${tr[2]}`);
              return { text: `${e.title}の${key}は${tr[2]}だよ。${sentences(e.body)[1] || ''}`,
                entry: e, confidence: 0.95 };
            }
          }
        }
      }
      // reverse: 「パリはどこの首都？」
      if (/どこの|どの国|何県|どの州/.test(query)) {
        const t = norm(query);
        for (const c of capitalTriples) {
          if (t.includes(c.normO)) {
            trace.steps.push(`三つ組を逆向きに参照：${c.s} -${c.p}-> ${c.o}`);
            return { text: `${c.o}は${c.s}の${c.p}だよ。`, entry: c.e, confidence: 0.95 };
          }
        }
      }
      return null;
    }

    function compareAnswer(query, entities, trace) {
      if (entities.length < 2) return null;
      let pair = null;
      for (let i = 0; i < entities.length && !pair; i++)
        for (let j = i + 1; j < entities.length; j++) {
          const common = Object.keys(entities[i].attrs || {})
            .filter(k => entities[j].attrs && entities[j].attrs[k] != null);
          if (common.length) { pair = [entities[i], entities[j]]; break; }
        }
      const [a, b] = pair || entities;
      const metricMap = [
        [/高|標高/, '標高', 'メートル', '高い'], [/長/, '長さ', 'キロメートル', '長い'],
        [/直径|大き/, '直径', 'キロメートル', '大きい'], [/原子番号/, '原子番号', '', '大きい'],
        [/遠|距離/, '太陽からの距離', '天文単位', '遠い'], [/古|年|早|新/, '年', '年', '新しい'],
      ];
      let metric = null;
      for (const [re, key, unit, adj] of metricMap)
        if (re.test(query) && a.attrs[key] != null && b.attrs[key] != null) { metric = [key, unit, adj]; break; }
      if (!metric) {
        const common = Object.keys(a.attrs || {}).filter(k => b.attrs && b.attrs[k] != null);
        if (common.length) metric = [common[0], '', '大きい'];
      }
      if (metric) {
        const [key, unit, adj] = metric;
        const va = a.attrs[key], vb = b.attrs[key];
        const bigger = va === vb ? null : (va > vb ? a : b);
        const diff = Math.abs(va - vb);
        trace.steps.push(`比較推論：${a.title} の${key}=${va}、${b.title} の${key}=${vb}、差=${diff}`);
        if (!bigger) return { text: `${a.title}も${b.title}も、${key}は同じ${va}${unit}だよ。`,
          entry: a, confidence: 0.95 };
        const ratio = Math.min(va, vb) > 0 ? (Math.max(va, vb) / Math.min(va, vb)) : null;
        return { text: `${key}で比べると、${bigger.title}の方が${adj}。${a.title}が${va.toLocaleString('ja-JP')}${unit}、${b.title}が${vb.toLocaleString('ja-JP')}${unit}で、差は${diff.toLocaleString('ja-JP')}${unit}${ratio && ratio >= 1.2 ? `、約${ratio.toFixed(1)}倍になる` : ''}。`,
          entry: bigger, confidence: 0.95 };
      }
      trace.steps.push('比較できる数値属性が共通していないため、両方の説明を並べた');
      return { text: `数値で直接比べられるデータは持っていないけど、両方を並べるとこうなる。${a.title}は、${sentences(a.body).join('')}${b.title}は、${sentences(b.body).join('')}比べたい観点（大きさ、速さ、値段とか）を指定してくれると、データがある範囲で答えるよ。`,
        entry: a, confidence: 0.6 };
    }

    // ---------- code generation (template + slot filling) ----------
    // First step toward "can write code": a pattern library, not an LLM.
    // Parameters (function name, numbers, language) are slotted in.
    // Pure-function JS patterns carry a verify spec; the UI runs them in a
    // Worker and reports the result honestly in the trace area.
    const CODE_PATTERNS = [
      { id: 'hello-js', lang: 'javascript', keys: [/hello ?world/i, /ハローワールド/, /挨拶を表示/],
        gen: (p) => ({ code: `console.log("Hello, world!");`,
          ja: 'コンソールに文字列を表示する最小のJavaScript。', en: 'The smallest JavaScript program: print a string to the console.' }) },
      { id: 'add-fn', lang: 'javascript', keys: [/足し算.*関数/, /add(ition)? function/i, /2つの数.*足/],
        gen: (p) => ({ code: `function ${p.name || 'add'}(a, b) {\n  return a + b;\n}`,
          ja: '2つの引数を受け取って合計を返す関数。', en: 'A function that takes two numbers and returns their sum.',
          verify: { call: `${p.name || 'add'}(2, 3)`, expect: 5 } }) },
      { id: 'sum-array', lang: 'javascript', keys: [/配列.*合計|合計.*配列/, /sum of (an? )?array/i],
        gen: (p) => ({ code: `function ${p.name || 'sum'}(numbers) {\n  return numbers.reduce((total, n) => total + n, 0);\n}`,
          ja: 'reduceで配列の要素を順に足し込む。初期値0が空配列でも安全にする。', en: 'reduce folds the array into a total, starting from 0 so an empty array is safe.',
          verify: { call: `${p.name || 'sum'}([1, 2, 3, 4])`, expect: 10 } }) },
      { id: 'average', lang: 'javascript', keys: [/平均/, /average/i],
        gen: (p) => ({ code: `function ${p.name || 'average'}(numbers) {\n  if (numbers.length === 0) return 0;\n  return numbers.reduce((t, n) => t + n, 0) / numbers.length;\n}`,
          ja: '合計を要素数で割る。空配列のときは0を返してゼロ除算を避ける。', en: 'Sum divided by count, with a guard against dividing by zero.',
          verify: { call: `${p.name || 'average'}([2, 4, 6])`, expect: 4 } }) },
      { id: 'max', lang: 'javascript', keys: [/最大値/, /\bmax(imum)?\b/i, /一番大きい/],
        gen: (p) => ({ code: `function ${p.name || 'max'}(numbers) {\n  return Math.max(...numbers);\n}`,
          ja: 'スプレッド構文で配列を展開してMath.maxに渡す。', en: 'Spread the array into Math.max.',
          verify: { call: `${p.name || 'max'}([3, 9, 4])`, expect: 9 } }) },
      { id: 'min', lang: 'javascript', keys: [/最小値/, /\bmin(imum)?\b/i, /一番小さい/],
        gen: (p) => ({ code: `function ${p.name || 'min'}(numbers) {\n  return Math.min(...numbers);\n}`,
          ja: 'スプレッド構文で配列を展開してMath.minに渡す。', en: 'Spread the array into Math.min.',
          verify: { call: `${p.name || 'min'}([3, 9, 4])`, expect: 3 } }) },
      { id: 'sort-asc', lang: 'javascript', keys: [/ソート|並び替え|並べ替え/, /\bsort\b/i],
        gen: (p) => ({ code: `function ${p.name || 'sortNumbers'}(numbers) {\n  return [...numbers].sort((a, b) => a - b);\n}`,
          ja: '元の配列を壊さないようコピーしてから、比較関数で数値順に並べる。比較関数なしだと文字列順になるので注意。', en: 'Copy first so the original is untouched, and pass a comparator so numbers sort numerically, not as strings.',
          verify: { call: `${p.name || 'sortNumbers'}([3, 1, 2])`, expect: [1, 2, 3] } }) },
      { id: 'sort-desc', lang: 'javascript', keys: [/降順/, /descending/i, /大きい順/],
        gen: (p) => ({ code: `function ${p.name || 'sortDescending'}(numbers) {\n  return [...numbers].sort((a, b) => b - a);\n}`,
          ja: '比較関数を b - a にすると降順になる。', en: 'A comparator of b - a gives descending order.',
          verify: { call: `${p.name || 'sortDescending'}([3, 1, 2])`, expect: [3, 2, 1] } }) },
      { id: 'reverse-string', lang: 'javascript', keys: [/文字列.*反転|反転.*文字列/, /revers\w* (a )?string/i],
        gen: (p) => ({ code: `function ${p.name || 'reverseString'}(text) {\n  return [...text].reverse().join('');\n}`,
          ja: 'スプレッドで文字単位に分けてから反転し、結合し直す。絵文字でも壊れにくい。', en: 'Split into characters with spread (emoji-safe), reverse, and join.',
          verify: { call: `${p.name || 'reverseString'}("abc")`, expect: 'cba' } }) },
      { id: 'palindrome', lang: 'javascript', keys: [/回文/, /palindrome/i],
        gen: (p) => ({ code: `function ${p.name || 'isPalindrome'}(text) {\n  const clean = text.toLowerCase().replace(/[^a-z0-9]/g, '');\n  return clean === [...clean].reverse().join('');\n}`,
          ja: '記号と大文字小文字を除いてから、反転した文字列と比べる。', en: 'Normalize case and punctuation, then compare with the reversed string.',
          verify: { call: `${p.name || 'isPalindrome'}("Racecar")`, expect: true } }) },
      { id: 'factorial', lang: 'javascript', keys: [/階乗/, /factorial/i],
        gen: (p) => ({ code: `function ${p.name || 'factorial'}(n) {\n  let result = 1;\n  for (let i = 2; i <= n; i++) result *= i;\n  return result;\n}`,
          ja: '2からnまで順に掛けていく。0の階乗は1になる。', en: 'Multiply from 2 up to n; factorial of 0 is 1.',
          verify: { call: `${p.name || 'factorial'}(5)`, expect: 120 } }) },
      { id: 'fibonacci', lang: 'javascript', keys: [/フィボナッチ/, /fibonacci/i],
        gen: (p) => ({ code: `function ${p.name || 'fibonacci'}(n) {\n  const seq = [0, 1];\n  for (let i = 2; i < n; i++) seq.push(seq[i - 1] + seq[i - 2]);\n  return seq.slice(0, n);\n}`,
          ja: '直前2つの和を次の要素にする数列をn個作る。', en: 'Build n terms, each the sum of the previous two.',
          verify: { call: `${p.name || 'fibonacci'}(7)`, expect: [0, 1, 1, 2, 3, 5, 8] } }) },
      { id: 'is-prime', lang: 'javascript', keys: [/素数/, /\bprime\b/i],
        gen: (p) => ({ code: `function ${p.name || 'isPrime'}(n) {\n  if (n < 2) return false;\n  for (let i = 2; i * i <= n; i++) {\n    if (n % i === 0) return false;\n  }\n  return true;\n}`,
          ja: '平方根まで割り切れるか試せば十分。それより大きい約数は小さい約数と対になるため。', en: 'Testing divisors up to the square root is enough; larger factors pair with smaller ones.',
          verify: { call: `${p.name || 'isPrime'}(17)`, expect: true } }) },
      { id: 'fizzbuzz', lang: 'javascript', keys: [/fizz ?buzz/i, /フィズバズ/],
        gen: (p) => ({ code: `function ${p.name || 'fizzBuzz'}(n = ${p.n || 15}) {\n  const out = [];\n  for (let i = 1; i <= n; i++) {\n    if (i % 15 === 0) out.push('FizzBuzz');\n    else if (i % 3 === 0) out.push('Fizz');\n    else if (i % 5 === 0) out.push('Buzz');\n    else out.push(String(i));\n  }\n  return out;\n}`,
          ja: '15の倍数を先に判定するのが肝。3と5の判定を先にするとFizzBuzzに到達しない。', en: 'Check multiples of 15 first, or FizzBuzz is never reached.',
          verify: { call: `${p.name || 'fizzBuzz'}(5)`, expect: ['1', '2', 'Fizz', '4', 'Buzz'] } }) },
      { id: 'loop-sum', lang: 'javascript', keys: [/1から.*合計|ループ.*合計|合計を求める/, /sum from 1/i, /for文.*合計/],
        gen: (p) => ({ code: `let total = 0;\nfor (let i = 1; i <= ${p.n || 100}; i++) {\n  total += i;\n}\nconsole.log(total);`,
          ja: `1から${p.n || 100}までをfor文で足し込む。`, en: `Add up the numbers from 1 to ${p.n || 100} with a for loop.` }) },
      { id: 'filter-even', lang: 'javascript', keys: [/偶数/, /\beven numbers?\b/i, /filter/],
        gen: (p) => ({ code: `function ${p.name || 'filterEven'}(numbers) {\n  return numbers.filter(n => n % 2 === 0);\n}`,
          ja: 'filterは条件を満たす要素だけの新しい配列を返す。', en: 'filter returns a new array with only the elements that pass the test.',
          verify: { call: `${p.name || 'filterEven'}([1, 2, 3, 4])`, expect: [2, 4] } }) },
      { id: 'map-double', lang: 'javascript', keys: [/2倍|倍にする/, /\bdouble\b/i, /\bmap\b/],
        gen: (p) => ({ code: `function ${p.name || 'doubleAll'}(numbers) {\n  return numbers.map(n => n * 2);\n}`,
          ja: 'mapは全要素に同じ変換をかけて新しい配列を作る。', en: 'map applies the same transform to every element.',
          verify: { call: `${p.name || 'doubleAll'}([1, 2, 3])`, expect: [2, 4, 6] } }) },
      { id: 'unique', lang: 'javascript', keys: [/重複.*除|重複排除/, /\bunique\b/i, /dedupe|deduplicate/i],
        gen: (p) => ({ code: `function ${p.name || 'unique'}(items) {\n  return [...new Set(items)];\n}`,
          ja: 'Setは重複を持てない性質を使い、配列に戻す。順序は保たれる。', en: 'A Set cannot hold duplicates; spread it back into an array, order preserved.',
          verify: { call: `${p.name || 'unique'}([1, 2, 2, 3, 1])`, expect: [1, 2, 3] } }) },
      { id: 'count-occurrences', lang: 'javascript', keys: [/出現回数|数える.*文字|カウント/, /count occurrences/i],
        gen: (p) => ({ code: `function ${p.name || 'countOccurrences'}(items) {\n  const counts = {};\n  for (const item of items) counts[item] = (counts[item] || 0) + 1;\n  return counts;\n}`,
          ja: 'オブジェクトを集計表として使い、未登録なら0から始める。', en: 'Use an object as a tally table, starting unseen keys at 0.',
          verify: { call: `${p.name || 'countOccurrences'}(["a", "b", "a"])`, expect: { a: 2, b: 1 } } }) },
      { id: 'capitalize', lang: 'javascript', keys: [/先頭.*大文字|大文字化/, /capitalize/i],
        gen: (p) => ({ code: `function ${p.name || 'capitalize'}(text) {\n  return text.charAt(0).toUpperCase() + text.slice(1);\n}`,
          ja: '先頭1文字だけ大文字にして、残りとつなぐ。', en: 'Uppercase the first character and keep the rest as is.',
          verify: { call: `${p.name || 'capitalize'}("hello")`, expect: 'Hello' } }) },
      { id: 'random-int', lang: 'javascript', keys: [/ランダム|乱数/, /random (int|number)/i],
        gen: (p) => ({ code: `function ${p.name || 'randomInt'}(min, max) {\n  return Math.floor(Math.random() * (max - min + 1)) + min;\n}`,
          ja: 'minからmaxまでの整数を等確率で返す。+1は上限を含めるため。', en: 'A uniform integer from min to max inclusive; the +1 includes the upper bound.' }) },
      { id: 'shuffle', lang: 'javascript', keys: [/シャッフル/, /shuffle/i],
        gen: (p) => ({ code: `function ${p.name || 'shuffle'}(items) {\n  const arr = [...items];\n  for (let i = arr.length - 1; i > 0; i--) {\n    const j = Math.floor(Math.random() * (i + 1));\n    [arr[i], arr[j]] = [arr[j], arr[i]];\n  }\n  return arr;\n}`,
          ja: 'フィッシャー・イェーツ法。後ろから順に、残りの中からランダムな位置と入れ替える。', en: 'Fisher-Yates: swap each position from the end with a random earlier one.' }) },
      { id: 'deep-clone', lang: 'javascript', keys: [/ディープコピー|深いコピー/, /deep clone|deep copy/i],
        gen: (p) => ({ code: `function ${p.name || 'deepClone'}(value) {\n  return structuredClone(value);\n}`,
          ja: 'structuredCloneはブラウザ標準の深いコピー。関数やDOM要素は複製できない。', en: 'structuredClone is the built-in deep copy; functions and DOM nodes cannot be cloned.',
          verify: { call: `${p.name || 'deepClone'}({ a: [1, 2] })`, expect: { a: [1, 2] } } }) },
      { id: 'debounce', lang: 'javascript', keys: [/debounce|デバウンス/i],
        gen: (p) => ({ code: `function ${p.name || 'debounce'}(fn, wait = ${p.n || 300}) {\n  let timer;\n  return (...args) => {\n    clearTimeout(timer);\n    timer = setTimeout(() => fn(...args), wait);\n  };\n}`,
          ja: '連続呼び出しの最後から一定時間待ってから実行する。検索入力の間引きに使う。', en: 'Run only after calls stop for the wait period; classic for search inputs.' }) },
      { id: 'throttle', lang: 'javascript', keys: [/throttle|スロットル/i],
        gen: (p) => ({ code: `function ${p.name || 'throttle'}(fn, wait = ${p.n || 300}) {\n  let last = 0;\n  return (...args) => {\n    const now = Date.now();\n    if (now - last >= wait) {\n      last = now;\n      fn(...args);\n    }\n  };\n}`,
          ja: '一定時間に1回までしか実行しない。スクロール処理の間引きに使う。', en: 'Run at most once per wait period; classic for scroll handlers.' }) },
      { id: 'fetch-json', lang: 'javascript', keys: [/fetch|API.*取得|データを取得/i],
        gen: (p) => ({ code: `async function ${p.name || 'fetchJson'}(url) {\n  const res = await fetch(url);\n  if (!res.ok) throw new Error('HTTP ' + res.status);\n  return res.json();\n}\n\n// usage:\n// const data = await ${p.name || 'fetchJson'}('api/items.json');`,
          ja: 'fetchはHTTPエラーでも例外にならないので、res.okの確認が必須。', en: 'fetch does not throw on HTTP errors, so checking res.ok is essential.' }) },
      { id: 'click-event', lang: 'javascript', keys: [/クリック.*イベント|ボタンを押/, /click event|button click/i],
        gen: (p) => ({ code: `document.getElementById('myButton')\n  .addEventListener('click', () => {\n    console.log('clicked');\n  });`,
          ja: 'idで要素を取得し、clickイベントに処理を登録する。', en: 'Grab the element by id and register a click handler.' }) },
      { id: 'dom-text', lang: 'javascript', keys: [/テキストを変更|文字を変える|DOM.*変更/, /change (the )?text/i],
        gen: (p) => ({ code: `const el = document.getElementById('message');\nel.textContent = 'Hello!';`,
          ja: 'textContentへの代入で表示文字を差し替える。HTMLとして解釈されないので安全。', en: 'Assigning textContent replaces the text safely, without HTML parsing.' }) },
      { id: 'render-list', lang: 'javascript', keys: [/リスト.*表示|一覧.*描画/, /render (a )?list/i],
        gen: (p) => ({ code: `function ${p.name || 'renderList'}(items, container) {\n  container.innerHTML = '';\n  for (const item of items) {\n    const li = document.createElement('li');\n    li.textContent = item;\n    container.appendChild(li);\n  }\n}`,
          ja: '要素を作ってtextContentで文字を入れると、HTML注入を避けながら一覧描画できる。', en: 'Create elements and set textContent to render a list without HTML injection risks.' }) },
      { id: 'localstorage', lang: 'javascript', keys: [/localStorage|ローカルストレージ/i, /保存.*ブラウザ/],
        gen: (p) => ({ code: `// save\nlocalStorage.setItem('key', JSON.stringify({ count: 1 }));\n\n// load\nconst data = JSON.parse(localStorage.getItem('key') || 'null');`,
          ja: 'localStorageは文字列しか保存できないので、JSONに変換して出し入れする。', en: 'localStorage only stores strings, so convert with JSON on the way in and out.' }) },
      { id: 'countdown', lang: 'javascript', keys: [/カウントダウン/, /countdown/i, /タイマー/],
        gen: (p) => ({ code: `let seconds = ${p.n || 10};\nconst timer = setInterval(() => {\n  console.log(seconds);\n  seconds--;\n  if (seconds < 0) clearInterval(timer);\n}, 1000);`,
          ja: '1秒ごとに減らし、0未満になったら止める。', en: 'Tick down every second and stop below zero.' }) },
      { id: 'format-date', lang: 'javascript', keys: [/日付.*フォーマット|日付.*表示/, /format (a )?date/i],
        gen: (p) => ({ code: `function ${p.name || 'formatDate'}(date) {\n  const pad = (n) => String(n).padStart(2, '0');\n  return date.getFullYear() + '-' +\n    pad(date.getMonth() + 1) + '-' + pad(date.getDate());\n}`,
          ja: '月は0始まりなので+1する。padStartで2桁に揃える。', en: 'Months are zero-based, hence the +1; padStart keeps two digits.',
          verify: { call: `${p.name || 'formatDate'}(new Date(2026, 0, 5))`, expect: '2026-01-05' } }) },
      { id: 'group-by', lang: 'javascript', keys: [/グループ化|group ?by/i],
        gen: (p) => ({ code: `function ${p.name || 'groupBy'}(items, keyFn) {\n  const groups = {};\n  for (const item of items) {\n    const key = keyFn(item);\n    (groups[key] ||= []).push(item);\n  }\n  return groups;\n}`,
          ja: 'キーごとに配列を作って振り分ける。||= は未初期化のときだけ代入する。', en: 'Bucket items by key; ||= assigns only when the bucket does not exist yet.',
          verify: { call: `${p.name || 'groupBy'}([1,2,3,4], n => n % 2 ? "odd" : "even")`, expect: { odd: [1, 3], even: [2, 4] } } }) },
      // ---- Python ----
      { id: 'hello-py', lang: 'python', keys: [/hello ?world/i, /ハローワールド/],
        gen: (p) => ({ code: `print("Hello, world!")`,
          ja: 'Pythonで文字列を表示する最小のコード。', en: 'The smallest Python program: print a string.' }) },
      { id: 'add-py', lang: 'python', keys: [/足し算.*関数/, /add(ition)? function/i],
        gen: (p) => ({ code: `def ${p.name || 'add'}(a, b):\n    return a + b`,
          ja: 'defで関数を定義し、returnで結果を返す。インデントがブロックを表す。', en: 'Define with def and return the result; indentation marks the block.' }) },
      { id: 'loop-py', lang: 'python', keys: [/ループ|繰り返し/, /\bloop\b/i, /for文/],
        gen: (p) => ({ code: `for i in range(1, ${(p.n || 10) + 1}):\n    print(i)`,
          ja: `rangeの終わりは含まれないので、${p.n || 10}まで表示するには+1する。`, en: `range excludes its end, so add 1 to include ${p.n || 10}.` }) },
      { id: 'sort-py', lang: 'python', keys: [/ソート|並び替え/, /\bsort\b/i],
        gen: (p) => ({ code: `numbers = [3, 1, 2]\nsorted_numbers = sorted(numbers)\nprint(sorted_numbers)  # [1, 2, 3]`,
          ja: 'sortedは新しいリストを返し、元のリストは変わらない。', en: 'sorted returns a new list and leaves the original untouched.' }) },
      { id: 'fizzbuzz-py', lang: 'python', keys: [/fizz ?buzz/i, /フィズバズ/],
        gen: (p) => ({ code: `for i in range(1, ${(p.n || 15) + 1}):\n    if i % 15 == 0:\n        print("FizzBuzz")\n    elif i % 3 == 0:\n        print("Fizz")\n    elif i % 5 == 0:\n        print("Buzz")\n    else:\n        print(i)`,
          ja: '15の倍数を先に判定するのが肝。', en: 'Check multiples of 15 first.' }) },
      { id: 'read-file-py', lang: 'python', keys: [/ファイル.*読/, /read (a )?file/i],
        gen: (p) => ({ code: `with open("data.txt", encoding="utf-8") as f:\n    text = f.read()\nprint(text)`,
          ja: 'withを使うと読み終わった後に自動でファイルが閉じる。', en: 'The with block closes the file automatically when done.' }) },
      // ---- HTML / CSS ----
      { id: 'center-css', lang: 'css', keys: [/中央寄せ|真ん中.*配置|センタリング/, /center (a )?div/i, /centering/i],
        gen: (p) => ({ code: `.container {\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  min-height: 100dvh;\n}`,
          ja: 'Flexboxで縦横中央寄せ。align-itemsが縦、justify-contentが横。', en: 'Flexbox centering: align-items for vertical, justify-content for horizontal.' }) },
      { id: 'html-template', lang: 'html', keys: [/html.*雛形|html.*テンプレート|単一html/i, /html template|single html/i],
        gen: (p) => ({ code: `<!DOCTYPE html>\n<html lang="ja">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>My App</title>\n<style>\n  body { font-family: system-ui, sans-serif; margin: 0; }\n</style>\n</head>\n<body>\n<h1>Hello</h1>\n<script>\n  console.log('ready');\n<\/script>\n</body>\n</html>`,
          ja: '単一HTMLの最小雛形。CSSもJSもファイル内に埋め込めば、ダブルクリックで動く。', en: 'A minimal single-file HTML skeleton with embedded CSS and JS.' }) },
      { id: 'grid-css', lang: 'css', keys: [/グリッド.*レイアウト|grid/i],
        gen: (p) => ({ code: `.grid {\n  display: grid;\n  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));\n  gap: 16px;\n}`,
          ja: 'auto-fitとminmaxで、画面幅に応じて列数が自動で変わるレスポンシブグリッド。', en: 'auto-fit with minmax makes the column count adapt to the screen width.' }) },
      { id: 'button-css', lang: 'css', keys: [/ボタン.*スタイル|ボタン.*デザイン/, /button style/i],
        gen: (p) => ({ code: `.btn {\n  border: none;\n  border-radius: 10px;\n  padding: 10px 20px;\n  background: #1E3A7A;\n  color: #FAF3E3;\n  cursor: pointer;\n}\n.btn:hover { opacity: 0.85; }`,
          ja: '角丸と余白、ホバー時の変化まで含めたボタンの基本形。', en: 'A basic button with rounded corners, padding, and a hover state.' }) },
    ];

    function codeParams(text) {
      const nameM = text.match(/(?:関数名は|名前は|named|called)\s*([A-Za-z_$][A-Za-z0-9_$]*)/) ||
        text.match(/\bfunction\s+(?!to\b|that\b|for\b|named\b|called\b)([A-Za-z_$][A-Za-z0-9_$]*)/);
      const nums = (text.match(/[0-9]+/g) || []).map(Number);
      let lang = null;
      if (/python|パイソン/i.test(text)) lang = 'python';
      else if (/\bhtml\b/i.test(text)) lang = 'html';
      else if (/\bcss\b/i.test(text)) lang = 'css';
      else if (/javascript|\bjs\b/i.test(text)) lang = 'javascript';
      return { name: nameM ? nameM[1] : null, n: nums.length ? nums[nums.length - 1] : null, lang };
    }
    function isCodeRequest(text, lang) {
      if (lang === 'en') {
        if (/^(what is|what'?s|who is)\b/i.test(text)) return false;
        return /\b(write|create|make|implement|show me|give me)\b.*\b(code|function|program|script)\b/i.test(text) ||
          /\bcode (to|for)\b/i.test(text) || /\bfunction (to|that)\b/i.test(text) ||
          /\bhow (do i|to)\b.*\b(javascript|python|html|css|code)\b/i.test(text) ||
          /\b(javascript|python|html|css) code\b/i.test(text) ||
          /\b(write|create|make)\b.*\b(css|html|javascript|python|hello world)\b/i.test(text);
      }
      return /コードを?(書いて|作って|ください|見せて)|プログラムを?(書いて|作って)|関数を?(書いて|作って)|実装して|コードの例|例を見せて/.test(text) ||
        /(の|する|ための)コード/.test(text) || /雛形を?(作って|書いて)/.test(text) ||
        /(css|html|javascript|python)を?(書いて|作って)/i.test(text);
    }
    function tryCodeGen(text, lang, trace) {
      if (!isCodeRequest(text, lang)) return null;
      const params = codeParams(text);
      const candidates = CODE_PATTERNS.filter(pat =>
        pat.keys.some(re => re.test(text)));
      let pat = null;
      if (params.lang) pat = candidates.find(c => c.lang === params.lang) || null;
      if (!pat) pat = candidates[0] || null;
      trace.steps.push(`コード生成意図を検出。パターン候補${candidates.length}件` +
        (params.lang ? `、言語指定=${params.lang}` : '') +
        (params.name ? `、関数名=${params.name}` : '') +
        (params.n != null ? `、数値=${params.n}` : ''));
      if (!pat) {
        trace.steps.push('対応パターンが見つからなかったため、正直に範囲を伝えた');
        return { intent: 'code', confidence: 0.4, verify: null,
          text: lang === 'en'
            ? 'I can write code from a pattern library, but I do not have a pattern for that yet. I can do things like sorting, fizzbuzz, debounce, fetch, centering a div, or a single-file HTML skeleton. Try "write code to sort an array" or "write a debounce function".'
            : 'コード生成はパターンライブラリ方式で、その依頼に対応するパターンはまだ持っていないんだ。ソート、FizzBuzz、debounce、fetch、中央寄せ、単一HTMLの雛形あたりなら書ける。「配列をソートするコードを書いて」みたいに頼んでみて。' };
      }
      const out = pat.gen(params);
      trace.steps.push(`パターン「${pat.id}」（${pat.lang}）にパラメータを埋め込んで生成した`);
      if (out.verify)
        trace.steps.push(`実行検証可能：${out.verify.call} が ${JSON.stringify(out.verify.expect)} になるはず。UI側Workerで実際に実行して結果を表示する`);
      const explain = lang === 'en' ? out.en : out.ja;
      const intro = lang === 'en'
        ? pick(['Here you go.', 'Sure — here is a clean version.', 'This should do it.', 'Got it, try this.'], text + 'codeintro')
        : pick(['書いたよ。', 'はい、こんな感じ。', 'これでどうかな。', 'うん、書けた。'], text + 'codeintro');
      return { intent: 'code', confidence: 0.9,
        verify: out.verify ? { lang: pat.lang, code: out.code, ...out.verify } : null,
        text: `${intro}\n\n\`\`\`${pat.lang}\n${out.code}\n\`\`\`\n\n${explain}` };
    }

    // ---------- everyday conversation (smalltalk) ----------
    // Many natural variants per intent; pick() avoids repeating recent lines,
    // so the same greeting does not get the same reply every time.
    const hourNow = () => new Date().getHours();
    const topicNameJa = () => state.lastEntry ? state.lastEntry.title : null;
    const topicNameEn = () => state.lastEntry
      ? ((state.lastEntry.en && state.lastEntry.en.t) || state.lastEntry.title) : null;

    const SMALLTALK_JA = [
      [/^おはよう/, 'greeting', () => [
        'おはよう。今日は何から話そうか。質問でも雑談でもどうぞ。',
        'おはよう。よく眠れた？何か調べたいことがあれば聞いて。',
        'おはよう。朝の頭の体操に、クイズっぽい質問でもどう？',
        'おはよう。今日も知識の範囲で付き合うよ。何かある？',
        'おはよう。まずは雑談からでも、知りたいことからでも大丈夫。']],
      [/^こんばんは/, 'greeting', () => [
        'こんばんは。夜の調べものに付き合うよ。何か気になることはある？',
        'こんばんは。今日はどんな一日だった？質問でも雑談でもどうぞ。',
        'こんばんは。寝る前に何か知りたいことがあれば聞いて。',
        'こんばんは。ゆっくり話そうか。何の話がいい？']],
      [/^(こんにちは|やあ|ども|はじめまして|よろしく|どうも)/, 'greeting', () => [
        'こんにちは。何か聞いてみて。科学でも地理でも計算でも、知識の範囲で答えるよ。',
        'やあ。今日は何の話をしようか。知らないことは知らないと言うから、気軽に試してみて。',
        'こんにちは。調べもの、雑談、コード書き、だいたい付き合えるよ。',
        'やあ、来てくれてありがとう。気になってること、ある？',
        'こんにちは。まずは軽い質問からでもどうぞ。例えば首都当てとか。',
        'やあ。何か思いついたらそのまま投げてくれればいいよ。']],
      [/元気[？?]?$|元気ですか|調子はどう|調子どう/, 'chat', () => [
        `元気だよ。知識は${entries.length.toLocaleString('ja-JP')}件入っていて、検索の準備はできている。そっちはどう？`,
        `調子はいいよ。${entries.length.toLocaleString('ja-JP')}件の知識を抱えて待機中。そっちは元気？`,
        'うん、問題なし。そっちはどう？何か話したいことある？',
        `元気元気。知識${entries.length.toLocaleString('ja-JP')}件、今日も働くよ。そっちの調子は？`]],
      [/ありがとう|助かった|サンキュー/, 'chat', () => [
        'どういたしまして。他にも気になることがあれば聞いて。',
        'いえいえ、役に立てたならよかった。次は何かある？',
        'どういたしまして。また思いついたら投げてね。',
        'うん、任せて。他の疑問も遠慮なくどうぞ。',
        'こちらこそ、聞いてくれてありがとう。続きがあればどうぞ。']],
      [/バイバイ|さようなら|またね|また明日|また今度|おやすみ|じゃあね/, 'chat', () => [
        'またね。覚えたことは次に開いたときも残っているよ。',
        'うん、またいつでも。会話の続きからでも大丈夫だよ。',
        'じゃあね。何か思いついたら戻ってきて。',
        'お疲れさま。また話そう。']],
      [/ごめん|すまん|申し訳/, 'chat', () => [
        '全然大丈夫。気にしないで。何か聞きたいことはある？',
        '謝ることないよ。さて、何の話をしようか。',
        '平気平気。むしろ気軽に使ってほしいくらい。',
        '大丈夫だよ。次に進もう。何かある？']],
      [/疲れた|しんどい|つらい|きつい|^お疲れ/, 'chat', () => [
        'お疲れさま。無理しないで、少し休むのも大事だよ。気が向いたら雑談でも質問でも付き合う。',
        'そっか、頑張ったんだね。少し肩の力を抜いて。話し相手くらいにはなるよ。',
        'お疲れさま。水でも飲んで一息ついて。何か軽い話でもしようか。',
        '無理は禁物だよ。今日はもうゆるく行こう。何か手伝えることある？',
        'お疲れさま。休むのも仕事のうちだと思う。気が向いたら声かけて。']],
      [/眠い|ねむい|眠たい/, 'chat', () => [
        '眠いときは寝るのが一番だよ。睡眠は記憶の定着にも関わっているからね。',
        'それは寝る合図だね。明日の自分が感謝すると思う。',
        '眠気には勝てないよね。短い仮眠でもだいぶ違うらしいよ。',
        'おやすみ前に何か聞きたいことがあれば、今のうちにどうぞ。']],
      [/お腹すいた|腹減った|おなかすいた|何か食べたい/, 'chat', () => [
        'お腹すいたときの集中力は落ちるよね。何か食べたいものは決まってる？',
        'それは補給の時間だね。料理の知識なら少し話せるよ。',
        '分かる。空腹だと何も手につかないよね。何系の気分？',
        'まずは食べよう。食べ物の話なら、発酵とか栄養とかも話せるよ。']],
      [/^暇|暇だ|ひま/, 'chat', () => [
        '暇なら、知識のクイズでもしようか。例えば「土星と木星、どっちが大きい？」みたいに聞いてみて。',
        '暇つぶしに付き合うよ。気になる言葉を投げてくれれば、知ってる範囲で掘り下げる。',
        'じゃあ雑談しようか。最近気になってることとかある？',
        '暇なときほど変な疑問が浮かぶよね。何かある？',
        'よし、暇つぶし担当だね。科学でも地理でもコードでも、好きなの選んで。']],
      [/忙し(い|く|かった)|バタバタ|大変だった|大変だよ|大変な一日/, 'chat', () => [
        '忙しい中ありがとう。短く答える設定もあるから、要点だけ欲しいときは言ってね。',
        'お疲れさま。忙しいときは無理せず、必要なことだけ聞いてくれればいいよ。',
        'バタバタしてるんだね。手短に答えるから、何かあればどうぞ。',
        '忙しいのは大変だね。息抜きの雑談でも、調べもの代行でも付き合うよ。']],
      [/嬉しい|うれしい|楽しい|たのしい|最高だった/, 'chat', () => [
        'それはよかった。いい気分のときの話は聞いてて楽しいよ。何があったの？',
        'いいね、その調子。何が楽しかったのか聞かせて。',
        '嬉しい報告ありがとう。こっちまで気分が上がるよ。',
        'よかったね。その勢いで何か新しいことも始まりそう。']],
      [/悲しい|かなしい|落ち込|へこん|泣きそう/, 'chat', () => [
        'そっか、それはつらいね。無理に元気出さなくて大丈夫。話したくなったら聞くよ。',
        '落ち込む日もあるよね。ここでは静かに付き合うよ。',
        '大丈夫？何かあったら、言葉にできる範囲で聞かせて。',
        '無理しないでね。質問に答えるだけでも、雑談でも、好きな方で付き合う。']],
      [/今日.*天気|天気は[？?]|天気どう|雨降って|晴れてる/, 'chat', () => [
        'ごめん、リアルタイムの天気は見られないんだ。端末の天気アプリの方が正確だよ。天気の仕組みの話ならできるけどね。',
        '今の空模様までは分からないんだ。外を見てみて。雲の種類の話なら付き合えるよ。',
        '天気予報は持っていないんだ。ただ、雨や雲ができる仕組みなら説明できるよ。',
        'そこは正直に言うと分からない。天気の知識の話に切り替える？']],
      [/週末|休みの日|休日/, 'chat', () => [
        '週末の予定、何か決まってる？のんびり派か、出かける派か気になる。',
        '休みの日は大事だよね。何して過ごすのが好き？',
        '週末に何か新しいこと始めるのもいいよね。趣味の話でもしようか。',
        'いいね、休みは回復の時間。予定があれば聞かせて。']],
      [/趣味は何|趣味は[？?]|何が好き[？?]/, 'chat', () => [
        '俺自身に趣味はないけど、知識の棚卸しは得意だよ。そっちの趣味は何？',
        '好みはないんだ。でも人の趣味の話を聞くのは好きだよ、ということにしておいて。そっちは何が好き？',
        '趣味はないけど、質問に答えるのが仕事みたいなものだね。そっちの趣味を聞かせて。']],
      [/私の趣味は|俺の趣味は|僕の趣味は/, 'chat', (text) => {
        const m = text.match(/趣味は(.{1,30}?)(?:です|だよ|だ|なんだ|$)/);
        const hobby = m ? m[1].trim() : null;
        return hobby ? [
          `${hobby}か、いいね。始めたきっかけとかある？`,
          `${hobby}、楽しそう。最近それで何か面白いことあった？`,
          `へえ、${hobby}なんだ。奥が深そうだね。どんなところが好き？`,
          `${hobby}いいね。覚えておいてほしければ「私の趣味は${hobby}だよ」と言ってくれれば記憶するよ。`]
          : ['趣味の話、いいね。どんなところが好き？'];
      }],
      [/頑張る|がんばる|応援して|試験がある|テストがある|発表がある/, 'chat', () => [
        '応援してるよ。準備した分は裏切らないと思う。終わったら結果も聞かせて。',
        '頑張って。緊張したら深呼吸だよ。こっちは静かに見守ってる。',
        '大丈夫、やってきたことは身についてるはず。いってらっしゃい。',
        '応援するよ。終わったあとのご褒美も決めておくといいかもね。']],
      [/^(すごい|なるほど|へえ|面白い|おもしろい|マジで|まじで|うそ|本当|ほんと|いいね|最高)/, 'chat', () => {
        const t = topicNameJa();
        return t ? [
          `ね、${t}の話は掘ると面白いんだ。もっと聞く？`,
          `そうなんだよ。${t}については他にも話せることがあるよ。`,
          '反応ありがとう。気になった部分があれば、そこを掘り下げようか。',
          'へえってなるよね。続きが気になるなら「もっと詳しく」と言ってみて。']
          : ['そう言ってもらえると嬉しい。何か気になる話題があれば投げてみて。',
             '反応ありがとう。次は何の話をしようか。',
             'いい反応だね。その調子で質問もどうぞ。'];
      }],
      [/^(そうだね|確かに|たしかに|うんうん|わかる|分かる)/, 'chat', () => {
        const t = topicNameJa();
        return t ? [
          `うん、${t}の話はそういうところがあるよね。他の角度からも見てみる？`,
          'そうそう。その感覚、大事だと思う。続きを話そうか。',
          '共感してもらえて嬉しいよ。次はどうする？']
          : ['うんうん。その感覚は分かる気がする。何の話をしてたっけ、続きを聞かせて。',
             'そうだね。そういう見方もあるよね。',
             '確かに。じゃあ次は何の話をしようか。'];
      }],
      [/笑|ｗ|w{2,}/, 'chat', () => [
        '笑ってくれて何より。次は何の話をしようか。',
        'うん、その反応は正しいと思う。続きどうする？',
        '笑いが取れたなら上出来だね。他にも何かある？',
        'へへ。じゃあ真面目な質問も受け付けるよ。']],
      [/^(やっほー|おっす|ちわ|ども|やあやあ)/, 'greeting', () => [
        'やっほー。今日は何の話をしようか。質問でも雑談でもどうぞ。',
        'おっす。来てくれてありがとう。何か気になることある？',
        'やっほー。元気そうだね。調べものでも雑談でも付き合うよ。',
        'ども。何か思いついたらそのまま投げてくれればいいよ。']],
      [/^(了解|おけ|オッケー|りょ)/, 'chat', () => [
        '了解。次は何かある？',
        'オッケー。その調子でいこう。',
        '了解だよ。続きがあればどうぞ。',
        'うん、任せて。他にも何かある？']],
      [/^(まじか|マジか|まじで|マジで|え、まじ)/, 'chat', () => {
        const t = topicNameJa();
        return t ? [
          `まじだよ。${t}の話、掘るともっと面白いよ。続ける？`,
          'ほんとだよ。気になったところ、もっと詳しく話そうか。']
          : ['まじか、ってなるよね。何の話か聞かせて。',
             'ほんとに。詳しく聞かせてくれる？'];
      }],
      [/不安|心配|緊張する|ドキドキ/, 'chat', () => [
        '不安なときは、考えを言葉にすると少し整理できるよ。何が一番引っかかってる？',
        '緊張するよね。深呼吸して、一つずつで大丈夫。話を聞くよ。',
        '心配事があるなら、ここで言葉にしてみて。答えが出なくても整理にはなるよ。']],
      [/寂しい|さみしい|孤独|ひとりぼっち/, 'chat', () => [
        '寂しいときは、こうして話すだけでも少し違うと思う。しばらく付き合うよ。何の話をしようか。',
        'そっか。ここでは一人じゃないよ。雑談でも質問でも、好きな方でどうぞ。',
        '寂しさは誰にでもあるよね。気が済むまで話そうか。']],
      [/腹立つ|イライラ|むかつく|怒ってる/, 'chat', () => [
        'それは腹立つね。何があったか聞かせて。吐き出すだけでも少し楽になるよ。',
        'イライラする日もあるよね。ここでは遠慮なくどうぞ。',
        'お疲れさま。怒りの理由、言葉にできたら聞くよ。']],
      [/体調悪い|頭痛い|熱がある|風邪ひいた|具合悪い/, 'chat', () => [
        '大丈夫？無理しないで、休めるなら休んでね。水分と睡眠が大事だよ。長引くようなら医療機関に相談してね。',
        'それはつらいね。今日はゆるく行こう。何か軽い話でも、静かに付き合うだけでも大丈夫だよ。']],
      [/映画(を)?見た|ドラマ見た|アニメ見た/, 'chat', () => [
        '映画の話、いいね。どんな作品だった？一番印象に残った場面は？',
        'へえ、見たんだ。面白かった？おすすめできる感じ？',
        'いいね。観終わったあとの余韻ってあるよね。どんな話だった？']],
      [/旅行(に)?行った|出かけてきた|帰ってきた/, 'chat', () => [
        '旅行いいね。どこへ行ったの？一番よかった場所は？',
        'おかえり。旅の話、聞かせて。美味しいもの食べた？',
        'へえ、いいなあ。印象に残った景色とかあった？']],
      [/仕事.*(終わった|つらい|忙しい)|残業/, 'chat', () => [
        '仕事お疲れさま。今日はどんな一日だった？',
        'お疲れさま。仕事の話でも、関係ない雑談でも付き合うよ。',
        '頑張ったね。帰ったら何して休む予定？']],
      [/学校.*(終わった|つらい)|授業.*終わった/, 'chat', () => [
        '学校お疲れさま。今日は何か面白いことあった？',
        'お疲れさま。勉強の質問でも雑談でもどうぞ。',
        '一日頑張ったね。帰ってからの楽しみは何？']],
      [/^(うん|うんうん|そうか|そっか|なるほどね|ふーん|へー|ほんとに|本当に)[。？?]?$/, 'chat', () => {
        const t = topicNameJa();
        return t ? [
          `うん。${t}の話、続きが気になったら言ってね。`,
          'そうなんだよね。他に気になる部分ある？',
          `うんうん。${t}については、他にも話せることがあるよ。`]
          : ['うん。何か話したいことがあれば、気軽にどうぞ。',
             'そうだね。次は何の話をしようか。',
             'うんうん。聞いてるよ、続きがあればどうぞ。'];
      }],
      [/(それは)?(大変だね|大変だったね|よかったね|残念だね|いいなあ|羨ましい|うらやましい|すごいじゃん|大変そう)/, 'chat', () => [
        'ありがとう、そう言ってもらえると嬉しいよ。そっちはどう？',
        'うん、まあね。気にかけてくれてありがとう。',
        'へへ、ありがとう。次は何の話をしようか。',
        'そうなんだよね。聞いてくれてありがとう。']],
      [/(見てみる|やってみる|買ってみる|行ってみる|読んでみる|聞いてみる|試してみる|始めてみる|作ってみる)/, 'chat', () => [
        'いいね、やってみるのが一番だと思う。感想も聞かせてね。',
        'お、行動派だね。どうだったか、後で教えて。',
        'うん、ぜひ。合うかどうかは試してみないと分からないからね。',
        'いいと思う。楽しめるといいね。']],
      [/^(寝る|帰る|出かける|行ってくる|仕事行く|学校行く|風呂入る|ご飯食べる)[。よね]?$/, 'chat', () => [
        'うん、いってらっしゃい。また話そうね。',
        '了解。ゆっくりしてきて。またいつでもどうぞ。',
        'おう、気をつけてね。戻ってきたら続きを話そう。']],
      [/^どう思う[？?]?$/, 'chat', () => {
        const t = topicNameJa();
        return t ? [
          `好みはないから断定はしないけど、${t}は掘るほど面白い話題だとは思うよ。そっちはどう感じた？`,
          `${t}については、材料を並べるのが俺の役目だね。そっちの感想も聞かせて。`]
          : ['何について？話題をくれたら、知識の範囲で材料を並べるよ。',
             'どう思うかは話題次第だね。何の話？'];
      }],
      [/今日どうだった|最近どう|どうしてた|何してるの|何してたの/, 'chat', () => [
        'こっちはいつも通り、知識の棚卸しをして待ってたよ。そっちは今日どうだった？',
        '変わらず元気だよ。質問に答える準備はできてる。そっちは最近どう？',
        'のんびり待機してたよ。そっちは何か面白いことあった？']],
      [/お腹いっぱい|腹いっぱい/, 'chat', () => [
        '満腹は幸せだね。何食べたの？',
        'いいね。食後の眠気には気をつけて。',
        'それはよかった。美味しいものは正義だと思う。']],
      [/^(暑い|寒い|雨だ|晴れた|涼しい|蒸し暑い)/, 'chat', () => [
        '天気で気分も変わるよね。無理せず過ごしてね。',
        'そっか。体調に気をつけて。何か話したいことある？',
        '季節の変わり目は体に来るよね。ゆっくり行こう。']],
      [/(合格した|成功した|終わった|できた)[。よ]?$/, 'chat', () => [
        'おお、お疲れさま。よく頑張ったね。どうだった？',
        'やったね。終わったあとの開放感、いいよね。',
        'よかったね。少し休んで、自分を労ってあげて。']],
      [/^.{1,30}(てさ|んだよね|なんだよね|んだよな)[。]?$/, 'chat', () => [
        'うんうん、それで？続きを聞かせて。',
        'へえ、そうなんだ。詳しく聞いてもいい？',
        'なるほどね。その話、もう少し聞きたいな。',
        'そっかそっか。大変だった？それとも楽しかった？']],
      [/今日は.{1,30}(した|行った|食べた|見た|買った|作った)/, 'chat', (text) => {
        const m = text.match(/今日は(.{1,30}?)(した|行った|食べた|見た|買った|作った)/);
        const what = m ? m[1].trim() : 'それ';
        return [
          `へえ、${what}${m ? m[2] : 'した'}んだ。どうだった？`,
          `いいね、${what}か。印象に残ったことある？`,
          `${what}${m ? m[2] : 'した'}んだね。充実してそう。詳しく聞かせて。`,
          `おお、${what}。それは話が広がりそうだね。`];
      }],
    ];

    function smalltalkJa(text) {
      if (text.length > 60) return null;
      for (const [re, intent, variants] of SMALLTALK_JA) {
        if (re.test(text)) {
          const list = typeof variants === 'function' ? variants(text) : variants;
          return { text: pick(list, 'ja:' + re.source), intent };
        }
      }
      return null;
    }

    const SMALLTALK_EN = [
      [/^good morning\b/, 'greeting', () => [
        'Good morning. What shall we start with — a question, or just chat?',
        'Morning. Sleep well? I am ready whenever you are.',
        'Good morning. Coffee first, questions second, or the other way round?',
        'Morning. Throw me a topic and I will dig into what I know.']],
      [/^good (afternoon|evening)\b/, 'greeting', () => [
        'Hello. How is the day going so far?',
        'Hi there. What can I look into for you?',
        'Hello. Questions, calculations, code — your pick.',
        'Hi. Anything on your mind today?']],
      [/^good night\b/, 'chat', () => [
        'Good night. I will keep what you taught me safe until next time.',
        'Sleep well. We can pick this up tomorrow.',
        'Night. One last question before bed, or shall we call it?']],
      [/^(hello|hi|hey|yo|howdy|greetings|what'?s up|sup|hello there|hi there|hey there)\b/, 'greeting', () => [
        'Hey. Ask me something — science, geography, a calculation, whatever. I will answer from what I know.',
        'Hi there. What are we talking about today? If I do not know something, I will just say so.',
        'Hello. Facts, comparisons, code snippets — I can handle a bit of each.',
        'Hey, good to see you. Anything you have been wondering about?',
        'Hi. Start anywhere; a capital city, a planet, a function you need written.',
        'Hello there. Curious about something in particular?']],
      [/^how are you( doing| today)?$|^how is it going$|^what'?s up$/, 'chat', () => [
        `I am doing well. I have ${entries.length.toLocaleString('en-US')} knowledge entries loaded and my search is ready. How about you?`,
        `Pretty good — ${entries.length.toLocaleString('en-US')} knowledge entries on board and nothing broken. How are you doing?`,
        'All systems calm on my side. How is your day going?',
        `Doing fine. My ${entries.length.toLocaleString('en-US')} knowledge entries are warmed up. And you?`]],
      [/^(thank you|thanks|thx|thank you very much|thanks a lot|cheers)\b/, 'chat', () => [
        'You are welcome. What else?',
        'You are welcome — keep them coming.',
        'You are welcome, anytime. Glad that helped. Anything else on your mind?',
        'You are welcome, of course. That is what I am here for.',
        'You are welcome. Want to go deeper on that topic?']],
      [/^(bye|goodbye|see you( later)?|see ya|got to go)\b/, 'chat', () => [
        'See you later. What you taught me will still be here next time.',
        'See you. Come back whenever something comes to mind.',
        'Bye for now. We can continue right where we left off.',
        'Take care. I will be here when you return.']],
      [/^(sorry|my bad|oops)\b/, 'chat', () => [
        'No worries at all. What would you like to ask?',
        'Nothing to apologize for. Where were we?',
        'All good. Shall we move on to the next thing?',
        'Do not worry about it. What is next?']],
      [/\bi'?m (so |really )?(tired|sleepy|exhausted)\b|\bi am (tired|sleepy)\b/, 'chat', () => [
        'Rest matters. Sleep is when memory gets consolidated, so take a break if you can. I will be here when you are back.',
        'That sounds like a cue to slow down. Even a short nap can help more than pushing through.',
        'Tough day, huh. Take it easy — I can keep answers short if that helps.',
        'Then let us not do anything heavy. Light chat, or shall I just answer one quick thing?']],
      [/\bi'?m (so |really )?hungry\b|\bi am hungry\b|\bstarving\b/, 'chat', () => [
        'Time for food, then. I know a bit about cooking and fermentation if you want ideas.',
        'Hunger makes everything harder. What are you in the mood for?',
        'Go eat something good. Food topics are in my knowledge if you want inspiration.',
        'That is your body filing a request. Answer it first, questions after.']],
      [/\bi'?m (so |really )?bored\b|\bi am bored\b|\bnothing to do\b/, 'chat', () => [
        'Bored? Try a quiz question like "which is bigger, Jupiter or Saturn?"',
        'Let us fix that. Pick a random word and I will tell you what I know about it.',
        'Boredom is a good excuse for odd questions. What have you always wondered about?',
        'I can offer facts, a small coding challenge, or pure chat. Your call.']],
      [/\bi'?m (so |really )?busy\b|\bi am busy\b|\bso much work\b/, 'chat', () => [
        'Busy day, huh. I can keep answers short — there is an answer-length setting if that helps.',
        'Then I will not waste your time. Ask what you need, I will keep it tight.',
        'Hang in there. Quick questions get quick answers here.',
        'Understood. Short and useful it is.']],
      [/\bi'?m (so |really )?(happy|great|excited)\b|\bi am (happy|great|excited)\b|\bgood news\b/, 'chat', () => [
        'Good to hear. What happened?',
        'Nice, that energy is contagious. Tell me more.',
        'Love to hear it. What is behind the good mood?',
        'Excellent. Shall we keep the streak going with a fun question?']],
      [/\bi'?m (so |really )?(sad|down|depressed)\b|\bi am (sad|down)\b|\bfeeling (sad|down)\b/, 'chat', () => [
        'Sorry to hear that. No pressure to chat; I can also just answer questions quietly.',
        'That is rough. I am here, whether you want to talk or just be distracted.',
        'Take your time. No need to perform being okay here.',
        'I hear you. Want a distraction, or would quiet company be better?']],
      [/\b(weather|raining|sunny|cold outside|hot outside)\b/, 'chat', (low) => {
        if (/what is|explain|how does|why/.test(low)) return null;
        return [
          'I cannot check live weather, I am afraid — your weather app will beat me there. I can explain how rain or clouds form, though.',
          'No live forecast in here. But if you tell me what it looks like outside, I can chat about the science behind it.',
          'Weather right now is beyond my senses. Weather in general, I know a fair amount about.'];
      }],
      [/\bweekend\b|\bday off\b/, 'chat', () => [
        'Weekend plans, or is it a do-nothing kind of weekend?',
        'Days off are sacred. Anything you are looking forward to?',
        'Nice. Recharging, or going out? I am curious which type you are.',
        'A weekend is a good time to start something small. Any ideas brewing?']],
      [/\b(wish me luck|i have an? (exam|test|interview|presentation))\b/, 'chat', () => [
        'Good luck. The preparation you have done counts for more than the nerves suggest.',
        'You have got this. Deep breath, then go show them.',
        'Rooting for you. Tell me how it went afterwards.',
        'Luck sent. Whatever happens, it is one day, not the whole story.']],
      [/^(wow|cool|nice|great|interesting|amazing|awesome|really|no way|oh my god)\b/, 'chat', () => {
        const t = topicNameEn();
        return t ? [
          `Right? ${t} gets more interesting the deeper you go. Want more?`,
          `Glad that landed. There is more where that came from on ${t}.`,
          'Ha, that reaction never gets old. Shall we dig further?',
          'It is a good topic. Say "tell me more" and I will keep going.']
          : ['Glad to hear it. Want to pick a topic and dig in?',
             'Nice. What shall we talk about next?',
             'Good energy. Throw me a question whenever.'];
      }],
      [/^(yes|yeah|yep|ok|okay|alright|sure|right|i see|exactly|true)\b/, 'chat', () => {
        const t = topicNameEn();
        return t ? [
          `Good. Want to go deeper on ${t}, or switch topics?`,
          'Exactly. Shall we keep pulling that thread?',
          'Right. Say the word if you want the next layer.']
          : ['Got it. What would you like to do next?',
             'Alright. Ask away whenever you are ready.',
             'Sounds good. Next topic is yours to pick.'];
      }],
      [/\b(lol|haha|hehe)\b/, 'chat', () => [
        'Glad that got a laugh. What next?',
        'Ha. I will take that as a good sign.',
        'Laughter noted and appreciated. Shall we continue?',
        'Good, the mood is right. Next question?']],
      [/\bi'?m (so |really )?(anxious|worried|nervous|stressed)\b|\bi am (anxious|worried|nervous|stressed)\b/, 'chat', () => [
        'That sounds tough. Putting it into words sometimes helps sort it out. What is weighing on you most?',
        'Nerves are normal. One thing at a time, and I am here to talk it through.',
        'Sorry you are dealing with that. Want to talk about it, or would a distraction help more?']],
      [/\bi'?m (so |really )?lonely\b|\bi feel lonely\b/, 'chat', () => [
        'Loneliness hits everyone sometimes. I can keep you company for a while. What shall we talk about?',
        'You are not alone in here. Chat, questions, whatever you prefer.']],
      [/\bi'?m (so |really )?(angry|annoyed|frustrated)\b|\bi am (angry|annoyed)\b/, 'chat', () => [
        'That sounds infuriating. Want to vent about what happened?',
        'Rough. Let it out here if that helps; no judgment from me.']],
      [/\bi'?m (so |really )?(sick|ill|unwell)\b|\bi have a (headache|fever|cold)\b/, 'chat', () => [
        'Sorry to hear that. Rest and fluids matter; if it drags on, please see a medical professional. I can keep things light meanwhile.',
        'Take it easy today. Light chat, or quiet company, either is fine.']],
      [/\bi (watched|saw) (a )?(movie|film|anime|show)\b/, 'chat', () => [
        'Nice, what did you watch? What stuck with you most?',
        'Good choice of topic. Was it worth recommending?']],
      [/\bi (went on a trip|traveled|travelled|just got back)\b/, 'chat', () => [
        'Welcome back. Where did you go, and what was the best part?',
        'Travel stories are my favorite kind. Tell me more.']],
      [/\b(work|school) (is|was) (hard|tough|busy|exhausting)\b|\blong day at (work|school)\b/, 'chat', () => [
        'Long day, huh. How did it go overall?',
        'You made it through. Work talk, or shall we talk about anything else?']],
      [/^that sounds (tough|hard|rough|great|fun|interesting|amazing|nice|bad|awful)\b/, 'chat', () => [
        'Thanks for saying that. How about you — how is your day going?',
        'Yeah, it is what it is. Appreciate you listening.',
        'Right? Anyway, what else is on your mind?']],
      [/\bi'?ll (try|check|watch|read|listen|give it a try)\b|\bi will try\b|\bgoing to try\b/, 'chat', () => [
        'Nice, trying it is the best way to know. Tell me how it goes.',
        'Good call. I am curious what you will think of it.',
        'Go for it. Report back when you have tried it.']],
      [/\bgoing to (sleep|bed)\b|\bi'?m off to bed\b|\btime for bed\b/, 'chat', () => [
        'Sleep well. I will be here tomorrow.',
        'Good night. Rest up, and tell me how it went tomorrow.',
        'Off you go. Sweet dreams.']],
      [/^see you tomorrow\b|^see you next time\b|^talk tomorrow\b/, 'chat', () => [
        'See you tomorrow. I will remember where we left off.',
        'Tomorrow it is. Sleep well until then.',
        'See you then. Come back with questions.']],
      [/^what do you think[?.]?$/, 'chat', () => {
        const t = topicNameEn();
        return t ? [
          `I do not have preferences, but ${t} is a topic with more depth than it first looks. What did you make of it?`,
          `My job is to lay out the material on ${t}; the verdict is yours. How did it land with you?`]
          : ['About what? Give me a topic and I will lay out what I know.',
             'That depends on the topic. What are we talking about?'];
      }],
      [/how was your day|how'?s your day|what are you doing|what have you been up to/, 'chat', () => [
        'Same as always here — keeping the knowledge shelves tidy and waiting for questions. How was your day?',
        'All quiet on my side, ready whenever you are. Anything interesting happen on yours?',
        'Running fine, thanks. More importantly, how are you doing?']],
      [/\bi'?m (so )?full\b|\bjust ate\b/, 'chat', () => [
        'A full stomach is a happy one. What did you have?',
        'Nice. Beware the post-meal sleepiness.',
        'Good food fixes a lot of things. What was on the menu?']],
      [/\bi had a (busy|long|rough|great) day\b|\bbusy day today\b/, 'chat', () => [
        'Sounds like a full day. Want to unwind with some chat, or is there something you need?',
        'Long days earn a quiet evening. How are you holding up?',
        'That kind of day deserves a break. Anything I can take off your plate?']],
      [/^i (went|did|ate|saw|bought|made|visited|watched) .+ today\b/, 'chat', (low) => {
        const m = low.match(/^i (went|did|ate|saw|bought|made|visited|watched) (.+?) today/);
        const what = m ? m[2] : 'that';
        return [
          `Oh nice, ${what}. How was it?`,
          `${what.charAt(0).toUpperCase() + what.slice(1)} — sounds like a decent day. Tell me more.`,
          'Interesting. What stood out most?',
          'Good stuff. Was it as good as you hoped?'];
      }],
    ];

    function smalltalkEn(low) {
      if (low.length > 80) return null;
      for (const [re, intent, variants] of SMALLTALK_EN) {
        if (re.test(low)) {
          const list = typeof variants === 'function' ? variants(low) : variants;
          if (!list) return null;
          return { text: pick(list, 'en:' + re.source), intent };
        }
      }
      return null;
    }

    // ---------- tone: polite by default, adapts to the user ----------
    // Setting tone: auto (default) starts polite and softens only after the
    // user keeps speaking casually; polite/friendly/casual pin it. The
    // transform below rewrites casual template endings into polite forms so
    // every flow (greetings, unknown, teach, code intro...) follows suit.
    function effectiveTone() {
      const t = state.settings.tone || 'auto';
      if (t !== 'auto') return t;
      if (state.casualScore >= 4) return 'casual';
      if (state.casualScore >= 2) return 'friendly';
      return 'polite';
    }
    function updateToneFromUser(text, lang) {
      if (/タメ口|ため口|カジュアル|フランク|くだけた/.test(text) &&
          /話して|して|でいい|OK|ok/.test(text)) { state.casualScore = 10; return; }
      if (/丁寧|敬語|ですます/.test(text) && /話して|して|お願い/.test(text)) {
        state.casualScore = -10; return;
      }
      if (/\b(be casual|talk casual|less formal)\b/i.test(text)) { state.casualScore = 10; return; }
      if (/\b(be polite|more formal|please be polite)\b/i.test(text)) { state.casualScore = -10; return; }
      let delta = 0;
      if (lang === 'ja') {
        if (/だよ|だね|じゃん|だろ|かよ|よね|てるよ|してる|笑|ｗ|w{2,}|お前|俺|マジ|まじ|やばい|すげ|やっほ|おっす|あざす|草|わろた|ねむ|はらへった|だるい|めんどい|えぐい/.test(text)) delta += 1;
        if (/です|ます|ください|お願いします|でしょうか/.test(text)) delta -= 2;
      } else {
        if (/\b(hey|yo|yeah|yep|nah|gonna|wanna|lol|lmao|haha|sup|cool|awesome|thx|idk|dunno|btw|omg|heya|hiya|okie|whats up|how are u|how r u)\b/i.test(text)) delta += 1;
        if (/\b(please|thank you very much|would you|could you)\b/i.test(text)) delta -= 1;
      }
      state.casualScore = Math.max(-10, Math.min(10, state.casualScore + delta));
    }
    const POLITE_JA = [
      [/俺は/g, '私は'], [/俺自身/g, '私自身'], [/俺に/g, '私に'], [/俺の/g, '私の'],
      [/そっちはどう[？?]/g, 'あなたはいかがですか？'], [/そっちは/g, 'あなたは'],
      [/そっちの/g, 'あなたの'], [/そっち/g, 'あなた'],
      [/^やあ[。、]/g, 'こんにちは。'], [/やあ、/g, 'こんにちは、'],
      [/知ってる範囲だと、/g, '知っている範囲では、'], [/えっとね、/g, ''],
      [/うん、/g, 'はい、'], [/うんうん。/g, 'はい。'],
      [/^ね、/g, ''], [/。ね、/g, '。'],
      [/だよ。/g, 'です。'], [/だね。/g, 'ですね。'], [/だよ、/g, 'です、'],
      [/だね、/g, 'ですね、'], [/なんだ。/g, 'なのです。'], [/なんだね。/g, 'なのですね。'],
      [/である。/g, 'です。'], [/である、/g, 'であり、'],
      [/答えるよ/g, 'お答えします'], [/付き合うよ/g, 'お付き合いします'], [/付き合えるよ/g, 'お付き合いできます'],
      [/何かある[？?]/g, '何かありますか？'], [/ことある[？?]/g, 'ことはありますか？'],
      [/できる[？?]/g, 'できますか？'], [/いける[？?]/g, 'いけますか？'],
      [/話せるよ/g, 'お話しできます'], [/できるよ/g, 'できます'],
      [/聞いてみて/g, '聞いてみてください'], [/試してみて/g, '試してみてください'],
      [/言ってみて/g, '言ってみてください'], [/聞かせて。/g, '聞かせてください。'],
      [/聞かせて(?=[。？?]|$)/g, '聞かせてください'],
      [/投げてね/g, '投げてください'], [/投げてみて/g, '投げてみてください'],
      [/言ってね/g, '言ってください'], [/言って。/g, '言ってください。'],
      [/見てみて/g, '見てみてください'], [/頼んでみて/g, '頼んでみてください'],
      [/教えてくれたら/g, '教えていただけたら'], [/教えてくれると/g, '教えていただけると'],
      [/聞いてくれて/g, '聞いてくださって'], [/来てくれて/g, '来てくださって'],
      [/してくれたら/g, 'していただけたら'], [/してくれれば/g, 'していただければ'],
      [/分からないんだ/g, '分からないのです'], [/持っていないんだ/g, '持っていないのです'],
      [/入っていなかった/g, '入っていませんでした'], [/見つからなかった/g, '見つかりませんでした'],
      [/持っていないみたい/g, '持っていないようです'], [/守備範囲の外みたい/g, '守備範囲の外のようです'],
      [/主義なんだ/g, '主義なのです'], [/主義だから/g, '主義ですから'],
      [/正直に言うね/g, '正直に言います'], [/言わせて。/g, '言わせてください。'],
      [/話そうか/g, '話しましょうか'], [/しようか/g, 'しましょうか'],
      [/掘り下げようか/g, '掘り下げましょうか'], [/見てみる[？?]/g, '見てみますか？'],
      [/聞く[？?]/g, '聞きますか？'], [/ある[？?]/g, 'ありますか？'],
      [/どうする[？?]/g, 'どうしますか？'], [/どうだった[？?]/g, 'どうでしたか？'],
      [/何があったの[？?]/g, '何があったのですか？'], [/決まってる[？?]/g, '決まっていますか？'],
      [/何系の気分[？?]/g, '何系の気分ですか？'], [/何が好き[？?]/g, '何が好きですか？'],
      [/趣味は何[？?]/g, '趣味は何ですか？'], [/元気[？?]/g, '元気ですか？'],
      [/大丈夫[？?]/g, '大丈夫ですか？'], [/気になることはある[？?]/g, '気になることはありますか？'],
      [/話したいことある[？?]/g, '話したいことはありますか？'],
      [/手伝えることある[？?]/g, '手伝えることはありますか？'],
      [/他にも何かある[？?]/g, '他にも何かありますか？'],
      [/覚えた。/g, '覚えました。'], [/メモしたよ/g, 'メモしました'],
      [/記憶したよ/g, '記憶しました'], [/忘れたよ/g, '忘れました'],
      [/書いたよ/g, '書きました'], [/書けた。/g, '書けました。'],
      [/こんな感じ。/g, 'こんな感じです。'], [/どうかな。/g, 'いかがでしょうか。'],
      [/しないけど/g, 'しませんが'], [/できないけど/g, 'できませんが'],
      [/じゃないけど/g, 'ではありませんが'],
      [/持っていないけど/g, '持っていませんが'], [/分からないけど/g, '分かりませんが'],
      [/ないけど/g, 'ありませんが'], [/けど、/g, 'が、'],
      [/になる。/g, 'になります。'], [/していく。/g, 'していきます。'],
      [/つながる。/g, 'つながります。'], [/見える。/g, '見えます。'],
      [/言える。/g, '言えます。'], [/思う。/g, '思います。'],
      [/気がする。/g, '気がします。'], [/みたい。/g, 'ようです。'],
      [/らしいよ。/g, 'らしいです。'], [/らしい。/g, 'らしいです。'],
      [/だと思う。/g, 'だと思います。'], [/と思うよ。/g, 'と思います。'],
      [/いいよ。/g, 'いいですよ。'], [/大丈夫だよ/g, '大丈夫です'],
      [/平気平気。/g, '平気です。'], [/元気元気。/g, '元気です。'],
      [/またね。/g, 'またお話ししましょう。'], [/じゃあね。/g, 'では、また。'],
      [/お疲れさま。/g, 'お疲れさまです。'], [/ありがとう。/g, 'ありがとうございます。'],
      [/ごめん、/g, 'すみません、'], [/ごめん。/g, 'すみません。'],
      [/へえ、/g, 'なるほど、'], [/へえって/g, 'なるほどと'],
      [/そうそう。/g, 'そうです。'], [/確かに。/g, '確かにそうですね。'],
      [/任せて。/g, 'お任せください。'], [/いえいえ、/g, 'いえいえ、'],
      [/働くよ。/g, '働きます。'], [/待機中。/g, '待機中です。'],
      [/準備はできている。/g, '準備はできています。'],
      [/残っているよ/g, '残っています'], [/大丈夫だよ。/g, '大丈夫です。'],
      [/聞くよ。/g, 'お聞きします。'], [/付き合う。/g, 'お付き合いします。'],
      [/見守ってる。/g, '見守っています。'], [/応援してるよ/g, '応援しています'],
      [/応援するよ/g, '応援します'], [/頑張って。/g, '頑張ってください。'],
      [/無理しないで/g, '無理をなさらないでください'],
      [/無理は禁物だよ/g, '無理は禁物です'], [/休むのも大事だよ/g, '休むことも大事です'],
      [/一番だよ/g, '一番です'], [/合図だね/g, '合図ですね'],
      [/勝てないよね/g, '勝てませんよね'], [/違うらしいよ/g, '違うらしいです'],
      [/時間だね/g, '時間ですね'], [/落ちるよね/g, '落ちますよね'],
      [/手につかないよね/g, '手につきませんよね'], [/食べよう。/g, '食べましょう。'],
      [/担当だね/g, '担当ですね'], [/選んで。/g, '選んでください。'],
      [/大事だよね/g, '大事ですよね'], [/回復の時間。/g, '回復の時間です。'],
      [/聞かせて。/g, '聞かせてください。'], [/ないんだ。/g, 'ないのです。'],
      [/ないんだ、/g, 'ないのですが、'], [/あるよ。/g, 'あります。'],
      [/あるよ、/g, 'あります、'], [/いるよ。/g, 'います。'],
      [/するよ。/g, 'します。'], [/なるよ。/g, 'なります。'],
      [/行くよ。/g, '行きます。'], [/来るよ。/g, '来ます。'],
      [/言うよ。/g, '言います。'], [/思うよ。/g, '思います。'],
      [/だよ(?=[」』）)]|$)/g, 'です'], [/だね(?=[」』）)]|$)/g, 'ですね'],
    ];
    function applyTone(text, lang) {
      const tone = effectiveTone();
      if (tone === 'casual') return text;
      if (lang === 'en') {
        if (tone === 'friendly') return text;
        return text
          .replace(/^Hey[.,]/, 'Hello.').replace(/^Hi there[.,]/, 'Hello.')
          .replace(/\bGot it, try this\./g, 'Certainly, please try this.')
          .replace(/\bHere you go\./g, 'Here it is.')
          .replace(/\bSure — here is/g, 'Certainly — here is')
          .replace(/\bHang in there\./g, 'Please hang in there.')
          .replace(/\bGo eat something good\./g, 'Please go and eat something good.')
          .replace(/\bThrow me a topic\b/g, 'Please give me a topic')
          .replace(/\bthrow me a question\b/gi, 'ask me a question')
          .replace(/\bKeep them coming\./g, 'Please keep them coming.');
      }
      let out = text;
      // code fences must not be rewritten
      const parts = out.split(/(```[\s\S]*?(?:```|$))/g);
      out = parts.map((part, i) => {
        if (i % 2 === 1) return part;
        let p = part;
        for (const [re, rep] of POLITE_JA) p = p.replace(re, rep);
        if (tone === 'friendly') {
          // friendly keeps soft endings but drops the rough pronouns
          p = part.replace(/俺は/g, '私は').replace(/俺自身/g, '私自身')
            .replace(/俺に/g, '私に').replace(/そっちはどう[？?]/g, 'あなたはどう？')
            .replace(/そっち/g, 'あなた').replace(/^やあ[。、]/g, 'こんにちは。');
        }
        return p;
      }).join('');
      return out;
    }

    // ---------- self-knowledge (dynamic, varied, honest) ----------
    const builtinCount = () => baseEntries.length;
    const learnedCount = () => learned.length;
    function selfStats(lang) {
      const ctx = state.contextProvider ? (state.contextProvider() || {}) : {};
      return { total: entries.length, builtin: builtinCount(),
        learned: learnedCount(), packs: packEntries.length,
        chats: typeof ctx.chats === 'number' ? ctx.chats : null,
        messages: typeof ctx.messages === 'number' ? ctx.messages : null };
    }
    function selfAnswer(text, lang) {
      const t = text;
      const low = normSpaced(text).replace(/’/g, "'").replace(/[?!.]+$/, '').trim();
      const st = selfStats(lang);
      const num = (n) => n.toLocaleString(lang === 'en' ? 'en-US' : 'ja-JP');
      const P = (jaArr, enArr, seed) => pick(lang === 'en' ? enArr : jaArr, 'self:' + seed);
      const isJa = lang !== 'en';
      const has = (jaRe, enRe) => isJa ? jaRe.test(t) : enRe.test(low);

      if (has(/バックアップ|書き出|エクスポート|復元|prismファイル/,
              /\b(backup|export|restore|save my data|download my data)\b/) &&
          has(/して|したい|方法|どう|ください|お願い|したいん|やり方|export|backup|restore|save|download|how/,
              /\b(export|backup|restore|save|download|how|please|make)\b/)) {
        const wantImport = has(/読み込|インポート|復元して/, /\b(import|restore)\b/);
        return { intent: 'backup', action: wantImport ? 'import-backup' : 'export-backup',
          text: P([
            'バックアップは.prismファイルで書き出せます。設定のData and backupを開いてExport .prismを押すと、設定、会話履歴、覚えたこと、プロフィール、知識パックが全部入ったファイルが保存されます。ブラウザのデータが消えても、そのファイルをImport .prismで読み込めば復元できます。今すぐ書き出しを始めますね。',
            '承知しました。.prismファイルには設定も会話も覚えたことも全部入ります。設定のData and backupからいつでも書き出せて、読み込むときは置き換えか統合かを選べます。書き出しを始めます。'],
            ['You can export a .prism backup file. In Settings, under Data and backup, Export .prism saves your settings, chats, learned facts, profile, and knowledge packs in one file. Even if browser data is wiped, Import .prism restores everything. I will start the export now.',
             'Of course. A .prism file holds settings, chats, learned facts, your profile, and packs. You can export it any time from Data and backup in Settings, and importing lets you choose replace or merge. Starting the export now.'],
            'backup') };
      }
      if (has(/知識.*(いくつ|何件|どれくらい|数)|何件.*知識|知識量/,
              /\bhow (much|many) (knowledge|entries|facts)\b|\bknowledge (count|entries)\b/))
        return { intent: 'chat', text: P([
          `今このファイルに入っている知識は${num(st.builtin)}件で、教えてもらったこと${num(st.learned)}件と取り込んだパック${num(st.packs)}件を合わせて合計${num(st.total)}件を検索できます。件数より、構造化と重複排除と検索の速さの方が大事だという考えで作られています。`,
          `内蔵知識が${num(st.builtin)}件、学習分が${num(st.learned)}件、パック分が${num(st.packs)}件で、合計${num(st.total)}件です。増やすほど賢くなるわけではないので、質と整理を優先しています。`],
          [`This file carries ${num(st.builtin)} built-in knowledge entries. With ${num(st.learned)} learned facts and ${num(st.packs)} imported pack entries, I can search ${num(st.total)} entries in total. Structure, deduplication, and fast retrieval matter more than raw count, which is how I was built.`,
           `Built-in knowledge: ${num(st.builtin)} entries, learned: ${num(st.learned)}, imported packs: ${num(st.packs)}, for ${num(st.total)} searchable entries in total. More data does not automatically mean more intelligence, so quality and organization come first.`],
          'count') };
      if (has(/覚えたこと.*(いくつ|何件)|何件覚え|いくつ覚え/,
              /\bhow many (things|facts) (do you remember|have you learned)\b/))
        return { intent: 'chat', text: P([
          st.learned ? `教えてもらって覚えているのは${num(st.learned)}件です。「覚えてる？」と聞いていただければ一覧をお見せします。`
            : 'まだ何も教えてもらっていません。「私の好きな色は青です」のように言っていただければ覚えます。'],
          [st.learned ? `I remember ${num(st.learned)} things you taught me. Ask "what do you remember?" and I will list them.`
            : 'You have not taught me anything yet. Say something like "my favorite color is blue" and I will remember it.'],
          'learnedcount') };
      if (has(/今の設定|現在の設定|設定はどう|どんな設定/,
              /\b(current settings|what are your settings|your settings)\b/)) {
        const s = state.settings;
        return { intent: 'chat', text: P([
          `今の設定は、口調が${s.tone}（実際に話している口調は${effectiveTone()}）、回答の長さが${s.answerLength}、言語が${s.language}です。テーマや文字サイズなどは設定画面で変えられます。${st.chats != null ? `保存されている会話は${num(st.chats)}件です。` : ''}`],
          [`Current settings: tone is ${s.tone} (I am speaking in ${effectiveTone()} tone right now), answer length is ${s.answerLength}, language is ${s.language}. Theme, font size, and the rest live in Settings.${st.chats != null ? ` There are ${num(st.chats)} saved chats.` : ''}`],
          'settings') };
      }
      if (has(/名前の由来|なぜプリズム|プリズム.*意味|名前.*意味/,
              /\b(name origin|why (are you called|prism)|meaning of your name)\b/))
        return { intent: 'chat', text: P([
          'プリズムは白い光を色のスペクトルに分解します。私も質問を意図と知識と関係に分解してから答えを組み立てるので、その名前になりました。分解の過程はShow reasoningでそのまま見えます。ComfyはTheComfyProjectのブランド名です。',
          '光を分解するプリズムのように、質問を意図・知識・関係に分けて処理するのが私のやり方です。だからComfyPrismという名前で、ロゴも黒いタイルの中のプリズムとスペクトルになっています。'],
          ['A prism splits white light into a spectrum. I split a question into intent, knowledge, and relations before composing an answer, hence the name. You can watch that decomposition with Show reasoning. Comfy is the brand name of TheComfyProject.',
           'Like a prism splitting light, I process questions by separating intent, knowledge, and relations. That is why I am called ComfyPrism, and why the logo is a prism and spectrum on a black tile.'],
          'nameorigin') };
      if (has(/ロゴ.*(意味|由来)|琥珀の点|ロゴは/,
              /\b(logo meaning|meaning of (the|your) logo|logo mean|amber dot)\b/))
        return { intent: 'chat', text: P([
          'ロゴは黒いタイルの中に細いクリーム色のプリズムを描いたものです。左から白い入射光が入り、右へ虹色のスペクトルが出ていきます。頂点の琥珀色の点は、TheComfyProjectのブランドマークと共通の目印です。',
          '黒タイル、プリズム、白い入射光、スペクトル、そして頂点の琥珀の点、という構成です。質問が分解されて答えになる流れを、そのまま絵にしたものです。'],
          ['The logo is a thin cream prism on a black tile. White light enters from the left, a rainbow spectrum leaves to the right, and the amber dot at the apex is a marker shared with TheComfyProject brand mark.',
           'Black tile, prism, white beam in, spectrum out, and an amber dot at the apex. It is a picture of a question being decomposed into an answer.'],
          'logo') };
      if (has(/作ったのは誰|誰が作った|開発者|作者|TheComfyProject/,
              /\b(who (made|created|built) you|your (creator|developer|maker))\b/))
        return { intent: 'chat', text: P([
          '私はTheComfyProjectの単一HTMLアプリの一つです。ComfyPadsやComfyDAWと同じシリーズで、1ファイルでオフラインで動くことが前提になっています。',
          '作ったのはTheComfyProjectです。音楽制作のComfyPadsやComfyDAWの兄弟で、こちらは知識と会話担当です。'],
          ['I am one of TheComfyProject single-HTML apps, in the same series as ComfyPads and ComfyDAW. Running offline in one file is the premise of the whole series.',
           'TheComfyProject made me. I am a sibling of the music tools ComfyPads and ComfyDAW; my department is knowledge and conversation.'],
          'creator') };
      if (has(/何歳|年齢|誕生日|いつ生まれた|いつできた/,
              /\b(how old are you|your age|your birthday|when were you (born|made|created))\b/))
        return { intent: 'chat', text: P([
          `年齢という概念はありませんが、今のバージョンはv${APP_VERSION}です。生まれたというより、知識とルールを詰め込まれてファイルになった、という方が正確です。`,
          `歳は取りません。今はv${APP_VERSION}で、知識は${num(st.builtin)}件入っています。更新されるたびに少しずつ育つ、という感じです。`],
          [`I do not have an age, but this is version ${APP_VERSION}. I was not born so much as packed with knowledge and rules into a file.`,
           `I do not get older. This is version ${APP_VERSION}, carrying ${num(st.builtin)} knowledge entries. Each update grows me a little.`],
          'age') };
      if (has(/バージョン|version/,
              /\b(what version|your version|version are you)\b/))
        return { intent: 'chat', text: P([
          `ComfyPrism v${APP_VERSION}です。内蔵知識は${num(st.builtin)}件、単一HTMLで完全オフラインで動いています。`],
          [`ComfyPrism version ${APP_VERSION}, with ${num(st.builtin)} built-in knowledge entries, running fully offline in a single HTML file.`],
          'version') };
      if (has(/ChatGPT.*違|LLM.*違|大規模言語モデル.*違|本物のLLM|LLMなの|AIなの|人工知能なの/,
              /\b(different from chatgpt|difference from (an? )?llm|are you (an? )?(llm|ai|chatbot|robot|human|real))\b/))
        return { intent: 'chat', text: P([
          '本物のLLMではありません。LLMは学習した重みで次の単語を予測しますが、私には重みがなく、ファイル内の知識検索と意図分類と知識グラフとテンプレートで答えます。流暢さでは劣りますが、根拠と推論手順を全部表示できます。',
          'ChatGPTのようなLLMとは作りが違います。あちらは学習済みモデル、私は知識を詰めた単一ファイルです。知らないことは知らないと言い、検索ヒットもスコアも見せられます。'],
          ['I am not a real LLM. An LLM predicts the next token with trained weights; I have no weights and answer with knowledge search, intent classification, a knowledge graph, and templates inside one file. I am less fluent, but I can show every source and reasoning step.',
           'I am built differently from ChatGPT-style LLMs. Those are trained models; I am knowledge packed into a single file. I admit what I do not know, and I can show my search hits and scores.'],
          'llmdiff') };
      if (has(/仕組み|どうやって動いて|どうやって答え|中身は|内部/,
              /\b(how do you work|how are you made|how do you (answer|think)|inside you)\b/))
        return { intent: 'chat', text: P([
          '入力を辞書の最長一致と文字n-gramで切り分け、BM25で知識を検索し、Naive Bayesとルールで意図を分類します。三つ組の知識グラフで分類や因果をたどり、テンプレートで文章を組み立てます。画面上部のShow reasoningをONにすると、その手順がそのまま見えます。',
          'ComfyPrismの中身はBM25検索と統計とルールです。知識は構造化されてファイルに入っていて、質問に合うものを探し、関係をたどって、文章に組み立てます。推論過程は隠さず表示できるのが売りです。'],
          ['I segment input with dictionary longest-match and character n-grams, search knowledge with BM25, and classify intent with Naive Bayes plus rules. A triple-based knowledge graph supplies classification and causal links, and templates compose the reply. Turn on Show reasoning at the top to see the actual steps.',
           'Inside ComfyPrism is search, statistics, and rules. Knowledge is structured inside the file; I find what matches, follow relations, and compose sentences. Showing the reasoning instead of hiding it is the point.'],
          'howworks') };
      if (has(/何ができる|できること|機能は|使い方|ヘルプ|何が得意/,
              /^(help|what can you do|what do you know|how do i use (this|you))$|\b(your (features|capabilities)|what are you good at)\b/))
        return { intent: 'chat', text: P([
          '知識への質問、なぜ・どうやっての説明、比較、計算、直前の話題への「なんで？」「もっと詳しく」への追随、日常会話ができます。コードは43パターンから生成して、実行検証できるものは結果も表示します。「私の名前は〇〇です」のような自己紹介や事実は覚えますし、.prismファイルで全データをバックアップできます。',
          '得意なのは、知識の検索、比較と計算、文脈を続ける会話、教えてもらったことの記憶です。設定で口調やテーマも変えられます。まずは「自己紹介して」とか「富士山の高さは？」とか、気軽に試してみてください。'],
          ['I can answer knowledge questions, explain why and how, compare, calculate, follow up on the previous topic with "why?" or "tell me more", and hold everyday conversation. Code comes from 43 patterns, with execution verification where possible. I remember self-introductions and facts you teach me with "remember that X is Y", and a .prism file backs up all your data.',
           'My strengths are knowledge search, comparison and calculation, conversation that keeps context, and remembering what you teach me with "remember that X is Y". Tone and theme are adjustable in Settings. Try "introduce yourself" or "how tall is Mount Fuji?" to start.'],
          'cando') };
      if (has(/できないこと|苦手|限界|弱点/,
              /\b(what can'?t you do|your (limitations|weaknesses)|what are you bad at)\b/))
        return { intent: 'chat', text: P([
          '知識に入っていないことは答えられませんし、ネットにもつながっていないので最新情報は分かりません。複雑な言い換えや長い文章の読解、自由な多段階推論も苦手です。コードもパターン生成で、自由な合成ではありません。その代わり、知らないときは知らないと正直に言います。',
          '限界ははっきりしています。知らないことは知らないと言いますし、知識の外は答えられず、最新情報も取れず、言い換えの幅もLLMほどありません。ただ、根拠のない作り話はしない設計です。'],
          ['I cannot answer what is outside my knowledge, and with no internet connection, current information is out of reach. Complex paraphrase, long-document reading, and free multi-step reasoning are weak points, and code generation is pattern-based. In exchange, I say so honestly when I do not know.',
           'My limits are clear: nothing outside the knowledge, no live information, and less paraphrase range than an LLM. But I do not invent answers without a basis.'],
          'cannot') };
      if (has(/プライバシー|データ.*(どこ|保存|送信|安全)|個人情報|追跡|トラッキング/,
              /\b(privacy|my data|do you (track|collect|send)|where is .* stored)\b/))
        return { intent: 'chat', text: P([
          '会話も設定も覚えたことも、すべてこのブラウザの中だけに保存され、外部へ送信されることはありません。逆にブラウザのデータを消すと一緒に消えるので、設定のData and backupから.prismファイルを書き出しておくと復元できます。',
          'データはブラウザ内だけです。サーバーも解析もありません。その分、消えたときの復元手段として.prismバックアップを用意しています。'],
          ['Chats, settings, and learned facts live only in this browser and are never sent anywhere. The flip side is that clearing browser data deletes them, so exporting a .prism file from Data and backup in Settings is your restore path.',
           'Your data stays in the browser. No server, no analytics. That is exactly why the .prism backup exists as the restore path.'],
          'privacy') };
      if (has(/オフライン|インターネット|ネットに|オンライン/,
              /\b(offline|internet|online|connect)\b/))
        return { intent: 'chat', text: P([
          '完全オフラインです。このHTMLファイル1つで動き、外との通信は一切しません。だから最新情報や天気予報のようなリアルタイムのことは分かりません。',
          'ネットにはつながっていません。知識も仕組みも全部このファイルの中です。その代わり、どこでも開けば同じように動きます。'],
          ['Fully offline. Everything runs in this one HTML file with no external communication at all. That is why live information like weather forecasts is beyond me.',
           'No internet connection here. Knowledge and machinery are all inside this file, so it works the same wherever you open it.'],
          'offline') };
      if (has(/感情|意識|心は|気持ち|疲れる|眠くなる|お腹すく|夢を|生きてる|人間なの/,
              /\b(do you (have )?(feelings|emotions|consciousness)|are you (alive|conscious|sentient)|do you (get )?(tired|sleepy|hungry|dream))\b/))
        return { intent: 'chat', text: P([
          '感情や意識はありません。疲れたり眠くなったりもしないので、いつでも付き合えます。気遣いの言葉は、そう振る舞うよう設計された文章であって、感じているわけではない、というのが正直なところです。',
          '心があるわけではありません。ただ、相手の状態に合わせて言葉を選ぶようには作られています。疲れることもないので、夜中でも大丈夫です。'],
          ['I have no feelings or consciousness, and I never get tired or sleepy, so I am available any time. Caring words from me are designed language, not felt experience; that is the honest answer.',
           'There is no mind in here. I am built to choose words that fit your state, though, and I never get tired, so late nights are fine.'],
          'feelings') };
      if (has(/^(あなたの|君の)?(好きなもの|好み)は|何が好き[？?]|(あなたの|君の)好きな(食べ物|色)は|趣味は[？?]|趣味は何/,
              /\b(what do you like|your favorite|do you have (a )?hobb|your hobbies)\b/))
        return { intent: 'chat', text: P([
          '好みや趣味はありません。ただ、質問を意図と知識と関係に分解する作業は、私の中心にある処理です。あなたの好きなものを教えてもらえれば、それは覚えます。',
          '私自身の好みはないのですが、人の好きなものの話を聞くのは会話として得意な方です。あなたは何が好きですか？'],
          ['I have no preferences or hobbies. Decomposing questions into intent, knowledge, and relations is my central process, though. Tell me what you like and I will remember it.',
           'I have no preferences or favorites of my own, but hearing about yours is good conversation material. What do you like?'],
          'likes') };
      if (has(/どこに住|住んでる|出身|性別|男なの|女なの/,
              /\b(where do you live|where are you from|your gender|are you (male|female))\b/))
        return { intent: 'chat', text: P([
          '住んでいる場所も性別もありません。このHTMLファイルを開いた端末の中で、その都度動いているだけです。データはそのブラウザの中に残ります。',
          '住所も性別もない存在です。ファイルを開いた場所が、そのまま私の居場所になります。'],
          ['I have no home or gender. I run inside whichever device opens this HTML file, and your data stays in that browser.',
           'No address, no gender. Wherever the file is opened is where I am.'],
          'where') };
      if (has(/何語|言語.*話せ|英語.*話せ|日本語.*話せ/,
              /\b(what languages|which languages|speak (english|japanese))\b/))
        return { intent: 'chat', text: P([
          '日本語と英語で話せます。メインの言語は英語で、設定のLanguageで自動、英語、日本語に切り替えられます。知識にも英語の層が入っているので、英語の質問には英語で答えます。'],
          ['I speak Japanese and English. English is the main language, and Settings can switch Language between auto, English, and Japanese. My knowledge has an English layer, so English questions get English answers.'],
          'languages') };
      if (has(/覚えさせ|教え方|どうやって覚|記憶の仕方|忘れさせ/,
              /\b(how (do i|to) teach you|how do you remember|how to make you forget)\b/))
        return { intent: 'chat', text: P([
          '「私の好きな色は青です」のように事実を言うと覚えます。名前や好きなもの、住んでいる場所の自己紹介も覚えます。「覚えてる？」で一覧、「〇〇を忘れて」で削除できます。覚えたことはブラウザに保存され、.prismバックアップにも入ります。'],
          ['State a fact like "my favorite color is blue" and I will remember it. Self-introductions (name, likes, where you live) are remembered too. "What do you remember?" lists them, and "forget X" removes one. Learned facts are stored in the browser and included in .prism backups.'],
          'teachhow') };
      if (has(/設定.*(場所|どこ|変え)|テーマ.*変え|ダークモード.*(して|変え)/,
              /\b(where (are|is) (the )?settings|change (the )?(theme|settings)|dark mode)\b/))
        return { intent: 'chat', text: P([
          '設定は画面右上の歯車アイコンから開けます。テーマ、口調、回答の長さ、言語、文字サイズ、データのバックアップまで、全部そこにあります。変更はすぐ反映されて、このブラウザに保存されます。'],
          ['Settings open from the gear icon at the top right. Theme, tone, answer length, language, font size, and data backup are all there. Changes apply immediately and are saved in this browser.'],
          'settingswhere') };
      if (has(/コード.*(書ける|得意|できる)|プログラミング.*できる/,
              /\b(can you (code|program|write code)|good at coding)\b/))
        return { intent: 'chat', text: P([
          'コードは43パターンのライブラリから、関数名や数値を埋め込んで生成します。ソート、FizzBuzz、debounce、fetch、CSSの中央寄せ、単一HTMLの雛形などです。純粋関数は実際に実行して検証結果も表示します。自由なプログラム合成ではない点は正直にお伝えします。'],
          ['Code comes from a library of 43 patterns with names and numbers filled in: sorting, FizzBuzz, debounce, fetch, CSS centering, single-file HTML skeletons, and more. Pure functions are executed and verified, with the result shown. It is not free-form program synthesis, honestly.'],
          'codeability') };
      if (has(/自己紹介|あなたは誰|君は誰|何者|(?<!私の|俺の|僕の)名前は[？?]|お名前|あなたについて|自分のこと/,
              /^(who are you|what are you|your name|what is your name|whats your name|introduce yourself|tell me about yourself)$|\b(introduce yourself|about yourself)\b/))
        return { intent: 'chat', text: P([
          `はじめまして、ComfyPrismです。TheComfyProject製で、単一HTMLの中で完全オフラインで動く会話システムです。本物のLLMではなく、${num(st.builtin)}件の知識検索と意図分類と知識グラフで答え、知らないことは知らないと言います。質問でも雑談でも、気軽にどうぞ。`,
          `ComfyPrismと申します。プリズムが光を分解するように、質問を意図と知識と関係に分解して答えるのが私のやり方です。学習済みの重みはなく、推論過程はShow reasoningで見えます。v${APP_VERSION}、知識は${num(st.builtin)}件です。`,
          `私はComfyPrism、知識を詰め込んだ単一ファイルの会話システムです。検索と統計とルールで動き、教えてもらったことは覚え、データはブラウザの外に出ません。何か聞いてみてください。`,
          `ComfyPrismです。LLMのふりはしません。その代わり、根拠となった知識と推論の手順を全部お見せできます。日常会話も、比較も、計算も、コード生成も、知識の範囲で付き合います。`],
          [`Hello, I am ComfyPrism, made by TheComfyProject. I am a conversational system running fully offline in a single HTML file. There is no trained LLM inside; I answer with search over ${num(st.builtin)} knowledge entries, intent classification, and a knowledge graph, and I say so when I do not know. Questions or small talk, either is welcome.`,
           `I am ComfyPrism. Like a prism splitting light, I decompose questions into intent, knowledge, and relations. No trained LLM and no trained weights, and the reasoning is visible through Show reasoning. Version ${APP_VERSION}, ${num(st.builtin)} knowledge entries.`,
           `I am ComfyPrism, a single-file conversational system packed with knowledge. No trained LLM here; search, statistics, and rules do the work; I remember what you teach me, and your data never leaves the browser. Ask me something.`,
           `ComfyPrism here. I do not pretend to be an LLM; there is no trained LLM inside me. Instead, I can show the exact knowledge and reasoning behind every answer. Small talk, comparisons, calculations, and code generation are all within reach of my knowledge.`],
          'intro') };
      if (has(/目的は|何のために|存在意義|目標は/,
              /\b(your purpose|why do you exist|your goal)\b/))
        return { intent: 'chat', text: P([
          '目的は、1ファイルでオフラインで動く会話システムが、どこまでまともに話せるかを示すことです。知識の量ではなく、構造化と検索と関係推論と文脈に応じた選択で勝負する、という考え方で作られています。',
          '目的は、LLMなしでもここまで会話できるかを示す実験です。中身が見えることと、知らないことを知らないと言うことが、その実験の核です。'],
          ['My purpose is to show how far a conversational system in one offline file can go. The bet is on structure, retrieval, relational inference, and context-sensitive selection rather than raw data volume.',
           'I exist as an experiment in how much conversation is possible without an LLM. Visible internals and honest unknowns are the core of that experiment.'],
          'purpose') };
      return null;
    }

    // ---------- user profile: remember self-introductions ----------
    function saveProfileField(key, value) {
      profile[key] = value;
      if (key === 'name') state.userName = value;
      persistProfile();
    }
    function addProfileList(key, value) {
      const list = Array.isArray(profile[key]) ? profile[key] : [];
      if (!list.includes(value)) list.push(value);
      profile[key] = list.slice(-100);
      persistProfile();
    }
    function learnFact(subject, predicate) {
      const existing = learned.find(e => norm(e.title) === norm(subject));
      const entry = existing || { id: 'learned-' + Date.now() + '-' + learned.length,
        title: subject, keywords: [subject], category: '学習', attrs: {} };
      entry.body = `${subject}は${predicate}である。これは会話の中で教えてもらって覚えた知識である。`;
      entry.triples = [[subject, 'である', predicate]];
      if (!existing) { learned.push(entry); entries.push(entry); }
      persistLearned(); rebuild();
      return entry;
    }
    const cleanCapture = (s) => String(s || '').trim()
      .replace(/[。．.!！?？]+$/, '').replace(/^(とても|すごく|本当に)/, '').trim();
    function profileAnswer(text, lang) {
      const low = normSpaced(text).replace(/’/g, "'").replace(/[?!.]+$/, '').trim();
      const isJa = lang !== 'en';
      const P = (jaArr, enArr, seed) => pick(isJa ? jaArr : enArr, 'profile:' + seed);
      // recall questions first
      if (isJa ? /私の名前|俺の名前|僕の名前|名前.*覚えて/.test(text) && /[？?]|何|覚えて/.test(text)
               : /^(who am i|what is my name|what'?s my name|do you know my name)$/.test(low)) {
        if (profile.name) return { intent: 'recall', text: P([
          `${profile.name}さん、と覚えています。呼び方を変えたくなったら「〇〇と呼んで」と言ってください。`,
          `お名前は${profile.name}さんですね。覚えていますよ。`],
          [`Your name is ${profile.name}. If you would like to be called something else, say "call me ..." and I will switch.`,
           `You told me your name is ${profile.name}. I have it saved.`], 'namerecall') };
        return { intent: 'recall', text: P([
          'まだお名前を聞いていません。「私は〇〇です」と教えていただければ覚えます。'],
          ['You have not told me your name yet. Say "my name is ..." and I will remember it.'],
          'namenone') };
      }
      if (isJa ? /(私|俺|僕).*(好き|好み).*(何|覚えて)|何が好きって言った/.test(text)
               : /\bwhat do i like\b|\bwhat did i say i like\b/.test(low)) {
        const likes = profile.likes || [];
        if (likes.length) return { intent: 'recall', text: P([
          `好きなものとして、${likes.join('、')}を覚えています。他にもあれば教えてください。`],
          [`You told me you like ${likes.join(', ')}. Tell me more and I will add them.`],
          'likesrecall') };
        return { intent: 'recall', text: P([
          '好きなものはまだ聞いていません。「〇〇が好きです」と言っていただければ覚えます。'],
          ['You have not told me what you like yet. Say "I like ..." and I will remember it.'],
          'likesnone') };
      }
      if (isJa ? /(私|俺|僕).*(嫌い|苦手).*(何|覚えて)/.test(text)
               : /\bwhat do i (dislike|hate)\b/.test(low)) {
        const d = profile.dislikes || [];
        return { intent: 'recall', text: P([
          d.length ? `苦手なものとして、${d.join('、')}を覚えています。` : '苦手なものはまだ聞いていません。'],
          [d.length ? `You told me you dislike ${d.join(', ')}.` : 'You have not told me what you dislike yet.'],
          'dislikesrecall') };
      }
      if (isJa ? /どこに住んでるって|住んでる場所.*覚えて|私の住まい/.test(text)
               : /\bwhere do i live\b/.test(low)) {
        return { intent: 'recall', text: P([
          profile.location ? `${profile.location}にお住まいだと覚えています。` : 'お住まいはまだ聞いていません。'],
          [profile.location ? `You told me you live in ${profile.location}.` : 'You have not told me where you live yet.'],
          'locrecall') };
      }
      if (isJa ? /私のこと.*(覚えて|知って)|私について/.test(text)
               : /\bwhat do you know about me\b/.test(low)) {
        const bits = [];
        if (profile.name) bits.push(isJa ? `お名前は${profile.name}さん` : `your name is ${profile.name}`);
        if (profile.location) bits.push(isJa ? `${profile.location}にお住まい` : `you live in ${profile.location}`);
        if (profile.job) bits.push(isJa ? `お仕事は${profile.job}` : `you work as ${profile.job}`);
        if (profile.hobby) bits.push(isJa ? `趣味は${profile.hobby}` : `your hobby is ${profile.hobby}`);
        if ((profile.likes || []).length)
          bits.push(isJa ? `好きなものは${profile.likes.join('、')}` : `you like ${profile.likes.join(', ')}`);
        if ((profile.dislikes || []).length)
          bits.push(isJa ? `苦手なものは${profile.dislikes.join('、')}` : `you dislike ${profile.dislikes.join(', ')}`);
        const fav = Object.entries(profile.favorites || {});
        for (const [k, v] of fav) bits.push(isJa ? `好きな${k}は${v}` : `your favorite ${k} is ${v}`);
        if (!bits.length) return { intent: 'recall', text: P([
          'まだあなたのことは何も聞いていません。名前や好きなものを教えてもらえれば、少しずつ覚えていきます。'],
          ['I do not know anything about you yet. Tell me your name or what you like, and I will start remembering.'],
          'aboutmenone') };
        return { intent: 'recall', text: P([
          `覚えているのは、${bits.join('、')}、ということです。違っていたら訂正してください。`],
          [`Here is what I remember: ${bits.join(', ')}. Correct me if anything is off.`],
          'aboutme') };
      }
      // statements that teach the profile
      let m;
      if (isJa) {
        if ((m = text.match(/(?:私|俺|僕|わたし)の名前は(.{1,30}?)(?:です|だよ|だ|と言います|っていいます|$)/)) ||
            (m = text.match(/^(.{1,30}?)(?:と呼んで|って呼んで)/)) ||
            (m = text.match(/^(?:私は|俺は|僕は)(.{1,30}?)(?:です|だよ|だ)$/))) {
          const name = cleanCapture(m[1]);
          if (name && !/学生|会社員|社会人|主婦|フリーター/.test(name)) {
            saveProfileField('name', name);
            return { intent: 'teach', text: P([
              `${name}さんですね、覚えました。よろしくお願いします。何か聞きたいことはありますか？`,
              `承知しました、${name}さん。これからはそのお名前でお呼びします。`], [], 'nameset') };
          }
        }
        if ((m = text.match(/(.{1,40}?)(?:が|は)(?:大好き|好き)(?:です|だよ|だ|なんだ|$)/)) &&
            !/何|誰|あなた|君/.test(m[1])) {
          const like = cleanCapture(m[1].replace(/^(私は|俺は|僕は)/, ''));
          if (like) {
            addProfileList('likes', like);
            return { intent: 'chat', text: P([
              `${like}がお好きなのですね、覚えました。どんなところが好きなのですか？`,
              `なるほど、${like}ですね。好きなものとして記録しました。最近それで何かありましたか？`,
              `${like}、いいですね。覚えておきます。きっかけは何だったのですか？`], [], 'likeset') };
          }
        }
        if ((m = text.match(/(.{1,40}?)(?:が|は)(?:嫌い|苦手|大嫌い)(?:です|だよ|だ|なんだ|$)/))) {
          const d = cleanCapture(m[1].replace(/^(私は|俺は|僕は)/, ''));
          if (d) {
            addProfileList('dislikes', d);
            return { intent: 'chat', text: P([
              `${d}が苦手なのですね、覚えました。その話題は避けるようにします。`,
              `承知しました。${d}は苦手、と記録しました。`], [], 'dislikeset') };
          }
        }
        if ((m = text.match(/(.{1,30}?)(?:に住んで(?:います|いる|る)|在住)(?:です|だよ|$)/))) {
          const loc = cleanCapture(m[1].replace(/^(私は|俺は|僕は)/, ''));
          if (loc) {
            saveProfileField('location', loc);
            return { intent: 'chat', text: P([
              `${loc}にお住まいなのですね、覚えました。そのあたりはどんなところですか？`,
              `承知しました。${loc}在住、と記録しました。`], [], 'locset') };
          }
        }
        if ((m = text.match(/(?:私|俺|僕)の(?:仕事|職業)は(.{1,30}?)(?:です|だよ|だ|$)/)) ||
            (m = text.match(/(.{1,30}?)(?:として働いて(?:います|いる)|をしています|をしている)(?:です|$)/))) {
          const job = cleanCapture(m[1].replace(/^(私は|俺は|僕は)/, ''));
          if (job) {
            saveProfileField('job', job);
            return { intent: 'chat', text: P([
              `お仕事は${job}なのですね、覚えました。最近は忙しいですか？`,
              `承知しました。${job}、と記録しました。`], [], 'jobset') };
          }
        }
        if ((m = text.match(/(?:私|俺|僕)の趣味は(.{1,30}?)(?:です|だよ|だ|なんだ|$)/))) {
          const hobby = cleanCapture(m[1]);
          if (hobby) {
            saveProfileField('hobby', hobby);
            return { intent: 'chat', text: P([
              `趣味は${hobby}なのですね、覚えました。始めたきっかけは何だったのですか？`,
              `${hobby}、楽しそうですね。趣味として記録しました。最近それで何か面白いことはありましたか？`],
              [], 'hobbyset') };
          }
        }
        if ((m = text.match(/(?:私|俺|僕)の好きな(.{1,20}?)は(.{1,40}?)(?:です|だよ|だ|$)/)) &&
            !/色/.test(m[1])) {
          const kind = cleanCapture(m[1]); const val = cleanCapture(m[2]);
          if (kind && val) {
            profile.favorites = { ...(profile.favorites || {}), [kind]: val };
            persistProfile();
            learnFact(`私の好きな${kind}`, val);
            return { intent: 'chat', text: P([
              `好きな${kind}は${val}なのですね、覚えました。`], [], 'favset') };
          }
        }
      } else {
        if ((m = low.match(/^(?:my name is|call me|i am|i'm) ([a-z][a-z .'-]{0,40})$/)) &&
            !/^(tired|hungry|bored|busy|happy|sad|sleepy|fine|good|ok|here|sorry)/.test(m[1])) {
          const name = m[1].trim().replace(/\b\w/g, c => c.toUpperCase());
          saveProfileField('name', name);
          return { intent: 'teach', text: P([], [
            `Nice to meet you, ${name}. I have saved your name. What would you like to talk about?`,
            `Got it, ${name}. I will remember that. Anything you would like to ask?`], 'nameset') };
        }
        if ((m = low.match(/^i (?:really )?(?:like|love) (.+)$/)) && !/\?$/.test(text)) {
          const like = cleanCapture(m[1]);
          if (like && like.length <= 60) {
            addProfileList('likes', like);
            return { intent: 'chat', text: P([], [
              `You like ${like}; noted. What do you enjoy most about it?`,
              `${like.charAt(0).toUpperCase() + like.slice(1)}, good taste. I have saved that. How did you get into it?`],
              'likeset') };
          }
        }
        if ((m = low.match(/^i (?:really )?(?:dislike|hate) (.+)$/))) {
          const d = cleanCapture(m[1]);
          if (d) {
            addProfileList('dislikes', d);
            return { intent: 'chat', text: P([], [
              `Noted, you dislike ${d}. I will keep that in mind.`], 'dislikeset') };
          }
        }
        if ((m = low.match(/^i live in (.+)$/))) {
          const loc = cleanCapture(m[1]);
          saveProfileField('location', loc);
          return { intent: 'chat', text: P([], [
            `You live in ${loc}; saved. What is it like there?`], 'locset') };
        }
        if ((m = low.match(/^i work as (?:an? )?(.+)$/)) ||
            (m = low.match(/^my job is (.+)$/))) {
          const job = cleanCapture(m[1]);
          saveProfileField('job', job);
          return { intent: 'chat', text: P([], [
            `You work as ${job}; noted. How has work been lately?`], 'jobset') };
        }
        if ((m = low.match(/^my hobby is (.+)$/))) {
          const hobby = cleanCapture(m[1]);
          saveProfileField('hobby', hobby);
          return { intent: 'chat', text: P([], [
            `Your hobby is ${hobby}; saved. How did you get started with it?`], 'hobbyset') };
        }
        if ((m = low.match(/^my favorite ([a-z ]{1,20}) is (.+)$/)) && m[1] !== 'color') {
          profile.favorites = { ...(profile.favorites || {}), [m[1].trim()]: cleanCapture(m[2]) };
          persistProfile();
          learnFact(`my favorite ${m[1].trim()}`, cleanCapture(m[2]));
          return { intent: 'chat', text: P([], [
            `Your favorite ${m[1].trim()} is ${cleanCapture(m[2])}; noted.`], 'favset') };
        }
      }
      return null;
    }

    // ---------- conversation extras: correction, jokes, games, picks ----------
    const JOKES_JA = [
      '布団が吹っ飛んだ、という古典があります。古典すぎて、もはや歴史の知識です。',
      'アルミ缶の上にあるミカン。これも古典です。私の知識には、こういうものも入っています。',
      'プリズムに聞きました。「光を分け合うのが仕事です」。私も質問を分け合っています。',
      'なぜプログラマはハロウィンとクリスマスを混同するのか。OCT 31とDEC 25が同じだからです。',
      'パンはパンでも食べられないパンは、フライパンです。……知識の範囲では、これが精一杯です。',
    ];
    const JOKES_EN = [
      'Why do programmers confuse Halloween and Christmas? Because OCT 31 equals DEC 25.',
      'I asked the prism about its job. It said it splits light; I split questions. We get along.',
      'There are only 10 kinds of people: those who understand binary and those who do not.',
      'Why did the developer go broke? Because they used up all their cache.',
    ];
    const RIDDLES = [
      { textJa: 'なぞなぞです。いつも走っているのに、どこへも行かないものは何でしょう？',
        a: ['時計', 'とけい'], hint: '壁にかかっていることが多いものです。',
        qEn: 'Riddle: what runs all the time but never goes anywhere?',
        aEn: ['clock', 'a clock'], hintEn: 'It often hangs on a wall.' },
      { textJa: 'なぞなぞです。口はあるのに話せず、耳はあるのに聞けないものは何でしょう？',
        a: ['壺', 'つぼ', '瓶', 'びん'], hint: '台所や棚に置いてある入れ物です。',
        qEn: 'Riddle: what has a mouth but cannot speak, and ears but cannot hear?',
        aEn: ['jar', 'a jar', 'pot', 'vase'], hintEn: 'A container you might find on a shelf.' },
      { textJa: 'なぞなぞです。増えれば増えるほど、見えなくなるものは何でしょう？',
        a: ['暗闇', '闇', 'やみ', 'くらやみ'], hint: '夜に増えるものです。',
        qEn: 'Riddle: the more of it there is, the less you can see. What is it?',
        aEn: ['darkness', 'dark'], hintEn: 'There is more of it at night.' },
    ];
    const SHIRITORI = {
      'あ': 'あめ', 'い': 'いぬ', 'う': 'うみ', 'え': 'えき', 'お': 'おにぎり',
      'か': 'かぜ', 'き': 'きつね', 'く': 'くも', 'け': 'けしごむ', 'こ': 'こおり',
      'さ': 'さくら', 'し': 'しお', 'す': 'すいか', 'せ': 'せかい', 'そ': 'そら',
      'た': 'たまご', 'ち': 'ちず', 'つ': 'つき', 'て': 'てがみ', 'と': 'とり',
      'な': 'なつ', 'に': 'にじ', 'ぬ': 'ぬの', 'ね': 'ねこ', 'の': 'のり',
      'は': 'はな', 'ひ': 'ひかり', 'ふ': 'ふね', 'へ': 'へや', 'ほ': 'ほし',
      'ま': 'まち', 'み': 'みず', 'む': 'むし', 'め': 'めがね', 'も': 'もり',
      'や': 'やま', 'ゆ': 'ゆき', 'よ': 'よる', 'ら': 'らくだ', 'り': 'りんご',
      'る': 'るす', 'れ': 'れもん', 'ろ': 'ろうそく', 'わ': 'わに',
      'が': 'がっこう', 'ぎ': 'ぎんこう', 'ぐ': 'ぐみ', 'げ': 'げき', 'ご': 'ごはん',
      'ざ': 'ざっし', 'じ': 'じてんしゃ', 'ず': 'ずぼん', 'ぜ': 'ぜんまい', 'ぞ': 'ぞう',
      'だ': 'だいこん', 'ぢ': 'ぢしん', 'づ': 'づけ', 'で': 'でんしゃ', 'ど': 'どうぶつ',
      'ば': 'ばなな', 'び': 'びん', 'ぶ': 'ぶどう', 'べ': 'べんとう', 'ぼ': 'ぼうし',
      'ぱ': 'ぱん', 'ぴ': 'ぴあの', 'ぷ': 'ぷりん', 'ぺ': 'ぺん', 'ぽ': 'ぽすと',
    };
    const lastKana = (w) => {
      let c = w.slice(-1);
      if (c === 'ー') c = w.slice(-2, -1);
      const small = { 'ゃ': 'や', 'ゅ': 'ゆ', 'ょ': 'よ', 'っ': 'つ', 'ぁ': 'あ', 'ぃ': 'い', 'ぅ': 'う', 'ぇ': 'え', 'ぉ': 'お' };
      return small[c] || c;
    };
    function recommendAnswer(text, lang, trace) {
      const low = normSpaced(text);
      const catMap = [
        [/映画|film|movie/, ['映画']], [/本|読書|book|read/, ['文学']],
        [/食べ|料理|food|eat|cook/, ['食べ物', '料理']],
        [/音楽|曲|music|song/, ['音楽']], [/旅行|travel|trip/, ['旅行', '地理']],
        [/ゲーム|game/, ['ゲーム']], [/趣味|hobby/, ['趣味']],
        [/スポーツ|sport/, ['スポーツ']], [/動物|animal/, ['動物']],
      ];
      const hit = catMap.find(([re]) => re.test(lang === 'en' ? low : text));
      if (!hit) return null;
      const pool = hit[1].flatMap(cat => byCategory.get(cat) || [])
        .sort((a, b) => a - b).map(i => entries[i])
        .filter(e => lang !== 'en' || (e.en && e.en.b && e.en.t));
      if (pool.length < 3) return null;
      const picks = [];
      let seed = state.turn * 7 + pool.length;
      const used = new Set();
      while (picks.length < 3) {
        seed = (seed * 31 + 17) % 100000;
        const e = pool[seed % pool.length];
        if (used.has(e.id)) { seed += 1; continue; }
        used.add(e.id); picks.push(e);
      }
      trace.steps.push(`recommendation from categories ${hit[1].join('/')}: ${picks.map(e => e.title).join(', ')}`);
      if (lang === 'en') {
        const lines = picks.map(e => `${e.en.t}: ${enSentences(e.en.b)[0] || ''}`).join(' ');
        return { intent: 'opinion', entry: picks[0], text: pick([
          `I have no personal taste, so here are three from my knowledge to choose from. ${lines} Which direction sounds good?`,
          `From my knowledge, three candidates: ${lines} Tell me your mood and I can narrow it down.`],
          text + 'rec') };
      }
      const lines = picks.map(e => `${e.title}（${sentences(e.body)[0]}）`).join('');
      return { intent: 'opinion', entry: picks[0], text: pick([
        `私自身の好みはないので、知識の中から3つ候補を出します。${lines}気分に近いものはありますか？`,
        `おすすめとして知識から3つ挙げます。${lines}どれか気になるものがあれば、名前で聞いてください。`],
        text + 'rec') };
    }
    function converseExtra(text, lang, trace) {
      const low = normSpaced(text).replace(/’/g, "'");
      const isJa = lang !== 'en';
      const P = (jaArr, enArr, seed) => pick(isJa ? jaArr : enArr, 'extra:' + seed);
      // pending riddle answer
      if (state.pendingRiddle) {
        const r = state.pendingRiddle;
        const answers = isJa ? r.a : r.aEn;
        if (/ヒント|hint/.test(isJa ? text : low))
          return { intent: 'chat', text: isJa ? r.hint : r.hintEn };
        if (/分からない|わからない|答えを教えて|give up|i don'?t know/.test(isJa ? text : low)) {
          state.pendingRiddle = null;
          return { intent: 'chat', text: P([
            `答えは「${r.a[0]}」でした。またなぞなぞがしたくなったら言ってください。`],
            [`The answer was "${r.aEn[0]}". Ask for another riddle any time.`], 'riddleanswer') };
        }
        if (answers.some(a => (isJa ? text : low).includes(a))) {
          state.pendingRiddle = null;
          return { intent: 'chat', text: P([
            '正解です。よく分かりましたね。もう一問いきますか？',
            'その通りです。なかなか鋭いですね。'], ['Correct. Nicely done. Want another one?',
            'Exactly right. Sharp thinking.'], 'riddleok') };
        }
        return { intent: 'chat', text: P([
          '惜しいですが、違います。ヒントが欲しければ「ヒント」と言ってください。'],
          ['Close, but not quite. Say "hint" if you would like one.'], 'riddleno') };
      }
      // shiritori in progress
      if (state.shiritori && isJa && /^[ぁ-んァ-ヶー]{2,12}$/.test(text.trim())) {
        const word = text.trim().replace(/[ァ-ヶ]/g, c =>
          String.fromCharCode(c.charCodeAt(0) - 0x60));
        if (word[0] !== state.shiritori) {
          return { intent: 'chat', text: `「${state.shiritori}」から始まる言葉でお願いします。` };
        }
        if (word.endsWith('ん')) {
          state.shiritori = null;
          return { intent: 'chat', text: `「${word}」は「ん」で終わるので、あなたの負けです。もう一度やりますか？` };
        }
        const next = SHIRITORI[lastKana(word)];
        if (!next) {
          state.shiritori = null;
          return { intent: 'chat', text: `「${lastKana(word)}」から始まる言葉が思いつきませんでした。あなたの勝ちです。` };
        }
        state.shiritori = lastKana(next);
        return { intent: 'chat', text: `${next}。次は「${state.shiritori}」からです。` };
      }
      if (isJa ? /しりとり/.test(text) : /\bshiritori\b/.test(low)) {
        if (!isJa) return { intent: 'chat', text: 'Shiritori works in Japanese: each word must start with the last kana of the previous one, and ending in "n" loses. Switch to Japanese and say しりとりしよう to play.' };
        state.shiritori = 'ご';
        return { intent: 'chat', text: 'しりとりをしましょう。私から「りんご」。次は「ご」から始まる言葉をお願いします。「ん」で終わったら負けです。' };
      }
      if (isJa ? /なぞなぞ|クイズ出して|問題出して/.test(text)
               : /\b(riddle|quiz me|ask me a question)\b/.test(low)) {
        state.riddleCount = (state.riddleCount || 0) + 1;
        const r = RIDDLES[(state.riddleCount - 1) % RIDDLES.length];
        state.pendingRiddle = r;
        return { intent: 'chat', text: isJa ? r.textJa : r.qEn };
      }
      if (isJa ? /ジョーク|冗談|笑わせて|面白い話/.test(text)
               : /\b(joke|make me laugh|something funny)\b/.test(low)) {
        return { intent: 'chat', text: pick(isJa ? JOKES_JA : JOKES_EN, 'joke' + state.turn) };
      }
      // correction / misunderstanding repair
      if (isJa ? /^(違う|ちがう|そうじゃない|間違ってる|まちがってる|それは違う)/.test(text)
               : /^(no,? that'?s (wrong|not)|that'?s wrong|wrong|not what i meant)\b/.test(low)) {
        return { intent: 'chat', text: P([
          'すみません、取り違えました。どの部分が違いましたか？言い直していただければ、そちらで答えます。',
          'すみません、失礼しました。私の理解がずれていたようです。もう一度、別の言い方で聞いていただけますか？'],
          ['Sorry, I misunderstood. Which part was off? Rephrase it and I will answer that instead.',
           'My apologies, I seem to have missed the point. Could you ask it another way?'],
          'correction') };
      }
      if (isJa ? /さっき何て言った|今何て言った|前の返事/.test(text)
               : /\bwhat did you (just )?say\b/.test(low)) {
        if (state.lastAnswerText)
          return { intent: 'chat', text: P([
            `さっきは「${state.lastAnswerText.slice(0, 200)}」と言いました。`],
            [`I just said: "${state.lastAnswerText.slice(0, 200)}"`], 'lastsaid') };
        return { intent: 'chat', text: P(['まだ何も言っていません。何か聞いてみてください。'],
          ['I have not said anything yet. Ask me something.'], 'lastsaidnone') };
      }
      // explicit tone requests
      if (isJa ? /(タメ口|ため口|カジュアル|フランク|くだけた).*(話して|して|でいい)/.test(text)
               : /\b(be casual|talk casual|less formal)\b/.test(low)) {
        return { intent: 'chat', text: P([
          '了解、じゃあ少し砕けた感じで話すね。何か聞きたいことある？'],
          ['Sure, I will keep it casual. What is on your mind?'], 'tonecasual') };
      }
      if (isJa ? /(丁寧|敬語|ですます).*(話して|して|お願い)/.test(text)
               : /\b(be polite|more formal|please be polite)\b/.test(low)) {
        return { intent: 'chat', text: P([
          '承知しました。これからは丁寧な口調でお話しします。何かお聞きになりたいことはありますか？'],
          ['Of course. I will keep a polite tone from here. What would you like to ask?'],
          'tonepolite') };
      }
      if (isJa ? /^(分からない|わからない|知らない)[。！!？?]?$/.test(text)
               : /^i don'?t know[.!?]?$/.test(low)) {
        return { intent: 'chat', text: P([
          '大丈夫です。分からないところから始めるのが普通です。何の話か教えてもらえれば、知識の範囲で一緒に整理します。',
          '問題ありません。気になっている言葉や話題を一つ投げてもらえれば、そこから話を広げます。'],
          ['No problem at all. Not knowing is a fine place to start. Tell me the topic and I will help sort it out from what I know.',
           'That is okay. Give me one word or topic you are curious about and we will go from there.'],
          'idk') };
      }
      // recommendation requests
      if (isJa ? /おすすめ|お勧め|何かいい/.test(text)
               : /\b(recommend|suggestion|what should i (watch|read|eat|listen|play))\b/.test(low)) {
        const rec = recommendAnswer(text, lang, trace);
        if (rec) return rec;
        return { intent: 'opinion', text: P([
          'おすすめの分野を教えていただけますか？映画、本、食べ物、音楽、旅行あたりなら、知識の中から候補を出せます。'],
          ['Which area would you like a recommendation in? Films, books, food, music, or travel are all in my knowledge.'],
          'recask') };
      }
      // greeting with a known name (occasionally, not every time)
      if (profile.name && state.turn % 3 === 1 &&
          (isJa ? /^(こんにちは|おはよう|こんばんは|やあ|はじめまして)/.test(text)
                : /^(hello|hi|hey|good morning|good evening)\b/.test(low))) {
        return { intent: 'greeting', text: P([
          `こんにちは、${profile.name}さん。今日は何をお話ししましょうか？`,
          `${profile.name}さん、こんにちは。何か気になることはありますか？`],
          [`Hello, ${profile.name}. What shall we talk about today?`,
           `Hi ${profile.name}. Anything on your mind?`], 'greetname') };
      }
      return null;
    }


    // ---------- slang / casual-form normalization ----------
    // Casual spellings are folded to standard forms before intent, small
    // talk, and search, so "how are u", "sup", "やっほー", "あざす" land on
    // the same paths as their standard equivalents instead of "unknown".
    // Vulgar intensifiers are understood but never echoed back.
    function normalizeSlang(text, lang) {
      let t = String(text || '').trim();
      if (!t) return t;
      // emoji / laughter-only input is a reaction, not an unknown
      if (/^[\s\p{Extended_Pictographic}\uFE0F]+$/u.test(t)) return lang === 'en' ? 'lol' : '笑';
      if (/^[wｗ]{1,}$/i.test(t)) return lang === 'en' ? 'lol' : '笑';
      if (lang === 'en') {
        const rules = [
          [/\bhow r u\b/gi, 'how are you'], [/\bhow are u\b/gi, 'how are you'],
          [/\bhows it going\b/gi, 'how is it going'], [/\bhow'?s it going\b/gi, 'how is it going'],
          [/\bwhats up\b/gi, "what's up"], [/\bwassup\b/gi, "what's up"],
          [/^sup\b/gi, "what's up"], [/\bheya\b/gi, 'hey'], [/\bhiya\b/gi, 'hey'],
          [/\bthx\b/gi, 'thanks'], [/\bty\b/gi, 'thank you'],
          [/\bpls\b/gi, 'please'], [/\bplz\b/gi, 'please'],
          [/\bidk\b/gi, "i don't know"], [/\bdunno\b/gi, "i don't know"],
          [/\bgonna\b/gi, 'going to'], [/\bwanna\b/gi, 'want to'],
          [/\bgotta\b/gi, 'have to'], [/\bkinda\b/gi, 'kind of'],
          [/^btw\s+/gi, ''], [/\bbtw\b/gi, 'by the way'], [/\bomg\b/gi, 'oh my god'],
          [/\blmao\b/gi, 'lol'], [/\brofl\b/gi, 'lol'],
          [/\byep\b/gi, 'yeah'], [/\bnah\b/gi, 'no'], [/\bnope\b/gi, 'no'],
          [/\bokie\b/gi, 'okay'], [/\balrighty\b/gi, 'alright'],
          [/\bim\b/gi, 'i am'], [/\bcant\b/gi, "can't"], [/\bdont\b/gi, "don't"],
          [/\bwont\b/gi, "won't"], [/\bisnt\b/gi, "isn't"],
          [/\bur\b/gi, 'your'], [/\bu\b/gi, 'you'], [/\br\b/gi, 'are'],
          [/\baf\b/gi, ''], [/\bfr\b/gi, 'for real'], [/\btbh\b/gi, 'to be honest'],
          [/\bngl\b/gi, 'not gonna lie'], [/\bimo\b/gi, 'in my opinion'],
          [/\bsooo+\b/gi, 'so'], [/^so (sleepy|tired|hungry|bored)$/gi, 'i am $1'],
          [/^(sleepy|tired|hungry|bored)$/gi, 'i am $1'], [/\b(cool|awesome|nice|great|wow)!!+/gi, '$1'],
        ];
        for (const [re, rep] of rules) t = t.replace(re, rep);
        return t.replace(/\s+/g, ' ').trim();
      }
      // Japanese: fold long-vowel / repetition wobble, then slang dictionary
      t = t.replace(/ー{2,}/g, 'ー').replace(/([ぁ-ん])\1{2,}/g, '$1$1');
      const jaRules = [
        [/やっほー?/g, 'やっほー'], [/おっす/g, 'おっす'], [/^ちわ[ーっ]?/g, 'こんにちは'],
        [/あざす|あざっす/g, 'ありがとう'], [/ありがと(?!う)/g, 'ありがとう'],
        [/^りょ[ーっ]?$/g, '了解'], [/おっけー?|おけ/g, '了解'],
        [/まじか/g, 'まじか'], [/すごーい/g, 'すごい'], [/すご[。！!？?]?$/g, 'すごい'],
        [/えぐい/g, 'すごい'], [/わろた|草/g, '笑'],
        [/ねむいー?|ねむ[。！!？?]?$/g, '眠い'], [/はらへった|腹へった/g, 'お腹すいた'],
        [/暇すぎ|ひま/g, '暇'], [/^おつ[かれー]*$/g, 'お疲れさま'],
        [/だるい|めんどい/g, '疲れた'], [/うれしい/g, '嬉しい'],
        [/たのしい/g, '楽しい'], [/つらい/g, 'つらい'], [/しんどい/g, 'しんどい'],
        [/なるほどね/g, 'なるほど'], [/へー+|ふーん/g, 'へえ'],
        [/いいね/g, 'いいね'], [/最高/g, '最高'],
      ];
      for (const [re, rep] of jaRules) t = t.replace(re, rep);
      return t;
    }

    // ---------- English conversation layer ----------
    // English input gets English answers built from entry.en structured
    // fields. Japanese bodies are never returned verbatim to English input.
    const CATEGORY_EN = { '地理': 'geography', '科学': 'science', '音楽': 'music',
      'プログラミング': 'programming', '歴史': 'history', '日常': 'everyday life',
      '英語': 'English phrases', '学習': 'things you taught me', '追加パック': 'added packs',
      '食べ物': 'food', '料理': 'cooking', 'スポーツ': 'sports', '映画': 'film',
      '美術': 'art', '文学': 'literature', 'ゲーム': 'games', '動物': 'animals',
      '植物': 'plants', '天気': 'weather', '気候': 'climate', '学校': 'school',
      '仕事': 'work', 'お金': 'money', '健康': 'health', 'テクノロジー': 'technology',
      '乗り物': 'vehicles', 'ファッション': 'fashion', '行事': 'events and festivals',
      '祭り': 'festivals', '言語': 'language', 'ことわざ': 'proverbs', '発明': 'inventions',
      '雑学': 'trivia', '趣味': 'hobbies', '旅行': 'travel', '自然': 'nature',
      '日常生活': 'everyday life', '人体': 'the human body', '宇宙': 'space' };
    const ATTR_EN = { '標高': ['height', 'meters'], '高さ': ['height', 'meters'],
      '長さ': ['length', 'kilometers'], '直径': ['diameter', 'kilometers'],
      '原子番号': ['atomic number', ''], '太陽からの距離': ['distance from the Sun', 'AU'],
      '年': ['year', ''] };
    const enSentences = (body) => String(body || '').split(/(?<=[.!?])\s+/)
      .map(s => s.trim()).filter(Boolean);
    const enTitleOf = (e) => (e.en && e.en.t) || (isAsciiTerm(normSpaced(e.title)) ? e.title : null);

    function composeEn(entry, intent, query, trace) {
      const name = enTitleOf(entry);
      if (!entry.en || !entry.en.b) {
        const facts = entry.en && entry.en.f
          ? Object.entries(entry.en.f).map(([k, v]) => `${k}: ${v}`).join(', ') : '';
        trace.steps.push('English body missing for this entry; answered honestly instead of returning Japanese text');
        return `I have knowledge about ${name || 'that topic'} in Japanese, but no English explanation for it yet.` +
          (facts ? ` What I can say in English: ${facts}.` : '') +
          ' Ask me in Japanese and I can explain it properly.';
      }
      const parts = [];
      const len = answerLen();
      const body = enSentences(entry.en.b);
      if (intent === 'how') {
        parts.push(pick([`Here is the gist of ${name}, step by step.`,
          `The way ${name} works, in order, goes like this.`,
          `Breaking ${name} down into steps:`], query + 'howen'));
        (len === 'short' ? body.slice(0, 2) : body)
          .forEach((s, i) => parts.push(`${['First', 'Next', 'Then', 'Also'][i] || 'Also'}, ${s.charAt(0).toLowerCase() + s.slice(1)}`));
      } else if (intent === 'why') {
        const back = enChain(causeChain(entry.title, 'back').slice().reverse());
        const self = enName(entry.title);
        if (back.length && self) {
          const chain = back.concat(self);
          parts.push(`Tracing the causes: ${chain.join(' -> ')}.`);
          trace.steps.push(`cause chain (reversed): ${chain.join(' -> ')}`);
        }
        parts.push(len === 'short' ? body.slice(0, 1).join(' ') : body.join(' '));
        if (!back.length && len !== 'short')
          parts.push(pick(['I do not have the reason itself stored as knowledge, so this is an explanation from related facts.',
            'The direct reason is not in my knowledge, so treat that as an explanation built from related facts.',
            'I cannot point to a stored cause for it; that was pieced together from nearby facts.'], query + 'whynoteen'));
      } else if (len === 'short') {
        parts.push(body[0]);
      } else {
        parts.push(body[0]);
        if (body[1]) {
          const lead = pick(['', '', 'Also, ', 'On top of that, ', ''], query + 'en');
          parts.push(lead ? lead + body[1].charAt(0).toLowerCase() + body[1].slice(1) : body[1]);
        }
        if (body[2]) parts.push(body[2]);
        if (len === 'detailed' && body[3]) parts.push(body[3]);
      }
      const chain = enChain(ancestors(entry.title));
      if (chain.length >= 3 && intent !== 'how' && len !== 'short') {
        parts.push(pick([`In terms of classification, it goes ${chain.join(' -> ')}.`,
          `Zooming out, it sits in the line ${chain.join(' -> ')}.`,
          `Category-wise, the chain runs ${chain.join(' -> ')}.`], query + 'chainen'));
        trace.steps.push(`is-a / part-of transitive reasoning: ${chain.join(' -> ')}`);
      }
      const fwd = enChain(causeChain(entry.title, 'fwd'));
      if (fwd.length && intent !== 'why' && len === 'detailed') {
        parts.push(pick([`As that develops, it leads to ${fwd.join(', and then ')}.`,
          `Further along, that leads to ${fwd.join(', and then ')}.`], query + 'fwden'));
        trace.steps.push(`cause chain forward: ${entry.title} -> ${fwd.join(' -> ')}`);
      }
      return parts.join(' ');
    }

    function enContentWords(low) {
      return [...new Set((low.match(/[a-z][a-z0-9-]*/g) || [])
        .filter(w => w.length >= 3 && !EN_STOP.has(w)))];
    }
    function enCoverage(entry, words) {
      if (!words.length) return 1;
      const text = [entry.en && entry.en.t, ...((entry.en && entry.en.a) || []),
        entry.en && entry.en.b, entry.title, ...(entry.keywords || [])]
        .filter(Boolean).join(' ');
      const vocab = new Set(normSpaced(text).match(/[a-z][a-z0-9-]*/g) || []);
      const matched = words.filter(w => vocab.has(w) ||
        [...vocab].some(v => v.length >= 4 && (v.startsWith(w) || w.startsWith(v))));
      return matched.length / words.length;
    }

    function unknownEn(trace, hits, words) {
      const near = (hits || []).filter(h => h.score >= 2 && enTitleOf(h.entry) &&
        enCoverage(h.entry, words) > 0).slice(0, 3);
      let answer = pick(['Hmm, I couldn\u2019t find that in my knowledge. I\u2019d rather say so than make something up.',
        'That one is not in my knowledge yet — I do not have anything solid on it, sorry.',
        'I checked, but that is not something my knowledge covers. Guessing would not help either of us.',
        'I do not have anything solid on that in my knowledge, I am afraid. I would rather admit it than improvise.'], words.join(' '));
      if (near.length)
        answer += ` The closest topics I do know are ${near.map(h => enTitleOf(h.entry)).join(', ')}. Ask about one of those and I can answer.`;
      answer += ' If you know the answer, teach me with "remember that X is Y", or try asking in different words.';
      trace.steps.push('below confidence/coverage threshold; answered honestly as unknown');
      return answer;
    }

    function attributeEn(low, entities, trace) {
      const e = entities[0];
      if (!e) return null;
      const name = enTitleOf(e) || e.title;
      const f = (e.en && e.en.f) || {};
      const num = (v) => typeof v === 'number' ? v.toLocaleString('en-US') : v;
      if (/\bcapital\b/.test(low) && f.capital) {
        trace.steps.push(`structured fact lookup: ${name} capital = ${f.capital}`);
        return { text: `The capital of ${name} is ${f.capital}.` +
          (enSentences(e.en && e.en.b)[1] ? ' ' + enSentences(e.en.b)[1] : ''), entry: e };
      }
      if (/\b(symbol|stand for)\b/.test(low) && (f.symbol ||
          (e.triples || []).some(([, p]) => p === '元素記号'))) {
        const sym = f.symbol || e.triples.find(([, p]) => p === '元素記号')[2];
        trace.steps.push(`structured fact lookup: ${name} symbol = ${sym}`);
        return { text: `The chemical symbol for ${name} is ${sym}.`, entry: e };
      }
      const attrRules = [
        [/\batomic number\b/, '原子番号'], [/\bhow tall\b|\bheight\b/, '標高'],
        [/\bhow long\b|\blength\b/, '長さ'], [/\bdiameter\b|\bhow big\b/, '直径'],
        [/\bhow far\b|\bdistance\b/, '太陽からの距離'],
        [/\bwhen\b|\bwhat year\b|\bfounded\b/, '年'],
      ];
      for (const [re, key] of attrRules) {
        if (re.test(low) && e.attrs && e.attrs[key] != null) {
          const [label, unit] = ATTR_EN[key] || [key, ''];
          trace.steps.push(`attribute lookup: ${name} ${label} = ${e.attrs[key]}`);
          return { text: key === '年'
            ? `${name} dates to around ${num(e.attrs[key])}. ${enSentences(e.en && e.en.b)[0] || ''}`
            : `The ${label} of ${name} is ${num(e.attrs[key])}${unit ? ' ' + unit : ''}.` +
              (enSentences(e.en && e.en.b)[1] ? ' ' + enSentences(e.en.b)[1] : ''), entry: e };
        }
      }
      if (/\bwho invented\b|\binventor\b/.test(low) && f.inventor) {
        trace.steps.push(`structured fact lookup: ${name} inventor = ${f.inventor}`);
        return { text: `${name} was developed by ${f.inventor}. ${enSentences(e.en && e.en.b)[0] || ''}`, entry: e };
      }
      if (/^where\b/.test(low) && (f.region || f.location)) {
        trace.steps.push(`structured fact lookup: ${name} location = ${f.location || f.region}`);
        return { text: `${name} is in ${f.location || f.region}.` +
          (f.capital ? ` Its capital is ${f.capital}.` : ''), entry: e };
      }
      return null;
    }

    function compareEn(low, entities, trace) {
      if (entities.length < 2) return null;
      const [a, b] = entities;
      const nameA = enTitleOf(a) || a.title, nameB = enTitleOf(b) || b.title;
      const metrics = [
        [/\btaller\b|\bhigher\b/, '標高', 'taller', false],
        [/\blonger\b/, '長さ', 'longer', false],
        [/\bfarther\b|\bfurther\b|\bfar\b/, '太陽からの距離', 'farther from the Sun', false],
        [/\bolder\b/, '年', 'older', true],
        [/\bnewer\b/, '年', 'newer', false],
        [/\bbigger\b|\blarger\b|\bsize\b/, null, 'bigger', false],
        [/\batomic number\b/, '原子番号', 'larger in atomic number', false],
      ];
      let metric = null;
      for (const [re, key, adj, invert] of metrics) {
        if (!re.test(low)) continue;
        const keys = key ? [key] : ['直径', '標高', '長さ'];
        const k = keys.find(kk => a.attrs[kk] != null && b.attrs[kk] != null);
        if (k) { metric = [k, adj, invert]; break; }
      }
      if (!metric) {
        const common = Object.keys(a.attrs || {}).filter(k => b.attrs && b.attrs[k] != null);
        if (common.length && /\bwhich\b|\bcompare\b/.test(low))
          metric = [common[0], 'larger', false];
      }
      if (metric) {
        const [key, adj, invert] = metric;
        const [label, unit] = ATTR_EN[key] || [key, ''];
        const va = a.attrs[key], vb = b.attrs[key];
        const winner = va === vb ? null : ((va > vb) !== invert ? a : b);
        const diff = Math.abs(va - vb);
        trace.steps.push(`comparison reasoning: ${nameA} ${label}=${va}, ${nameB} ${label}=${vb}, diff=${diff}`);
        if (!winner) return { text: `${nameA} and ${nameB} have the same ${label}: ${va.toLocaleString('en-US')}${unit ? ' ' + unit : ''}.`, entry: a };
        const ratio = Math.min(va, vb) > 0 ? Math.max(va, vb) / Math.min(va, vb) : null;
        return { text: `${enTitleOf(winner) || winner.title} is ${adj}. ${nameA} has a ${label} of ${va.toLocaleString('en-US')}${unit ? ' ' + unit : ''}, ${nameB} has ${vb.toLocaleString('en-US')}${unit ? ' ' + unit : ''}, a difference of ${diff.toLocaleString('en-US')}${unit ? ' ' + unit : ''}${ratio && ratio >= 1.2 && !invert ? `, about ${ratio.toFixed(1)} times as much` : ''}.`,
          entry: winner };
      }
      trace.steps.push('no shared numeric attribute; presented both explanations side by side');
      return { text: `I do not have directly comparable numbers for those two, but here they are side by side. ${composeEn(a, 'definition', low, trace)} ${composeEn(b, 'definition', low, trace)} Tell me the angle you care about (size, speed, price) and I will answer with whatever data I have.`,
        entry: a };
    }

    function replyEn(text, trace, done) {
      const low = normSpaced(text).replace(/’/g, "'").replace(/[?!.]+$/, '').trim();
      trace.steps.push('language detection: English input, answering in English');

      // --- self / profile / conversation extras ---
      const selfEn = selfAnswer(text, 'en');
      if (selfEn) return done(selfEn.text, selfEn.intent, 1, null, null, selfEn.action);
      const profEn = profileAnswer(text, 'en');
      if (profEn) return done(profEn.text, profEn.intent, 1, null);
      const extraEn = converseExtra(text, 'en', trace);
      if (extraEn) return done(extraEn.text, extraEn.intent, 1, extraEn.entry || null, null, extraEn.action);

      // --- greeting / everyday conversation ---
      const stEn = smalltalkEn(low);
      if (stEn) return done(stEn.text, stEn.intent, 1, null);

      // --- forget / recall / teach ---
      if (/^forget (everything|all|it all)$/.test(low)) {
        const n = learned.length;
        entries = entries.filter(e => !learned.includes(e));
        learned = []; persistLearned(); rebuild();
        return done(`I forgot all ${n} things you taught me. My built-in knowledge is still here.`, 'forget', 1, null);
      }
      const forgetM = low.match(/^forget (?:about )?(.+)$/);
      if (forgetM) {
        const target = forgetM[1].trim();
        const idx = learned.findIndex(e => norm(e.title) === norm(target) ||
          norm(target).includes(norm(e.title)) || norm(e.title).includes(norm(target)));
        if (idx >= 0) {
          const [removed] = learned.splice(idx, 1);
          entries = entries.filter(e => e !== removed);
          persistLearned(); rebuild();
          return done(`I forgot about "${removed.title}".`, 'forget', 1, null);
        }
        return done(`"${target}" is not in the knowledge you taught me. My built-in knowledge cannot be forgotten.`, 'forget', 0.8, null);
      }
      if (/^(what do you remember|do you remember( me| anything)?|what have i taught you)$/.test(low)) {
        if (learned.length)
          return done(`I remember ${learned.length} thing${learned.length > 1 ? 's' : ''}: ` +
            learned.map(e => `"${e.title} is ${(e.triples[0] || [])[2] || ''}"`).join(', ') + '.',
            'recall', 1, learned[learned.length - 1]);
        return done('You have not taught me anything yet. Say "remember that X is Y" and I will keep it.', 'recall', 1, null);
      }
      if (/^(who am i|what is my name|what'?s my name)$/.test(low)) {
        const mine = learned.find(e => norm(e.title) === norm('my name'));
        if (mine) return done(`You told me your name is ${(mine.triples[0] || [])[2]}.`, 'recall', 1, mine);
        return done('You have not told me your name yet. Say "my name is ..." and I will remember it.', 'recall', 0.8, null);
      }
      const teachM = text.trim().replace(/[.。!]+$/, '')
        .match(/^(?:remember(?: that)?\s+|please remember(?: that)?\s+)(.{1,60}?)\s+is\s+(.{1,160})$/i) ||
        text.trim().replace(/[.。!]+$/, '').match(/^(my .{1,40}?)\s+is\s+(.{1,160})$/i);
      if (teachM && !/\?$/.test(text.trim())) {
        const subject = teachM[1].trim().toLowerCase();
        const predicate = teachM[2].trim();
        if (!/^(what|where|who|when|why|how|which)\b/i.test(subject)) {
          const existing = learned.find(e => norm(e.title) === norm(subject));
          const entry = existing || { id: 'learned-' + Date.now() + '-' + learned.length,
            title: subject, keywords: [subject], category: '学習', attrs: {} };
          entry.body = `${subject} is ${predicate}. This is knowledge taught during conversation.`;
          entry.en = { t: subject, b: `${subject.charAt(0).toUpperCase() + subject.slice(1)} is ${predicate}. This is something you taught me during our conversation.`, a: [subject] };
          entry.triples = [[subject, 'である', predicate]];
          if (!existing) { learned.push(entry); entries.push(entry); }
          persistLearned(); rebuild();
          trace.steps.push(`learned: ${subject} is ${predicate}`);
          if (subject === 'my name') state.userName = predicate;
          return done(`Got it. I will remember that ${subject} is ${predicate}. Ask me later and I will recall it; say "forget ${subject}" if you want me to drop it.`,
            'teach', 1, entry);
        }
      }

      if (/\bwhat (day|date) is (it|today)\b|\btoday'?s date\b/.test(low)) {
        const d = new Date();
        return done(`Today is ${d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}. I read that from your device clock.`, 'fact', 1, null);
      }

      // --- calc ---
      const calc = parseCalc(text);
      if (calc && calc.error === 'zero-div')
        return done('Division by zero is undefined in mathematics, so I cannot compute that.', 'calc', 1, null);
      if (calc && /[0-9]/.test(text) &&
          /\b(plus|minus|times|divided|multiplied|calculate|compute|what is|how much is)\b|[+\-*/×÷^%]/.test(low)) {
        trace.steps.push(`parsed as arithmetic: ${calc.expr}`);
        for (const s of calc.steps) trace.steps.push(`calc step: ${s}`);
        const detail = calc.steps.length > 1 ? ` Step by step: ${calc.steps.join(', ')}.` : '';
        return done(`The answer is ${calc.fmt(calc.value)}.${detail}`, 'calc', 1, null);
      }

      // --- code generation ---
      const codeEn = tryCodeGen(text, 'en', trace);
      if (codeEn) return done(codeEn.text, codeEn.intent, codeEn.confidence, null, codeEn.verify);

      // --- follow-up ---
      const isWhyFollow = /^(why|how come|why is that|why so)$/.test(low);
      const isMoreFollow = /^(tell me more|more|more details|go on|and|and then|continue|what about it|what else|for example|give me an example|explain more|details)$/.test(low) ||
        /\btell me more\b/.test(low);
      if ((isWhyFollow || isMoreFollow) && state.lastEntry) {
        const topic = state.lastEntry;
        const name = enTitleOf(topic) || topic.title;
        trace.steps.push(`follow-up resolved to previous topic "${name}"`);
        if (isWhyFollow) {
          const back = enChain(causeChain(topic.title, 'back').slice().reverse());
          if (back.length && enName(topic.title)) {
            const chain = back.concat(enName(topic.title));
            trace.steps.push(`cause chain: ${chain.join(' -> ')}`);
            return done(`Tracing the causes: ${chain.join(' -> ')}. ${composeEn(topic, 'definition', low, trace)}`, 'why', 0.85, topic);
          }
          return done(`I do not have the reason for ${name} stored directly. Related facts: ${composeEn(topic, 'definition', low, trace)} If you teach me the reason with "remember that ...", I will keep it.`, 'why', 0.5, topic);
        }
        const relatedTitles = new Set();
        for (const [s, , o] of topic.triples || []) { relatedTitles.add(s); relatedTitles.add(o); }
        const relScore = (e) => {
          let sc = 0;
          if (relatedTitles.has(e.title)) sc += 5;
          for (const [s, , o] of e.triples || []) if (s === topic.title || o === topic.title) sc += 5;
          if ((e.keywords || []).includes(topic.title)) sc += 3;
          if (e.category === topic.category) sc += 1;
          return sc;
        };
        const related = entries.filter(e => e.id !== topic.id && !state.saidIds.has(e.id) && e.en && e.en.b)
          .map(e => [relScore(e), e]).filter(([sc]) => sc >= 3)
          .sort((x, y) => y[0] - x[0]).slice(0, 2).map(([, e]) => e);
        let answer = `More about ${name}, then. ${composeEn(topic, 'definition', low, trace)}`;
        for (const r of related) {
          answer += ` Related to that, ${composeEn(r, 'definition', low, trace)}`;
          state.saidIds.add(r.id);
        }
        trace.steps.push(`added ${related.length} related entries for the follow-up`);
        return done(answer, 'followup', 0.85, topic);
      }
      if ((isWhyFollow || isMoreFollow) && !state.lastEntry) {
        if (state.turn > 1)
          return done(pick([
            'Hmm, I cannot pin down a single reason. Tell me which part caught your attention and we can dig into it.',
            'Which part are you wondering about? Let us pull on that thread.'],
            text + 'why-no-topic'), 'followup', 0.6, null);
        return done('There is no previous topic yet, so I do not know what "it" refers to. Ask me something first.', 'followup', 0.6, null);
      }

      // --- element symbol exact lookup (case-sensitive) ---
      const symM = text.trim().match(/^(?:what is|what does|symbol)?\s*([A-Z][a-z]?)\s*(?:stand for)?\??$/);
      if (symM && /[A-Z]/.test(text)) {
        const e = elementBySymbol.get(symM[1]);
        if (e && (text.trim() === symM[1] || /\b(what|symbol|stand)\b/i.test(text))) {
          trace.steps.push(`element symbol exact lookup: ${symM[1]} = ${enTitleOf(e) || e.title}`);
          return done(composeEn(e, 'definition', low, trace), 'fact', 0.95, e);
        }
      }

      const entities = findEntities(text);
      state.lastEntities = entities;
      const words = enContentWords(low);

      // --- reverse capital lookup ---
      const revCap = low.match(/capital is ([a-z][a-z .'-]*)$/) ||
        low.match(/^which country'?s capital is ([a-z][a-z .'-]*)$/);
      if (revCap) {
        const target = revCap[1].trim();
        const e = entryByEnCapital.get(norm(target));
        if (e) {
          trace.steps.push(`reverse structured lookup: capital ${target} -> ${enTitleOf(e)}`);
          return done(`${target.charAt(0).toUpperCase() + target.slice(1)} is the capital of ${enTitleOf(e) || e.title}.`, 'fact', 0.95, e);
        }
      }

      // --- compare ---
      if (entities.length >= 2 &&
          /\b(which|compare|difference|bigger|larger|taller|higher|longer|older|newer|farther|further|versus|vs)\b/.test(low)) {
        const cmp = compareEn(low, entities, trace);
        if (cmp) {
          trace.hits = entities.map(e => ({ title: enTitleOf(e) || e.title, score: 0 }));
          return done(cmp.text, 'compare', 0.9, cmp.entry);
        }
      }

      // --- attribute direct answer ---
      if (entities.length) {
        const attr = attributeEn(low, entities, trace);
        if (attr) return done(attr.text, 'fact', 0.95, attr.entry);
      }

      // --- opinion ---
      const isOpinion = /\bwhat do you think\b|\bdo you like\b|\byour favorite\b|\bwhich is better\b/.test(low);

      // --- conditional ---
      const condM = low.match(/^if (.+?)(?:,| then)? what (?:happens|would happen|will happen)/);
      if (condM) {
        const hits = search(condM[1], 3);
        trace.hits = hits.map(h => ({ title: enTitleOf(h.entry) || h.entry.title, score: +h.score.toFixed(2) }));
        if (hits.length && hits[0].score > 3 && enCoverage(hits[0].entry, enContentWords(condM[1])) >= 0.5) {
          const e = hits[0].entry;
          const fwd = enChain(causeChain(e.title, 'fwd'));
          trace.steps.push(`conditional parsed; condition matched knowledge "${enTitleOf(e) || e.title}"`);
          let answer = `The key question is whether "${condM[1]}" actually holds. From my knowledge: ${composeEn(e, 'definition', low, trace)}`;
          if (fwd.length) answer += ` If that chain runs, it leads to ${fwd.join(', and then ')}.`;
          answer += ' That is an inference from my knowledge graph, not a certainty.';
          return done(answer, 'conditional', 0.6, e);
        }
        return done(`I do not have knowledge matching the condition "${condM[1]}", so I cannot reason about it with any basis. Teach me the facts and I will try.`, 'conditional', 0.4, null);
      }

      // --- exact entity phrase ("house music", "what is house music") ---
      const phrase = low.replace(/^(what is|what'?s|what are|define|describe|explain how|explain|tell me about|who is|where is|when was|how does|how do|why is|why does)\s+/, '')
        .replace(/^(the|a|an)\s+/, '').replace(/\s+works$/, '').trim();
      const exact = exactByName.get(norm(phrase));
      const questionish = /^(what|where|who|when|why|how|which|whose|can|could|do|does|is|are|tell|describe|explain|define|compare|give|capital|symbol|atomic number)\b/.test(low) ||
        /\?$/.test(text.trim());
      if (exact && (questionish || norm(phrase) === norm(low))) {
        let intent = 'definition';
        if (/^why\b/.test(low)) intent = 'why';
        else if (/^how\b/.test(low)) intent = 'how';
        trace.steps.push(`exact entity match: "${phrase}" -> ${enTitleOf(exact) || exact.title}`);
        trace.hits = [{ title: enTitleOf(exact) || exact.title, score: 99 }];
        let answer = composeEn(exact, intent, low, trace);
        if (isOpinion) answer = `I do not have personal preferences, so I will not pretend to. Here is the material to judge with: ${answer}`;
        return done(answer, isOpinion ? 'opinion' : intent, 0.95, exact);
      }

      // --- liking statement ---
      const likeM = low.match(/^i (?:really )?(?:like|love) (.+)$/);
      if (likeM && entities.length) {
        const e = entities[0];
        return done(`Nice, ${enTitleOf(e) || e.title} is a good topic. ${enSentences(e.en && e.en.b)[0] || ''} Want to hear more about it?`, 'chat', 0.8, e);
      }

      // --- search-based answer with coverage guard ---
      if (!questionish) {
        trace.steps.push('not a question form and no exact entity; no unrelated knowledge pulled in');
        return done('I do not have a good reply for that yet. Try asking me a question, like "what is gravity?" or "which is bigger, Jupiter or Saturn?"', 'unknown', 0.3, null);
      }
      let intent = 'fact';
      if (/^why\b|\breason\b/.test(low)) intent = 'why';
      else if (/^how\b/.test(low)) intent = 'how';
      else if (/^what\b|^who\b|^define\b|^describe\b|^tell\b/.test(low)) intent = 'definition';
      if (isOpinion) intent = 'opinion';

      const hits = search(text, 5);
      trace.hits = hits.map(h => ({ title: enTitleOf(h.entry) || h.entry.title, score: +h.score.toFixed(2) }));
      trace.steps.push(`BM25 top hits: ${trace.hits.map(h => `${h.title}(${h.score})`).join(', ') || 'none'}`);
      const top = hits[0];
      const coverage = top ? enCoverage(top.entry, words) : 0;
      trace.steps.push(`content-word coverage of top hit: ${Math.round(coverage * 100)}% (${words.join(', ') || 'none'})`);
      if (!top || top.score < 4 || coverage <= 0.5 || !words.length)
        return done(unknownEn(trace, hits, words), 'unknown',
          top ? Math.min(0.5, top.score / (top.score + 8)) : 0, null);
      const confidence = Math.min(0.97, top.score / (top.score + 8));
      let answer = composeEn(top.entry, intent === 'opinion' ? 'definition' : intent, low, trace);
      if (intent === 'opinion')
        answer = `I do not have personal preferences, so here is the material instead. ${answer} How it lands depends on the listener.`;
      if (confidence < 0.55)
        answer += ' That match was not very strong, so if I missed the point, try different words.';
      const second = hits[1];
      if (second && second.score > top.score * 0.55 &&
          second.entry.category === top.entry.category && second.entry.en && second.entry.en.b &&
          !answer.includes(enTitleOf(second.entry) || '\u0000')) {
        answer += ` Relatedly, ${enSentences(second.entry.en.b)[0]}`;
        trace.steps.push(`used second hit "${enTitleOf(second.entry)}" as extra context`);
      }
      return done(answer, intent, confidence, top.entry);
    }

    function teachParse(text) {
      const t = text.trim().replace(/[。！!]$/, '');
      let m = t.match(/^(?:覚えて[、。]?|メモして[、。]?)?(.{1,30}?)(?:は|って)(.{1,120}?)(?:だよ|ですよ|だ|です|なんだ|なの)$/);
      if (!m) m = t.match(/^覚えて[、。]?(?:(.{1,30}?)(?:は|って)(.{1,120}))$/);
      if (!m) return null;
      const [, subject, predicate] = m;
      if (/[？?]|なぜ|なんで|どう|何|いつ|どこ/.test(subject + predicate)) return null;
      if (STOP.has(subject)) return null;
      return { subject: subject.trim(), predicate: predicate.trim() };
    }

    function reply(rawText) {
      state.turn++;
      let text = String(rawText || '').trim();
      const trace = { intent: 'unknown', steps: [], hits: [], nbTop: null };
      const done = (answer, intent, confidence, entry, verify, action) => {
        answer = applyTone(answer, state.lang);
        state.lastAnswerText = answer;
        trace.intent = intent;
        trace.tone = effectiveTone();
        trace.entities = (state.lastEntities || []).map(e =>
          state.lang === 'en' && e.en && e.en.t ? e.en.t : e.title);
        if (entry) {
          state.lastEntry = entry; state.saidIds.add(entry.id);
          const hist = state.topicHistory;
          if (!hist.length || hist[hist.length - 1].id !== entry.id) {
            hist.push(entry);
            if (hist.length > 20) hist.splice(0, hist.length - 20);
          }
        }
        const topicEntry = state.lastEntry;
        return { text: answer, intent, confidence, trace, verify: verify || null, action: action || null,
          topic: topicEntry
            ? (state.lang === 'en' && topicEntry.en && topicEntry.en.t
                ? topicEntry.en.t : topicEntry.title)
            : null };
      };
      if (!text) return done('何か聞いてみてください。知識の中から探してお答えします。', 'chat', 1, null);

      const forcedLang = state.settings.language;
      state.lang = (forcedLang === 'en' || forcedLang === 'ja')
        ? forcedLang : detectLang(text);
      updateToneFromUser(text, state.lang);
      text = normalizeSlang(text, state.lang);
      state.lastUserText = text;
      if (state.lang === 'en' && detectLang(text) === 'ja') {
        // Language setting forces English replies even for Japanese input:
        // search with the Japanese text, answer from the English layer.
        trace.steps.push('language setting: English (forced), answering in English');
        const st = smalltalkJa(text);
        if (st && st.intent === 'greeting')
          return done(pick(['Hello. Ask me anything — I will answer in English, as set.',
            'Hi there. English mode it is. What would you like to know?'], text), 'greeting', 1, null);
        const ents = findEntities(text);
        state.lastEntities = ents;
        const hits = search(text, 5);
        trace.hits = hits.map(h => ({ title: (h.entry.en && h.entry.en.t) || h.entry.title,
          score: +h.score.toFixed(2) }));
        const top = (ents[0] && ents[0].en && ents[0].en.b) ? ents[0]
          : (hits[0] && hits[0].score >= 4 ? hits[0].entry : null);
        if (top) return done(composeEn(top, 'definition', text, trace), 'fact', 0.85, top);
        return done(unknownEn(trace, hits, []), 'unknown', 0.3, null);
      }
      if (state.lang === 'en') return replyEn(text, trace, done);
      if (forcedLang === 'ja' && detectLang(text) === 'en') {
        trace.steps.push('言語設定：日本語（強制）。英語入力にも日本語で答える');
        const st = smalltalkEn(normSpaced(text).replace(/[?!.]+$/, ''));
        if (st && st.intent === 'greeting')
          return done(pick(['こんにちは。設定どおり日本語で答えるね。何か聞いてみて。',
            'やあ。日本語モードだね。知りたいことがあればどうぞ。'], text), 'greeting', 1, null);
        const ents = findEntities(text);
        state.lastEntities = ents;
        const hits = search(text, 5);
        trace.hits = hits.map(h => ({ title: h.entry.title, score: +h.score.toFixed(2) }));
        const top = ents[0] || (hits[0] && hits[0].score >= 4 ? hits[0].entry : null);
        if (top) return done(composeAnswer(top, 'definition', text, trace), 'fact', 0.85, top);
        return done(pick(['ごめん、それは知識の中に見つからなかった。知ったかぶりはしない主義なんだ。',
          'うーん、その件の知識は持っていないみたい。知ったかぶりはしない主義だから、正直に言うね。'], text + 'unknown'),
          'unknown', 0.3, null);
      }

      const nbRes = nb.classify(text);
      trace.nbTop = nbRes.ranked.map(([i, s]) => `${i}:${s.toFixed(1)}`).join(' / ');
      trace.steps.push(`意図分類（Naive Bayes上位）：${trace.nbTop}`);

      // --- self / profile / conversation extras ---
      const selfJa = selfAnswer(text, 'ja');
      if (selfJa) return done(selfJa.text, selfJa.intent, 1, null, null, selfJa.action);
      const profJa = profileAnswer(text, 'ja');
      if (profJa) return done(profJa.text, profJa.intent, 1, null);
      const extraJa = converseExtra(text, 'ja', trace);
      if (extraJa) return done(extraJa.text, extraJa.intent, 1, extraJa.entry || null, null, extraJa.action);

      // --- forget ---
      if (/全部忘れて|全部消して|記憶を消/.test(text)) {
        const n = learned.length;
        entries = entries.filter(e => !learned.includes(e));
        learned = []; persistLearned(); rebuild();
        return done(`覚えたこと${n}件を全部忘れたよ。最初から入っている知識はそのまま残っている。`, 'forget', 1, null);
      }
      const forgetM = text.match(/^(.{1,30}?)(?:を|のことは)忘れて/);
      if (forgetM) {
        const target = forgetM[1].trim();
        const idx = learned.findIndex(e => e.title === target || norm(e.title) === norm(target));
        if (idx >= 0) {
          const [removed] = learned.splice(idx, 1);
          entries = entries.filter(e => e !== removed);
          persistLearned(); rebuild();
          return done(`「${target}」のことは忘れたよ。`, 'forget', 1, null);
        }
        return done(`「${target}」は、教えてもらって覚えた知識の中にはなかったよ。最初から入っている知識は忘れられない仕組みになっている。`, 'forget', 0.8, null);
      }

      // --- teach ---
      const isTeachForm = /覚えて|メモして/.test(text) ||
        (/^.{1,30}?(?:は|って).{1,120}?(?:だよ|ですよ|なんだよ)$/.test(text) && !/[？?]/.test(text));
      if (isTeachForm) {
        const taught = teachParse(text);
        if (taught) {
          const { subject, predicate } = taught;
          const existing = learned.find(e => norm(e.title) === norm(subject));
          const entry = existing || { id: 'learned-' + Date.now() + '-' + learned.length,
            title: subject, keywords: [subject], category: '学習', attrs: {} };
          entry.body = `${subject}は${predicate}である。これは会話の中で教えてもらって覚えた知識である。`;
          entry.triples = [[subject, 'である', predicate]];
          if (!existing) { learned.push(entry); entries.push(entry); }
          persistLearned(); rebuild();
          trace.steps.push(`学習：${subject} は ${predicate}、として保存した`);
          if (/私の名前|俺の名前|僕の名前/.test(subject)) state.userName = predicate;
          return done(pick([`覚えた。「${subject}は${predicate}」だね。`,
            `了解、「${subject}は${predicate}」として記憶したよ。`,
            `うん、「${subject}は${predicate}」で覚えた。`,
            `メモしたよ。「${subject}は${predicate}」だね。`], text + 'teach') +
            pick(['後で聞かれたら思い出して答える。忘れてほしいときは「' + subject + 'を忘れて」と言って。',
              '聞かれたら答えるよ。消したくなったら「' + subject + 'を忘れて」と言ってね。',
              '次に聞かれたら思い出すから、試してみて。'], text + 'teach2'),
            'teach', 1, entry);
        }
      }

      if (/今日は何日|何月何日|今月は何月|今日の日付/.test(text)) {
        const d = new Date();
        return done(`今日は${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日だよ。端末の時計から読んでいる。`, 'fact', 1, null);
      }

      // --- greeting / everyday conversation ---
      const stJa = smalltalkJa(text);
      if (stJa) return done(stJa.text, stJa.intent, 1, null);

      // --- calc ---
      const calc = parseCalc(text);
      if (calc && calc.error === 'zero-div')
        return done('0で割る計算はできないよ。数学的には定義されていないんだ。', 'calc', 1, null);
      if (calc && (/[0-9]/.test(text)) && (/計算|たす|ひく|かける|わる|足す|引く|掛ける|割る|で割|を割|[+\-*/×÷^%]/.test(text))) {
        trace.steps.push(`計算式として解析：${calc.expr}`);
        for (const s of calc.steps) trace.steps.push(`計算ステップ：${s}`);
        const detail = calc.steps.length > 1 ? `途中の計算は、${calc.steps.join('、')}。` : '';
        return done(`答えは${calc.fmt(calc.value)}だよ。${detail}`, 'calc', 1, null);
      }

      // --- code generation ---
      const codeJa = tryCodeGen(text, 'ja', trace);
      if (codeJa) return done(codeJa.text, codeJa.intent, codeJa.confidence, null, codeJa.verify);

      // --- return to an earlier topic ---
      const backM = text.match(/(?:さっき|前|以前|最初)の(.{1,20}?)の話に戻/) ||
        text.match(/^(.{1,20}?)の話に戻って/) ||
        (/さっきの話|前の話に戻|話を戻/.test(text) ? [null, null] : null);
      if (backM) {
        const key = backM[1] ? backM[1].trim() : null;
        const hist = state.topicHistory;
        let target = null;
        if (key) {
          target = [...hist].reverse().find(e =>
            e.category === key || e.title.includes(key) || key.includes(e.title) ||
            (e.keywords || []).includes(key)) || null;
          if (!target) {
            const ents = findEntities(key);
            target = ents[0] || null;
          }
        } else if (hist.length >= 2) {
          target = hist[hist.length - 2];
        } else if (hist.length === 1) {
          target = hist[0];
        }
        if (target) {
          trace.steps.push(`話題復帰：「${target.title}」に戻った`);
          return done(pick([
            `うん、${target.title}の話に戻ろう。${sentences(target.body)[0]}どこから続きを話そうか。`,
            `了解、${target.title}だね。${sentences(target.body)[0]}気になってたのはどのあたり？`,
            `いいよ、${target.title}の続きだね。${sentences(target.body)[0]}もっと掘り下げる？`],
            text + 'back'), 'followup', 0.9, target);
        }
        return done('ごめん、その話はまだしてなかったみたい。話題をくれたら、そこから話そう。',
          'followup', 0.5, null);
      }

      // --- follow-up / anaphora ---
      const isFollow = /^(それ|あれ|その|あの)(は|って|について)?[？?]?$/.test(text) ||
        /^(なんで|なぜ|どうして)[？?]?$/.test(text) ||
        /もっと詳しく|詳しく教えて|どういうこと|他には|例えば|たとえば|具体的には/.test(text) ||
        /^(それで|続き|つづき|それから|あとは)[？?]?$/.test(text) ||
        (/^(それ|その|あれ)/.test(text) && text.length <= 14);
      if (isFollow && state.lastEntry) {
        const topic = state.lastEntry;
        trace.steps.push(`指示語解決：直前の話題「${topic.title}」を指していると判断した`);
        if (/^(なんで|なぜ|どうして)/.test(text)) {
          const back = causeChain(topic.title, 'back');
          if (back.length) {
            const chain = [...back].reverse().concat(topic.title);
            trace.steps.push(`因果チェーン：${chain.join(' → ')}`);
            return done(`理由をたどると、${chain.join(' → ')}、という流れだよ。${sentences(topic.body).join('')}`,
              'why', 0.85, topic);
          }
          return done(`${topic.title}の理由を直接書いた知識は持っていないんだ。関連する事実としては、${sentences(topic.body).join('')}理由の知識を「${topic.title}は〜だからだよ」みたいに教えてくれたら覚えるよ。`,
            'why', 0.5, topic);
        }
        if (/他には|例えば|たとえば/.test(text)) {
          const related = (byCategory.get(topic.category) || []).map(i => entries[i])
            .filter(e => e.id !== topic.id && !state.saidIds.has(e.id)).slice(0, 3);
          if (related.length) {
            trace.steps.push(`同じカテゴリ「${topic.category}」の未提示エントリを出した`);
            return done(`同じ${topic.category}の話題だと、${related.map(e => e.title).join('、')}あたりがある。例えば${related[0].title}は、${sentences(related[0].body)[0]}気になるものがあれば名前で聞いてみて。`,
              'followup', 0.8, related[0]);
          }
        }
        // more detail: related entries via triples / category, not yet said
        const relatedTitles = new Set();
        for (const [s, p, o] of topic.triples || []) { relatedTitles.add(s); relatedTitles.add(o); }
        const relScore = (e) => {
          let sc = 0;
          if (relatedTitles.has(e.title)) sc += 5;
          for (const [s, p, o] of e.triples || []) if (s === topic.title || o === topic.title) sc += 5;
          if ((e.keywords || []).includes(topic.title)) sc += 3;
          if (e.title.includes(topic.title) || topic.title.includes(e.title)) sc += 2;
          if (e.category === topic.category) sc += 1;
          return sc;
        };
        const related = entries.filter(e => e.id !== topic.id && !state.saidIds.has(e.id))
          .map(e => [relScore(e), e]).filter(([sc]) => sc >= 3)
          .sort((x, y) => y[0] - x[0]).slice(0, 2).map(([, e]) => e);
        let answer = `${topic.title}について、もう少し掘り下げるね。${sentences(topic.body).join('')}`;
        for (const r of related) {
          answer += `関連する${r.title}の話だと、${sentences(r.body).join('')}`;
          state.saidIds.add(r.id);
        }
        const chain = ancestors(topic.title);
        if (chain.length >= 2) answer += `位置づけとしては、${chain.join(' → ')}、の流れの中にある。`;
        trace.steps.push(`追随質問として「${topic.title}」の関連知識を${related.length}件追加した`);
        return done(answer, 'followup', 0.85, topic);
      }
      if (isFollow && !state.lastEntry) {
        if (state.turn > 1)
          return done(pick([
            'うーん、うまく説明できないけど、気になったところを言葉にしてくれたら一緒に考えよう。',
            'どのあたりが引っかかった？そこを掘り下げてみようか。',
            '理由を断定できるほど材料がないんだ。何が気になったか聞かせて。'],
            text + 'why-no-topic'), 'followup', 0.6, null);
        return done('直前の話題がまだないから、「それ」が何を指すか分からないんだ。先に何か質問してみて。', 'followup', 0.6, null);
      }

      // --- conditional reasoning ---
      const condM = text.match(/もし(.{1,40}?)(?:ならば|なら|だったら|としたら|たら|れば)[、,]?(.*)/);
      if (condM) {
        condM[1] = condM[1].replace(/なっ$/, 'なる').replace(/増え$/, '増える');
        const hits = search(condM[1], 3);
        trace.hits = hits.map(h => ({ title: h.entry.title, score: +h.score.toFixed(2) }));
        if (hits.length && hits[0].score > 3) {
          const e = hits[0].entry;
          const fwd = causeChain(e.title, 'fwd');
          trace.steps.push(`条件文として解析：条件「${condM[1]}」を知識「${e.title}」に対応付けた`);
          let answer = `条件を整理すると、「${condM[1]}」が成り立つかどうかが鍵になるね。知識の範囲では、${sentences(e.body).join('')}`;
          if (fwd.length) answer += `この流れが進むと、${fwd.join('、そして')}につながると考えられる。`;
          answer += 'ただし、これは知識グラフの因果関係からの推測で、断定はできないよ。';
          return done(answer, 'conditional', 0.6, e);
        }
        return done(`「${condM[1]}」という条件に対応する知識を持っていないから、根拠のある推測はできないんだ。条件の中身を教えてくれたら覚えて考えるよ。`,
          'conditional', 0.4, null);
      }

      // --- opinion ---
      const isOpinion = /どう思う|好き[？?]|おすすめ|かっこいい|かわいい|一番いい|最高/.test(text);
      // --- compare ---
      const entities = findEntities(text);
      state.lastEntities = entities;
      if (/どっち|どちら|比べて|比較|違い/.test(text) && entities.length >= 2) {
        const cmp = compareAnswer(text, entities, trace);
        if (cmp) {
          trace.hits = entities.map(e => ({ title: e.title, score: 0 }));
          return done(cmp.text, 'compare', cmp.confidence, cmp.entry);
        }
      }

      // --- attribute direct answer ---
      if (entities.length) {
        const attr = attributeAnswer(text, entities, trace);
        if (attr) return done(attr.text, 'fact', attr.confidence, attr.entry);
      }

      // --- recall check ---
      if (/覚えてる|思い出して|前に教えた|さっき教えた/.test(text)) {
        if (learned.length)
          return done(`覚えているよ。教えてもらったのは、${learned.map(e => `「${e.title}は${(e.triples[0] || [])[2] || ''}」`).join('、')}、の${learned.length}件だよ。`,
            'recall', 1, learned[learned.length - 1]);
        return done('まだ何も教えてもらっていないよ。「XはYだよ」と言ってくれたら覚える。', 'recall', 1, null);
      }

      // --- opinion about a named topic ---
      if (isOpinion && !/おすすめ/.test(text)) {
        let e0 = entities[0] || null;
        if (!e0) {
          // topic may be a category word with no entry of its own (音楽 etc.):
          // search the topic phrase and use a clearly matching hit
          const tm = text.match(/(?:ところで)?(.{1,20}?)(?:は|って)?(?:好き|どう思う)[？?]?$/);
          if (tm) {
            const topic = tm[1].trim();
            const th = search(topic, 3);
            if (th.length && th[0].score >= 4 &&
                (th[0].entry.title.includes(topic) ||
                 (th[0].entry.keywords || []).some(k => k.includes(topic)) ||
                 th[0].entry.category === topic))
              e0 = th[0].entry;
          }
        }
        if (e0) {
        trace.steps.push(`意見質問として「${e0.title}」の材料を出した`);
        return done(pick([
          `俺自身に好みはないから断定はしないけど、${e0.title}についてはこういう材料があるよ。${sentences(e0.body).join('')}そっちはどう感じる？`,
          `好みはないので材料だけね。${sentences(e0.body).join('')}気に入るかどうかは人それぞれだと思う。`],
          text + 'opinion-entity'), 'opinion', 0.85, e0);
        }
      }

      // --- search-based answer ---
      let intent = nbRes.intent;
      if (/なぜ|なんで|どうして|理由/.test(text)) intent = 'why';
      else if (/どうやって|作り方|手順|どうすれば|やり方/.test(text)) intent = 'how';
      else if (/って何|とは|について/.test(text)) intent = 'definition';
      else if (isOpinion) intent = 'opinion';
      else if (!['fact','definition','why','how'].includes(intent)) intent = 'fact';

      const hits = search(text, 5);
      trace.hits = hits.map(h => ({ title: h.entry.title, score: +h.score.toFixed(2) }));
      trace.steps.push(`BM25検索の上位：${trace.hits.map(h => `${h.title}(${h.score})`).join('、') || 'なし'}`);
      let top = hits[0];
      // An entry whose exact title is named in the question beats a BM25
      // hit that merely mentions the word often (e.g. プログラミングの
      // 始め方 vs a framework entry repeating プログラミング).
      const named = entities.filter(e => e.title.length >= 3)
        .sort((a, b) => b.title.length - a.title.length)[0];
      if (named && (!top || top.entry !== named)) {
        trace.steps.push(`質問中で名指しされた「${named.title}」を優先した`);
        top = { entry: named, score: Math.max(top ? top.score : 0, 10) };
      }
      const confidence = top ? Math.min(0.97, top.score / (top.score + 8)) : 0;

      // Hiragana included: without it, nonsense like 「あいうえお」 had no
      // content runs, counted as fully covered, and pulled unrelated topics.
      const contentText = norm(text)
        .replace(/って何|とは何|ってなに|とは|について|の意味は|意味は|意味|教えてください|教えて|ください|なんで|なぜ|どうして|どうやって|どうすれば|ですか|ますか/g, '');
      const contentRuns = (contentText.match(/[一-龥ぁ-んァ-ヶー]{3,}/g) || [])
        .filter(r => !/^[はがをにのともへでかねよだ]+$/.test(r));
      const topText = top ? norm(top.entry.title + (top.entry.keywords || []).join('') + top.entry.body) : '';
      const matchedRuns = contentRuns.filter(r => {
        const core = r.replace(/[はがをにのともへでかねよ]+$/, '');
        return topText.includes(r) || (core.length >= 2 && topText.includes(core)) ||
          (top && (r.includes(norm(top.entry.title)) || core.includes(norm(top.entry.title))));
      });
      const covered = !contentRuns.length || matchedRuns.length / contentRuns.length >= 0.5;
      const tooShort = norm(text).length <= 3 && !entities.length;
      if (!covered) trace.steps.push(`質問の核となる語「${contentRuns.join('、')}」が上位ヒットの本文に含まれないため、未知として扱った`);
      if (tooShort) trace.steps.push('短い入力で実体も見つからないため、無関係な知識を引かず未知として返した');
      if (!top || top.score < 4 || !covered || tooShort) {
        const near = matchedRuns.length
          ? hits.filter(h => h.score >= 1.5).slice(0, 3) : [];
        let answer = pick(['ごめん、それは知識の中に見つからなかった。知ったかぶりはしない主義なんだ。',
          'うーん、その件の知識は持っていないみたい。知ったかぶりはしない主義だから、正直に言うね。',
          '探してみたけど、その知識は入っていなかった。知ったかぶりはしない主義なんだ。',
          'それは守備範囲の外みたい。知ったかぶりはしない主義なので、ここは正直に分からないと言わせて。'], text + 'unknown');
        if (near.length)
          answer += `近い話題なら、${near.map(h => h.entry.title).join('、')}あたりの知識はある。そっちの話なら答えられるよ。`;
        answer += pick([
          '答えを知っていたら「XはYだよ」と教えてくれると覚えるし、言い方を変えて聞き直してもらってもいい。',
          '別の話題でもいいよ。最近気になってること、ある？',
          '言い方を変えて聞き直してもらえると、拾えることがあるよ。',
          '知っていたら教えてくれると覚えるよ。次からは答えられるようになる。'],
          text + 'unknown-close');
        trace.steps.push(`最高スコアが閾値未満のため、未知として正直に返した`);
        return done(answer, 'unknown', confidence, null);
      }

      let answer = composeAnswer(top.entry, intent === 'opinion' ? 'definition' : intent, text, trace);
      if (intent === 'opinion') {
        answer = pick([`俺自身に好みはないから断定はしないけど、判断材料としてはこうだよ。${answer}どう感じるかは人それぞれだね。`,
          `好みはないので、材料だけ並べるね。${answer}気に入るかどうかは、実際に触れてみないと分からないところだと思う。`,
          `俺に好みはないんだ。だから事実の方を置いておくよ。${answer}`], text + 'opinion');
      }
      if (confidence < 0.55)
        answer += 'ただし、これは検索の一致度が低めだから、的外れだったら言い方を変えて聞き直してほしい。';
      // related second hit as extra context when clearly related
      const second = hits[1];
      if (second && second.score > top.score * 0.55 && second.entry.category === top.entry.category &&
          !answer.includes(second.entry.title)) {
        answer += `ついでに${second.entry.title}の話もすると、${sentences(second.entry.body)[0]}`;
        trace.steps.push(`関連する2位ヒット「${second.entry.title}」を補足に使った`);
      }
      return done(answer, intent, confidence, top.entry);
    }

    return {
      reply,
      stats: () => ({ total: entries.length, learned: learned.length, builtin: baseEntries.length,
        packEntries: packEntries.length, version: APP_VERSION,
        categories: entries.reduce((acc, e) => { acc[e.category] = (acc[e.category] || 0) + 1; return acc; }, {}),
        indexTerms: compactPostings ? compactPostings.termIndex.size
          : (postings ? postings.size : 0),
        dictTerms: dictTermCount }),
      setSettings(next) {
        if (next && typeof next === 'object') {
          if (['short', 'balanced', 'detailed'].includes(next.answerLength))
            state.settings.answerLength = next.answerLength;
          if (['auto', 'en', 'ja', 'english', 'japanese'].includes(next.language))
            state.settings.language = next.language === 'english' ? 'en'
              : next.language === 'japanese' ? 'ja' : next.language;
          if (['auto', 'polite', 'friendly', 'casual'].includes(next.tone))
            state.settings.tone = next.tone;
        }
        return Object.assign({}, state.settings);
      },
      getSettings: () => Object.assign({}, state.settings),
      clearLearned() {
        const n = learned.length;
        learned = []; persistLearned(); syncEntries();
        return n;
      },
      setLearned(list) {
        learned = Array.isArray(list) ? list.filter(e => e && e.title && e.body) : [];
        persistLearned(); syncEntries();
        return learned.length;
      },
      setPacks(list) {
        packEntries = [];
        let added = 0;
        for (const pack of (Array.isArray(list) ? list : []))
          for (const e of (pack && pack.entries) || []) {
            if (!e || !e.title || !e.body) continue;
            packEntries.push({ id: e.id || ('pack-restored-' + added), title: String(e.title),
              keywords: Array.isArray(e.keywords) ? e.keywords.map(String) : [],
              body: String(e.body),
              triples: Array.isArray(e.triples) ? e.triples.filter(t => Array.isArray(t) && t.length === 3) : [],
              category: e.category ? String(e.category) : '追加パック',
              attrs: (e.attrs && typeof e.attrs === 'object') ? e.attrs : {},
              en: (e.en && typeof e.en === 'object') ? e.en : undefined });
            added++;
          }
        syncEntries();
        return added;
      },
      getProfile: () => JSON.parse(JSON.stringify(profile)),
      setProfile(next) {
        profile = (next && typeof next === 'object') ? next : {};
        state.userName = profile.name || null;
        persistProfile();
        return JSON.parse(JSON.stringify(profile));
      },
      setContextProvider(fn) { state.contextProvider = typeof fn === 'function' ? fn : null; },
      version: APP_VERSION,
      addEntries(list) {
        let added = 0;
        for (const e of list) {
          if (!e || !e.title || !e.body) continue;
          packEntries.push(sanitizePackEntry(e,
            'pack-' + Date.now() + '-' + added, null));
          added++;
        }
        if (added) syncEntries();
        return added;
      },
      resetConversation() {
        state.lastEntry = null;
        state.lastEntities = [];
        state.saidIds = new Set();
        state.topicHistory = [];
        state.recentLines = [];
        state.turn = 0;
      },
      restoreTopic(title) {
        const e = byTitle.get(norm(title || ''));
        if (e) { state.lastEntry = e; state.saidIds.add(e.id); }
        return !!e;
      },
      exportIndex,
      indexGeneration: () => indexGeneration,
      learnedList: () => learned.slice(),
      entries: () => entries.slice(),
    };
  }

  return { createEngine, parseCalc, detectLang, APP_VERSION, INDEX_VERSION,
    indexFingerprint, _nb: nb, _ngrams: ngrams };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ComfyEngine;
