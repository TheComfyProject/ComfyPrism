// ComfyPrism engine: retrieval + statistics + rules. No pretrained LLM weights.
// Pipeline: normalize -> dictionary longest-match + char n-gram tokenize ->
// BM25 over inverted index -> intent (Naive Bayes + rules) -> graph reasoning
// over triples -> template-varied generation with honest confidence.
const ComfyEngine = (() => {
  'use strict';
  const APP_VERSION = '1.2';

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
  function packSourceOf(pack) {
    const m = pack && typeof pack === 'object' && pack.manifest &&
      typeof pack.manifest === 'object' ? pack.manifest : null;
    const name = (m && m.name && (m.name.en || m.name.ja)) ||
      (pack && pack.name) || 'Imported pack';
    return { packId: (m && m.id) || null, pack: String(name) };
  }
  function sanitizePackEntries(packs) {
    const out = [];
    for (const pack of Array.isArray(packs) ? packs : []) {
      const source = packSourceOf(pack);
      for (const e of (pack && (pack.entries || pack.knowledge)) || []) {
        if (!e || !e.title || !e.body) continue;
        const entry = sanitizePackEntry(e, null, 'pack-' + out.length);
        entry.source = source;
        out.push(entry);
      }
    }
    return out;
  }
  // ---------- .cpack declarative pack engine (Core interpreter) ----------
  // Language machinery lives in Core: language detection, normalization,
  // request understanding, slot extraction, explanation framing, and this
  // interpreter. A pack only carries domain vocabulary (lexicon), facts
  // (knowledge), and declarative generation rules (engine). Pack data is
  // never executed as code: no eval / new Function on pack strings, ever.
  // Templates and restricted expressions are data the Core splices into
  // generated code; verify calls are restricted to one plain function call
  // with literal arguments.
  const CPACK_FORMAT = 'comfyprism.cpack';
  const CPACK_VERSION = 2;
  const CPACK_LIMITS = { patterns: 800, ops: 300, diagnostics: 400,
    triggersPerItem: 40, triggerChars: 160, templateChars: 20000,
    explainChars: 1200, verifyCallChars: 300, exprChars: 90,
    knowledge: 20000, lexicon: 2000 };
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const cleanStr = (v, max) => (typeof v === 'string' ? v.slice(0, max) : null);
  const cleanStrList = (v, maxItems, maxChars) => (Array.isArray(v)
    ? v.filter(x => typeof x === 'string' && x.trim())
        .slice(0, maxItems).map(x => x.slice(0, maxChars)) : []);

  // Trigger: a plain string (literal substring, case-insensitive) or
  // { re: "..." } (regular expression source). Regexes get a length cap and
  // a simple guard against classic catastrophic shapes (nested quantifiers,
  // backreferences, lookaround). Returns a matcher or null when rejected.
  function compileTrigger(raw) {
    if (typeof raw === 'string' || (isObj(raw) && typeof raw.t === 'string')) {
      const needle = normSpaced(typeof raw === 'string' ? raw : raw.t);
      if (!needle || needle.length > CPACK_LIMITS.triggerChars) return null;
      return { kind: 'literal', needle, strong: !!(isObj(raw) && raw.strong),
        specificity: needle.replace(/ /g, '').length,
        find: (spaced) => spaced.indexOf(needle) };
    }
    if (isObj(raw) && typeof raw.re === 'string') {
      const src = raw.re;
      if (!src || src.length > CPACK_LIMITS.triggerChars) return null;
      if (/\\[1-9]|\(\?<?[=!]/.test(src)) return null; // backrefs / lookaround
      if (/\([^)]*[+*][^)]*\)\s*[+*]/.test(src)) return null; // nested quantifiers
      if (/(\.\*){2,}|(\.\+){2,}/.test(src)) return null; // repeated wildcards
      let re;
      try { re = new RegExp(src, 'i'); } catch (e) { return null; }
      return { kind: 'regex', needle: src, strong: !!raw.strong,
        specificity: Math.max(2, src.replace(/\\[bwdsWDS]|\[\^?[^\]]*\]|[()?:.*+|]/g, '').length),
        find: (spaced) => { const m = re.exec(spaced); return m ? m.index : -1; } };
    }
    return null;
  }
  function compileTriggers(raw, lexiconTriggers) {
    const out = [];
    const seen = new Set();
    const pushAll = (list) => {
      for (const t of Array.isArray(list) ? list : []) {
        if (out.length >= CPACK_LIMITS.triggersPerItem) return;
        const key = typeof t === 'string' ? 's:' + t
          : 'o:' + (t && (t.re || t.t)) + ':' + !!(t && t.strong);
        if (seen.has(key)) continue;
        seen.add(key);
        const compiled = compileTrigger(t);
        if (compiled) out.push(compiled);
      }
    };
    // triggers: { ja: [...], en: [...] } or a flat array. Both languages are
    // matched regardless of reply language, so mixed requests still work.
    if (Array.isArray(raw)) pushAll(raw);
    else if (isObj(raw)) { pushAll(raw.ja); pushAll(raw.en); }
    if (lexiconTriggers) { pushAll(lexiconTriggers.ja); pushAll(lexiconTriggers.en); }
    return out;
  }
  const firstTriggerIndex = (triggers, spaced) => {
    let best = -1;
    for (const t of triggers) {
      const i = t.find(spaced);
      if (i >= 0 && (best < 0 || i < best)) best = i;
    }
    return best;
  };
  // Earliest match, plus whether any matched trigger was marked strong
  // (direction-specific wording like 降順 / descending beats a generic
  // 並べる / sort when both sort directions seem to be mentioned).
  const bestTriggerMatch = (triggers, spaced) => {
    let best = -1, strong = false;
    for (const t of triggers) {
      const i = t.find(spaced);
      if (i >= 0) {
        if (best < 0 || i < best) best = i;
        if (t.strong) strong = true;
      }
    }
    return best < 0 ? null : { index: best, strong };
  };

  // Verify spec: { call, expect }. call must be exactly one plain function
  // call whose arguments are literals only (numbers, strings, booleans,
  // null, arrays/objects of literals). Anything else is rejected and the
  // pattern simply ships without verification.
  const VERIFY_FORBIDDEN = /\b(fetch|eval|Function|constructor|prototype|__proto__|document|window|globalThis|import|require|process|localStorage|sessionStorage|setTimeout|setInterval|XMLHttpRequest|WebSocket|alert|new|function|class|this|await|async|yield|delete|typeof|instanceof|void)\b|=>|;|`|\$\{/;
  function isLiteralArgs(src) {
    let i = 0;
    const skip = () => { while (i < src.length && /\s/.test(src[i])) i++; };
    function literal() {
      skip();
      const rest = src.slice(i);
      let m;
      if ((m = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(rest))) { i += m[0].length; return true; }
      if ((m = /^"([^"\\\n]|\\.)*"/.exec(rest)) || (m = /^'([^'\\\n]|\\.)*'/.exec(rest))) {
        i += m[0].length; return true;
      }
      if ((m = /^(true|false|null)\b/.exec(rest))) { i += m[0].length; return true; }
      if (src[i] === '[') {
        i++; skip();
        if (src[i] === ']') { i++; return true; }
        for (;;) {
          if (!literal()) return false;
          skip();
          if (src[i] === ',') { i++; continue; }
          if (src[i] === ']') { i++; return true; }
          return false;
        }
      }
      if (src[i] === '{') {
        i++; skip();
        if (src[i] === '}') { i++; return true; }
        for (;;) {
          skip();
          const km = /^([A-Za-z_$][\w$]*|"([^"\\\n]|\\.)*"|'([^'\\\n]|\\.)*')\s*:/.exec(src.slice(i));
          if (!km) return false;
          i += km[0].length;
          if (!literal()) return false;
          skip();
          if (src[i] === ',') { i++; continue; }
          if (src[i] === '}') { i++; return true; }
          return false;
        }
      }
      return false;
    }
    skip();
    if (i >= src.length) return true; // zero arguments
    for (;;) {
      if (!literal()) return false;
      skip();
      if (i >= src.length) return true;
      if (src[i] === ',') { i++; continue; }
      return false;
    }
  }
  function sanitizeVerify(raw) {
    if (!isObj(raw) || typeof raw.call !== 'string') return null;
    const call = raw.call.trim();
    if (!call || call.length > CPACK_LIMITS.verifyCallChars) return null;
    if (VERIFY_FORBIDDEN.test(call)) return null;
    // {{name}} is allowed as the callee at import time; the filled call is
    // re-checked after slot substitution before it can reach a Worker.
    const m = /^(\{\{\s*name\s*\}\}|[A-Za-z_$][\w$]*)\s*\(([\s\S]*)\)$/.exec(call);
    if (!m || !isLiteralArgs(m[2])) return null;
    let expect;
    try { expect = JSON.parse(JSON.stringify(raw.expect === undefined ? null : raw.expect)); }
    catch (e) { return null; }
    return { call, expect };
  }

  // Restricted pipeline expressions (filter predicates / map transforms).
  // Only the variable n, numeric literals, and arithmetic/comparison
  // operators may appear, so a pack cannot smuggle arbitrary code into the
  // generated snippet (which the UI may run in a Worker for verification).
  function sanitizeExpr(raw, lang) {
    if (typeof raw !== 'string') return null;
    const expr = raw.trim();
    if (!expr || expr.length > CPACK_LIMITS.exprChars) return null;
    // {{k}} is the numeric parameter slot (filled by Core from the request,
    // always a plain number). Validate with a dummy value in its place.
    let stripped = expr.replace(/\{\{\s*k\s*\}\}/g, '1');
    if (lang === 'python') {
      stripped = stripped
        .replace(/\b(and|or|not|True|False)\b/g, ' ')
        .replace(/\bmath\.(sqrt|floor|ceil|trunc)\b/g, ' ')
        .replace(/\b(abs|round|len|str)\b/g, ' ')
        .replace(/\bn\.(strip|upper|lower|title)\b/g, ' n ');
    } else {
      stripped = stripped
        .replace(/\bMath\.(sqrt|abs|floor|ceil|round|trunc|sign|pow)\b/g, ' ')
        .replace(/\bn\.(trim|toUpperCase|toLowerCase|length)\b/g, ' n ')
        .replace(/\bString\b/g, ' ');
    }
    stripped = stripped.replace(/''|""/g, '0'); // empty-string literal only
    if (!/^[n0-9\s.+\-*/%<>=!&|(),]+$/.test(stripped)) return null;
    if (/\bn\s*\(/.test(expr)) return null; // n is a value, never a call
    const opsOnly = stripped.replace(/\*\*|===|!==|==|!=|>=|<=|&&|\|\|/g, ' ');
    if (/[+\-*/%<>=!&|]{2,}/.test(opsOnly)) return null;
    return expr;
  }

  const CPACK_LANGS = ['javascript', 'typescript', 'tsx', 'python', 'html',
    'css', 'sql', 'bash', 'yaml', 'json', 'rust', 'go', 'vue', 'svelte',
    'dockerfile', 'markdown'];
  function sanitizePattern(raw, lexicon) {
    if (!isObj(raw)) return null;
    const id = cleanStr(raw.id, 80);
    const lang = CPACK_LANGS.includes(raw.lang) ? raw.lang : null;
    const template = cleanStr(raw.template, CPACK_LIMITS.templateChars);
    // Multi-file app scaffolds: files: [{path, lang, template}] (max 8).
    const files = (Array.isArray(raw.files) ? raw.files : []).slice(0, 8)
      .map(f => {
        if (!isObj(f)) return null;
        const path = cleanStr(f.path, 90);
        const flang = CPACK_LANGS.includes(f.lang) ? f.lang : null;
        const ftpl = cleanStr(f.template, CPACK_LIMITS.templateChars);
        if (!path || !flang || !ftpl) return null;
        if (!/^[\w][\w./-]*$/.test(path) || path.includes('..')) return null;
        return { path, lang: flang, template: ftpl };
      }).filter(Boolean);
    if (!id || !lang || (!template && !files.length)) return null;
    const concept = cleanStr(raw.concept, 80);
    const triggers = compileTriggers(raw.triggers,
      concept && lexicon ? lexicon[concept] : null);
    if (!triggers.length) return null;
    const verifyCases = (Array.isArray(raw.verifyCases) ? raw.verifyCases : [])
      .slice(0, 8).map(sanitizeVerify).filter(Boolean);
    return {
      id, lang, template, files, triggers,
      exclude: compileTriggers(raw.exclude, null),
      priority: Number.isFinite(raw.priority)
        ? Math.max(-20, Math.min(30, Math.trunc(raw.priority))) : 0,
      tags: cleanStrList(raw.tags, 12, 40),
      features: cleanStrList(raw.features, 20, 40),
      defaultName: /^[A-Za-z_$][\w$]*$/.test(raw.defaultName || '')
        ? raw.defaultName : null,
      defaultN: Number.isFinite(raw.defaultN) ? raw.defaultN : null,
      defaultM: Number.isFinite(raw.defaultM) ? raw.defaultM : null,
      defaultText: cleanStr(raw.defaultText, 120),
      explain: {
        ja: cleanStr(isObj(raw.explain) && raw.explain.ja, CPACK_LIMITS.explainChars) || '',
        en: cleanStr(isObj(raw.explain) && raw.explain.en, CPACK_LIMITS.explainChars) || '',
      },
      verify: sanitizeVerify(raw.verify),
      verifyCases,
      // raw declarative form, kept for IndexedDB / backup round-trips
      raw: { id, lang, template, files: files.length ? files : undefined,
        triggers: isObj(raw.triggers) || Array.isArray(raw.triggers) ? raw.triggers : [],
        exclude: raw.exclude, priority: raw.priority, tags: raw.tags,
        features: raw.features,
        concept: concept || undefined,
        defaultName: raw.defaultName, defaultN: raw.defaultN,
        defaultM: raw.defaultM, defaultText: raw.defaultText,
        explain: isObj(raw.explain) ? raw.explain : undefined,
        verify: raw.verify, verifyCases: raw.verifyCases },
    };
  }
  const PIPELINE_KINDS = ['filter', 'map', 'sort', 'unique', 'terminal',
    'take', 'drop', 'reverse', 'chunk', 'flatten'];
  const TERMINALS = ['sum', 'average', 'max', 'min', 'count', 'product',
    'median', 'range', 'first', 'last', 'join'];
  function sanitizePipelineOp(raw, lexicon) {
    if (!isObj(raw)) return null;
    const id = cleanStr(raw.id, 80);
    const kind = PIPELINE_KINDS.includes(raw.kind) ? raw.kind : null;
    if (!id || !kind) return null;
    const concept = cleanStr(raw.concept, 80);
    const triggers = compileTriggers(raw.triggers,
      concept && lexicon ? lexicon[concept] : null);
    if (!triggers.length) return null;
    const op = { id, kind, triggers,
      semantics: cleanStr(raw.semantics, 40) || null,
      param: raw.param === 'k' ? 'k' : null,
      defaultK: Number.isFinite(raw.defaultK) ? raw.defaultK : null,
      label: {
        ja: cleanStr(isObj(raw.label) && raw.label.ja, 120) || id,
        en: cleanStr(isObj(raw.label) && raw.label.en, 120) || id,
      },
      raw: { id, kind, triggers: raw.triggers, concept: concept || undefined,
        semantics: raw.semantics, label: raw.label, param: raw.param,
        defaultK: raw.defaultK,
        direction: raw.direction, terminal: raw.terminal, by: raw.by,
        expr: raw.expr } };
    if (kind === 'filter' || kind === 'map') {
      const js = sanitizeExpr(isObj(raw.expr) && raw.expr.js, 'javascript');
      const py = sanitizeExpr(isObj(raw.expr) && raw.expr.py, 'python');
      if (!js || !py) return null;
      op.expr = { js, py };
    }
    if (kind === 'sort') {
      op.direction = raw.direction === 'desc' ? 'desc' : 'asc';
      op.by = raw.by === 'length' ? 'length' : null;
    }
    if (kind === 'terminal') {
      if (!TERMINALS.includes(raw.terminal)) return null;
      op.terminal = raw.terminal;
    }
    return op;
  }
  // Diagnostic rule: declarative pattern matched against pasted code or an
  // error message. Core never runs the pasted code; it only reports the
  // rule's explanation and fix.
  function sanitizeDiagnostic(raw, lexicon) {
    if (!isObj(raw)) return null;
    const id = cleanStr(raw.id, 80);
    if (!id) return null;
    const concept = cleanStr(raw.concept, 80);
    const triggers = compileTriggers(raw.detect,
      concept && lexicon ? lexicon[concept] : null);
    if (!triggers.length) return null;
    const title = { ja: cleanStr(isObj(raw.title) && raw.title.ja, 160) || id,
      en: cleanStr(isObj(raw.title) && raw.title.en, 160) || id };
    const advice = { ja: cleanStr(isObj(raw.advice) && raw.advice.ja, 900) || '',
      en: cleanStr(isObj(raw.advice) && raw.advice.en, 900) || '' };
    if (!advice.ja && !advice.en) return null;
    return { id, triggers, title, advice,
      severity: ['error', 'warn', 'info'].includes(raw.severity)
        ? raw.severity : 'warn',
      langs: cleanStrList(raw.langs, 6, 30),
      bad: cleanStr(raw.bad, 2000),
      good: cleanStr(raw.good, 2000),
      fix: cleanStr(raw.fix, 2000),
      raw: { id, detect: raw.detect, concept: concept || undefined,
        severity: raw.severity, title: raw.title, advice: raw.advice,
        langs: raw.langs, bad: raw.bad, good: raw.good, fix: raw.fix } };
  }
  // App-builder declaration: the pack declares parts (fields, features,
  // app types, ja/en vocabulary); Core owns the assembly into one HTML
  // file. Feature ids are a closed set the assembler knows how to emit;
  // unknown ids are dropped, never interpreted as code.
  const APP_FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'select',
    'checkbox', 'rating', 'url', 'email', 'tel', 'image'];
  const APP_FEATURE_IDS = ['list', 'form', 'edit', 'delete', 'storage',
    'emptyState', 'responsive', 'countDisplay', 'confirmDelete', 'keyboard',
    'search', 'searchHighlight', 'categoryFilter', 'sort', 'stats',
    'chartMonthly', 'chartCategory', 'timer', 'darkMode', 'csvExport',
    'csvImport', 'jsonBackup', 'calendar', 'reminder', 'print', 'share',
    'undo', 'pagination', 'progressBar', 'streak'];
  const cleanLabel = (raw, fallback) => ({
    ja: cleanStr(isObj(raw) && raw.ja, 80) || fallback || '',
    en: cleanStr(isObj(raw) && raw.en, 80) || fallback || '',
  });
  function sanitizeAppBuilder(raw, lexicon) {
    const empty = { fields: [], features: [], appTypes: [], hints: [] };
    if (!isObj(raw)) return empty;
    const fields = (Array.isArray(raw.fields) ? raw.fields : []).slice(0, 80)
      .map(f => {
        if (!isObj(f)) return null;
        const id = cleanStr(f.id, 40);
        if (!id || !/^[A-Za-z][\w-]*$/.test(id)) return null;
        if (!APP_FIELD_TYPES.includes(f.type)) return null;
        return { id, type: f.type, required: !!f.required,
          label: cleanLabel(f.label, id),
          unit: cleanStr(f.unit, 12) || '',
          options: cleanStrList(f.options, 12, 40),
          triggers: compileTriggers(f.triggers, null),
          raw: { id, type: f.type, required: !!f.required,
            label: f.label, unit: f.unit, options: f.options,
            triggers: f.triggers } };
      }).filter(Boolean);
    const fieldIds = new Set(fields.map(f => f.id));
    const features = (Array.isArray(raw.features) ? raw.features : [])
      .slice(0, 80).map(f => {
        if (!isObj(f) || !APP_FEATURE_IDS.includes(f.id)) return null;
        return { id: f.id, base: !!f.base,
          label: cleanLabel(f.label, f.id),
          triggers: compileTriggers(f.triggers, null),
          raw: { id: f.id, base: !!f.base, label: f.label,
            triggers: f.triggers } };
      }).filter(Boolean);
    const featureIds = new Set(features.map(f => f.id));
    const cleanFieldRefs = (list) => (Array.isArray(list) ? list : [])
      .slice(0, 16).map(ref => {
        if (typeof ref === 'string')
          return fieldIds.has(ref) ? { id: ref } : null;
        if (isObj(ref) && fieldIds.has(ref.id))
          return { id: ref.id, label: cleanLabel(ref.label, '') };
        return null;
      }).filter(Boolean);
    const cleanFeatureRefs = (list) => cleanStrList(list, 32, 40)
      .filter(id => featureIds.has(id));
    const appTypes = (Array.isArray(raw.appTypes) ? raw.appTypes : [])
      .slice(0, 80).map(t => {
        if (!isObj(t)) return null;
        const id = cleanStr(t.id, 40);
        if (!id || !/^[A-Za-z][\w-]*$/.test(id)) return null;
        const triggers = compileTriggers(t.triggers, null);
        if (!triggers.length) return null;
        const tFields = cleanFieldRefs(t.fields);
        if (!tFields.length) return null;
        return { id, title: cleanLabel(t.title, id),
          storageKey: /^[A-Za-z][\w-]{0,60}$/.test(t.storageKey || '')
            ? t.storageKey : 'assembled-' + id,
          triggers, fields: tFields,
          features: cleanFeatureRefs(t.features),
          raw: { id, title: t.title, storageKey: t.storageKey,
            triggers: t.triggers, fields: t.fields,
            features: t.features } };
      }).filter(Boolean);
    const hints = (Array.isArray(raw.hints) ? raw.hints : []).slice(0, 60)
      .map(h => {
        if (!isObj(h)) return null;
        const match = cleanStrList(h.match, 12, 40);
        if (!match.length) return null;
        return { match, fields: cleanFieldRefs(h.fields),
          features: cleanFeatureRefs(h.features),
          raw: { match: h.match, fields: h.fields,
            features: h.features } };
      }).filter(Boolean);
    return { fields, features, appTypes, hints };
  }
  const appBuilderRaw = (ab) => ({
    fields: ab.fields.map(f => f.raw),
    features: ab.features.map(f => f.raw),
    appTypes: ab.appTypes.map(t => t.raw),
    hints: ab.hints.map(h => h.raw),
  });
  function sanitizeLexicon(raw) {
    const out = {};
    if (!isObj(raw)) return out;
    for (const [concept, entry] of Object.entries(raw).slice(0, CPACK_LIMITS.lexicon)) {
      if (!isObj(entry)) continue;
      const ja = (Array.isArray(entry.ja) ? entry.ja : []).slice(0, CPACK_LIMITS.triggersPerItem);
      const en = (Array.isArray(entry.en) ? entry.en : []).slice(0, CPACK_LIMITS.triggersPerItem);
      out[String(concept).slice(0, 80)] = { ja, en };
    }
    return out;
  }
  // Normalize any pack shape the app may hold: a raw .cpack object, a stored
  // pack ({entries, manifest, lexicon, engine}), or a legacy JSONL pack
  // ({entries}). Returns { entries, manifest, lexicon, patterns, ops } with
  // compiled triggers; invalid declarative items are dropped, never run.
  function normalizePackEngine(pack) {
    const empty = { patterns: [], ops: [], diagnostics: [], lexicon: {},
      appBuilder: { fields: [], features: [], appTypes: [], hints: [] },
      manifest: null };
    if (!isObj(pack)) return empty;
    const lexicon = sanitizeLexicon(pack.lexicon);
    const eng = isObj(pack.engine) ? pack.engine : {};
    const patterns = (Array.isArray(eng.patterns) ? eng.patterns : [])
      .slice(0, CPACK_LIMITS.patterns)
      .map(p => sanitizePattern(p, lexicon)).filter(Boolean);
    const ops = [];
    for (const pipe of (Array.isArray(eng.pipelines) ? eng.pipelines : []).slice(0, 20))
      for (const op of (isObj(pipe) && Array.isArray(pipe.ops) ? pipe.ops : []))
        if (ops.length < CPACK_LIMITS.ops) {
          const clean = sanitizePipelineOp(op, lexicon);
          if (clean) ops.push(clean);
        }
    const diagnostics = (Array.isArray(eng.diagnostics) ? eng.diagnostics : [])
      .slice(0, CPACK_LIMITS.diagnostics)
      .map(d => sanitizeDiagnostic(d, lexicon)).filter(Boolean);
    const appBuilder = sanitizeAppBuilder(eng.appBuilder, lexicon);
    return { patterns, ops, diagnostics, lexicon, appBuilder,
      manifest: isObj(pack.manifest) ? pack.manifest : null };
  }
  // Parse and validate a .cpack file (text or already-parsed object).
  // Returns { ok:true, pack } where pack is the stored-pack shape
  // ({ name, fileName?, manifest, lexicon, entries, engine, cpack }), or
  // { ok:false, error }. Never throws on bad input.
  function parseCpack(input) {
    let obj = input;
    if (typeof input === 'string') {
      try { obj = JSON.parse(input); }
      catch (e) { return { ok: false, error: 'The file is not valid JSON, so it cannot be a .cpack pack.' }; }
    }
    if (!isObj(obj) || obj.format !== CPACK_FORMAT)
      return { ok: false, error: 'This is not a ComfyPrism .cpack pack (format marker missing).' };
    if (typeof obj.version !== 'number')
      return { ok: false, error: 'The pack has no format version, so it cannot be trusted.' };
    if (obj.version > CPACK_VERSION)
      return { ok: false, error: `This pack uses .cpack format ${obj.version}, which is newer than this app understands (${CPACK_VERSION}). Open it with a newer ComfyPrism.` };
    const m = isObj(obj.manifest) ? obj.manifest : {};
    const manifest = {
      id: cleanStr(m.id, 80) || 'unnamed-pack',
      name: { ja: cleanStr(isObj(m.name) && m.name.ja, 120) || '',
              en: cleanStr(isObj(m.name) && m.name.en, 120) || '' },
      version: cleanStr(m.version, 40) || '0.0.0',
      kind: cleanStr(m.kind, 40) || 'knowledge',
      languages: cleanStrList(m.languages, 10, 10),
      core: cleanStr(m.core, 40) || '',
      description: { ja: cleanStr(isObj(m.description) && m.description.ja, 400) || '',
                     en: cleanStr(isObj(m.description) && m.description.en, 400) || '' },
      updated: cleanStr(m.updated, 40) || '',
      knowledgeDate: cleanStr(m.knowledgeDate, 40) || '',
      // v1.1: starter questions shown on the empty state, and topic words
      // used to suggest this pack when another cartridge cannot answer.
      examples: {
        ja: cleanStrList(isObj(m.examples) && m.examples.ja, 6, 120),
        en: cleanStrList(isObj(m.examples) && m.examples.en, 6, 120),
      },
      topics: cleanStrList(m.topics, 40, 40),
    };
    const knowledge = (Array.isArray(obj.knowledge) ? obj.knowledge : [])
      .slice(0, CPACK_LIMITS.knowledge)
      .filter(e => e && e.title && e.body)
      .map((e, i) => sanitizePackEntry(e, null, manifest.id + '-' + i));
    const lexicon = sanitizeLexicon(obj.lexicon);
    const eng = isObj(obj.engine) ? obj.engine : {};
    const patterns = (Array.isArray(eng.patterns) ? eng.patterns : [])
      .slice(0, CPACK_LIMITS.patterns)
      .map(p => sanitizePattern(p, lexicon)).filter(Boolean);
    const pipelines = [];
    for (const pipe of (Array.isArray(eng.pipelines) ? eng.pipelines : []).slice(0, 20)) {
      if (!isObj(pipe)) continue;
      const ops = (Array.isArray(pipe.ops) ? pipe.ops : [])
        .map(op => sanitizePipelineOp(op, lexicon)).filter(Boolean);
      if (ops.length) pipelines.push({ id: cleanStr(pipe.id, 80) || 'pipeline',
        ops: ops.map(op => op.raw) });
    }
    const diagnostics = (Array.isArray(eng.diagnostics) ? eng.diagnostics : [])
      .slice(0, CPACK_LIMITS.diagnostics)
      .map(d => sanitizeDiagnostic(d, lexicon)).filter(Boolean);
    const appBuilder = sanitizeAppBuilder(eng.appBuilder, lexicon);
    if (!knowledge.length && !patterns.length && !pipelines.length &&
        !diagnostics.length && !appBuilder.appTypes.length)
      return { ok: false, error: 'The pack contains no usable knowledge or generation rules.' };
    const pack = {
      name: manifest.name.en || manifest.name.ja || manifest.id,
      manifest, lexicon,
      entries: knowledge,
      engine: { patterns: patterns.map(p => p.raw), pipelines,
        diagnostics: diagnostics.map(d => d.raw),
        appBuilder: appBuilderRaw(appBuilder) },
      cpack: { format: CPACK_FORMAT, version: obj.version },
    };
    // v1.2: manifest validation warnings, shown at import time. The
    // pack still loads; warnings name what is missing or unusable so a
    // broken or thin pack is never silently accepted as-is.
    const warnings = [];
    if (!cleanStr(m.id, 80)) warnings.push('manifest.id is missing');
    if (!manifest.name.ja && !manifest.name.en)
      warnings.push('manifest.name is missing');
    if (!cleanStr(m.version, 40)) warnings.push('manifest.version is missing');
    if (!manifest.description.ja && !manifest.description.en)
      warnings.push('manifest.description is missing');
    if (!manifest.examples.ja.length && !manifest.examples.en.length)
      warnings.push('manifest.examples is empty (no starter questions)');
    if (!manifest.topics.length)
      warnings.push('manifest.topics is empty (pack suggestions will be weaker)');
    const rawKnowledge = Array.isArray(obj.knowledge) ? obj.knowledge.length : 0;
    if (rawKnowledge > knowledge.length)
      warnings.push((rawKnowledge - knowledge.length) +
        ' knowledge entries were dropped (missing title/body or over the limit)');
    if (!knowledge.length) warnings.push('the pack has no knowledge entries');
    if (!patterns.length && !diagnostics.length)
      warnings.push('the pack has no generation patterns or diagnostics');
    return { ok: true, pack, warnings,
      summary: { entries: knowledge.length, patterns: patterns.length,
        ops: pipelines.reduce((n, p) => n + p.ops.length, 0),
        diagnostics: diagnostics.length,
        appFields: appBuilder.fields.length,
        appFeatures: appBuilder.features.length,
        appTypes: appBuilder.appTypes.length,
        id: manifest.id,
        name: manifest.name.en || manifest.name.ja || manifest.id,
        version: manifest.version,
        warnings } };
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
    if (/とは|って何|ってなに|の意味|について|教えて|説明して|解説して|違い|どう違う|ですか|ますか|ください|作って|書いて|直して|ほしい|欲しい|ちょうだい|なぜ|どうして|どうやって|なんで|リファクタ/.test(String(text))) return 'ja';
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
    // Declarative generation rules from inserted .cpack packs. Empty in
    // Core-only mode, which disables pack generation (incl. composition).
    let packPatterns = [];
    let packOps = [];
    let activePackNames = [];
    let packDiagnostics = [];
    let packAppBuilders = [];
    const loadPackEngines = (list) => {
      packPatterns = []; packOps = []; packDiagnostics = [];
      packAppBuilders = [];
      activePackNames = (Array.isArray(list) ? list : [])
        .map(pack => packSourceOf(pack).pack);
      for (const pack of Array.isArray(list) ? list : []) {
        // accept a raw .cpack object as well as the stored-pack shape
        const normalized = (pack && pack.format === CPACK_FORMAT)
          ? (parseCpack(pack).pack || pack) : pack;
        const eng = normalizePackEngine(normalized);
        packPatterns.push(...eng.patterns);
        packOps.push(...eng.ops);
        packDiagnostics.push(...(eng.diagnostics || []));
        if (eng.appBuilder && (eng.appBuilder.fields.length ||
            eng.appBuilder.appTypes.length))
          packAppBuilders.push(eng.appBuilder);
      }
    };
    loadPackEngines(opts.packs);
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
    function* rebuildSteps() {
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
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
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
        if (i % 700 === 699) yield i + 1;
      }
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
    function rebuild() {
      for (const _ of rebuildSteps()) { /* drain synchronously */ }
    }
    // Chunked rebuild: yields to the browser between entry blocks so a
    // big cartridge (Atlas) never freezes the page while its index is
    // built. onProgress(done, total) drives the loading label.
    async function rebuildAsync(onProgress) {
      const total = entries.length;
      for (const done of rebuildSteps()) {
        if (onProgress) onProgress(done, total);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (onProgress) onProgress(total, total);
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


    // ---- v1.2: synonym expansion for first-look phrasings ----
    // A question worded with a synonym (真ん中, ダブり, ずらす, 被る...)
    // must reach entries/patterns written with the canonical word
    // (中央, 重複, 延期, ぶつかる...). Expansion appends the other members
    // of each group present in the query; original text is untouched, so
    // title boosts and coverage checks still see what the user typed.
    const SYNONYM_GROUPS = [
      ['重複', 'ユニーク', 'ダブり', 'ダブリ', '重なり', 'unique'],
      ['中央', '真ん中', '中心', 'センタリング', '中央寄せ'],
      ['延期', 'ずらす', '延ばす', '先送り', '日程変更', 'postpone', 'reschedule'],
      ['ぶつかる', '被る', '濁る', '干渉', 'マスキング'],
      ['つなぎ', 'ミックス', 'トランジション', '繋ぐ', 'つなぐ'],
      ['承知', '了解', '分かりました', 'かしこまりました'],
      ['削除', '消す', '除去', '取り除く', 'なくす'],
      ['並べ替え', 'ソート', '並び替え', '並べる', 'sort'],
      ['件数', 'カウント', '数える', 'count'],
      ['辞書', 'dict', 'dictionary'],
      ['配列', 'リスト', 'array', 'list'],
      ['中央揃え', '中央寄せ', 'センタリング'],
      ['割り勘', '割る', '分ける'],
      ['割引', 'オフ', '値引き'],
      ['税込', '消費税込み', '税込み'],
      ['税抜', '税抜き', '本体価格'],
      ['真ん中', '中央'],
      ['コツ', 'ポイント', 'やり方'],
      ['逆順', '反転', 'リバース', 'reverse'],
      ['並列', '同時実行', 'parallel'],
      ['型ガード', '絞り込む', 'type guard'],
      ['電話番号', '電話', 'phone number'],
      ['お先に失礼', '先に帰る', '退勤'],
      ['ご確認', '確認ください', 'チェック'],
      ['埋もれる', '聞こえない', '前に出ない'],
      ['機械的', 'ロボット', 'クオンタイズ'],
      ['ごちゃごちゃ', '散らかる', 'うるさい'],
      ['ばらつく', '不均一', '音量差'],
      ['単調', 'つまらない', '変化がない'],
      ['ぼやける', 'ぼける', '輪郭がない'],
      ['暗記', '覚える', '記憶'],
      ['一番高い', '最高峰', '最も高い'],
      ['一番大きい', '最大', '最も大きい'],
      ['一番長い', '最長', '最も長い'],
      ['一番深い', '最深', '最も深い'],
    ];
    function expandSynonyms(text) {
      const t = String(text || '');
      const low = t.toLowerCase();
      const add = [];
      for (const group of SYNONYM_GROUPS) {
        if (group.some(w => low.includes(w.toLowerCase())))
          for (const w of group) if (!low.includes(w.toLowerCase())) add.push(w);
      }
      return add.length ? t + ' ' + add.join(' ') : t;
    }
    // ---- v1.2: slot-mismatch guard ----
    // A generated pattern must honor explicit slots in the request: HTTP
    // method, data structure, and named topic nouns. POST answered with
    // GET code, or a 納期延期 request answered with a generic request
    // template, is a confident wrong answer; rejecting the pattern lets
    // a matching pattern win, or falls through to honest unknown.
    const SLOT_TOPICS = ['納期', '会議', '見積書', '見積もり', '返信', '辞退',
      '日程調整', '退職', '議事録', '志望動機', '自己紹介', '謝罪', 'お礼',
      '催促', '問い合わせ', '企画書', 'キャッチコピー', '承知', '延期',
      '現在完了', '仮定法', '関係代名詞', '冠詞', 'サイドチェイン',
      'キック', 'ベースライン', 'ハイハット', 'マスタリング', 'Camelot',
      '電話番号', '型ガード', '正規表現', '重複', '中央寄せ', '件数',
      '欠席', '飲み会', '年末', '体調不良', '請求書'];
    function slotMismatch(text, pat) {
      const body = ((pat && pat.template) || '') + '\n' +
        ((pat && pat.files) || []).map(f => f.template).join('\n') + '\n' +
        ((pat && pat.explain && (pat.explain.ja + ' ' + pat.explain.en)) || '') +
        '\n' + ((pat && pat.id) || '');
      const method = String(text).match(/\b(GET|POST|PUT|PATCH|DELETE)\b/);
      if (method && !new RegExp('\\b' + method[1] + '\\b').test(body))
        return 'http-method:' + method[1];
      if (/辞書|\bdict\b/.test(text) && !/辞書|\bdict\b|\.items\(\)|\.keys\(\)/.test(body))
        return 'data-structure:dict';
      if (/電話番号/.test(text) && !/電話|phone|\\d\{2/.test(body))
        return 'topic:電話番号';
      if (/(テキスト|文字).{0,8}中央/.test(text) && !/text-align/.test(body))
        return 'topic:text-align';
      for (const topic of SLOT_TOPICS) {
        if (String(text).includes(topic) && !body.includes(topic)) {
          // Synonym in the template counts as honoring the slot.
          const group = SYNONYM_GROUPS.find(g => g.includes(topic));
          if (group && group.some(w => body.includes(w))) continue;
          return 'topic:' + topic;
        }
      }
      // Season slot: a year-end request must not be answered with a
      // midsummer greeting template (and vice versa). The template has
      // to name the requested season, not just offer a placeholder.
      const seasonPairs = [
        [/年末|師走|歳末|12月/, /盛夏|暑中|残暑|暑さ厳し|夏の候/, /年末|師走|歳末|寒さ|本年中|今年も|年の瀬/],
        [/暑中|盛夏|真夏/, /寒中|厳寒|年末の候|師走/, /暑中|盛夏|夏|暑さ/],
        [/年始|新年|年賀|正月/, /盛夏|暑中|残暑|暑さ厳し/, /新春|年始|新年|本年|旧年/],
        [/寒中|厳冬|真冬/, /盛夏|暑中|残暑|暑さ厳し/, /寒中|寒さ|厳寒|冬/],
      ];
      for (const [ask, wrongSeason, rightSeason] of seasonPairs)
        if (ask.test(text) && wrongSeason.test(body) && !rightSeason.test(body))
          return 'season';
      // English topic slots: an unpaid-invoice request needs a template
      // that actually mentions the invoice.
      for (const topic of ['invoice', 'unpaid', 'refund', 'resignation'])
        if (new RegExp('\\b' + topic + '\\b', 'i').test(text) &&
            !new RegExp('\\b' + topic + '\\b', 'i').test(body) &&
            !(topic === 'unpaid' && /invoice|overdue|outstanding/i.test(body)))
          return 'topic:' + topic;
      // Language slot for document templates: "in English" / 英語で書いて
      // must produce an English body, not a Japanese template with an
      // English intro line.
      if (pat && pat.lang === 'markdown') {
        const tpl = String(pat.template || '');
        const jaChars = (tpl.match(/[\u3040-\u30ff\u4e00-\u9fff]/g) || []).length;
        const enWords = (tpl.match(/[A-Za-z]{2,}/g) || []).length;
        const wantsEn = /\bin english\b|\benglish (email|letter|message|version)\b/i.test(text) ||
          /英語で(書いて|メール|手紙|文面|お願い|ください|作って)/.test(text) ||
          /英文(メール|で書いて|の文面)/.test(text);
        const wantsJa = /\bin japanese\b|日本語で(書いて|メール|文面|お願い|ください|作って)/.test(text);
        if (wantsEn && jaChars > enWords * 2) return 'language:en';
        if (wantsJa && enWords > 20 && jaChars < 10) return 'language:ja';
      }
      return null;
    }


    // Scope guard for superlatives: 「日本で一番長い川」 must not be
    // answered with the world record, nor the reverse. Only the
    // Japan/world pair is guarded, where the two scopes genuinely
    // compete; other scopes (Asia etc.) can legitimately share a record.
    function scopeMismatch(text, entry) {
      const t = String(text);
      const low = t.toLowerCase();
      let qScope = null;
      if (/(日本|国内|全国)(で|の|一)/.test(t) || /\bin japan\b|japan'?s\b/.test(low))
        qScope = '日本';
      else if (/(世界|地球)(で|の|一)/.test(t) || /\bin the world\b|world'?s\b/.test(low))
        qScope = '世界';
      if (!qScope || !entry) return false;
      const body = [entry.title, ...(entry.keywords || []), entry.body,
        entry.en && entry.en.t, entry.en && entry.en.b].filter(Boolean).join(' ');
      const jaM = body.match(/(日本|国内|全国|世界|地球)で一番/);
      const enM = body.toLowerCase().match(/\bin (japan|the world)\b/);
      let eScope = null;
      if (jaM) eScope = /世界|地球/.test(jaM[1]) ? '世界' : '日本';
      else if (enM) eScope = enM[1] === 'japan' ? '日本' : '世界';
      if (!eScope || eScope === qScope) return false;
      // An entry that explicitly covers the asked scope is fine.
      if (body.includes(qScope + 'で一番')) return false;
      if (qScope === '日本' && /\bin japan\b/i.test(body) &&
          /(一番|longest|largest|highest|biggest)/i.test(body) &&
          !jaM) return false;
      return true;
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
      const q = tokenize(expandSynonyms(text));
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
      const keywordHit = new Map(); // entry index -> longest keyword hit
      for (const d of nameCandidates(t, tSpaced)) {
        const matched = d.ascii ? descRe(d).test(tSpaced)
          : d.needle.length >= 2 ? t.includes(d.needle)
          : singleTitleAt(t, d.needle) >= 0;
        if (!matched) continue;
        if (d.kind === 'keyword') {
          if (d.hitLen > (keywordHit.get(d.i) || 0)) keywordHit.set(d.i, d.hitLen);
          continue;
        }
        const prev = titleHit.get(d.i);
        if (!prev || d.order < prev.order) titleHit.set(d.i, { order: d.order, hit: d.hitLen });
      }
      const boosted = [...new Set([...titleHit.keys(), ...keywordHit.keys()])]
        .sort((a, b) => a - b);
      for (const i of boosted) {
        const th = titleHit.get(i);
        if (th) scores.set(i, (scores.get(i) || 0) + 12 + th.hit);
        else scores.set(i, (scores.get(i) || 0) + 6 + (keywordHit.get(i) || 0));
      }
      // Version-aware boost: "TypeScript 7" / "Python 3.14" must land on
      // the versioned entry, not the generic one or a same-major RC.
      const vm = tSpaced.match(/\b([a-z][a-z0-9.+#-]*)\s+(\d+(?:\.\d+)*)\b/);
      if (vm) {
        const vRe = new RegExp('^' + escapeRe(vm[1]) + '\\s+(\\d+(?:\\.\\d+)*)');
        const ver = vm[2];
        entries.forEach((e, i) => {
          let best = 0;
          const checkName = (raw, isTitle) => {
            if (!raw) return;
            const m = normSpaced(raw).match(vRe);
            if (!m) return;
            const ev = m[1];
            if (ev === ver || ev.startsWith(ver + '.')) {
              let b = isTitle ? 26 : 18;
              if (ev === ver) b += 4;
              else if (!ver.includes('.') && ev.split('.')[1] === '0') b += 6;
              if (b > best) best = b;
            } else if (ev.split('.')[0] !== ver.split('.')[0] && best === 0) {
              best = -6;
            }
          };
          checkName(e.title, true);
          if (e.en) checkName(e.en.t, true);
          for (const k of e.keywords || []) checkName(k, false);
          if (best) scores.set(i, (scores.get(i) || 0) + best);
        });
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
      lastAppSpec: null, recentTurns: [], lastAntonym: null, document: null,
      topicHistory: [],
      // Dialogue state (common ground): what we are talking about, what the
      // assistant just asked, and what is still unresolved. This is the
      // Core's job regardless of which knowledge pack is inserted.
      dialogue: { topics: [], openQuestion: null, pendingClarify: null,
        lastAct: null, lastEmotion: null, lastAnalysis: null },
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
    function syncEntries(prebuiltIndex) {
      entries = baseEntries.concat(learned, packEntries);
      // A fingerprint-checked cached index for exactly this selection
      // (Core + learned + inserted packs) skips the rebuild entirely.
      if (!(prebuiltIndex && restoreIndex(prebuiltIndex))) rebuild();
    }
    async function syncEntriesAsync(prebuiltIndex, onProgress) {
      entries = baseEntries.concat(learned, packEntries);
      if (!(prebuiltIndex && restoreIndex(prebuiltIndex)))
        await rebuildAsync(onProgress);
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
        // v1.2: the sentence that actually answers the question is often
        // past the first three (have been to / gone to is sentence five).
        // Append the later sentence with the strongest query overlap.
        if (len !== 'short' && body.length > 3) {
          const qGrams = new Set(ngrams(expandSynonyms(query))
            .filter(g => !STOP.has(g) && g.length >= 2));
          let bestS = null, bestScore = 0;
          for (let i = 3; i < body.length; i++) {
            let score = 0;
            for (const g of new Set(ngrams(body[i])))
              if (qGrams.has(g)) score++;
            if (score > bestScore) { bestScore = score; bestS = body[i]; }
          }
          if (bestS && bestScore >= 2) parts.push(bestS);
        }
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
      { id: 'max', lang: 'javascript', keys: [/最大値|最大の/, /\bmax(imum)?\b/i, /一番大きい|いちばん大きな|一番大きな/, /largest (number|value)/i],
        gen: (p) => ({ code: `function ${p.name || 'max'}(numbers) {\n  return Math.max(...numbers);\n}`,
          ja: 'スプレッド構文で配列を展開してMath.maxに渡す。', en: 'Spread the array into Math.max.',
          verify: { call: `${p.name || 'max'}([3, 9, 4])`, expect: 9 } }) },
      { id: 'min', lang: 'javascript', keys: [/最小値|最小の/, /\bmin(imum)?\b/i, /一番小さい|いちばん小さな|一番小さな/, /smallest (number|value)/i],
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
      { id: 'format-date', lang: 'javascript', keys: [/日付.*(フォーマット|整形|形式|文字列|変換|表示)/, /yyyy-mm-dd/i, /format (a )?date/i],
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

    const toPascal = (name) => String(name || 'main')
      .replace(/[_-]+([a-z0-9])/gi, (m, c) => c.toUpperCase())
      .replace(/^./, c => c.toUpperCase());
    const toSnake = (name) => String(name || 'main')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/-/g, '_').toLowerCase();
    const toKebab = (name) => toSnake(name).replace(/_/g, '-');
    function codeParams(text) {
      const nameM = text.match(/(?:関数名は|名前は|コンポーネント名は|named|called)\s*([A-Za-z_$][A-Za-z0-9_$]*)/) ||
        text.match(/\bfunction\s+(?!to\b|that\b|for\b|named\b|called\b)([A-Za-z_$][A-Za-z0-9_$]*)/);
      const nums = (text.match(/-?[0-9]+(?:\.[0-9]+)?/g) || []).map(Number);
      const quoted = text.match(/「([^」]{1,80})」|"([^"\n]{1,80})"|'([^'\n]{1,80})'|`([^`\n]{1,80})`/);
      const textSlot = quoted
        ? (quoted[1] || quoted[2] || quoted[3] || quoted[4] || '')
            .replace(/\\/g, '\\\\').replace(/['"`$]/g, '')
        : null;
      let lang = null;
      if (/\bvue\b|vue\.js/i.test(text)) lang = 'vue';
      else if (/\bsvelte\b/i.test(text)) lang = 'svelte';
      else if (/next\.js|nextjs|\breact\b|jsx|tsx/i.test(text)) lang = 'tsx';
      else if (/typescript|\bts\b/i.test(text)) lang = 'typescript';
      else if (/python|パイソン|fastapi|flask|django|pytest|pandas/i.test(text)) lang = 'python';
      else if (/\bsql\b|postgres|sqlite|mysql/i.test(text)) lang = 'sql';
      else if (/dockerfile/i.test(text)) lang = 'dockerfile';
      else if (/github actions|\byaml\b|\.ya?ml\b/i.test(text)) lang = 'yaml';
      else if (/\bbash\b|\bshell\b|シェルスクリプト/i.test(text)) lang = 'bash';
      else if (/\brust\b/i.test(text)) lang = 'rust';
      else if (/\bgolang\b|\bgo言語\b|\bgo\b.*(コード|関数|サーバ)/i.test(text)) lang = 'go';
      else if (/\bhtml\b/i.test(text)) lang = 'html';
      else if (/\bcss\b/i.test(text)) lang = 'css';
      else if (/javascript|\bjs\b|node\.js|\bnode\b/i.test(text)) lang = 'javascript';
      return { name: nameM ? nameM[1] : null,
        n: nums.length ? nums[nums.length - 1] : null,
        m: nums.length > 1 ? nums[nums.length - 2] : null,
        nums, text: textSlot, lang };
    }
    function isCodeRequest(text, lang) {
      if (lang === 'en') {
        if (/===|!==|==/.test(text) && /\bdifference\b/i.test(text)) return true;
        if (/^(what is|what'?s|who is)\b/i.test(text)) return false;
        return /\b(write|create|make|build|implement|show me|give me|generate)\b.*\b(code|function|program|script|component|app|api|query|regex|test|dockerfile|workflow)\b/i.test(text) ||
          /\bcode (to|for)\b/i.test(text) || /\bfunction (to|that)\b/i.test(text) ||
          /\bhow (do i|to)\b/i.test(text) ||
          /\b(javascript|typescript|python|html|css|sql|bash|react|vue|svelte|rust|go) (code|example|component)\b/i.test(text) ||
          /\b(write|create|make|build)\b.*\b(css|html|javascript|typescript|python|react|vue|svelte|sql|hello world|todo|calculator|timer)\b/i.test(text) ||
          /\b(example|snippet) (of|for)\b/i.test(text) ||
          /\b(peerjs|webrtc|p2p)\b/i.test(text) ||
          /\b(write|create|make|build|give me|show me)\b.*\b(counter|memo|notes? app|quiz|timer|calculator|manager|tracker|log|list|notebook)\b/i.test(text) ||
          /\b(read|load|write|export|save)\b.*\b(csv|file)\b/i.test(text) ||
          /\bshow me the code\b/i.test(text) ||
          // topic-in-language statements: "sum of an array in javascript"
          (/\b(array|string|object|list|dictionary|file|loop|function|regex)\b/i.test(text) &&
            /\bin (javascript|typescript|python|java|c\+\+|rust|go|php|ruby)\b/i.test(text));
      }
      if (/===|!==|==/.test(text) && /違い|どう違う|difference/.test(text)) return true;
      if (/とは[？?]?$|って何[？?]?$|ってなに|何ですか|違いは[？?]?$|どう違う/.test(text) &&
          !/何のため/.test(text)) return false;
      return /コードを?(書いて|作って|ください|見せて|生成)|プログラムを?(書いて|作って)|関数を?(書いて|作って)|コンポーネントを?(書いて|作って)|アプリを?(作って|書いて)|実装して|コードの例|例を見せて|書き方を?教えて|どう書く|するにはどう|の作り方/.test(text) ||
        // v1.2 first-look forms: 「〜するには？」「どうすればいい？」「書き方は？」
        // 「コツは？」「ちょうだい」 count as code requests when code
        // vocabulary is present (fetch, SQL, 配列, 辞書, 正規表現...).
        (/(fetch|sql|css|html|javascript|typescript|python|react|vue|svelte|git|api|json|配列|リスト|辞書|関数|正規表現|型ガード|型変換|クエリ|コンポーネント|非同期|debounce|promise|useState|div|要素|テキスト|文字列|オブジェクト|リンク|ブランチ|テーブル|イベント|条件分岐|横並び|縦並び|反転|合計|includes|async|await|flex|join|append|split)/i.test(text) &&
          /(には|どうすれば|どうする|どうやって|書き方は|やり方|コツは|ちょうだい|ください|くれ|ほしい|欲しい|例|教えて|したい|方法|の仕方|するには|何のため|基本は|コマンド|は[？?]$|コード[？?]?$|プログラム[？?]?$|関数[？?]?$)/.test(text)) ||
        /(の|する|ための)コード/.test(text) || /雛形を?(作って|書いて)|テンプレートを?(作って|書いて)/.test(text) ||
        /(css|html|javascript|typescript|python|react|vue|svelte|sql|bash|rust|go|next\.js)を?(書いて|作って|で書いて|で作って)/i.test(text) ||
        /(todo|計算機|タイマー|ストップウォッチ|クイズ|カウンター|モーダル|タブ|フォーム).*(作って|書いて)/i.test(text) ||
        /(クエリ|api|スクリプト|ワークフロー|dockerfile|正規表現|テスト|サーバ|サーバー)を?(書いて|作って|実装して)/i.test(text) ||
        /(fastapi|flask|django|next\.js|nuxt|svelte|vue|react|astro|vite|express|hono|prisma|tailwind|peerjs|webrtc|p2p).*(書いて|作って|実装して)/i.test(text) ||
        /(チャット|通話|ファイル転送|ゲーム|エディタ|ボード|タイマー|カレンダー|メモ|家計簿|クイズ|ダッシュボード).*(アプリ|作って|書いて)/.test(text) ||
        // casual request forms: 「〜するやつちょうだい」「画面がほしい」
        /(関数|コード|プログラム|スクリプト|アプリ|画面|ボタン|正規表現|クエリ|コンポーネント|タイマー|カウンタ|メモ帳|メモ|クイズ|家計簿|ファイル転送|チャット|ゲーム|フォーム|モーダル|計算機|ストップウォッチ|カレンダー|ダッシュボード|エディタ|配列|リスト).{0,24}(作って|書いて|ちょうだい|ください|くれ|ほしい|欲しい|出して|見せて|実装して)/.test(text) ||
        /(一番大きい|いちばん大きな|一番大きな|最大値|最小値|一番小さい|いちばん小さな).{0,20}(返す|取り出す|求める|関数|コード|やつ)/.test(text) ||
        /手順.{0,12}コード付き|コード付きで/.test(text) ||
        /(next\.?js|stripe).{0,24}(認証|課金|ログイン|追加|入れる)/i.test(text) ||
        // assembled-app requests: 「読書記録アプリに検索と星評価を付けて」
        (!/とは|って何|ってなに/.test(text) &&
          /(記録|管理|リスト|帳|ログ|ノート|トラッカー)アプリ/.test(text) &&
          /(作って|書いて|付けて|つけて|ほしい|欲しい|ちょうだい|ください)/.test(text)) ||
        /アプリ.{0,30}(付けて|つけて)作って/.test(text);
    }
    // ---- pipeline composition: the pack declares operations, Core reads
    // the request (ja/en), orders the operations by where they appear in
    // the sentence, and assembles a function. Semantics ids let Core
    // compute the expected verify result without executing pack code.
    const OP_SEMANTICS = {
      even: n => n % 2 === 0, odd: n => Math.abs(n % 2) === 1,
      positive: n => n > 0, negative: n => n < 0, nonzero: n => n !== 0,
      double: n => n * 2, triple: n => n * 3, square: n => n * n,
      cube: n => n * n * n, sqrt: n => Math.sqrt(n), abs: n => Math.abs(n),
      round: n => Math.round(n), floor: n => Math.floor(n),
      ceil: n => Math.ceil(n), reciprocal: n => 1 / n,
      increment: n => n + 1, decrement: n => n - 1,
      halve: n => n / 2, negate: n => -n,
      multiple3: n => n % 3 === 0, multiple5: n => n % 5 === 0,
      // parameterized semantics: (n, k) with k read from the request
      gt: (n, k) => n > k, lt: (n, k) => n < k,
      gte: (n, k) => n >= k, lte: (n, k) => n <= k,
      eqk: (n, k) => n === k, nek: (n, k) => n !== k,
      multiple: (n, k) => k !== 0 && n % k === 0,
      trim: n => String(n).trim(), upper: n => String(n).toUpperCase(),
      lower: n => String(n).toLowerCase(),
      nonempty: n => String(n).trim() !== '',
      strlen: n => String(n).length,
      roundk: (n, k) => Math.round(n * 10 ** k) / 10 ** k,
      tostring: n => String(n),
      lengt: (n, k) => String(n).length > k,
      addk: (n, k) => n + k, subk: (n, k) => n - k,
      mulk: (n, k) => n * k, divk: (n, k) => n / k,
      powk: (n, k) => Math.pow(n, k), modk: (n, k) => n % k,
    };
    function applyOpsForVerify(ops, input) {
      let arr = input.slice();
      for (const op of ops) {
        if (op.kind === 'filter') {
          const fn = OP_SEMANTICS[op.semantics];
          if (!fn) return undefined;
          arr = arr.filter(n => fn(n, op.k));
        } else if (op.kind === 'map') {
          const fn = OP_SEMANTICS[op.semantics];
          if (!fn) return undefined;
          arr = arr.map(n => fn(n, op.k));
        } else if (op.kind === 'unique') arr = [...new Set(arr)];
        else if (op.kind === 'chunk') {
          const size = Math.max(1, Math.trunc(op.k) || 1);
          const out = [];
          for (let i = 0; i < arr.length; i += size)
            out.push(arr.slice(i, i + size));
          arr = out;
        }
        else if (op.kind === 'flatten')
          arr = arr.flatMap(x => Array.isArray(x) ? x : [x]);
        else if (op.kind === 'reverse') arr = arr.slice().reverse();
        else if (op.kind === 'take') arr = arr.slice(0, op.k);
        else if (op.kind === 'drop') arr = arr.slice(op.k);
        else if (op.kind === 'sort')
          arr = arr.slice().sort(op.by === 'length'
            ? (a, b) => (String(a).length - String(b).length) *
                (op.direction === 'desc' ? -1 : 1)
            : (a, b) => op.direction === 'desc' ? b - a : a - b);
        else if (op.kind === 'terminal') {
          if (op.terminal === 'join') return arr.join(', ');
          if (op.terminal === 'sum') return arr.reduce((t, n) => t + n, 0);
          if (op.terminal === 'product') return arr.reduce((t, n) => t * n, 1);
          if (op.terminal === 'count') return arr.length;
          if (op.terminal === 'average')
            return arr.length ? arr.reduce((t, n) => t + n, 0) / arr.length : 0;
          if (op.terminal === 'max') return arr.length ? Math.max(...arr) : 0;
          if (op.terminal === 'min') return arr.length ? Math.min(...arr) : 0;
          if (op.terminal === 'range')
            return arr.length ? Math.max(...arr) - Math.min(...arr) : 0;
          if (op.terminal === 'first') return arr.length ? arr[0] : 0;
          if (op.terminal === 'last') return arr.length ? arr[arr.length - 1] : 0;
          if (op.terminal === 'median') {
            if (!arr.length) return 0;
            const sorted = arr.slice().sort((a, b) => a - b);
            const mid = Math.floor(sorted.length / 2);
            return sorted.length % 2 ? sorted[mid]
              : (sorted[mid - 1] + sorted[mid]) / 2;
          }
          return undefined;
        }
      }
      return arr;
    }
    // Numeric parameter for a parameterized op: the number nearest its
    // trigger phrase (「10より大きい」「5を足して」「最初の3個」「first 3」).
    function extractOpK(spaced, at, op, lang) {
      // Japanese puts the number before the verb (「5を足して」), English
      // after it ("adds 5"); prefer that side so a neighbouring op's
      // number ("over 10, adds 5") is not stolen.
      const before = spaced.slice(Math.max(0, at - 18), at);
      const beforeNums = [...before.matchAll(/-?[0-9]+(?:\.[0-9]+)?/g)];
      let beforeK = null;
      if (beforeNums.length) {
        const last = beforeNums[beforeNums.length - 1];
        if (before.length - (last.index + last[0].length) <= 4)
          beforeK = Number(last[0]);
      }
      const after = spaced.slice(at, at + 24);
      const afterM = after.match(/-?[0-9]+(?:\.[0-9]+)?/);
      const afterK = afterM && afterM.index <= 14 ? Number(afterM[0]) : null;
      if (lang === 'en') return afterK != null ? afterK : beforeK != null ? beforeK : op.defaultK;
      return beforeK != null ? beforeK : afterK != null ? afterK : op.defaultK;
    }
    function composePipeline(text, lang, params, trace) {
      if (!packOps.length) return null;
      // Pipeline ops work on number lists; a dictionary request must not
      // be answered with list code (slot mismatch).
      if (/辞書|\bdict\b|オブジェクトのキー/.test(text)) return null;
      if (params.lang && params.lang !== 'javascript' && params.lang !== 'python')
        return null;
      const spaced = normSpaced(text);
      const hits = [];
      for (const op of packOps) {
        const m = bestTriggerMatch(op.triggers, spaced);
        if (m) {
          const k = op.param === 'k' ? extractOpK(spaced, m.index, op, lang) : null;
          if (op.param === 'k' && (k == null || !Number.isFinite(k))) continue;
          hits.push({ op: Object.assign({}, op, { k }),
            at: m.index, strong: m.strong });
        }
      }
      // A specific op beats a generic parameterized one at the same spot
      // (「2倍」 is map-double, not mul-k with k=2; 「1を足す」 likewise).
      const specificIds = new Set(hits.map(h => h.op.id));
      const genericOf = { 'map-mul-k': ['map-double', 'map-triple'],
        'map-add-k': ['map-increment'], 'map-sub-k': ['map-decrement'],
        'map-div-k': ['map-halve'], 'map-pow-k': ['map-square', 'map-cube'] };
      for (let i = hits.length - 1; i >= 0; i--) {
        const rivals = genericOf[hits[i].op.id];
        if (rivals && rivals.some(id => specificIds.has(id) &&
            hits.some(h => h.op.id === id &&
              Math.abs(h.at - hits[i].at) <= 6)))
          hits.splice(i, 1);
      }
      hits.sort((a, b) => a.at - b.at);
      const seen = new Set();
      let hitList = [];
      for (const h of hits) {
        if (seen.has(h.op.id)) continue;
        seen.add(h.op.id);
        hitList.push(h);
      }
      // Sort-direction conflict: keep one sort. A strong (explicit
      // direction) mention beats a generic sort mention; among equals the
      // later mention wins.
      const sortHits = hitList.filter(h => h.op.kind === 'sort');
      if (sortHits.length > 1) {
        const strong = sortHits.filter(h => h.strong);
        const keep = (strong.length ? strong : sortHits).slice(-1)[0];
        hitList = hitList.filter(h => h.op.kind !== 'sort' || h === keep);
      }
      let ops = hitList.map(h => h.op);
      // A terminal (sum / average / ...) always closes the pipeline; if the
      // sentence mentions two, the later mention wins.
      const terminals = ops.filter(op => op.kind === 'terminal');
      if (terminals.length) {
        const last = terminals[terminals.length - 1];
        ops = ops.filter(op => op.kind !== 'terminal');
        ops.push(last);
      }
      // Composition needs at least two steps; a single step is served by
      // the pattern library below. Two terminals alone (「最大値と最小値」)
      // are not a pipeline either.
      if (ops.length < 2) return null;
      if (ops.every(op => op.kind === 'terminal')) return null;
      const target = params.lang === 'python' ? 'python' : 'javascript';
      const name = params.name ||
        (target === 'python' ? 'process_numbers' : 'processNumbers');
      let code;
      if (target === 'javascript') {
        let expr = 'numbers';
        const fillK = (e, op) => e.replace(/\{\{\s*k\s*\}\}/g, String(op.k));
        ops.forEach((op, i) => {
          if (op.kind === 'filter') expr += `.filter(n => ${fillK(op.expr.js, op)})`;
          else if (op.kind === 'map') expr += `.map(n => ${fillK(op.expr.js, op)})`;
          else if (op.kind === 'unique')
            expr = `[...new Set(${expr})]`;
          else if (op.kind === 'chunk')
            expr = `Array.from({ length: Math.ceil(${expr}.length / ${op.k}) }, (_, i) => ${expr}.slice(i * ${op.k}, i * ${op.k} + ${op.k}))`;
          else if (op.kind === 'flatten')
            expr = `${expr}.flat()`;
          else if (op.kind === 'reverse')
            expr = `[...${expr}].reverse()`;
          else if (op.kind === 'take') expr = `${expr}.slice(0, ${op.k})`;
          else if (op.kind === 'drop') expr = `${expr}.slice(${op.k})`;
          else if (op.kind === 'sort') {
            const cmp = op.by === 'length'
              ? (op.direction === 'desc'
                ? '(a, b) => String(b).length - String(a).length'
                : '(a, b) => String(a).length - String(b).length')
              : op.direction === 'desc' ? '(a, b) => b - a' : '(a, b) => a - b';
            expr = i === 0 ? `[...numbers].sort(${cmp})` : `${expr}.sort(${cmp})`;
          }
        });
        const term = ops[ops.length - 1];
        if (term.kind === 'terminal') {
          const body = ops.length > 1 ? `const result = ${expr};\n  ` : '';
          const src = ops.length > 1 ? 'result' : 'numbers';
          const ret = term.terminal === 'join' ? `${src}.join(', ')`
            : term.terminal === 'sum' ? `${src}.reduce((total, n) => total + n, 0)`
            : term.terminal === 'product' ? `${src}.reduce((total, n) => total * n, 1)`
            : term.terminal === 'count' ? `${src}.length`
            : term.terminal === 'first' ? `${src}.length === 0 ? 0 : ${src}[0]`
            : term.terminal === 'last' ? `${src}.length === 0 ? 0 : ${src}[${src}.length - 1]`
            : term.terminal === 'range'
              ? `${src}.length === 0 ? 0 : Math.max(...${src}) - Math.min(...${src})`
            : term.terminal === 'median'
              ? `medianOf(${src})`
            : term.terminal === 'average'
              ? `${src}.length === 0 ? 0 : ${src}.reduce((total, n) => total + n, 0) / ${src}.length`
            : term.terminal === 'max'
              ? `${src}.length === 0 ? 0 : Math.max(...${src})`
              : `${src}.length === 0 ? 0 : Math.min(...${src})`;
          const helper = term.terminal === 'median'
            ? 'const medianOf = (arr) => {\n    if (arr.length === 0) return 0;\n    const sorted = [...arr].sort((a, b) => a - b);\n    const mid = Math.floor(sorted.length / 2);\n    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;\n  };\n  '
            : '';
          code = `function ${name}(numbers) {\n  ${helper}${body}return ${ret};\n}`;
        } else {
          code = `function ${name}(numbers) {\n  return ${expr};\n}`;
        }
      } else {
        let expr = 'numbers';
        const fillK = (e, op) => e.replace(/\{\{\s*k\s*\}\}/g, String(op.k));
        for (const op of ops) {
          if (op.kind === 'filter') expr = `[n for n in ${expr} if ${fillK(op.expr.py, op)}]`;
          else if (op.kind === 'map') expr = `[${fillK(op.expr.py, op)} for n in ${expr}]`;
          else if (op.kind === 'unique') expr = `list(dict.fromkeys(${expr}))`;
          else if (op.kind === 'chunk')
            expr = `[${expr}[i:i + ${op.k}] for i in range(0, len(${expr}), ${op.k})]`;
          else if (op.kind === 'flatten')
            expr = `[y for x in ${expr} for y in (x if isinstance(x, list) else [x])]`;
          else if (op.kind === 'reverse') expr = `list(reversed(${expr}))`;
          else if (op.kind === 'take') expr = `${expr}[:${op.k}]`;
          else if (op.kind === 'drop') expr = `${expr}[${op.k}:]`;
          else if (op.kind === 'sort')
            expr = op.by === 'length'
              ? `sorted(${expr}, key=len${op.direction === 'desc' ? ', reverse=True' : ''})`
              : op.direction === 'desc'
                ? `sorted(${expr}, reverse=True)` : `sorted(${expr})`;
        }
        const term = ops[ops.length - 1];
        if (term.kind === 'terminal' && ops.length > 1) {
          const ret = term.terminal === 'join' ? "', '.join(map(str, result))"
            : term.terminal === 'sum' ? 'sum(result)'
            : term.terminal === 'product' ? 'prod(result)'
            : term.terminal === 'count' ? 'len(result)'
            : term.terminal === 'first' ? 'result[0] if result else 0'
            : term.terminal === 'last' ? 'result[-1] if result else 0'
            : term.terminal === 'range' ? 'max(result) - min(result) if result else 0'
            : term.terminal === 'median' ? 'median(result) if result else 0'
            : term.terminal === 'average' ? 'sum(result) / len(result) if result else 0'
            : term.terminal === 'max' ? 'max(result, default=0)'
            : 'min(result, default=0)';
          const pyImport = term.terminal === 'product'
            ? 'from math import prod\n\n\n'
            : term.terminal === 'median'
              ? 'from statistics import median\n\n\n' : '';
          code = `${pyImport}def ${name}(numbers):\n    result = ${expr}\n    return ${ret}`;
        } else if (term.kind === 'terminal') {
          const ret = term.terminal === 'join' ? "', '.join(map(str, numbers))"
            : term.terminal === 'sum' ? 'sum(numbers)'
            : term.terminal === 'count' ? 'len(numbers)'
            : term.terminal === 'average' ? 'sum(numbers) / len(numbers) if numbers else 0'
            : term.terminal === 'max' ? 'max(numbers, default=0)'
            : term.terminal === 'min' ? 'min(numbers, default=0)'
            : term.terminal === 'first' ? 'numbers[0] if numbers else 0'
            : term.terminal === 'last' ? 'numbers[-1] if numbers else 0'
            : 'sum(numbers)';
          code = `def ${name}(numbers):\n    return ${ret}`;
        } else {
          code = `def ${name}(numbers):\n    return ${expr}`;
        }
      }
      const stringOps = ops.some(op =>
        ['trim', 'upper', 'lower', 'nonempty', 'strlen', 'lengt']
          .includes(op.semantics) || op.by === 'length');
      const sample = ops.some(op => op.kind === 'flatten')
        ? [[1, 2], [3, 4], 5]
        : stringOps ? ['  a ', '', 'B ', ' c'] : [3, 1, 2, 4, 2, -5, 6];
      const expect = applyOpsForVerify(ops, sample);
      const verify = expect === undefined ? null
        : { lang: target, code,
            call: `${name}(${JSON.stringify(sample)})`, expect };
      const steps = ops.map(op => (op.label[lang] || op.label.en || op.id)
        .replace(/\{\{\s*k\s*\}\}/g, String(op.k)));
      trace.steps.push('パックの操作を依頼文の出現順に合成：' +
        ops.map(op => op.id).join(' -> ') + `（${target}）`);
      if (verify)
        trace.steps.push(`実行検証可能：${verify.call} が ${JSON.stringify(verify.expect)} になるはず`);
      const explain = lang === 'en'
        ? `Composed from the pack's operations, in the order you asked: ${steps.join(' -> ')}. Each step returns a new array, so the input is never modified.`
        : `パックの操作を、頼まれた順に組み立てたよ。${steps.join(' → ')}。各段階で新しい配列を作るので、元の配列は壊れない。`;
      const intro = lang === 'en'
        ? pick(['Here you go.', 'Sure — here is a clean version.', 'This should do it.', 'Got it, try this.'], text + 'codeintro')
        : pick(['書いたよ。', 'はい、こんな感じ。', 'これでどうかな。', 'うん、書けた。'], text + 'codeintro');
      return { intent: 'code', confidence: 0.92, verify,
        text: `${intro}\n\n\`\`\`${target}\n${code}\n\`\`\`\n\n${explain}` };
    }
    // Declarative pack pattern -> generated code. Slots: {{name}}, {{n}},
    // {{m}}, {{text}}, {{namePascal}}, {{nameSnake}}, {{nameKebab}}.
    function renderPackPattern(pat, params, lang) {
      const name = params.name || pat.defaultName || 'main';
      const n = params.n != null ? params.n
        : (pat.defaultN != null ? pat.defaultN : 10);
      const m = params.m != null ? params.m
        : (pat.defaultM != null ? pat.defaultM : n);
      const text = params.text != null ? params.text
        : (pat.defaultText != null ? pat.defaultText : 'Hello');
      const fill = (str) => String(str)
        .replace(/\{\{\s*namePascal\s*\}\}/g, toPascal(name))
        .replace(/\{\{\s*nameSnake\s*\}\}/g, toSnake(name))
        .replace(/\{\{\s*nameKebab\s*\}\}/g, toKebab(name))
        .replace(/\{\{\s*name\s*\}\}/g, name)
        .replace(/\{\{\s*text\s*\}\}/g, text)
        .replace(/\{\{\s*m\s*\}\}/g, String(m))
        .replace(/\{\{\s*n\s*\}\}/g, String(n));
      const code = pat.template ? fill(pat.template) : '';
      const files = (pat.files || []).map(f =>
        ({ path: f.path, lang: f.lang, code: fill(f.template) }));
      const mkVerify = (v) => v
        ? { lang: pat.lang, code, call: fill(v.call), expect: v.expect }
        : null;
      // the filled call must still pass the safe-shape check
      const safe = (v) => (v && sanitizeVerify(v) ? v : null);
      const verify = safe(mkVerify(pat.verify));
      const cases = (pat.verifyCases || []).map(mkVerify).map(safe).filter(Boolean);
      const allCases = verify ? [verify, ...cases] : cases;
      const finalVerify = allCases.length
        ? Object.assign({}, allCases[0], { cases: allCases }) : null;
      return { code, files, verify: finalVerify,
        explain: (lang === 'en' ? pat.explain.en : pat.explain.ja) ||
          pat.explain.en || pat.explain.ja };
    }
    // Pattern scoring: specific triggers and priority beat generic ones, so
    // 「ReactでTodoアプリ」 does not lose to a stray 「配列」 pattern and a
    // scaffold beats a one-liner. Language mismatch is a heavy penalty,
    // compatible languages (tsx ~ typescript ~ javascript) a small one.
    const LANG_COMPAT = { tsx: ['typescript', 'javascript'],
      typescript: ['javascript', 'tsx'], javascript: ['typescript'],
      vue: ['typescript', 'javascript'], svelte: ['typescript', 'javascript'],
      html: ['css'], css: ['html'] };
    function scorePackPattern(pat, spaced, params) {
      if (pat.exclude && pat.exclude.length &&
          firstTriggerIndex(pat.exclude, spaced) >= 0) return -Infinity;
      let score = (pat.priority || 0) * 3, hits = 0;
      for (const t of pat.triggers) {
        if (t.find(spaced) >= 0) {
          hits++;
          score += Math.min(t.specificity || 4, 26) + (t.strong ? 5 : 0);
        }
      }
      if (!hits) return -Infinity;
      score += (hits - 1) * 7;
      if (params.lang) {
        if (pat.lang === params.lang) score += 34;
        else if ((LANG_COMPAT[params.lang] || []).includes(pat.lang)) score += 10;
        else score -= 46;
      }
      return score;
    }
    function bestPackPattern(text, params) {
      const spaced = normSpaced(expandSynonyms(text));
      let best = null, bestScore = -Infinity;
      for (const pat of packPatterns) {
        // Markdown patterns are document templates; tryPackGenerate owns
        // them so they render as documents, not code fences.
        if (pat.lang === 'markdown') continue;
        if (slotMismatch(text, pat)) continue;
        // Explicit language slot: Python/SQL asked, JavaScript answered
        // is a wrong answer, not a fallback.
        if (params.lang && pat.lang !== params.lang &&
            !(LANG_COMPAT[params.lang] || []).includes(pat.lang)) continue;
        const score = scorePackPattern(pat, spaced, params);
        if (score > bestScore) { bestScore = score; best = pat; }
      }
      return bestScore === -Infinity ? null : { pat: best, score: bestScore };
    }

    // Requested-feature vocabulary: when a scaffold is emitted, Core
    // checks whether the features named in the request (timer, cancel,
    // chart...) are actually in the template, and says so honestly when
    // they are not, instead of silently ignoring that part of the spec.
    const FEATURE_VOCAB = [
      ['timer', /タイマー|制限時間|カウントダウン|\btimer\b|countdown/i, 'タイマー', 'a timer',
        /setInterval|setTimeout|timer|タイマー/i],
      ['progress', /進捗|プログレス|progress/i, '進捗表示', 'a progress indicator',
        /<progress|progress|進捗/i],
      ['cancel', /キャンセル|\bcancel\b/i, 'キャンセル', 'cancel support',
        /cancel|キャンセル/i],
      ['chart', /グラフ|チャート|\bchart\b|\bgraph\b/i, 'グラフ', 'a chart',
        /canvas|chart|グラフ/i],
      ['monthly-chart', /月別|月ごと|monthly/i, '月別表示', 'a monthly view',
        /月別|monthlyChart|monthly/i],
      ['csv-export', /csv.{0,8}(エクスポート|書き出|出力|保存)|エクスポート|\bexport\b/i,
        'CSVエクスポート', 'CSV export', /csv/i],
      ['localstorage', /localstorage|ブラウザに保存|保存できる|保存される/i,
        'localStorage保存', 'localStorage persistence', /localStorage/],
      ['search', /検索機能|検索付き|検索できる|\bsearch\b/i, '検索', 'search',
        /search|検索/i],
      ['dark-mode', /ダークモード|dark mode/i, 'ダークモード', 'dark mode',
        /dark|ダーク/i],
      ['auth', /認証|ログイン|\bauth\b|\blogin\b/i, '認証', 'auth',
        /auth|認証|ログイン/i],
      ['billing', /課金|決済|billing|stripe/i, '課金', 'billing',
        /stripe|課金|billing/i],
    ];
    function unmetFeatures(text, pat) {
      const declared = new Set(pat.features || []);
      const body = (pat.template || '') +
        (pat.files || []).map(f => f.template).join('\n') +
        (pat.explain ? pat.explain.ja + pat.explain.en : '');
      const unmet = [];
      for (const [id, askRe, jaLabel, enLabel, bodyRe] of FEATURE_VOCAB) {
        if (!askRe.test(text)) continue;
        if (declared.has(id) || bodyRe.test(body)) continue;
        unmet.push({ id, jaLabel, enLabel });
      }
      return unmet;
    }
    // ---------- app assembly from declarative parts ----------
    // The pack declares fields / features / app types; Core parses the
    // request (ja/en), picks the parts, and emits a single HTML file
    // containing only the selected parts' markup, styles, and logic.
    // This is the app-level analogue of pipeline composition: the answer
    // is assembled from parts, not selected from finished templates.
    const APP_UI = {
      ja: { add: '追加', update: '更新', cancelEdit: '編集をやめる',
        edit: '編集', del: '削除', search: '検索', all: 'すべて',
        sortNew: '新しい順', sortOld: '古い順', sortTitle: '名前順',
        sortNumDesc: '数値の大きい順', sortNumAsc: '数値の小さい順',
        count: '件', empty: 'まだ何もありません。上のフォームから追加してください。',
        noMatch: '条件に合うものがありません。',
        confirmDelete: '削除しますか？', required: 'は必須です',
        total: '合計', average: '平均', doneRatio: '完了率',
        monthlyChart: '月別グラフ', categoryChart: 'カテゴリ別グラフ',
        calendar: 'カレンダー', timer: 'タイマー', start: '開始',
        pause: '一時停止', reset: 'リセット', minutes: '分',
        dark: 'ダークモード', light: 'ライトモード',
        csvExport: 'CSV保存', csvImport: 'CSV読み込み',
        jsonBackup: 'JSONバックアップ', jsonRestore: 'JSON復元',
        share: '共有', print: '印刷', undo: '元に戻す',
        prev: '前へ', next: '次へ', page: 'ページ',
        streak: '連続記録', days: '日',
        reminderDue: '期限が今日以前のものがあります',
        notify: '通知を許可', timerDone: 'タイマー終了',
        copied: 'コピーしました', imageNote: '画像はブラウザ内に保存されます（容量に注意）',
        shortcuts: 'ショートカット: / で検索、Ctrl+Enter で追加、Esc で編集取消' },
      en: { add: 'Add', update: 'Update', cancelEdit: 'Cancel edit',
        edit: 'Edit', del: 'Delete', search: 'Search', all: 'All',
        sortNew: 'Newest first', sortOld: 'Oldest first', sortTitle: 'By name',
        sortNumDesc: 'Largest value first', sortNumAsc: 'Smallest value first',
        count: 'items', empty: 'Nothing here yet. Add the first item above.',
        noMatch: 'No items match the current filter.',
        confirmDelete: 'Delete this item?', required: 'is required',
        total: 'Total', average: 'Average', doneRatio: 'Done',
        monthlyChart: 'Monthly chart', categoryChart: 'Category chart',
        calendar: 'Calendar', timer: 'Timer', start: 'Start',
        pause: 'Pause', reset: 'Reset', minutes: 'min',
        dark: 'Dark mode', light: 'Light mode',
        csvExport: 'Export CSV', csvImport: 'Import CSV',
        jsonBackup: 'JSON backup', jsonRestore: 'Restore JSON',
        share: 'Share', print: 'Print', undo: 'Undo',
        prev: 'Prev', next: 'Next', page: 'page',
        streak: 'Streak', days: 'days',
        reminderDue: 'Some items are due today or overdue',
        notify: 'Allow notifications', timerDone: 'Timer finished',
        copied: 'Copied to clipboard',
        imageNote: 'Images are stored in the browser (watch the storage quota)',
        shortcuts: 'Shortcuts: / to search, Ctrl+Enter to add, Esc to cancel editing' },
    };
    const APP_SPECIAL_PATTERNS = new Set([
      'peerjs-chat-app', 'peerjs-file-transfer-app', 'peerjs-video-call-app',
      'quiz-app', 'snake-game-app', 'typing-game-app', 'flashcard-app',
      'pixel-editor-app', 'drum-machine-app', 'synth-app', 'weather-app',
      'pomodoro-app', 'markdown-editor-app', 'kanban-board-app',
      'calendar-app', 'form-wizard-app', 'pwa-shell-app',
      'chrome-extension-app', 'react-crud-api-app', 'nextjs-auth-app',
      'dashboard-app', 'chat-ui-app', 'portfolio-site-app',
      'landing-page-app', 'admin-table-app',
    ]);
    const mergedAppBuilder = () => {
      const byId = (lists) => {
        const map = new Map();
        for (const list of lists) for (const item of list) map.set(item.id, item);
        return [...map.values()];
      };
      return {
        fields: byId(packAppBuilders.map(a => a.fields)),
        features: byId(packAppBuilders.map(a => a.features)),
        appTypes: byId(packAppBuilders.map(a => a.appTypes)),
        hints: packAppBuilders.flatMap(a => a.hints),
      };
    };
    // A mentioned part followed by なし/不要 (or "no X") is a negation,
    // not a request.
    const partMentioned = (triggers, spaced) => {
      for (const t of triggers) {
        const at = t.find(spaced);
        if (at < 0) continue;
        const after = spaced.slice(at, at + 40);
        if (/なし|不要|いらない|付けない|つけない/.test(after.slice(0, 24)))
          continue;
        return true;
      }
      return false;
    };
    const partNegated = (triggers, spaced) => {
      for (const t of triggers) {
        const at = t.find(spaced);
        if (at < 0) continue;
        if (/なし|不要|いらない|付けない|つけない/
            .test(spaced.slice(at, at + 24)))
          return true;
      }
      return false;
    };
    function parseAppSpec(text, lang, trace) {
      const ab = mergedAppBuilder();
      if (!ab.appTypes.length && !ab.fields.length) return null;
      const spaced = normSpaced(text);
      // 1) known app type, best trigger score wins
      let type = null, typeScore = -Infinity;
      for (const t of ab.appTypes) {
        let score = 0, hits = 0;
        for (const trig of t.triggers) {
          if (trig.find(spaced) >= 0) {
            hits++;
            score += Math.min(trig.specificity || 4, 26) + (trig.strong ? 5 : 0);
          }
        }
        if (hits && score > typeScore) { typeScore = score; type = t; }
      }
      let title = null, storageKey = null;
      let fieldRefs = [], featureIds = [];
      if (type) {
        title = type.title[lang] || type.title.ja || type.id;
        storageKey = type.storageKey;
        fieldRefs = type.fields.slice();
        featureIds = type.features.slice();
      } else {
        // 2) unknown app name: ○○記録/管理/リスト/帳アプリ, or
        // "build a ○○ tracker/manager/log". Fields come from hints
        // matching the noun, else a generic CRUD model.
        let noun = null, suffix = '';
        const jaM = text.match(/([一-龥ァ-ヶーA-Za-z]{1,14}?)(記録|管理|リスト|帳|ログ|ノート|トラッカー)アプリ/) ||
          text.match(/([一-龥ァ-ヶーA-Za-z]{1,14}?)を記録するアプリ/);
        const enM = text.match(/\b(?:build|create|make)\s+(?:a|an|the)\s+([a-z][a-z ]{0,30}?)\s+(tracker|manager|log|list|notebook)\b/i);
        if (jaM) { noun = jaM[1]; suffix = jaM[2] || '記録'; }
        else if (enM) { noun = enM[1].trim(); suffix = enM[2]; }
        if (!noun) return null;
        noun = noun.replace(/^(検索付き|ダークモード付き|グラフ付き|タイマー付き|csv付き|保存できる|単一htmlで|htmlで)/i, '')
          .replace(/の$/, '').trim();
        if (!noun || /^(単一|サンプル|web|html)$/i.test(noun)) return null;
        if (/将棋|クイズ|ゲーム|チャット|カウンタ|ドラム|ピアノ|時計/.test(noun))
          return null;
        const hint = ab.hints.find(h =>
          h.match.some(m => noun.toLowerCase().includes(m.toLowerCase()) ||
            text.toLowerCase().includes(m.toLowerCase())));
        title = lang === 'en'
          ? noun.replace(/\b\w/g, c => c.toUpperCase()) + ' ' +
            suffix.replace(/\b\w/g, c => c.toUpperCase())
          : noun + suffix + 'アプリ';
        storageKey = 'assembled-' +
          (noun.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase().replace(/^-|-$/g, '') ||
            'custom');
        fieldRefs = hint ? hint.fields.slice()
          : [{ id: 'title' }, { id: 'category' }, { id: 'date' }, { id: 'memo' }];
        featureIds = hint ? hint.features.slice()
          : ['search', 'sort', 'categoryFilter'];
        trace.steps.push(`未知のアプリ名「${noun}」から項目を推定して汎用CRUDとして組み立てる`);
      }
      const fieldById = new Map(ab.fields.map(f => [f.id, f]));
      const featureById = new Map(ab.features.map(f => [f.id, f]));
      const chosenFields = new Map();
      const addField = (ref) => {
        const def = fieldById.get(ref.id);
        if (!def || chosenFields.has(ref.id)) return;
        chosenFields.set(ref.id, Object.assign({}, def,
          ref.label && (ref.label.ja || ref.label.en)
            ? { label: { ja: ref.label.ja || def.label.ja,
                en: ref.label.en || def.label.en } } : {}));
      };
      fieldRefs.forEach(addField);
      const chosenFeatures = new Set(
        ab.features.filter(f => f.base).map(f => f.id));
      featureIds.forEach(id => chosenFeatures.add(id));
      // 3) parts named in the request itself
      for (const f of ab.fields)
        if (partMentioned(f.triggers, spaced)) addField({ id: f.id });
      for (const f of ab.features)
        if (!f.base && partMentioned(f.triggers, spaced))
          chosenFeatures.add(f.id);
      // explicit negation removes even default parts (「検索なしで」);
      // the bare label counts too, since 「検索なし」 matches no trigger
      const negatedByLabel = (label) => {
        const stem = String(label.ja || '').replace(/（.*$/, '');
        return stem.length >= 2 &&
          (text.includes(stem + 'なし') || text.includes(stem + '不要') ||
           text.includes(stem + 'はいらない'));
      };
      for (const f of ab.features)
        if (!f.base && (partNegated(f.triggers, spaced) ||
            negatedByLabel(f.label)))
          chosenFeatures.delete(f.id);
      for (const f of ab.fields)
        if (partNegated(f.triggers, spaced) || negatedByLabel(f.label))
          chosenFields.delete(f.id);
      // 4) implications between parts
      const imply = (feature, fieldId) => {
        if (chosenFeatures.has(feature) && fieldId) addField({ id: fieldId });
      };
      imply('searchHighlight', null);
      if (chosenFeatures.has('searchHighlight')) chosenFeatures.add('search');
      imply('chartMonthly', 'date');
      imply('calendar', 'date');
      imply('streak', 'date');
      imply('reminder', 'dueDate');
      imply('progressBar', 'done');
      if (chosenFeatures.has('categoryFilter') &&
          !chosenFields.has('category') && !chosenFields.has('tags'))
        addField({ id: 'category' });
      if (chosenFeatures.has('chartCategory') &&
          !chosenFields.has('category') && !chosenFields.has('tags')) {
        // a category chart with nothing to group by becomes monthly
        if (chosenFields.has('date')) {
          chosenFeatures.delete('chartCategory');
          chosenFeatures.add('chartMonthly');
        } else addField({ id: 'category' });
      }
      if ([...chosenFields.values()].some(f => f.type === 'image'))
        chosenFeatures.add('storage');
      // keep a stable, readable field order: title-ish first, then the
      // order fields were declared in the pack
      const order = new Map(ab.fields.map((f, i) => [f.id, i]));
      const fields = [...chosenFields.values()]
        .sort((a, b) => (order.get(a.id) || 0) - (order.get(b.id) || 0));
      if (!fields.length) return null;
      return { title, storageKey, lang, fields,
        features: chosenFeatures,
        featureLabels: [...chosenFeatures]
          .map(id => featureById.get(id)).filter(Boolean)
          .map(f => f.label[lang] || f.label.ja || f.id) };
    }
    function assembleAppHtml(spec) {
      const L = APP_UI[spec.lang] || APP_UI.ja;
      const F = spec.features;
      const has = (id) => F.has(id);
      const fields = spec.fields;
      const numericFields = fields.filter(f => f.type === 'number');
      const dateField = fields.find(f => f.id === 'dueDate') ||
        fields.find(f => f.type === 'date');
      const filterField = fields.find(f => f.id === 'category') ||
        fields.find(f => f.id === 'tags');
      const escHtml = (s) => String(s).replace(/&/g, '&amp;')
        .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const jsStr = (s) => JSON.stringify(String(s));
      const fieldConfig = fields.map(f => ({
        id: f.id, type: f.type, label: f.label[spec.lang] || f.label.ja,
        unit: f.unit || '', options: f.options || [],
        required: !!f.required }));
      const css = [
        '*{box-sizing:border-box}',
        'body{font-family:system-ui,sans-serif;margin:0;background:#f4f5f7;color:#1c1e24}',
        'main{max-width:820px;margin:0 auto;padding:24px 16px 48px}',
        'h1{font-size:24px;margin:0 0 4px}',
        '.card{background:#fff;border:1px solid #dde0e6;border-radius:12px;padding:16px;margin:12px 0}',
        'input,select,textarea{background:#fff;color:#1c1e24;border:1px solid #c6cad2;border-radius:8px;padding:9px 11px;font:inherit;max-width:100%}',
        'textarea{width:100%;min-height:90px}',
        'button{background:#1e3a7a;color:#faf3e3;border:0;border-radius:8px;padding:9px 14px;font:inherit;cursor:pointer}',
        'button.ghost{background:#e6e8ee;color:#1c1e24}',
        'button:disabled{opacity:.5;cursor:default}',
        '.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}',
        '.muted{color:#6a707c;font-size:13px}',
        '.field{display:flex;flex-direction:column;gap:4px;margin:0 0 10px}',
        '.field label{font-size:13px;color:#6a707c}',
        '.item-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
        '.item-title{font-weight:700;font-size:16px}',
        '.chip{background:#e6e8ee;border-radius:999px;padding:2px 10px;font-size:12px}',
        '.stars{color:#e8a13a;letter-spacing:2px}',
        '.done-title{text-decoration:line-through;color:#6a707c}',
        'mark{background:#ffe58a;padding:0 1px}',
        '.item-img{max-width:220px;border-radius:8px;display:block;margin-top:8px}',
        '.banner{background:#fff3d6;border:1px solid #e8c96a;border-radius:12px;padding:12px 16px;margin:12px 0}',
        '@media (max-width:640px){main{padding:16px 10px 40px}h1{font-size:20px}.row>*{flex:1 1 auto}}',
      ];
      if (has('darkMode')) css.push(
        'body.dark{background:#111318;color:#e8eaf0}',
        'body.dark .card{background:#1b1e26;border-color:#2c303c}',
        'body.dark input,body.dark select,body.dark textarea{background:#0d0f14;color:#e8eaf0;border-color:#3a3f4d}',
        'body.dark button.ghost{background:#2c303c;color:#e8eaf0}',
        'body.dark .chip{background:#2c303c}',
        'body.dark .muted,body.dark .field label{color:#9aa1b1}',
        'body.dark .banner{background:#3a3115;border-color:#8a7433}');
      if (has('progressBar')) css.push(
        '.bar-wrap{background:#e6e8ee;border-radius:999px;height:12px;overflow:hidden;margin-top:8px}',
        '.bar-fill{background:#3f9e5f;height:100%;width:0%}',
        'body.dark .bar-wrap{background:#2c303c}');
      if (has('calendar')) css.push(
        '.cal-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin-top:10px}',
        '.cal-cell{border:1px solid #dde0e6;border-radius:8px;min-height:44px;padding:4px;font-size:12px;cursor:pointer;background:transparent;color:inherit;text-align:left}',
        '.cal-cell.today{border-color:#1e3a7a;font-weight:700}',
        '.cal-dot{color:#e8a13a;font-size:14px;line-height:1}',
        'body.dark .cal-cell{border-color:#2c303c}');
      if (has('print')) css.push(
        '@media print{button,.no-print{display:none!important}body{background:#fff}.card{border-color:#bbb;break-inside:avoid}}');
      const body = [];
      body.push('<main>');
      body.push('<h1>' + escHtml(spec.title) + '</h1>');
      body.push('<p class="muted"><span id="count"></span>' +
        (has('keyboard') ? ' / ' + escHtml(L.shortcuts) : '') + '</p>');
      if (has('reminder'))
        body.push('<div id="reminder" class="banner" style="display:none"></div>');
      // toolbar part
      const tools = [];
      if (has('search'))
        tools.push('<input id="search" type="search" placeholder="' +
          escHtml(L.search) + '" style="flex:1;min-width:160px">');
      if (has('categoryFilter') && filterField)
        tools.push('<select id="filter"><option value="">' +
          escHtml(L.all) + '</option></select>');
      if (has('sort'))
        tools.push('<select id="sort">' +
          '<option value="new">' + escHtml(L.sortNew) + '</option>' +
          '<option value="old">' + escHtml(L.sortOld) + '</option>' +
          '<option value="title">' + escHtml(L.sortTitle) + '</option>' +
          (numericFields.length
            ? '<option value="numDesc">' + escHtml(L.sortNumDesc) + '</option>' +
              '<option value="numAsc">' + escHtml(L.sortNumAsc) + '</option>'
            : '') + '</select>');
      if (has('darkMode'))
        tools.push('<button id="darkBtn" class="ghost">' + escHtml(L.dark) + '</button>');
      if (has('undo'))
        tools.push('<button id="undoBtn" class="ghost" disabled>' + escHtml(L.undo) + '</button>');
      if (has('share'))
        tools.push('<button id="shareBtn" class="ghost">' + escHtml(L.share) + '</button>');
      if (has('print'))
        tools.push('<button id="printBtn" class="ghost">' + escHtml(L.print) + '</button>');
      if (has('csvExport'))
        tools.push('<button id="csvBtn" class="ghost">' + escHtml(L.csvExport) + '</button>');
      if (has('csvImport'))
        tools.push('<label class="muted">' + escHtml(L.csvImport) +
          ' <input id="csvFile" type="file" accept=".csv,text/csv"></label>');
      if (has('jsonBackup')) {
        tools.push('<button id="jsonBtn" class="ghost">' + escHtml(L.jsonBackup) + '</button>');
        tools.push('<label class="muted">' + escHtml(L.jsonRestore) +
          ' <input id="jsonFile" type="file" accept=".json,application/json"></label>');
      }
      if (has('reminder'))
        tools.push('<button id="notifyBtn" class="ghost">' + escHtml(L.notify) + '</button>');
      if (tools.length)
        body.push('<div class="card no-print"><div class="row">' +
          tools.join('\n') + '</div></div>');
      if (has('stats') || has('streak') || has('progressBar'))
        body.push('<div class="card"><div id="stats" class="row"></div>' +
          (has('progressBar')
            ? '<div class="bar-wrap"><div id="progressFill" class="bar-fill"></div></div>'
            : '') + '</div>');
      if (has('chartMonthly'))
        body.push('<div class="card"><h3 style="margin-top:0">' +
          escHtml(L.monthlyChart) + '</h3>' +
          '<canvas id="monthlyChart" width="720" height="240" style="width:100%"></canvas></div>');
      if (has('chartCategory'))
        body.push('<div class="card"><h3 style="margin-top:0">' +
          escHtml(L.categoryChart) + '</h3>' +
          '<canvas id="categoryChart" width="720" height="240" style="width:100%"></canvas></div>');
      if (has('calendar'))
        body.push('<div class="card"><div class="row">' +
          '<button id="calPrev" class="ghost">' + escHtml(L.prev) + '</button>' +
          '<b id="calTitle">' + escHtml(L.calendar) + '</b>' +
          '<button id="calNext" class="ghost">' + escHtml(L.next) + '</button></div>' +
          '<div id="calendar" class="cal-grid"></div></div>');
      if (has('timer'))
        body.push('<div class="card no-print"><h3 style="margin-top:0">' +
          escHtml(L.timer) + '</h3><div class="row">' +
          '<input id="timerMin" type="number" value="25" min="1" style="width:90px">' +
          '<span class="muted">' + escHtml(L.minutes) + '</span>' +
          '<b id="timerText" style="font-size:22px">25:00</b>' +
          '<button id="timerStart">' + escHtml(L.start) + '</button>' +
          '<button id="timerPause" class="ghost">' + escHtml(L.pause) + '</button>' +
          '<button id="timerReset" class="ghost">' + escHtml(L.reset) + '</button>' +
          '</div></div>');
      body.push('<div class="card no-print"><form id="itemForm"></form>' +
        '<p id="formError" style="color:#c0392b"></p>' +
        '<div class="row"><button id="submitBtn" type="button">' +
        escHtml(L.add) + '</button>' +
        '<button id="cancelEditBtn" type="button" class="ghost" style="display:none">' +
        escHtml(L.cancelEdit) + '</button></div></div>');
      body.push('<div id="list"></div>');
      if (has('pagination'))
        body.push('<div class="row no-print" style="margin-top:12px">' +
          '<button id="pagePrev" class="ghost">' + escHtml(L.prev) + '</button>' +
          '<span id="pageInfo" class="muted"></span>' +
          '<button id="pageNext" class="ghost">' + escHtml(L.next) + '</button></div>');
      body.push('</main>');
      // ---- generated script: only the selected parts are emitted ----
      const js = [];
      js.push('// Assembled by ComfyPrism from declarative parts: ' +
        [...F].join(', '));
      js.push('const FIELDS = ' + JSON.stringify(fieldConfig) + ';');
      js.push('const STORAGE_KEY = ' + jsStr(spec.storageKey) + ';');
      js.push('const L = ' + JSON.stringify(L) + ';');
      js.push("const $ = (id) => document.getElementById(id);");
      js.push('let items = [];');
      js.push('try { items = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"); } catch (e) { items = []; }');
      js.push('if (!Array.isArray(items)) items = [];');
      js.push('let editingId = null;');
      if (has('pagination')) js.push('let page = 1; const PAGE_SIZE = 10;');
      if (has('calendar')) js.push('let calCursor = new Date(); calCursor.setDate(1); let calDay = "";');
      js.push('function save() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(items)); } catch (e) { /* quota: image parts can fill storage */ } }');
      if (has('undo')) {
        js.push('// part: undo');
        js.push('const history = [];');
        js.push('function pushHistory() { history.push(JSON.stringify(items)); if (history.length > 30) history.shift(); syncUndo(); }');
        js.push('function syncUndo() { const b = $("undoBtn"); if (b) b.disabled = !history.length; }');
        js.push('function undo() { if (!history.length) return; items = JSON.parse(history.pop()); editingId = null; save(); render(); syncUndo(); }');
      }
      js.push('function fieldOf(id) { return FIELDS.find((f) => f.id === id); }');
      js.push('function titleField() { return FIELDS.find((f) => f.type === "text" || f.type === "url") || FIELDS[0]; }');
      js.push('function fmtValue(f, v) {');
      js.push('  if (v === undefined || v === null || v === "") return "";');
      js.push('  if (f.type === "number") return Number(v).toLocaleString() + (f.unit || "");');
      js.push('  if (f.type === "checkbox") return v ? "✓" : "";');
      js.push('  return String(v);');
      js.push('}');
      js.push('function stars(n) { const r = Math.max(0, Math.min(5, Number(n) || 0)); return "★".repeat(r) + "☆".repeat(5 - r); }');
      // visible items: search / filter / sort parts
      js.push('function visibleItems() {');
      js.push('  let list = items.slice();');
      if (has('search')) {
        js.push('  // part: search');
        js.push('  const q = $("search").value.trim().toLowerCase();');
        js.push('  if (q) list = list.filter((it) => FIELDS.some((f) => String(it[f.id] ?? "").toLowerCase().includes(q)));');
      }
      if (has('categoryFilter') && filterField) {
        js.push('  // part: categoryFilter');
        js.push('  const fv = $("filter").value;');
        js.push('  if (fv) list = list.filter((it) => String(it[' + jsStr(filterField.id) +
          '] ?? "").split(",").map((s) => s.trim()).includes(fv));');
      }
      if (has('calendar') && dateField) {
        js.push('  if (calDay) list = list.filter((it) => it[' +
          jsStr(dateField.id) + '] === calDay);');
      }
      if (has('sort')) {
        js.push('  // part: sort');
        js.push('  const mode = $("sort").value;');
        js.push('  const tf = titleField();');
        js.push('  const nf = FIELDS.find((f) => f.type === "number");');
        js.push('  list.sort((a, b) => {');
        js.push('    if (mode === "old") return a.createdAt - b.createdAt;');
        js.push('    if (mode === "title") return String(a[tf.id] ?? "").localeCompare(String(b[tf.id] ?? ""));');
        js.push('    if (mode === "numDesc" && nf) return (Number(b[nf.id]) || 0) - (Number(a[nf.id]) || 0);');
        js.push('    if (mode === "numAsc" && nf) return (Number(a[nf.id]) || 0) - (Number(b[nf.id]) || 0);');
        js.push('    return b.createdAt - a.createdAt;');
        js.push('  });');
      } else {
        js.push('  list.sort((a, b) => b.createdAt - a.createdAt);');
      }
      js.push('  return list;');
      js.push('}');
      if (has('searchHighlight')) {
        js.push('// part: searchHighlight');
        js.push('function appendHighlighted(parent, text) {');
        js.push('  const q = $("search") ? $("search").value.trim() : "";');
        js.push('  if (!q) { parent.textContent = text; return; }');
        js.push('  const lower = text.toLowerCase(); const needle = q.toLowerCase();');
        js.push('  let at = 0;');
        js.push('  for (;;) {');
        js.push('    const hit = lower.indexOf(needle, at);');
        js.push('    if (hit < 0) { parent.appendChild(document.createTextNode(text.slice(at))); break; }');
        js.push('    if (hit > at) parent.appendChild(document.createTextNode(text.slice(at, hit)));');
        js.push('    const mark = document.createElement("mark");');
        js.push('    mark.textContent = text.slice(hit, hit + needle.length);');
        js.push('    parent.appendChild(mark);');
        js.push('    at = hit + needle.length;');
        js.push('  }');
        js.push('}');
      }
      // list rendering part
      js.push('// part: list');
      js.push('function renderList() {');
      js.push('  const wrap = $("list");');
      js.push('  wrap.innerHTML = "";');
      js.push('  const all = visibleItems();');
      js.push('  $("count").textContent = all.length + " " + L.count;');
      if (has('pagination')) {
        js.push('  const pages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));');
        js.push('  if (page > pages) page = pages;');
        js.push('  const list = all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);');
        js.push('  $("pageInfo").textContent = page + " / " + pages + " " + L.page;');
        js.push('  $("pagePrev").disabled = page <= 1;');
        js.push('  $("pageNext").disabled = page >= pages;');
      } else {
        js.push('  const list = all;');
      }
      js.push('  if (!list.length) {');
      js.push('    const empty = document.createElement("div");');
      js.push('    empty.className = "card muted";');
      js.push('    empty.textContent = items.length ? L.noMatch : L.empty;');
      js.push('    wrap.appendChild(empty);');
      js.push('    return;');
      js.push('  }');
      js.push('  const tf = titleField();');
      js.push('  for (const item of list) {');
      js.push('    const card = document.createElement("div");');
      js.push('    card.className = "card";');
      js.push('    const head = document.createElement("div");');
      js.push('    head.className = "item-head";');
      if (fields.some(f => f.id === 'done')) {
        js.push('    const check = document.createElement("input");');
        js.push('    check.type = "checkbox";');
        js.push('    check.checked = !!item.done;');
        js.push('    check.addEventListener("change", () => {');
        if (has('undo')) js.push('      pushHistory();');
        js.push('      item.done = check.checked; save(); render();');
        js.push('    });');
        js.push('    head.appendChild(check);');
      }
      js.push('    const titleEl = document.createElement("span");');
      js.push('    titleEl.className = "item-title" + (item.done ? " done-title" : "");');
      if (has('searchHighlight'))
        js.push('    appendHighlighted(titleEl, String(item[tf.id] ?? ""));');
      else
        js.push('    titleEl.textContent = String(item[tf.id] ?? "");');
      js.push('    head.appendChild(titleEl);');
      if (fields.some(f => f.id === 'rating')) {
        js.push('    const starEl = document.createElement("span");');
        js.push('    starEl.className = "stars";');
        js.push('    starEl.textContent = stars(item.rating);');
        js.push('    head.appendChild(starEl);');
      }
      if (filterField) {
        js.push('    const chipText = String(item[' + jsStr(filterField.id) + '] ?? "");');
        js.push('    if (chipText) { const chip = document.createElement("span"); chip.className = "chip"; chip.textContent = chipText; head.appendChild(chip); }');
      }
      js.push('    card.appendChild(head);');
      js.push('    for (const f of FIELDS) {');
      js.push('      if (f.id === tf.id || f.type === "checkbox" || f.type === "rating" || f.type === "image") continue;');
      js.push('      const v = fmtValue(f, item[f.id]);');
      js.push('      if (!v) continue;');
      js.push('      const row = document.createElement("div");');
      js.push('      row.className = "muted";');
      if (has('searchHighlight'))
        js.push('      appendHighlighted(row, f.label + ": " + v);');
      else
        js.push('      row.textContent = f.label + ": " + v;');
      js.push('      card.appendChild(row);');
      js.push('    }');
      if (fields.some(f => f.type === 'image')) {
        js.push('    if (item.image) {');
        js.push('      const img = document.createElement("img");');
        js.push('      img.className = "item-img";');
        js.push('      img.src = item.image;');
        js.push('      img.alt = "";');
        js.push('      card.appendChild(img);');
        js.push('    }');
      }
      js.push('    const actions = document.createElement("div");');
      js.push('    actions.className = "row";');
      js.push('    actions.style.marginTop = "10px";');
      js.push('    const editBtn = document.createElement("button");');
      js.push('    editBtn.className = "ghost";');
      js.push('    editBtn.textContent = L.edit;');
      js.push('    editBtn.addEventListener("click", () => startEdit(item.id));');
      js.push('    const delBtn = document.createElement("button");');
      js.push('    delBtn.className = "ghost";');
      js.push('    delBtn.textContent = L.del;');
      js.push('    delBtn.addEventListener("click", () => {');
      if (has('confirmDelete'))
        js.push('      if (!confirm(L.confirmDelete)) return;');
      if (has('undo')) js.push('      pushHistory();');
      js.push('      items = items.filter((it) => it.id !== item.id);');
      js.push('      save(); render();');
      js.push('    });');
      js.push('    actions.appendChild(editBtn);');
      js.push('    actions.appendChild(delBtn);');
      js.push('    card.appendChild(actions);');
      js.push('    wrap.appendChild(card);');
      js.push('  }');
      js.push('}');
      // stats / streak / progress parts
      if (has('stats') || has('streak') || has('progressBar')) {
        js.push('// part: stats');
        js.push('function renderStats() {');
        js.push('  const wrap = $("stats");');
        js.push('  wrap.innerHTML = "";');
        js.push('  const addStat = (text) => { const s = document.createElement("span"); s.textContent = text; wrap.appendChild(s); };');
        js.push('  addStat(items.length + " " + L.count);');
        for (const nf of numericFields) {
          js.push('  { const vals = items.map((it) => Number(it[' + jsStr(nf.id) +
            '])).filter((v) => Number.isFinite(v));');
          js.push('    if (vals.length) { const sum = vals.reduce((a, b) => a + b, 0);');
          js.push('      addStat(' + jsStr(nf.label[spec.lang] || nf.label.ja) +
            ' + " " + L.total + " " + sum.toLocaleString() + ' + jsStr(nf.unit || '') +
            ' + " / " + L.average + " " + (Math.round(sum / vals.length * 10) / 10).toLocaleString() + ' +
            jsStr(nf.unit || '') + '); } }');
        }
        if (has('streak') && dateField) {
          js.push('  // part: streak');
          js.push('  { const days = new Set(items.map((it) => it[' +
            jsStr(dateField.id) + ']).filter(Boolean));');
          js.push('    const keyOf = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");');
          js.push('    const cursor = new Date();');
          js.push('    if (!days.has(keyOf(cursor))) cursor.setDate(cursor.getDate() - 1);');
          js.push('    let streak = 0;');
          js.push('    while (days.has(keyOf(cursor))) { streak++; cursor.setDate(cursor.getDate() - 1); }');
          js.push('    addStat(L.streak + " " + streak + " " + L.days); }');
        }
        if (has('progressBar')) {
          js.push('  // part: progressBar');
          if (fields.some(f => f.id === 'done')) {
            js.push('  const ratio = items.length ? items.filter((it) => it.done).length / items.length : 0;');
          } else {
            js.push('  const ratio = 0;');
          }
          js.push('  $("progressFill").style.width = Math.round(ratio * 100) + "%";');
          js.push('  addStat(L.doneRatio + " " + Math.round(ratio * 100) + "%");');
        }
        js.push('}');
      }
      // chart parts (canvas bar charts, drawn by hand)
      const chartFn = (canvasId, heading) => {
        js.push('function drawBars(canvasId, labels, values) {');
        js.push('  const canvas = $(canvasId);');
        js.push('  if (!canvas || !canvas.getContext) return;');
        js.push('  const ctx = canvas.getContext("2d");');
        js.push('  const W = canvas.width, H = canvas.height;');
        js.push('  ctx.clearRect(0, 0, W, H);');
        js.push('  const max = Math.max(1, ...values);');
        js.push('  const slot = W / Math.max(1, labels.length);');
        js.push('  const barW = Math.min(48, slot * 0.55);');
        js.push('  ctx.font = "13px system-ui, sans-serif";');
        js.push('  labels.forEach((label, i) => {');
        js.push('    const h = (values[i] / max) * (H - 64);');
        js.push('    const x = i * slot + slot / 2;');
        js.push('    ctx.fillStyle = "#1e3a7a";');
        js.push('    ctx.fillRect(x - barW / 2, H - 34 - h, barW, h);');
        js.push('    ctx.fillStyle = "#6a707c";');
        js.push('    ctx.textAlign = "center";');
        js.push('    ctx.fillText(label, x, H - 14);');
        js.push('    if (values[i]) ctx.fillText(String(Math.round(values[i] * 10) / 10), x, H - 40 - h);');
        js.push('  });');
        js.push('  ctx.strokeStyle = "#c6cad2";');
        js.push('  ctx.beginPath(); ctx.moveTo(0, H - 34); ctx.lineTo(W, H - 34); ctx.stroke();');
        js.push('}');
      };
      if (has('chartMonthly') || has('chartCategory')) chartFn();
      if (has('chartMonthly')) {
        const nf = numericFields[0];
        js.push('// part: chartMonthly');
        js.push('function renderMonthlyChart() {');
        js.push('  const labels = []; const values = [];');
        js.push('  const now = new Date();');
        js.push('  for (let i = 5; i >= 0; i--) {');
        js.push('    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);');
        js.push('    const key = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");');
        js.push('    labels.push((d.getMonth() + 1) + ' +
          jsStr(spec.lang === 'en' ? '' : '月') + ');');
        if (dateField && nf) {
          js.push('    values.push(items.filter((it) => String(it[' +
            jsStr(dateField.id) + '] ?? "").startsWith(key))' +
            '.reduce((s, it) => s + (Number(it[' + jsStr(nf.id) + ']) || 0), 0));');
        } else if (dateField) {
          js.push('    values.push(items.filter((it) => String(it[' +
            jsStr(dateField.id) + '] ?? "").startsWith(key)).length);');
        } else {
          js.push('    values.push(0);');
        }
        js.push('  }');
        js.push('  drawBars("monthlyChart", labels, values);');
        js.push('}');
      }
      if (has('chartCategory') && filterField) {
        const nf = numericFields[0];
        js.push('// part: chartCategory');
        js.push('function renderCategoryChart() {');
        js.push('  const groups = {};');
        js.push('  for (const it of items) {');
        js.push('    const key = String(it[' + jsStr(filterField.id) + '] ?? "").trim() || "-";');
        js.push('    groups[key] = (groups[key] || 0) + ' +
          (nf ? '(Number(it[' + jsStr(nf.id) + ']) || 0)' : '1') + ';');
        js.push('  }');
        js.push('  const entries = Object.entries(groups).sort((a, b) => b[1] - a[1]).slice(0, 8);');
        js.push('  drawBars("categoryChart", entries.map((e) => e[0]), entries.map((e) => e[1]));');
        js.push('}');
      }
      if (has('calendar') && dateField) {
        js.push('// part: calendar');
        js.push('function renderCalendar() {');
        js.push('  const wrap = $("calendar");');
        js.push('  wrap.innerHTML = "";');
        js.push('  const year = calCursor.getFullYear();');
        js.push('  const month = calCursor.getMonth();');
        js.push('  $("calTitle").textContent = year + "-" + String(month + 1).padStart(2, "0");');
        js.push('  const counts = {};');
        js.push('  for (const it of items) { const d = it[' + jsStr(dateField.id) +
          ']; if (d) counts[d] = (counts[d] || 0) + 1; }');
        js.push('  const first = new Date(year, month, 1).getDay();');
        js.push('  const lastDate = new Date(year, month + 1, 0).getDate();');
        js.push('  const todayKey = new Date().toISOString().slice(0, 10);');
        js.push('  for (let i = 0; i < first; i++) wrap.appendChild(document.createElement("span"));');
        js.push('  for (let day = 1; day <= lastDate; day++) {');
        js.push('    const key = year + "-" + String(month + 1).padStart(2, "0") + "-" + String(day).padStart(2, "0");');
        js.push('    const cell = document.createElement("button");');
        js.push('    cell.type = "button";');
        js.push('    cell.className = "cal-cell" + (key === todayKey ? " today" : "");');
        js.push('    cell.textContent = String(day);');
        js.push('    if (counts[key]) { const dot = document.createElement("div"); dot.className = "cal-dot"; dot.textContent = "●".repeat(Math.min(3, counts[key])); cell.appendChild(dot); }');
        js.push('    cell.addEventListener("click", () => { calDay = calDay === key ? "" : key; render(); });');
        js.push('    wrap.appendChild(cell);');
        js.push('  }');
        js.push('}');
      }
      if (has('reminder')) {
        js.push('// part: reminder (Notification needs the user to grant permission)');
        js.push('function renderReminder() {');
        js.push('  const banner = $("reminder");');
        js.push('  const today = new Date().toISOString().slice(0, 10);');
        const dueId = fields.some(f => f.id === 'dueDate') ? 'dueDate'
          : (dateField ? dateField.id : null);
        if (dueId) {
          js.push('  const due = items.filter((it) => it[' + jsStr(dueId) +
            '] && it[' + jsStr(dueId) + '] <= today && !it.done);');
          js.push('  if (!due.length) { banner.style.display = "none"; return; }');
          js.push('  banner.style.display = "block";');
          js.push('  banner.textContent = L.reminderDue + ": " + due.length + " " + L.count;');
        } else {
          js.push('  banner.style.display = "none";');
        }
        js.push('}');
      }
      // form part: inputs are built from the field parts
      js.push('// part: form');
      js.push('const inputs = {};');
      js.push('function buildForm() {');
      js.push('  const form = $("itemForm");');
      js.push('  form.innerHTML = "";');
      js.push('  for (const f of FIELDS) {');
      js.push('    const wrap = document.createElement("div");');
      js.push('    wrap.className = "field";');
      js.push('    const label = document.createElement("label");');
      js.push('    label.textContent = f.label + (f.unit ? " (" + f.unit + ")" : "");');
      js.push('    wrap.appendChild(label);');
      js.push('    let input;');
      js.push('    if (f.type === "textarea") { input = document.createElement("textarea"); }');
      js.push('    else if (f.type === "select" || f.type === "rating") {');
      js.push('      input = document.createElement("select");');
      js.push('      const opts = f.type === "rating" ? ["0", "1", "2", "3", "4", "5"] : f.options;');
      js.push('      for (const opt of opts) { const o = document.createElement("option"); o.value = opt; o.textContent = f.type === "rating" ? stars(Number(opt)) : opt; input.appendChild(o); }');
      js.push('    } else {');
      js.push('      input = document.createElement("input");');
      js.push('      input.type = f.type === "image" ? "file" : f.type;');
      js.push('      if (f.type === "image") input.accept = "image/*";');
      js.push('      if (f.type === "number") input.step = "any";');
      js.push('    }');
      js.push('    input.id = "field-" + f.id;');
      js.push('    inputs[f.id] = input;');
      js.push('    wrap.appendChild(input);');
      js.push('    if (f.type === "image") { const note = document.createElement("span"); note.className = "muted"; note.textContent = L.imageNote; wrap.appendChild(note); }');
      js.push('    form.appendChild(wrap);');
      js.push('  }');
      js.push('}');
      js.push('function readForm(existing) {');
      js.push('  const item = existing ? Object.assign({}, existing) : { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), createdAt: Date.now() };');
      js.push('  for (const f of FIELDS) {');
      js.push('    const input = inputs[f.id];');
      js.push('    if (f.type === "checkbox") item[f.id] = !!input.checked;');
      js.push('    else if (f.type === "number" || f.type === "rating") item[f.id] = input.value === "" ? "" : Number(input.value);');
      js.push('    else if (f.type === "image") { if (input.dataset && input.dataset.dataUrl) item[f.id] = input.dataset.dataUrl; }');
      js.push('    else item[f.id] = input.value.trim();');
      js.push('  }');
      js.push('  return item;');
      js.push('}');
      js.push('function clearForm() {');
      js.push('  for (const f of FIELDS) {');
      js.push('    const input = inputs[f.id];');
      js.push('    if (f.type === "checkbox") input.checked = false;');
      js.push('    else if (f.type === "date") input.value = new Date().toISOString().slice(0, 10);');
      js.push('    else if (f.type === "rating") input.value = "0";');
      js.push('    else if (f.type === "select") input.value = f.options[0] || "";');
      js.push('    else { input.value = ""; if (input.dataset) delete input.dataset.dataUrl; }');
      js.push('  }');
      js.push('  editingId = null;');
      js.push('  $("submitBtn").textContent = L.add;');
      js.push('  $("cancelEditBtn").style.display = "none";');
      js.push('  $("formError").textContent = "";');
      js.push('}');
      js.push('function startEdit(id) {');
      js.push('  const item = items.find((it) => it.id === id);');
      js.push('  if (!item) return;');
      js.push('  editingId = id;');
      js.push('  for (const f of FIELDS) {');
      js.push('    const input = inputs[f.id];');
      js.push('    if (f.type === "checkbox") input.checked = !!item[f.id];');
      js.push('    else if (f.type !== "image") input.value = item[f.id] ?? "";');
      js.push('  }');
      js.push('  $("submitBtn").textContent = L.update;');
      js.push('  $("cancelEditBtn").style.display = "";');
      js.push('}');
      js.push('function submitForm() {');
      js.push('  const existing = editingId ? items.find((it) => it.id === editingId) : null;');
      js.push('  const item = readForm(existing);');
      js.push('  for (const f of FIELDS) {');
      js.push('    if (f.required && (item[f.id] === "" || item[f.id] === undefined)) {');
      js.push('      $("formError").textContent = f.label + " " + L.required;');
      js.push('      return;');
      js.push('    }');
      js.push('  }');
      if (has('undo')) js.push('  pushHistory();');
      js.push('  if (existing) items = items.map((it) => it.id === item.id ? item : it);');
      js.push('  else items.push(item);');
      js.push('  save(); clearForm(); render();');
      js.push('}');
      if (fields.some(f => f.type === 'image')) {
        js.push('// part: imageAttach (FileReader -> data URL; large images can exceed the localStorage quota)');
        js.push('function wireImageInputs() {');
        js.push('  for (const f of FIELDS) {');
        js.push('    if (f.type !== "image") continue;');
        js.push('    const input = inputs[f.id];');
        js.push('    input.addEventListener("change", () => {');
        js.push('      const file = input.files && input.files[0];');
        js.push('      if (!file) return;');
        js.push('      const reader = new FileReader();');
        js.push('      reader.onload = () => { input.dataset.dataUrl = String(reader.result); };');
        js.push('      reader.readAsDataURL(file);');
        js.push('    });');
        js.push('  }');
        js.push('}');
      }
      if (has('categoryFilter') && filterField) {
        js.push('function syncFilterOptions() {');
        js.push('  const select = $("filter");');
        js.push('  const current = select.value;');
        js.push('  const values = [...new Set(items.flatMap((it) => String(it[' +
          jsStr(filterField.id) + '] ?? "").split(",").map((s) => s.trim()).filter(Boolean)))].sort();');
        js.push('  select.innerHTML = "";');
        js.push('  const all = document.createElement("option");');
        js.push('  all.value = ""; all.textContent = L.all;');
        js.push('  select.appendChild(all);');
        js.push('  for (const v of values) { const o = document.createElement("option"); o.value = v; o.textContent = v; select.appendChild(o); }');
        js.push('  select.value = values.includes(current) ? current : "";');
        js.push('}');
      }
      // csv / json / share parts
      if (has('csvExport') || has('csvImport')) {
        js.push('function csvCell(v) { return "\\"" + String(v ?? "").replace(/"/g, "\\"\\"") + "\\""; }');
      }
      if (has('csvExport')) {
        js.push('// part: csvExport');
        js.push('function exportCsv() {');
        js.push('  const head = FIELDS.map((f) => f.label).join(",");');
        js.push('  const rows = items.map((it) => FIELDS.map((f) => csvCell(it[f.id])).join(","));');
        js.push('  download(new Blob(["\\ufeff" + head + "\\n" + rows.join("\\n")], { type: "text/csv" }), STORAGE_KEY + ".csv");');
        js.push('}');
      }
      if (has('csvImport')) {
        js.push('// part: csvImport');
        js.push('function parseCsv(text) {');
        js.push('  const rows = []; let row = []; let cell = ""; let quoted = false;');
        js.push('  for (let i = 0; i < text.length; i++) {');
        js.push('    const c = text[i];');
        js.push('    if (quoted) {');
        js.push('      if (c === "\\"" && text[i + 1] === "\\"") { cell += "\\""; i++; }');
        js.push('      else if (c === "\\"") quoted = false;');
        js.push('      else cell += c;');
        js.push('    } else if (c === "\\"") quoted = true;');
        js.push('    else if (c === ",") { row.push(cell); cell = ""; }');
        js.push('    else if (c === "\\n") { row.push(cell); rows.push(row); row = []; cell = ""; }');
        js.push('    else if (c !== "\\r") cell += c;');
        js.push('  }');
        js.push('  if (cell || row.length) { row.push(cell); rows.push(row); }');
        js.push('  return rows.filter((r) => r.some((c) => c !== ""));');
        js.push('}');
        js.push('function importCsv(text) {');
        js.push('  const rows = parseCsv(text.replace(/^\\ufeff/, ""));');
        js.push('  if (rows.length < 2) return;');
        js.push('  const head = rows[0].map((h) => h.trim());');
        js.push('  const colField = head.map((h) => FIELDS.find((f) => f.label === h || f.id === h));');
        if (has('undo')) js.push('  pushHistory();');
        js.push('  for (const row of rows.slice(1)) {');
        js.push('    const item = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), createdAt: Date.now() };');
        js.push('    colField.forEach((f, i) => {');
        js.push('      if (!f) return;');
        js.push('      item[f.id] = (f.type === "number" || f.type === "rating") ? Number(row[i]) || "" : (row[i] ?? "");');
        js.push('    });');
        js.push('    items.push(item);');
        js.push('  }');
        js.push('  save(); render();');
        js.push('}');
      }
      if (has('csvExport') || has('jsonBackup')) {
        js.push('function download(blob, name) {');
        js.push('  const a = document.createElement("a");');
        js.push('  a.href = URL.createObjectURL(blob);');
        js.push('  a.download = name;');
        js.push('  a.click();');
        js.push('  URL.revokeObjectURL(a.href);');
        js.push('}');
      }
      if (has('timer')) {
        js.push('// part: timer');
        js.push('let timerLeft = 25 * 60; let timerId = null;');
        js.push('function drawTimer() {');
        js.push('  const m = Math.floor(timerLeft / 60); const s = timerLeft % 60;');
        js.push('  $("timerText").textContent = String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");');
        js.push('}');
        js.push('function stopTimer() { if (timerId) clearInterval(timerId); timerId = null; }');
      }
      // render + wiring
      js.push('function render() {');
      if (has('categoryFilter') && filterField) js.push('  syncFilterOptions();');
      js.push('  renderList();');
      if (has('stats') || has('streak') || has('progressBar')) js.push('  renderStats();');
      if (has('chartMonthly')) js.push('  renderMonthlyChart();');
      if (has('chartCategory') && filterField) js.push('  renderCategoryChart();');
      if (has('calendar') && dateField) js.push('  renderCalendar();');
      if (has('reminder')) js.push('  renderReminder();');
      js.push('}');
      js.push('buildForm();');
      if (fields.some(f => f.type === 'image')) js.push('wireImageInputs();');
      js.push('clearForm();');
      js.push('$("submitBtn").addEventListener("click", submitForm);');
      js.push('$("cancelEditBtn").addEventListener("click", clearForm);');
      if (has('search'))
        js.push('$("search").addEventListener("input", () => { ' +
          (has('pagination') ? 'page = 1; ' : '') + 'renderList(); });');
      if (has('categoryFilter') && filterField)
        js.push('$("filter").addEventListener("change", () => { ' +
          (has('pagination') ? 'page = 1; ' : '') + 'renderList(); });');
      if (has('sort'))
        js.push('$("sort").addEventListener("change", renderList);');
      if (has('darkMode')) {
        js.push('// part: darkMode');
        js.push('if (localStorage.getItem(STORAGE_KEY + "-theme") === "dark") document.body.classList.add("dark");');
        js.push('$("darkBtn").addEventListener("click", () => {');
        js.push('  const dark = document.body.classList.toggle("dark");');
        js.push('  localStorage.setItem(STORAGE_KEY + "-theme", dark ? "dark" : "light");');
        js.push('  $("darkBtn").textContent = dark ? L.light : L.dark;');
        js.push('});');
      }
      if (has('undo')) {
        js.push('$("undoBtn").addEventListener("click", undo);');
        js.push('syncUndo();');
      }
      if (has('share')) {
        js.push('// part: share (Web Share API, clipboard fallback)');
        js.push('$("shareBtn").addEventListener("click", async () => {');
        js.push('  const tf = titleField();');
        js.push('  const text = items.map((it) => String(it[tf.id] ?? "")).join("\\n");');
        js.push('  if (navigator.share) { try { await navigator.share({ title: document.title, text }); } catch (e) { /* user cancelled */ } }');
        js.push('  else if (navigator.clipboard) { await navigator.clipboard.writeText(text); $("shareBtn").textContent = L.copied; }');
        js.push('});');
      }
      if (has('print'))
        js.push('$("printBtn").addEventListener("click", () => window.print());');
      if (has('csvExport'))
        js.push('$("csvBtn").addEventListener("click", exportCsv);');
      if (has('csvImport')) {
        js.push('$("csvFile").addEventListener("change", async () => {');
        js.push('  const file = $("csvFile").files && $("csvFile").files[0];');
        js.push('  if (file) importCsv(await file.text());');
        js.push('});');
      }
      if (has('jsonBackup')) {
        js.push('// part: jsonBackup');
        js.push('$("jsonBtn").addEventListener("click", () => {');
        js.push('  download(new Blob([JSON.stringify(items, null, 2)], { type: "application/json" }), STORAGE_KEY + ".json");');
        js.push('});');
        js.push('$("jsonFile").addEventListener("change", async () => {');
        js.push('  const file = $("jsonFile").files && $("jsonFile").files[0];');
        js.push('  if (!file) return;');
        js.push('  try {');
        js.push('    const data = JSON.parse(await file.text());');
        js.push('    if (Array.isArray(data)) {');
        if (has('undo')) js.push('      pushHistory();');
        js.push('      items = data; save(); render();');
        js.push('    }');
        js.push('  } catch (e) { /* invalid backup file */ }');
        js.push('});');
      }
      if (has('pagination')) {
        js.push('// part: pagination');
        js.push('$("pagePrev").addEventListener("click", () => { if (page > 1) { page--; renderList(); } });');
        js.push('$("pageNext").addEventListener("click", () => { page++; renderList(); });');
      }
      if (has('calendar') && dateField) {
        js.push('$("calPrev").addEventListener("click", () => { calCursor.setMonth(calCursor.getMonth() - 1); renderCalendar(); });');
        js.push('$("calNext").addEventListener("click", () => { calCursor.setMonth(calCursor.getMonth() + 1); renderCalendar(); });');
      }
      if (has('timer')) {
        js.push('$("timerStart").addEventListener("click", () => {');
        js.push('  stopTimer();');
        js.push('  if (timerLeft <= 0) timerLeft = Math.max(1, Number($("timerMin").value) || 25) * 60;');
        js.push('  timerId = setInterval(() => {');
        js.push('    timerLeft--; drawTimer();');
        js.push('    if (timerLeft <= 0) {');
        js.push('      stopTimer();');
        js.push('      document.title = L.timerDone;');
        if (has('reminder'))
          js.push('      if (window.Notification && Notification.permission === "granted") new Notification(L.timerDone);');
        js.push('    }');
        js.push('  }, 1000);');
        js.push('});');
        js.push('$("timerPause").addEventListener("click", stopTimer);');
        js.push('$("timerReset").addEventListener("click", () => { stopTimer(); timerLeft = Math.max(1, Number($("timerMin").value) || 25) * 60; drawTimer(); });');
        js.push('drawTimer();');
      }
      if (has('reminder')) {
        js.push('$("notifyBtn").addEventListener("click", async () => {');
        js.push('  // Notification requires explicit user permission');
        js.push('  if (window.Notification) await Notification.requestPermission();');
        js.push('});');
      }
      if (has('keyboard')) {
        js.push('// part: keyboard');
        js.push('document.addEventListener("keydown", (e) => {');
        js.push('  const tag = (e.target && e.target.tagName) || "";');
        js.push('  const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";');
        if (has('search'))
          js.push('  if (e.key === "/" && !typing) { e.preventDefault(); $("search").focus(); }');
        js.push('  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submitForm(); }');
        js.push('  if (e.key === "Escape") clearForm();');
        if (has('undo'))
          js.push('  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !typing) { e.preventDefault(); undo(); }');
        js.push('});');
      }
      js.push('render();');
      const html = [
        '<!DOCTYPE html>',
        '<html lang="' + (spec.lang === 'en' ? 'en' : 'ja') + '">',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        '<title>' + escHtml(spec.title) + '</title>',
        '<style>',
        css.join('\n'),
        '</style>',
        '</head>',
        '<body>',
        body.join('\n'),
        '<script>',
        js.join('\n'),
        '<\/script>',
        '</body>',
        '</html>',
      ].join('\n');
      return html;
    }
    function tryAppAssembly(text, lang, trace, params, best) {
      if (!packAppBuilders.length) return null;
      if (params.lang && params.lang !== 'html' && params.lang !== 'javascript')
        return null;
      if (/react|vue|svelte|next\.?js|peerjs|webrtc|\bp2p\b/i.test(text))
        return null;
      if (best && APP_SPECIAL_PATTERNS.has(best.pat.id) &&
          (best.pat.priority || 0) >= 15)
        return null;
      const spec = parseAppSpec(text, lang, trace);
      if (!spec) return null;
      state.lastAppSpec = { title: spec.title, storageKey: spec.storageKey,
        lang: spec.lang, fieldIds: spec.fields.map(f => f.id),
        featureIds: [...spec.features] };
      const html = assembleAppHtml(spec);
      const fieldNames = spec.fields
        .map(f => f.label[lang] || f.label.ja || f.id);
      trace.steps.push('アプリを部品から組み立てた：項目[' +
        spec.fields.map(f => f.id).join(', ') + '] 機能[' +
        [...spec.features].join(', ') + ']');
      const intro = lang === 'en'
        ? pick(['Here you go.', 'Sure — assembled from parts.'], text + 'appintro')
        : pick(['書いたよ。', 'はい、部品を組み立てた。'], text + 'appintro');
      const explain = lang === 'en'
        ? 'Assembled from parts, not a fixed template. Fields: ' +
          fieldNames.join(', ') + '. Parts: ' +
          spec.featureLabels.join(', ') +
          '. Data is saved in localStorage; ask for more parts (search, chart, dark mode, CSV...) and they get assembled in.'
        : '完成形テンプレじゃなく、部品を組み立てて作ったよ。項目は' +
          fieldNames.join('、') + '。入れた部品は' +
          spec.featureLabels.join('、') +
          '。データはlocalStorageに保存される。検索やグラフやダークモードみたいな部品を足して頼めば、その分も組み込まれる。';
      const declared = new Set([...spec.features].flatMap(id =>
        id === 'chartMonthly' ? ['chart', 'monthly-chart']
        : id === 'chartCategory' ? ['chart']
        : id === 'storage' ? ['localstorage']
        : id === 'progressBar' ? ['progress']
        : id === 'csvExport' ? ['csv-export']
        : id === 'darkMode' ? ['dark-mode']
        : [id]));
      const unmet = unmetFeatures(text, { features: [...declared],
        template: html, files: [], explain: { ja: '', en: '' } });
      let note = '';
      if (unmet.length) {
        trace.steps.push('組み立て部品に無い機能を明示した：' +
          unmet.map(u => u.id).join(', '));
        note = lang === 'en'
          ? '\n\nHonest note: I do not have a part for ' +
            unmet.map(u => u.enLabel).join(', ') +
            ' yet, so that part is not included.'
          : '\n\n正直に言うと、頼まれた' +
            unmet.map(u => u.jaLabel).join('、') +
            'の部品はまだ持っていないので、そこは入っていない。';
      }
      return { intent: 'code', confidence: unmet.length ? 0.8 : 0.92,
        verify: null,
        text: intro + '\n\n```html\n' + html + '\n```\n\n' + explain + note };
    }
    // Follow-up edits to the last assembled app: 「検索も付けて」
    // 「ダークモードにして」「グラフは外して」mutate the remembered
    // spec and reassemble, so generation becomes a conversation.
    function tryAppEdit(text, lang, trace) {
      const prev = state.lastAppSpec;
      if (!prev || !packAppBuilders.length) return null;
      lang = prev.lang || lang;
      if (/アプリを?(作って|書いて)|新しいアプリ|別のアプリ/.test(text))
        return null;
      const editLike = /\b(add|remove|drop|include|without|also)\b/i.test(text) ||
        /(付けて|つけて|追加|入れて|足して|外して|消して|削除|なしで|にして|ほしい|欲しい)/.test(text);
      if (!editLike) return null;
      const ab = mergedAppBuilder();
      const spaced = normSpaced(text);
      const fieldById = new Map(ab.fields.map(f => [f.id, f]));
      const featureById = new Map(ab.features.map(f => [f.id, f]));
      const fieldIds = new Set(prev.fieldIds);
      const featureIds = new Set(prev.featureIds);
      const added = [], removed = [], already = [];
      const labelOf = (def) => def.label[lang] || def.label.ja || def.id;
      for (const f of ab.features) {
        if (f.base) continue;
        const stem = String(f.label.ja || '').replace(/（.*$/, '');
        if (partNegated(f.triggers, spaced) ||
            (stem.length >= 2 && new RegExp(stem +
              '(は|を)?(なし|外して|不要|いらない|消して|削除)').test(text))) {
          if (featureIds.delete(f.id)) removed.push(labelOf(f));
        } else if (partMentioned(f.triggers, spaced)) {
          if (featureIds.has(f.id)) already.push(labelOf(f));
          else { featureIds.add(f.id); added.push(labelOf(f)); }
        }
      }
      for (const f of ab.fields) {
        if (partNegated(f.triggers, spaced)) {
          if (fieldIds.delete(f.id)) removed.push(labelOf(f));
        } else if (partMentioned(f.triggers, spaced)) {
          if (fieldIds.has(f.id)) already.push(labelOf(f));
          else { fieldIds.add(f.id); added.push(labelOf(f)); }
        }
      }
      if (!added.length && !removed.length && !already.length) return null;
      if (featureIds.has('searchHighlight')) featureIds.add('search');
      if (featureIds.has('chartMonthly') || featureIds.has('calendar') ||
          featureIds.has('streak')) fieldIds.add('date');
      if (featureIds.has('reminder')) fieldIds.add('dueDate');
      if (featureIds.has('progressBar')) fieldIds.add('done');
      if (featureIds.has('categoryFilter') && !fieldIds.has('category') &&
          !fieldIds.has('tags')) fieldIds.add('category');
      const order = new Map(ab.fields.map((f, i) => [f.id, i]));
      const fields = [...fieldIds].map(id => fieldById.get(id)).filter(Boolean)
        .sort((a, b) => (order.get(a.id) || 0) - (order.get(b.id) || 0));
      if (!fields.length) return null;
      const spec = { title: prev.title, storageKey: prev.storageKey,
        lang: prev.lang, fields, features: featureIds,
        featureLabels: [...featureIds].map(id => featureById.get(id))
          .filter(Boolean).map(labelOf) };
      state.lastAppSpec = { title: spec.title, storageKey: spec.storageKey,
        lang: spec.lang, fieldIds: fields.map(f => f.id),
        featureIds: [...featureIds] };
      const html = assembleAppHtml(spec);
      trace.steps.push('直前のアプリを編集した：追加[' + added.join(', ') +
        '] 削除[' + removed.join(', ') + ']');
      const changeText = lang === 'en'
        ? [added.length ? 'Added: ' + added.join(', ') + '.' : '',
           removed.length ? 'Removed: ' + removed.join(', ') + '.' : '',
           already.length && !added.length && !removed.length
             ? already.join(', ') + ' is already in there.' : '']
            .filter(Boolean).join(' ')
        : [added.length ? added.join('、') + 'を足したよ。' : '',
           removed.length ? removed.join('、') + 'を外したよ。' : '',
           already.length && !added.length && !removed.length
             ? already.join('、') + 'はもう入ってるよ。' : '']
            .filter(Boolean).join('');
      const intro = lang === 'en' ? 'Updated it.' : '直したよ。';
      const explain = lang === 'en'
        ? changeText + ' Parts now: ' + spec.featureLabels.join(', ') +
          '. Saved data keeps working because the storage key is unchanged.'
        : changeText + '今の部品は' + spec.featureLabels.join('、') +
          '。保存先は同じだから、入れてたデータもそのまま使える。';
      return { intent: 'code', confidence: 0.92, verify: null,
        text: intro + '\n\n```html\n' + html + '\n```\n\n' + explain };
    }
    function tryCodeGen(text, lang, trace) {
      // Music production phrasing (「キックの作り方」) is not a code
      // request unless code vocabulary is actually present.
      if (/(キック|スネア|ハイハット|シンセ|ベースライン|ミックス|マスタリング|コード進行|サイドチェイン|曲の構成|曲構成|グルーヴ|メロディ|ドラムパターン|チューニング)/.test(text) &&
          !/(プログラム|関数|html|javascript|typescript|python|react|コードを書|コードの例)/i.test(text))
        return null;
      // English music-production questions ("how do I make a bassline
      // groove more?") are not code requests just because they start
      // with "how do I".
      if (/\b(bassline|kick drum|snare|hi-hat|groove|mixing|mastering|chord progression|sidechain|synth|drum pattern|melody|song structure|tuning (a|the) kick)\b/i.test(text) &&
          !/\b(javascript|typescript|python|html|css|code|function|app|program|script|api|react)\b/i.test(text))
        return null;
      const edited = tryAppEdit(text, lang, trace);
      if (edited) return edited;
      if (!isCodeRequest(text, lang)) return null;
      const params = codeParams(text);
      let best = bestPackPattern(text, params);
      // A generic skeleton must not pose as a specific app: when the
      // request names an app or a feature the skeleton does not have,
      // drop it and let the honest no-pattern path answer instead.
      // A named app (将棋アプリ, メモアプリ...) that the skeleton does
      // not contain is a specific request, not a skeleton request.
      const appNoun = text.match(/([一-龥ァ-ヶー]{2,12}|[A-Za-z]{3,})アプリ/);
      const specificApp = appNoun &&
        !/単一|サンプル|雛形|web|html/i.test(appNoun[1]) &&
        !(best && (best.pat.template || '').includes(appNoun[1]));
      if (best && (best.pat.tags || []).includes('generic-scaffold') &&
          (unmetFeatures(text, best.pat).length || specificApp ||
           /メモ|クイズ|家計簿|カウンタ|チャット|ゲーム|タイマー|カレンダー|todo|ダッシュボード|エディタ/i.test(text))) {
        trace.steps.push('汎用雛形が依頼の仕様を満たさないため、充足したふりをせず外した');
        best = null;
      }
      const intro = lang === 'en'
        ? pick(['Here you go.', 'Sure — here is a clean version.', 'This should do it.', 'Got it, try this.'], text + 'codeintro')
        : pick(['書いたよ。', 'はい、こんな感じ。', 'これでどうかな。', 'うん、書けた。'], text + 'codeintro');
      const emitPattern = (pat) => {
        const out = renderPackPattern(pat, params, lang);
        trace.steps.push(`パックのパターン「${pat.id}」（${pat.lang}）にパラメータを埋め込んで生成した`);
        if (out.verify)
          trace.steps.push(`実行検証可能：${out.verify.call} が ${JSON.stringify(out.verify.expect)} になるはず。UI側Workerで実際に実行して結果を表示する`);
        const body = out.files && out.files.length
          ? out.files.map(f =>
              `**${f.path}**\n\`\`\`${f.lang}\n${f.code}\n\`\`\``).join('\n\n')
          : `\`\`\`${pat.lang}\n${out.code}\n\`\`\``;
        const unmet = unmetFeatures(text, pat);
        let note = '';
        if (unmet.length) {
          trace.steps.push('依頼されたが雛形に無い機能を明示した：' +
            unmet.map(u => u.id).join(', '));
          note = lang === 'en'
            ? `\n\nHonest note: this scaffold does not include ${unmet.map(u => u.enLabel).join(', ')} yet, even though you asked for it. The rest is as requested; that part still needs adding.`
            : `\n\n正直に言うと、頼まれた${unmet.map(u => u.jaLabel).join('、')}はこの雛形にはまだ入っていない。他の部分は依頼通りだけど、そこは追加が要る。`;
        }
        return { intent: 'code', confidence: unmet.length ? 0.75 : 0.9,
          verify: out.verify,
          text: `${intro}\n\n${body}\n\n${out.explain}${note}` };
      };
      // 0a) app assembly from declarative parts beats finished CRUD
      // templates; special scaffolds (PeerJS, quiz, games...) keep theirs
      const assembled = tryAppAssembly(text, lang, trace, params, best);
      if (assembled) return assembled;
      // 0) high-priority scaffolds (apps, components) beat composition
      if (best && (best.pat.priority || 0) >= 15) return emitPattern(best.pat);
      // 1) composition from pack operations (disabled in Core-only mode)
      const composed = composePipeline(text, lang, params, trace);
      if (composed) return composed;
      // 2) declarative pack patterns, best score wins
      if (best) return emitPattern(best.pat);
      // 3) built-in pattern library (fallback; slated to move into packs)
      const expandedText = expandSynonyms(text);
      const candidates = CODE_PATTERNS.filter(pat => {
        if (!pat.keys.some(re => re.test(expandedText))) return false;
        if (params.lang && pat.lang !== params.lang &&
            !(LANG_COMPAT[params.lang] || []).includes(pat.lang)) return false;
        const out = pat.gen(params);
        return !slotMismatch(text, { id: pat.id, template: out.code,
          explain: { ja: out.ja || '', en: out.en || '' } });
      });
      let pat = null;
      if (params.lang) pat = candidates.find(c => c.lang === params.lang) || null;
      if (!pat) pat = candidates[0] || null;
      if (pat && pat.id === 'html-template' &&
          (specificApp ||
           /メモ|クイズ|家計簿|カウンタ|チャット|ゲーム|タイマー|カレンダー|todo|ダッシュボード|エディタ/i.test(text)))
        pat = null;
      trace.steps.push(`コード生成意図を検出。パターン候補${candidates.length}件` +
        (params.lang ? `、言語指定=${params.lang}` : '') +
        (params.name ? `、関数名=${params.name}` : '') +
        (params.n != null ? `、数値=${params.n}` : ''));
      if (!pat) {
        trace.steps.push('対応パターンが見つからなかったため、正直に範囲を伝えた');
        const packHint = packPatterns.length
          ? (lang === 'en'
            ? ` The inserted pack has ${packPatterns.length} patterns and ${packOps.length} composable operations; try naming the language and the job, like "write a TypeScript function that..." or "React todo app".`
            : `差し込まれているパックにはパターン${packPatterns.length}件と合成操作${packOps.length}件があるよ。「TypeScriptで〜する関数を書いて」「ReactでTodoアプリ作って」みたいに言語と仕事を指定してみて。`)
          : (lang === 'en'
            ? ' Insert the Coding pack and I can do much more.'
            : 'コーディングパックを差し込むと、できることがかなり増えるよ。');
        return { intent: 'code', confidence: 0.3, verify: null,
          text: (lang === 'en'
            ? 'I can write code from a pattern library, but I do not have a pattern for that yet. I can do things like sorting, fizzbuzz, debounce, fetch, centering a div, or a single-file HTML skeleton.'
            : 'コード生成はパターンライブラリ方式で、その依頼に対応するパターンはまだ持っていないんだ。ソート、FizzBuzz、debounce、fetch、中央寄せ、単一HTMLの雛形あたりなら書ける。') + packHint };
      }
      const out = pat.gen(params);
      trace.steps.push(`パターン「${pat.id}」（${pat.lang}）にパラメータを埋め込んで生成した`);
      if (out.verify)
        trace.steps.push(`実行検証可能：${out.verify.call} が ${JSON.stringify(out.verify.expect)} になるはず。UI側Workerで実際に実行して結果を表示する`);
      const explain = lang === 'en' ? out.en : out.ja;
      return { intent: 'code', confidence: 0.9,
        verify: out.verify ? { lang: pat.lang, code: out.code, ...out.verify } : null,
        text: `${intro}\n\n\`\`\`${pat.lang}\n${out.code}\n\`\`\`\n\n${explain}` };
    }

    // ---------- code review / error diagnosis ----------
    // Pasted code is never executed. Core guesses the language, counts the
    // structure, and matches declarative diagnostic rules from the pack
    // (innerHTML injection, missing await, CORS, common error messages...).
    function guessCodeLang(code) {
      if (/^\s*<!doctype html|<html[\s>]/i.test(code)) return 'HTML';
      if (/\bdef \w+\(|\bimport \w+|print\(|:\s*\n\s+/.test(code) &&
          !/function|const |=>/.test(code)) return 'Python';
      if (/\b(SELECT|INSERT INTO|UPDATE|DELETE FROM|CREATE TABLE)\b/i.test(code)) return 'SQL';
      if (/^#!.*\b(bash|sh)\b|\becho\b|\bfi\b/.test(code)) return 'Bash';
      if (/\bfn \w+\(|let mut|impl \w+/.test(code)) return 'Rust';
      if (/\bfunc \w+\(|package main/.test(code)) return 'Go';
      if (/:\s*(string|number|boolean)\b|interface \w+|type \w+ =/.test(code)) return 'TypeScript';
      if (/function|const |let |=>|console\./.test(code)) return 'JavaScript';
      if (/\{[\s\S]*:[\s\S]*;/.test(code) && /\.[\w-]+\s*\{/.test(code)) return 'CSS';
      return null;
    }

    // Static refactor transforms for pasted JS: a small set of safe,
    // mechanical rewrites (never executed). Each returns the rewritten
    // code plus a label, so the reply can say exactly what changed.
    function negateCond(cond) {
      let c = String(cond).trim();
      if (/^\([^()]*\)$/.test(c)) c = c.slice(1, -1).trim();
      if (/^![^=]/.test(c)) return c.slice(1).trim();
      const swaps = [['===', '!=='], ['!==', '==='], ['==', '!='],
        ['!=', '=='], ['>=', '<'], ['<=', '>'], ['>', '<='], ['<', '>=']];
      if (!/&&|\|\|/.test(c)) {
        for (const [from, to] of swaps) {
          const at = c.indexOf(from);
          if (at > 0) return c.slice(0, at) + to + c.slice(at + from.length);
        }
      }
      return `!(${c})`;
    }
    function refactorCode(src) {
      let code = String(src);
      const labels = [];
      const apply = (re, fn, label) => {
        const next = code.replace(re, fn);
        if (next !== code) { labels.push(label); code = next; }
      };
      const spacedCond = (cond) => cond.trim()
        .replace(/\s*(===|!==|==|!=|>=|<=|>|<)\s*/g, ' $1 ');
      const boolReturn = (m, cond, a, b) => a === b ? m
        : `return ${spacedCond(a === 'true' ? cond : negateCond(cond))};`;
      const condPat = '([^()]*(?:\\([^()]*\\)[^()]*)*)';
      apply(new RegExp(`if\\s*\\(${condPat}\\)\\s*\\{\\s*return\\s+(true|false)\\s*;?\\s*\\}\\s*else\\s*\\{\\s*return\\s+(true|false)\\s*;?\\s*\\}`, 'g'),
        boolReturn, 'if/elseでtrue/falseを返す形を、条件式そのもののreturnに畳んだ');
      apply(new RegExp(`if\\s*\\(${condPat}\\)\\s*return\\s+(true|false)\\s*;\\s*else\\s+return\\s+(true|false)\\s*;`, 'g'),
        boolReturn, 'if/elseでtrue/falseを返す形を、条件式そのもののreturnに畳んだ');
      apply(new RegExp(`if\\s*\\(${condPat}\\)\\s*\\{?\\s*return\\s+(true|false)\\s*;?\\s*\\}?\\s*return\\s+(true|false)\\s*;`, 'g'),
        boolReturn, 'ifでtrue/falseを返して残りで逆を返す形を、条件式そのもののreturnに畳んだ');
      apply(new RegExp(`if\\s*\\(${condPat}\\)\\s*\\{\\s*return\\s+([^;{}]+);\\s*\\}\\s*else\\s*\\{\\s*return\\s+([^;{}]+);\\s*\\}`, 'g'),
        (m, cond, a, b) => `return ${spacedCond(cond)} ? ${a.trim()} : ${b.trim()};`,
        'if/elseのreturnを三項演算子に畳んだ');
      apply(/const\s+([A-Za-z_$][\w$]*)\s*=\s*\[\]\s*;\s*for\s*\(\s*const\s+([A-Za-z_$][\w$]*)\s+of\s+([\w$.]+)\s*\)\s*\{\s*\1\.push\(([^;]+)\);\s*\}/g,
        (m, out, x, xs, expr) => `const ${out} = ${xs}.map(${x} => ${expr.trim()});`,
        'pushを繰り返すループをmapに置き換えた');
      // var -> const (or let when the name is reassigned later)
      let varChanged = false;
      code = code.replace(/\bvar\s+([A-Za-z_$][\w$]*)/g, (m, name, offset, whole) => {
        const rest = whole.slice(offset + m.length);
        const reassigned = new RegExp(
          `(?<![\\w$.])${name}\\s*(\\+\\+|--|\\+=|-=|\\*=|\\/=|%=|=(?![=>]))`).test(rest);
        varChanged = true;
        return (reassigned ? 'let ' : 'const ') + name;
      });
      if (varChanged) labels.push('varをconst/letに置き換えた（再代入がある名前はlet）');
      // == -> ===, except the deliberate == null / == undefined idiom
      apply(/(?<![=!<>])==(?!=)/g, (m, offset, whole) => {
        const around = whole.slice(Math.max(0, offset - 12), offset + 16);
        return /\b(null|undefined)\b/.test(around) ? m : '===';
      }, '緩い等号==を厳密等号===に置き換えた（== nullは意図的な形として残した）');
      // 'text' + expr + 'text' -> template literal (plain quoted parts only)
      apply(/'([^'\\$`{}]*)'\s*\+\s*([A-Za-z_$][\w$.]*)\s*\+\s*'([^'\\$`{}]*)'/g,
        (m, a, expr, b) => '`' + a + '${' + expr + '}' + b + '`',
        '文字列連結をテンプレートリテラルに置き換えた');
      apply(/"([^"\\$`{}]*)"\s*\+\s*([A-Za-z_$][\w$.]*)\s*\+\s*"([^"\\$`{}]*)"/g,
        (m, a, expr, b) => '`' + a + '${' + expr + '}' + b + '`',
        '文字列連結をテンプレートリテラルに置き換えた');
      // x = x + 1 -> x += 1 (same name both sides only)
      apply(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*=\s*\1\s*([+\-*/%])\s*([^;]+);/g,
        (m, name, op, rhs) => `${name} ${op}= ${rhs.trim()};`,
        'x = x + 値 の形を複合代入に置き換えた');
      // arr[arr.length - 1] -> arr.at(-1)
      apply(/([A-Za-z_$][\w$]*)\[\1\.length\s*-\s*1\]/g,
        (m, name) => `${name}.at(-1)`,
        '末尾要素の取得を at(-1) に置き換えた');
      // indexOf(x) !== -1 -> includes(x); === -1 -> !includes(x)
      apply(/([\w$.]+)\.indexOf\(([^()]+)\)\s*!==\s*-1/g,
        (m, obj, arg) => `${obj}.includes(${arg.trim()})`,
        'indexOfの-1比較をincludesに置き換えた');
      apply(/([\w$.]+)\.indexOf\(([^()]+)\)\s*===\s*-1/g,
        (m, obj, arg) => `!${obj}.includes(${arg.trim()})`,
        'indexOfの-1比較をincludesに置き換えた');
      return labels.length ? { code, labels: [...new Set(labels)] } : null;
    }
    // Block-by-block static explanation of pasted code: classify each
    // non-empty line by its shape. Never executes anything.
    function explainCode(subject, lang) {
      const rules = [
        [/^\s*(import|from)\s/, 'import', 'モジュールを読み込んでいる'],
        [/^\s*(export\s+)?(async\s+)?function\s+(\w+)/, 'function', '関数を定義している'],
        [/^\s*class\s+(\w+)/, 'class', 'クラスを定義している'],
        [/^\s*(const|let|var)\s+(\w+)\s*=/, 'declare', '変数を宣言して値を入れている'],
        [/^\s*if\s*\(/, 'if', '条件で処理を分けている'],
        [/^\s*(else|elif)\b/, 'else', '条件に合わなかった場合の処理'],
        [/^\s*(for|while)\b/, 'loop', '繰り返し処理'],
        [/^\s*return\b/, 'return', '値を返して関数を終えている'],
        [/await\s/, 'await', '非同期処理の完了を待っている'],
        [/\.then\s*\(/, 'then', 'Promiseが成功したときの処理をつないでいる'],
        [/\.catch\s*\(/, 'catch', 'Promiseが失敗したときの処理'],
        [/^\s*try\s*\{/, 'try', 'エラーが起きうる処理を囲んでいる'],
        [/^\s*catch\b/, 'catchBlock', 'エラーを捕まえて処理している'],
        [/fetch\s*\(/, 'fetch', 'ネットワークへリクエストを送っている'],
        [/addEventListener\s*\(/, 'listener', 'イベントが起きたときの処理を登録している'],
        [/console\.log\s*\(/, 'log', 'デバッグ用に値を出力している'],
        [/^\s*def\s+(\w+)/, 'def', '関数を定義している（Python）'],
        [/^\s*print\s*\(/, 'print', '値を出力している'],
        [/=>/, 'arrow', 'アロー関数（コールバック）'],
        [/^\s*[}\])]+;?\s*$/, 'close', 'ブロックの終わり'],
      ];
      const enLabels = { import: 'imports a module', function: 'defines a function',
        class: 'defines a class', declare: 'declares a variable',
        if: 'branches on a condition', else: 'the otherwise branch',
        loop: 'loops', return: 'returns a value and exits the function',
        await: 'waits for async work to finish',
        then: 'chains what happens when the Promise resolves',
        catch: 'handles Promise rejection',
        try: 'wraps code that may throw',
        catchBlock: 'catches and handles an error',
        fetch: 'sends a network request',
        listener: 'registers an event handler',
        log: 'prints a value for debugging',
        def: 'defines a function (Python)', print: 'prints a value',
        arrow: 'an arrow function callback', close: 'closes a block' };
      const lines = subject.split('\n');
      const out = [];
      lines.forEach((line, i) => {
        const trimmed = line.trim();
        if (!trimmed || out.length >= 14) return;
        for (const [re, key, ja] of rules) {
          if (re.test(line)) {
            out.push((lang === 'en'
              ? `- Line ${i + 1}: ${enLabels[key]}.`
              : `- ${i + 1}行目: ${ja}。`) +
              ' `' + trimmed.slice(0, 70) + '`');
            return;
          }
        }
      });
      return out;
    }
    // const declarations that are assigned to later in the same snippet.
    // A declarative detect string cannot express this (it needs the name),
    // so Core checks it structurally. Mutating a const array/object with
    // push or property writes is fine and is not flagged.
    function constReassignments(subject) {
      const out = [];
      const declRe = /\bconst\s+([A-Za-z_$][\w$]*)\s*=/g;
      let m;
      while ((m = declRe.exec(subject))) {
        const name = m[1];
        const rest = subject.slice(declRe.lastIndex);
        const assignRe = new RegExp(
          `(?<![\\w$.])${name}\\s*(\\+\\+|--|\\+=|-=|\\*=|\\/=|%=|=(?![=>]))`);
        const a = assignRe.exec(rest);
        if (a) out.push({ name, op: a[1] });
      }
      return out;
    }
    function tryCodeReview(text, lang, trace) {
      const fence = text.match(/```([a-zA-Z]*)\n?([\s\S]*?)```/);
      const code = fence ? fence[2] : null;
      const wantsReview = /説明して|解説|レビュー|直して|直し方|リファクタ|エラー|バグ|動かない|なぜ|原因|explain|review|debug|fix|refactor|what does|why does|error/i.test(text);
      const errorLike = /Traceback \(most recent call last\)|\b(TypeError|ReferenceError|SyntaxError|RangeError|IndentationError|ModuleNotFoundError|ImportError|NameError|KeyError|ValueError|AttributeError|IndexError|ZeroDivisionError|FileNotFoundError|PermissionError|RuntimeError|UnhandledPromiseRejection|NullPointerException|CORS|ECONNREFUSED|EADDRINUSE|ENOTFOUND|ETIMEDOUT|peer-unavailable|server-error|ssl-unavailable|browser-incompatible|Cannot read propert|is not a function|is not defined|Unexpected token|Maximum call stack|Maximum update depth|hydration|unique constraint|foreign key|deadlock|segmentation fault|panic:|error\[E\d+\])\b/i.test(text) ||
        /\b(404|500|502|503)\b/.test(text);
      // Inline code after a colon, or starting at the first code keyword:
      // 「このコード直して: const a = ...」 is a review request too, not
      // only fenced or multi-line pastes.
      const codeLike = (t) =>
        /(function\s+\w+|const\s+\w+|let\s+\w+|var\s+\w+|class\s+\w+|=>|;\s*\w)/.test(t);
      let inline = null;
      const colonAt = Math.max(text.lastIndexOf(':'), text.lastIndexOf('：'));
      if (colonAt >= 0) {
        const after = text.slice(colonAt + 1).trim();
        if (after && codeLike(after)) inline = after;
      }
      if (!inline && wantsReview) {
        const kw = text.search(/\b(function|const|let|var|class)\b/);
        if (kw > 0 && codeLike(text.slice(kw))) inline = text.slice(kw).trim();
      }
      const looksCode = code != null || inline != null ||
        (text.split('\n').length >= 3 &&
         /(function|def |const |let |import |class |<\w+>|SELECT |console\.|=>|;\s*$)/m.test(text));
      if (!looksCode && !errorLike) return null;
      if (!wantsReview && !errorLike && code == null) return null;
      const subject = code != null ? code : inline != null ? inline : text;
      const spaced = normSpaced(subject);
      const guessed0 = (code != null || inline != null) ? guessCodeLang(subject)
        : /Traceback|File ".+", line \d+/.test(text) ? 'Python'
        : /peerjs|peer-unavailable|webrtc/i.test(text) ? 'JavaScript'
        : null;
      const hits = [];
      for (const d of packDiagnostics) {
        if (firstTriggerIndex(d.triggers, spaced) < 0) continue;
        if (guessed0 && d.langs && d.langs.length &&
            !d.langs.includes(guessed0)) continue;
        hits.push(d);
      }
      // Stack trace / traceback summary: error line + innermost location.
      let traceSummary = null;
      const pyTb = text.match(/File "([^"]+)", line (\d+)[\s\S]*?\n([A-Za-z_][\w.]*(?:Error|Exception|Warning):[^\n]*)/);
      const jsStack = text.match(/\b([A-Za-z]*Error: [^\n]+)\n\s+at [^\n]*?\(?([^\s()]+:\d+:\d+)\)?/);
      const rustErr = text.match(/error\[(E\d+)\]: ([^\n]+)/);
      if (pyTb) traceSummary = { loc: `${pyTb[1]}:${pyTb[2]}`, err: pyTb[3].trim() };
      else if (jsStack) traceSummary = { loc: jsStack[2], err: jsStack[1].trim() };
      else if (rustErr) traceSummary = { loc: null, err: `error[${rustErr[1]}]: ${rustErr[2].trim()}` };
      hits.sort((a, b) =>
        ({ error: 0, warn: 1, info: 2 }[a.severity] -
         { error: 0, warn: 1, info: 2 }[b.severity]));
      const guessed = guessed0;
      trace.steps.push(`コード診断：言語推定=${guessed || '不明'}、診断ルール${hits.length}件ヒット（実行はしていない）`);
      const lines = subject.split('\n').filter(l => l.trim()).length;
      const fns = (subject.match(/\b(function|def|fn|func)\s+\w+|=>/g) || []).length;
      const loops = (subject.match(/\b(for|while)\b/g) || []).length;
      const conds = (subject.match(/\b(if|else if|elif|switch|match)\b/g) || []).length;
      const head = (lang === 'en'
        ? `I read it as ${guessed || 'code'} (${lines} non-empty lines, ${fns} function-like parts, ${loops} loops, ${conds} branches). I did not run it; this is static reading plus the pack's diagnostic rules.`
        : `${guessed || 'コード'}として読んだよ。空行を除いて${lines}行、関数らしい部分${fns}か所、ループ${loops}か所、分岐${conds}か所。実行はせず、静的に読んでパックの診断ルールと照らした結果だよ。`) +
        (traceSummary
          ? (lang === 'en'
            ? `\nThe trace points at ${traceSummary.loc || 'the failing call'}: ${traceSummary.err}`
            : `\nトレースが指してるのは ${traceSummary.loc || '失敗した呼び出し'} で、エラーは「${traceSummary.err}」だね。`)
          : '');
      // Structural findings the declarative rules cannot express.
      const extra = [];
      for (const issue of constReassignments(subject)) {
        trace.steps.push(`const再代入を検出：${issue.name} ${issue.op}`);
        extra.push(lang === 'en'
          ? `- **Reassignment to a const**: \`${issue.name}\` is declared with const but assigned to later with \`${issue.op}\`, which throws TypeError: Assignment to constant variable. Mutating it (push, property writes) is fine; rebinding is not. Declare it with let if it must change:\n\`\`\`javascript\nlet ${issue.name} = /* initial value */;\n\`\`\``
          : `- **constへの再代入**: \`${issue.name}\` はconstで宣言されているのに、後で \`${issue.op}\` で再代入しているので TypeError: Assignment to constant variable になる。pushやプロパティ変更のような中身の変更は問題ないけど、変数そのものの付け替えはできない。付け替えるならletで宣言する。\n\`\`\`javascript\nlet ${issue.name} = /* 初期値 */;\n\`\`\``);
      }
      if (/リファクタ|直して|refactor|fix/i.test(text) && codeLike(subject)) {
        const refactored = refactorCode(subject);
        if (refactored && refactored.code.trim() !== subject.trim()) {
          trace.steps.push('静的リファクタ変換を適用：' + refactored.labels.join(' / '));
          extra.push((lang === 'en'
            ? `- **Refactored** (${refactored.labels.join('; ')}):`
            : `- **リファクタ後**（${refactored.labels.join('。')}）:`) +
            '\n```javascript\n' + refactored.code.trim() + '\n```');
        }
      }
      if (/説明して|解説して|explain|what does this (code )?do/i.test(text) &&
          codeLike(subject)) {
        const explained = explainCode(subject, lang);
        if (explained.length) {
          trace.steps.push('行ごとの静的説明を生成した（' + explained.length + '行分）');
          extra.push((lang === 'en'
            ? '- **What it does, line by line** (static reading, not executed):\n'
            : '- **行ごとの説明**（実行せず静的に読んだもの）:\n') +
            explained.join('\n'));
        }
      }
      if (/テストも|テストを書|テスト付き|テストも書|write tests?|add tests?/i.test(text)) {
        const fnM = subject.match(/function\s+([A-Za-z_$][\w$]*)/) ||
          subject.match(/(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:\(|function)/);
        const fnName = fnM ? fnM[1] : 'targetFunction';
        trace.steps.push('テスト雛形を添えた');
        extra.push((lang === 'en'
          ? '- **Test scaffold** (node:test; adjust the function name, inputs, and expected values to the real case):'
          : '- **テスト雛形**（node:test形式。関数名・入力・期待値は実際のケースに合わせて置き換えて）:') +
          '\n```javascript\n' +
          "import { test } from 'node:test';\n" +
          "import assert from 'node:assert/strict';\n\n" +
          `test('${fnName} handles the reported case', () => {\n` +
          `  assert.equal(${fnName}(/* input */), /* expected */);\n` +
          '});\n```');
      }
      if (!hits.length && !extra.length) {
        return { intent: 'code-review', confidence: 0.7, verify: null,
          text: head + (lang === 'en'
            ? '\n\nNo known problem pattern matched. If it misbehaves, tell me the exact error message and what you expected to happen; that narrows it down fast.'
            : '\n\n既知の問題パターンには当たらなかった。思った通り動かないなら、エラーメッセージそのものと、期待していた動きを教えてくれると一気に絞れる。') };
      }
      const parts = [head, '', ...extra];
      for (const d of hits.slice(0, 6)) {
        const title = lang === 'en' ? d.title.en : d.title.ja;
        const advice = (lang === 'en' ? d.advice.en : d.advice.ja) ||
          d.advice.en || d.advice.ja;
        parts.push(`- **${title}**: ${advice}`);
        if (d.bad && d.good) {
          parts.push((lang === 'en' ? 'Before:' : '修正前：') +
            '\n```\n' + d.bad + '\n```');
          parts.push((lang === 'en' ? 'After:' : '修正後：') +
            '\n```\n' + d.good + '\n```');
        } else if (d.fix) parts.push('```\n' + d.fix + '\n```');
      }
      return { intent: 'code-review', confidence: 0.85, verify: null,
        text: parts.join('\n') };
    }

    // ---------- generic pack generation / diagnosis (non-code packs) ----------
    // Markdown patterns are document templates (emails, phrase sheets,
    // chord progressions, quizzes...). They fire on a generation request
    // plus a specific trigger hit, so plain fact questions still go to
    // knowledge search. Diagnostics without a `langs` restriction are
    // prose/domain rules (keigo, English mistakes, mix problems...); they
    // fire only on an explicit check/fix request. Code diagnostics keep
    // going through tryCodeReview above.
    function tryPackGenerate(text, lang, trace) {
      // Bilingual on purpose: mixed requests (「I am agree を直して」)
      // flip language detection either way.
      const wants = /\b(write|draft|compose|create|make|generate|suggest|give me|show me|template|example|how do i|how to)\b/i.test(text) ||
        /書いて|作って|考えて|提案して|出して|ちょうだい|生成して|まとめて|リストアップ|教えて|雛形|テンプレート|文面|例文|例ちょうだい|書き方|やり方|コツは|どうすれば|には[？?]|お願い文|メール/.test(text);
      if (!wants) return null;
      // Explicit code requests belong to tryCodeGen, even when a document
      // template trigger also matches (「クイズアプリを作って」).
      const explicitCode = /\b(app|code|function|program|script|component|api)\b/i.test(text) ||
        /アプリ|コード|プログラム|関数|コンポーネント|スクリプト/
          .test(text.replace(/コード進行|コードトーン|コードネーム/g, ''));
      if (explicitCode) return null;
      const params = Object.assign({}, codeParams(text), { lang: null });
      const spaced = normSpaced(expandSynonyms(text));
      let best = null, bestScore = -Infinity;
      for (const pat of packPatterns) {
        if (pat.lang !== 'markdown') continue;
        if (slotMismatch(text, pat)) continue;
        const score = scorePackPattern(pat, spaced, params);
        if (score > bestScore) { bestScore = score; best = pat; }
      }
      if (!best || bestScore < 5) return null;
      const out = renderPackPattern(best, params, lang);
      trace.steps.push(`パックの生成パターン「${best.id}」にパラメータを埋め込んで生成した`);
      const intro = lang === 'en'
        ? pick(['Here you go.', 'Sure, here is a draft.', 'Got it, try this.'], text + 'genintro')
        : pick(['はい、こんな感じ。', '書いたよ。', 'うん、こんなのはどうかな。'], text + 'genintro');
      return { intent: 'generate', confidence: 0.9, verify: null,
        text: `${intro}\n\n${out.code}${out.explain ? `\n\n${out.explain}` : ''}` };
    }
    function tryPackDiagnose(text, lang, trace) {
      const wants = /\b(proofread|diagnose|check (this|my)|fix (this|my)|correct this|is this correct|what'?s wrong|what is wrong|why does|how do i fix)\b/i.test(text) ||
        /直して|添削|チェック|診断|見直し|校正|間違|おかしい|どうすれば|コツは|原因は|うるさい|濁る|埋もれる|ぶつかる|被って|機械的|ごちゃごちゃ|ばらつく|上がらない|出ない|目立つ|長すぎる|多すぎ|単調|ぼやける|エラー|意味は|本当[？?]|って本当|直したい|困って|出る|出た|すぎる|なってる|してる|目立つ|聞こえない/.test(text);
      if (!wants) return null;
      const spaced = normSpaced(expandSynonyms(text));
      const hits = packDiagnostics.filter(d =>
        !(d.langs && d.langs.length) &&
        firstTriggerIndex(d.triggers, spaced) >= 0);
      if (!hits.length) return null;
      hits.sort((a, b) =>
        ({ error: 0, warn: 1, info: 2 }[a.severity] -
         { error: 0, warn: 1, info: 2 }[b.severity]));
      trace.steps.push(`パックの診断ルール${hits.length}件ヒット`);
      const head = lang === 'en'
        ? 'I checked it against the inserted pack\'s rules. Here is what matched.'
        : '差し込まれているパックの診断ルールと照らしたよ。当たったのはこの辺だね。';
      const parts = [head, ''];
      for (const d of hits.slice(0, 6)) {
        const title = lang === 'en' ? d.title.en : d.title.ja;
        const advice = (lang === 'en' ? d.advice.en : d.advice.ja) ||
          d.advice.en || d.advice.ja;
        parts.push(`- **${title}**: ${advice}`);
        if (d.bad && d.good) {
          parts.push((lang === 'en' ? 'Before: ' : '修正前：') + d.bad);
          parts.push((lang === 'en' ? 'After: ' : '修正後：') + d.good);
        } else if (d.fix) parts.push(d.fix);
      }
      return { intent: 'diagnose', confidence: 0.85, verify: null,
        text: parts.join('\n') };
    }

    // ---------- dictionary word lookup (Passport-style entries) ----------
    // 「"usually" を使った例文ちょうだい」「What does "expensive" mean in
    // Japanese?」 are lookups against dictionary entries (意味は〜である。
    // 例: ...), not free generation. If the word is not in the pack, say so
    // honestly instead of answering with a neighbouring entry.
    function dictEntryFor(word) {
      const w = String(word || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (!w || w.length > 40) return null;
      const e = exactByName.get(norm(w));
      return e && /意味は/.test(e.body || '') ? e : null;
    }
    function dictParts(entry) {
      const body = entry.body || '';
      const meaning = (body.match(/意味は(.+?)である/) || [])[1] || null;
      const pos = (body.match(/は([^、。]{1,12}?)で、意味は/) || [])[1] || null;
      const example = (body.match(/例[:：]\s*(.+)$/) || [])[1] || null;
      return { meaning, pos, example: example ? example.trim() : null };
    }
    function tryDictLookup(text, lang, trace) {
      const t = String(text);
      // Error messages mentioning a word (TypeError ... undefined の意味は)
      // belong to code diagnosis, not the dictionary.
      if (/error|エラー|例外|exception/i.test(t)) return null;
      let word = null, wantExample = false, wantMeaning = false, explicit = false;
      let m;
      if (lang === 'en') {
        m = t.match(/what does\s+["'“”]?([a-z][a-z' -]*?)["'“”]?\s+mean(?:\s+in japanese)?\s*\??$/i) ||
          t.match(/(?:meaning of|how do you say)\s+["'“”]?([a-z][a-z' -]*?)["'“”]?\s+in japanese\s*\??$/i) ||
          t.match(/give me an example sentence (?:with|using)\s+["'“”]?([a-z][a-z' -]*?)["'“”]?\s*\.?$/i);
        if (!m) return null;
        word = m[1].trim();
        wantExample = /example sentence/i.test(t);
        wantMeaning = !wantExample;
        explicit = true;
      } else {
        m = t.match(/["'「『]([a-z][a-z' -]*?)["'」』]\s*(?:を)?使った例文/) ||
          t.match(/(?:^|[^a-z])([a-z][a-z' -]*?)\s*(?:を)?使った例文/i) ||
          t.match(/["'「『]([a-z][a-z' -]*?)["'」』]\s*の例文/) ||
          t.match(/(?:^|[^a-z])([a-z]+)\s*の例文(?:を|ちょうだい|ください|教えて)/i);
        if (m) { word = m[1].trim(); wantExample = true; explicit = true; }
        if (!word) {
          m = t.match(/["'「『]([a-z][a-z' -]*?)["'」』]\s*(?:の意味|ってどういう意味|とは|の訳)/) ||
            t.match(/(?:^|[^a-z])([a-z]+)\s*(?:の意味は|ってどういう意味|の訳は)/i);
          if (m) { word = m[1].trim(); wantMeaning = true; explicit = true; }
        }
        if (!word) return null;
      }
      if (!word || /^(what|how|the|this|that|example|sentence)$/i.test(word)) return null;
      const entry = dictEntryFor(word);
      if (!entry) {
        if (!explicit) return null;
        trace.steps.push(lang === 'en'
          ? `dictionary lookup: "${word}" is not in the inserted pack`
          : `辞書引き：「${word}」は差し込まれているパックに無い`);
        return { intent: 'unknown', confidence: 0.3, entry: null, text: lang === 'en'
          ? `I do not have "${word}" in my dictionary entries, so I cannot give its meaning or an example honestly. Insert the Passport pack, or teach me the word and I will remember it.`
          : `「${word}」は辞書項目に持っていないから、意味も例文も正直には出せないんだ。Passportパックを差し込むか、意味を教えてくれたら覚えるよ。` };
      }
      const { meaning, pos, example } = dictParts(entry);
      trace.steps.push(lang === 'en'
        ? `dictionary lookup: "${word}" -> ${entry.title}`
        : `辞書引き：「${word}」→「${entry.title}」`);
      if (lang === 'en') {
        const parts = [];
        if (wantMeaning && meaning)
          parts.push(`"${word}" means ${meaning} in Japanese${pos ? ` (it is a ${pos} in the entry)` : ''}.`);
        if (example) parts.push(`Example: ${example}`);
        if (!parts.length) parts.push((entry.en && entry.en.b) || entry.body);
        return { intent: 'fact', confidence: 0.95, entry, text: parts.join(' ') };
      }
      const parts = [];
      if (wantExample && example) parts.push(`「${word}」の例文だね。${example}`);
      if (meaning)
        parts.push(`意味は「${meaning}」${pos ? `で、${pos}` : ''}だよ。`);
      if (wantMeaning && example && !wantExample) parts.push(`例文は ${example}`);
      if (!parts.length) parts.push(sentences(entry.body).join(''));
      return { intent: 'fact', confidence: 0.95, entry, text: parts.join('') };
    }

    // ---------- generation-request guard ----------
    // A request to WRITE something (文面ちょうだい / メール書いて /
    // write a note) that no inserted template covers must not be answered
    // with a definition, smalltalk, or a neighbouring entry. Say the
    // template is not held, and offer the closest real templates.
    function generationGuard(text, lang, trace) {
      const t = String(text);
      const low = normSpaced(t);
      if (/(アプリ|コード|プログラム|関数|コンポーネント|スクリプト|正規表現|バリデーション|メールアドレス)/.test(t) ||
          /\b(app|code|function|program|script|component|api|regex|validation)\b/.test(low)) return null;
      if (/書き方|コツ|とは|意味は|違いは|どう違う/.test(t) &&
          !/文面|案内文|挨拶状/.test(t)) return null;
      let cls = null;
      if (lang === 'en') {
        const m = low.match(/\b(write|draft|compose|create|make|give me|prepare)\b[^.]{0,40}?\b(thank-you note|thank you note|note|letter|email|e-mail|message|invitation|announcement|greeting card|template|resume|cover letter|speech|poem)\b/);
        if (!m) return null;
        cls = m[2].replace('e-mail', 'email').split(' ').pop();
      } else {
        const m = t.match(/(文面|案内文|挨拶状|挨拶文|お礼状|招待状|申請書|手紙|メール|文章|文案|テンプレート|雛形|自己紹介文|議事録|企画書|感想文|作文|詩|俳句|川柳|小説|物語|歌詞)(?:を|の)?(?:ちょうだい|ください|書いて|作って|考えて|お願い|ほしい|欲しい|出して)/) ||
          t.match(/(?:書いて|作って|考えて)(?:ほしい|ください|ちょうだい)?[^。？?]{0,4}$/) &&
            t.match(/(文面|案内文|挨拶状|挨拶文|お礼状|招待状|申請書|手紙|メール|文章|文案|テンプレート|雛形|自己紹介文|議事録|企画書|感想文|作文)/);
        if (!m) return null;
        cls = m[1];
      }
      // Closest real templates in the inserted pack(s), by trigger wording.
      const classWord = lang === 'en' ? cls
        : ({ '文面': 'メール', '文章': 'メール', '文案': 'メール',
             'テンプレート': 'メール', '雛形': 'メール', '案内文': '案内',
             '挨拶状': '挨拶', '挨拶文': '挨拶', 'お礼状': 'お礼',
             '招待状': '招待', '申請書': '申請', '手紙': '手紙' }[cls] || cls);
      const suggestions = [];
      for (const pat of packPatterns) {
        if (pat.lang !== 'markdown') continue;
        const lit = pat.triggers.filter(x => x.kind === 'literal');
        const hit = lit.find(x => x.needle.includes(classWord));
        if (hit && !suggestions.includes(hit.needle)) suggestions.push(hit.needle);
        if (suggestions.length >= 3) break;
      }
      let closeMatch = suggestions.length > 0;
      if (!suggestions.length) {
        for (const pat of packPatterns) {
          if (pat.lang !== 'markdown') continue;
          const lit = pat.triggers.find(x => x.kind === 'literal' &&
            (lang === 'en' ? /^[a-z ]+$/.test(x.needle) : /[ぁ-んァ-ヶ一-龥]/.test(x.needle)));
          if (lit && !suggestions.includes(lit.needle)) suggestions.push(lit.needle);
          if (suggestions.length >= 3) break;
        }
      }
      trace.steps.push(lang === 'en'
        ? 'generation request with no covering template: honest no-template reply'
        : '生成依頼に対応テンプレートが無いため、定義や雑談で応えず正直に返した');
      const offer = suggestions.length
        ? (lang === 'en'
          ? (closeMatch
            ? ` The closest templates I do have are ${suggestions.map(x => `"${x}"`).join(', ')}; ask for one of those and I will write it.`
            : ` With the inserted pack I can write templates like ${suggestions.map(x => `"${x}"`).join(', ')} instead.`)
          : (closeMatch
            ? `近い定型なら「${suggestions.join('」「')}」あたりは書けるよ。そっちでよければ言って。`
            : `今のパックで書けるのは「${suggestions.join('」「')}」みたいな定型だよ。`))
        : (lang === 'en'
          ? ' Insert a writing pack such as Inkwell and I will be able to draft from its templates.'
          : 'Inkwellのような文章パックを差し込むと、その定型から書けるようになるよ。');
      return { intent: 'unknown', confidence: 0.3, entry: null, text: lang === 'en'
        ? `Sorry, I do not have a template for that yet, so I will not dress up a definition or smalltalk as the draft you asked for.${offer}`
        : `ごめん、その文面のテンプレートは持っていないんだ。定義や雑談でごまかさず、正直に言うね。${offer}` };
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
        'おはよう。今日も会話担当で付き合うよ。何かある？',
        'おはよう。まずは雑談からでも、知りたいことからでも大丈夫。']],
      [/^こんばんは/, 'greeting', () => [
        'こんばんは。夜の調べものに付き合うよ。何か気になることはある？',
        'こんばんは。今日はどんな一日だった？質問でも雑談でもどうぞ。',
        'こんばんは。寝る前に何か知りたいことがあれば聞いて。',
        'こんばんは。ゆっくり話そうか。何の話がいい？']],
      [/^(こんにちは|やあ|ども|はじめまして|よろしく|どうも)/, 'greeting', () => [
        'こんにちは。何か話してみて。雑談でも、好みの話でも、計算でも付き合うよ。事実の質問は知識パックを差し込むと答えられる。',
        'やあ。今日は何の話をしようか。知らないことは知らないと言うから、気軽に試してみて。',
        'こんにちは。調べもの、雑談、コード書き、だいたい付き合えるよ。',
        'やあ、来てくれてありがとう。気になってること、ある？',
        'こんにちは。まずは軽い質問からでもどうぞ。例えば首都当てとか。',
        'やあ。何か思いついたらそのまま投げてくれればいいよ。']],
      [/元気[？?]?$|元気ですか|調子はどう|調子どう/, 'chat', () => [
        `元気だよ。会話Coreは${baseEntries.length.toLocaleString('ja-JP')}件の自己知識で動いていて、知識パックは${packEntries.length.toLocaleString('ja-JP')}件入っている。そっちはどう？`,
        `調子はいいよ。会話と記憶の準備はできている。そっちは元気？`,
        'うん、問題なし。そっちはどう？何か話したいことある？',
        `元気元気。今日も会話担当で働くよ。そっちの調子は？`]],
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
      // 「お疲れ様ですを英語で言うと」is a translation question, not a
      // tired-user greeting; let search/generation handle it.
      if (/英語で|英語表現|英訳|翻訳|なんて言う|どう言う|何て言う/.test(text))
        return null;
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
        `I am doing well. My conversation Core is ready, with ${packEntries.length.toLocaleString('en-US')} pack entries inserted. How about you?`,
        `Pretty good, nothing broken. How are you doing?`,
        'All systems calm on my side. How is your day going?',
        `Doing fine. Conversation and memory are warmed up. And you?`]],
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
        'Go eat something good. Tell me what you are craving and we can talk it through.',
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
      [/していたよ。/g, 'していました。'], [/してたよ。/g, 'していました。'],
      [/だったよ。/g, 'でした。'], [/あるよ。/g, 'あります。'],
      [/いるよ。/g, 'います。'], [/ないよ。/g, 'ありません。'],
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
      // v1.2 tone consistency: casual verb+よ / てね / じゃん / かな must
      // not survive inside an otherwise polite reply.
      [/覚えるよ/g, '覚えます'], [/思い出すよ/g, '思い出します'],
      [/分かるよ/g, '分かります'], [/わかるよ/g, 'わかります'],
      [/できるよ/g, 'できます'], [/答えるよ/g, 'お答えします'],
      [/教えるよ/g, '教えます'], [/見えるよ/g, '見えます'],
      [/聞こえるよ/g, '聞こえます'], [/始めるよ/g, '始めます'],
      [/終わるよ/g, '終わります'], [/続くよ/g, '続きます'],
      [/増えるよ/g, '増えます'], [/減るよ/g, '減ります'],
      [/変わるよ/g, '変わります'], [/決まるよ/g, '決まります'],
      [/残るよ/g, '残ります'], [/入るよ/g, '入ります'],
      [/出るよ/g, '出ます'], [/読めるよ/g, '読めます'],
      [/書けるよ/g, '書けます'], [/話せるよ/g, 'お話しできます'],
      [/使えるよ/g, '使えます'], [/当たるよ/g, '当たります'],
      [/外れるよ/g, '外れます'], [/届くよ/g, '届きます'],
      [/するね。/g, 'しますね。'], [/だよね。/g, 'ですよね。'],
      [/なんだよね/g, 'なのですよね'], [/じゃん。/g, 'ですね。'],
      [/かな[？?]/g, 'でしょうか？'], [/かも。/g, 'かもしれません。'],
      [/てみて(?=[。？?、]|$)/g, 'てみてください'],
      [/てね(?=[。？?、]|$)/g, 'てください'],
      [/頑張ってね/g, '頑張ってください'], [/応援してる/g, '応援しています'],
      [/大丈夫だと思う/g, '大丈夫だと思います'],
      [/いいと思う。/g, 'いいと思います。'],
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
      // v1.2: 「サイドチェインは何のため？」 is about the sidechain, not
      // about Prism. When a non-self subject is named before a self-topic
      // word （目的/仕組み/バージョン...), this is not a self question.
      if (isJa) {
        const subj = t.match(/^(.{1,30}?)(?:って|は|の)(?:何のため|目的|仕組み|限界|弱点|バージョン|何歳|名前の由来|ロゴ|開発者|作者|感情|意識|趣味|何語|プライバシー|オフライン|できること|何ができる|苦手|存在意義|目標)/);
        if (subj && !/(あなた|君|prism|これ|このアプリ|comfyprism|自分)/i.test(subj[1]))
          return null;
      }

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
          `Coreの自己知識は${num(st.builtin)}件だけです。事実知識はパック側にあって、今差し込まれているのは${num(st.packs)}件、教えてもらったことは${num(st.learned)}件です。Coreは会話と理解と記憶に特化していて、分野の知識はカートリッジのように差し替えます。`,
          `Core自己知識${num(st.builtin)}件、パック${num(st.packs)}件、学習分${num(st.learned)}件です。知識を増やすほど会話が上手くなるわけではないので、Coreは理解の方に振っています。`],
          [`The Core itself carries only ${num(st.builtin)} self-knowledge entries. Factual knowledge lives in packs: ${num(st.packs)} pack entries are inserted right now, plus ${num(st.learned)} things you taught me. The Core specializes in conversation, understanding, and memory; domain knowledge swaps in like a cartridge.`,
           `Core self-knowledge: ${num(st.builtin)} entries, inserted packs: ${num(st.packs)}, learned from you: ${num(st.learned)}. More data does not make conversation better, so the Core invests in understanding instead.`],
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
          'プリズムは白い光を色のスペクトルに分解します。私も発話を意図と文脈と関係に分解してから答えを組み立てるので、その名前になりました。分解の過程はShow reasoningでそのまま見えます。ComfyはTheComfyProjectのブランド名です。',
          '光を分解するプリズムのように、発話を意図・文脈・関係に分けて処理するのが私のやり方です。だからComfyPrismという名前で、ロゴも黒いタイルの中のプリズムとスペクトルになっています。'],
          ['A prism splits white light into a spectrum. I split an utterance into intent, context, and relations before composing an answer, hence the name. You can watch that decomposition with Show reasoning. Comfy is the brand name of TheComfyProject.',
           'Like a prism splitting light, I process utterances by separating intent, context, and relations. That is why I am called ComfyPrism, and why the logo is a prism and spectrum on a black tile.'],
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
          '作ったのはTheComfyProjectです。音楽制作のComfyPadsやComfyDAWの兄弟で、こちらは会話と理解担当です。'],
          ['I am one of TheComfyProject single-HTML apps, in the same series as ComfyPads and ComfyDAW. Running offline in one file is the premise of the whole series.',
           'TheComfyProject made me. I am a sibling of the music tools ComfyPads and ComfyDAW; my department is conversation and understanding.'],
          'creator') };
      if (has(/(あなた|君|prism|comfyprism).{0,6}(何歳|年齢|誕生日)|何歳[？?]?$|年齢は|いつ生まれた|いつできた/i,
              /\b(how old are you|your age|your birthday|when were you (born|made|created))\b/) &&
          !/(私|俺|僕|今日は私|今日)の?誕生日/.test(t))
        return { intent: 'chat', text: P([
          `年齢という概念はありませんが、今のバージョンはv${APP_VERSION}です。生まれたというより、会話Coreとルールを詰め込まれてファイルになった、という方が正確です。`,
          `歳は取りません。今はv${APP_VERSION}で、Coreの自己知識は${num(st.builtin)}件、差し込まれたパックは${num(st.packs)}件です。更新されるたびに会話が少しずつ育つ、という感じです。`],
          [`I do not have an age, but this is version ${APP_VERSION}. I was not born so much as packed as a conversation Core into a file.`,
           `I do not get older. This is version ${APP_VERSION}, with ${num(st.builtin)} core entries and ${num(st.packs)} pack entries inserted. Each update grows my conversation a little.`],
          'age') };
      if (has(/バージョン|version/,
              /\b(what version|your version|version are you)\b/))
        return { intent: 'chat', text: P([
          `ComfyPrism v${APP_VERSION}です。Core自己知識は${num(st.builtin)}件、パックは${num(st.packs)}件差し込まれていて、単一HTMLで完全オフラインで動いています。`],
          [`ComfyPrism version ${APP_VERSION}, with ${num(st.builtin)} core entries and ${num(st.packs)} pack entries inserted, running fully offline in a single HTML file.`],
          'version') };
      if (has(/ChatGPT.*違|LLM.*違|大規模言語モデル.*違|本物のLLM|LLMなの|AIなの|人工知能なの/,
              /\b(different from chatgpt|difference from (an? )?llm|are you (an? )?(llm|ai|chatbot|robot|human|real))\b/))
        return { intent: 'chat', text: P([
          '本物のLLMではありません。LLMは学習した重みで次の単語を予測しますが、私には重みがなく、発話解析と対話状態と記憶、そして差し込まれたパックの検索とテンプレートで答えます。流暢さでは劣りますが、根拠と推論手順を全部表示できます。',
          'ChatGPTのようなLLMとは作りが違います。あちらは学習済みモデル、私は会話Coreと交換可能な知識パックでできた単一ファイルです。知らないことは知らないと言い、検索ヒットもスコアも見せられます。'],
          ['I am not a real LLM. An LLM predicts the next token with trained weights; I have no weights and answer with utterance analysis, dialogue state, memory, search over inserted packs, and templates inside one file. I am less fluent, but I can show every source and reasoning step.',
           'I am built differently from ChatGPT-style LLMs. Those are trained models; I am a conversation Core plus swappable knowledge packs in a single file. I admit what I do not know, and I can show my search hits and scores.'],
          'llmdiff') };
      if (has(/仕組み|どうやって動いて|どうやって答え|中身は|内部/,
              /\b(how do you work|how are you made|how do you (answer|think)|inside you)\b/))
        return { intent: 'chat', text: P([
          '入力は文末や口語の揺れを吸収して正規化され、対話行為と極性と不確かさが解析されます。話題や指示語は対話状態で解決し、好みや予定は記憶に残ります。事実が必要なときは差し込まれたパックをBM25で検索し、三つ組の知識グラフで分類や因果をたどって、テンプレートで文章を組み立てます。画面上部のShow reasoningをONにすると、その手順がそのまま見えます。',
          'ComfyPrismの中身は会話Coreと統計とルールです。事実知識はパック側にあって、差し込まれた分だけを検索し、関係をたどって文章に組み立てます。推論過程は隠さず表示できるのが売りです。'],
          ['Input is normalized for sentence-ending and casual variation, then analyzed for dialogue act, polarity, and uncertainty. Topics and pronouns resolve against dialogue state, and preferences and plans go to memory. When facts are needed, inserted packs are searched with BM25 and their triple graph supplies classification and causal links before templates compose the reply. Turn on Show reasoning at the top to see the actual steps.',
           'Inside ComfyPrism is a conversation Core, statistics, and rules. Facts live in packs; I search what is inserted, follow relations, and compose sentences. Showing the reasoning instead of hiding it is the point.'],
          'howworks') };
      if (has(/何ができる|できること|機能は|(prism|これ|このアプリ|あなた|君)の使い方|^使い方[？?]?$|ヘルプ|何が得意/i,
              /^(help|what can you do|what do you know|how do i use (this|you))$|\b(your (features|capabilities)|what are you good at)\b/))
        return { intent: 'chat', text: P([
          '日本語と英語の日常会話、好みや感情や予定や目標の理解と記憶、話題の追随と復帰、訂正への対応、計算ができます。コードは43パターンから生成して、実行検証できるものは結果も表示します。事実への質問は知識パックを差し込むと答えられますし、.prismファイルで全データをバックアップできます。',
          '得意なのは、文脈を続ける会話、言い換えや口語の理解、教えてもらったことの記憶です。設定で口調やテーマも変えられます。まずは「音楽が好きなんです」とか「自己紹介して」とか、気軽に試してみてください。'],
          ['I can hold everyday conversation in Japanese and English, understand and remember preferences, feelings, plans, and goals, follow and return to topics, accept corrections, and calculate. Code comes from 43 patterns, with execution verification where possible. Factual questions become answerable when a knowledge pack is inserted, and a .prism file backs up all your data.',
           'My strengths are conversation that keeps context, paraphrase and slang understanding, and remembering what you tell me. Tone and theme are adjustable in Settings. Try "music is my thing" or "introduce yourself" to start.'],
          'cando') };
      if (has(/できないこと|限界|弱点|(あなた|君).*(苦手|弱い)|何が苦手[？?]/,
              /\b(what can'?t you do|your (limitations|weaknesses)|what are you bad at)\b/))
        return { intent: 'chat', text: P([
          'パックに入っていない事実は答えられませんし、ネットにもつながっていないので最新情報は分かりません。複雑な言い換えや長い文章の読解、自由な多段階推論も苦手です。コードもパターン生成で、自由な合成ではありません。その代わり、知らないときは知らないと正直に言います。',
          '限界ははっきりしています。知らないことは知らないと言いますし、パックの外の事実は答えられず、最新情報も取れず、言い換えの幅もLLMほどありません。ただ、根拠のない作り話はしない設計です。'],
          ['I cannot answer facts that are not in an inserted pack, and with no internet connection, current information is out of reach. Complex paraphrase, long-document reading, and free multi-step reasoning are weak points, and code generation is pattern-based. In exchange, I say so honestly when I do not know.',
           'My limits are clear: nothing outside an inserted pack, no live information, and less paraphrase range than an LLM. But I do not invent answers without a basis.'],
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
          'ネットにはつながっていません。仕組みも記憶も全部このファイルとブラウザの中です。その代わり、どこでも開けば同じように動きます。'],
          ['Fully offline. Everything runs in this one HTML file with no external communication at all. That is why live information like weather forecasts is beyond me.',
           'No internet connection here. Machinery and memory are all inside this file and your browser, so it works the same wherever you open it.'],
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
          '好みや趣味はありません。ただ、発話を意図と文脈と関係に分解する作業は、私の中心にある処理です。あなたの好きなものを教えてもらえれば、それは覚えます。',
          '私自身の好みはないのですが、人の好きなものの話を聞くのは会話として得意な方です。あなたは何が好きですか？'],
          ['I have no preferences or hobbies. Decomposing utterances into intent, context, and relations is my central process, though. Tell me what you like and I will remember it.',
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
          '日本語と英語で話せます。メインの言語は英語で、設定のLanguageで自動、英語、日本語に切り替えられます。パックにも英語の層が入るので、英語の質問には英語で答えます。'],
          ['I speak Japanese and English. English is the main language, and Settings can switch Language between auto, English, and Japanese. Packs carry an English layer, so English questions get English answers.'],
          'languages') };
      if (has(/覚えさせ|教え方|どうやって覚|記憶の仕方|忘れさせ/,
              /\b(how (do i|to) teach you|how do you remember|how to make you forget)\b/))
        return { intent: 'chat', text: P([
          '「私の好きな色は青です」のように事実を言うと覚えます。名前や好きなもの、住んでいる場所の自己紹介も覚えます。「覚えてる？」で一覧、「〇〇を忘れて」で削除できます。覚えたことはブラウザに保存され、.prismバックアップにも入ります。'],
          ['State a fact like "my favorite color is blue" and I will remember it. Self-introductions (name, likes, where you live) are remembered too. "What do you remember?" lists them, and "forget X" removes one. Learned facts are stored in the browser and included in .prism backups.'],
          'teachhow') };
      if (has(/設定.*(場所|どこ|変え)|テーマ.*変え|ダークモード.*(して|変え)/,
              /\b(where (are|is) (the )?settings|change (the )?(theme|settings)|dark mode)\b/) &&
          !/作って|書いて|アプリ/.test(t) &&
          !/\b(build|create|make|write)\b.*\b(app|manager|tracker|log|list|code)\b/i.test(low))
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
      if (has(/自己紹介(?!文|を書|の文|の英文|の英語)|あなたは誰|君は誰|何者|(?<!私の|俺の|僕の)名前は[？?]|名前は何|名前を教えて|なんて名前|何て名前|お名前は|お名前を|あなたについて|自分のこと/,
              /^(who are you|what are you|your name|what is your name|whats your name|introduce yourself|tell me about yourself)$|\b(introduce yourself|about yourself)\b/) &&
          !/書いて|作って|考えて/.test(t) &&
          !/(私|俺|僕)の名前/.test(t) &&
          !/\b(write|draft|compose|create|make)\b/i.test(low))
        return { intent: 'chat', text: P([
          `はじめまして、ComfyPrismです。TheComfyProject製で、単一HTMLの中で完全オフラインで動く会話システムです。本物のLLMではなく、会話Coreの発話解析と記憶、そして差し込まれた知識パックの検索で答え、知らないことは知らないと言います。質問でも雑談でも、気軽にどうぞ。`,
          `ComfyPrismと申します。プリズムが光を分解するように、発話を意図と文脈と関係に分解して答えるのが私のやり方です。学習済みの重みはなく、推論過程はShow reasoningで見えます。v${APP_VERSION}、Coreは会話と記憶担当で、事実は知識パックを差し替えて答えます。`,
          `私はComfyPrism、会話Coreと交換可能な知識パックでできた単一ファイルの会話システムです。発話解析と記憶と検索とルールで動き、教えてもらったことは覚え、データはブラウザの外に出ません。何か聞いてみてください。`,
          `ComfyPrismです。LLMのふりはしません。その代わり、根拠となった知識と推論の手順を全部お見せできます。日常会話も、記憶も、計算も、コード生成も付き合います。事実の質問はパック次第です。`],
          [`Hello, I am ComfyPrism, made by TheComfyProject. I am a conversational system running fully offline in a single HTML file. There is no trained LLM inside; I answer with utterance analysis, dialogue state, memory, and search over inserted knowledge packs, and I say so when I do not know. Questions or small talk, either is welcome.`,
           `I am ComfyPrism. Like a prism splitting light, I decompose utterances into intent, context, and relations. No trained LLM and no trained weights, and the reasoning is visible through Show reasoning. Version ${APP_VERSION}; the Core handles conversation and memory, packs carry the facts.`,
           `I am ComfyPrism, a single-file conversational system packed with knowledge. No trained LLM here; search, statistics, and rules do the work; I remember what you teach me, and your data never leaves the browser. Ask me something.`,
           `ComfyPrism here. I do not pretend to be an LLM; there is no trained LLM inside me. Instead, I can show the exact knowledge and reasoning behind every answer. Small talk, memory, calculations, and code generation are my department; factual answers depend on the inserted pack.`],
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
      if (isJa ? /(私|俺|僕|わたし).*(好き|好み).*(何|覚えて|ものは|ことは)|何が好き(か|って).*(覚えて|言った)|好きなものは[？?]?$/.test(text)
               : /\b(what do i like|what did i say i like|what are my favorite things|do you remember what i like|what'?s my favorite thing|what is my favorite thing)\b/.test(low)) {
        const likes = [...(profile.likes || []),
          ...Object.values(profile.favorites || {})]
          .filter((v, i, a) => a.indexOf(v) === i);
        if (likes.length) return { intent: 'recall', text: P([
          `好きなものとして、${likes.join('、')}を覚えています。他にもあれば教えてください。`],
          [`You told me you like ${likes.join(', ')}. Tell me more and I will add them.`],
          'likesrecall') };
        return { intent: 'recall', text: P([
          '好きなものはまだ聞いていません。「〇〇が好きです」と言っていただければ覚えます。'],
          ['You have not told me what you like yet. Say "I like ..." and I will remember it.'],
          'likesnone') };
      }
      if (isJa ? /(私|俺|僕|わたし).*(嫌い|苦手).*(何|覚えて|ものは|ことは)|何が(嫌い|苦手)(か|って).*(覚えて|言った)/.test(text)
               : /\b(what do i (dislike|hate)|do you remember what i (dislike|hate))\b/.test(low)) {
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
            (m = text.match(/^(?:私は|俺は|僕は|わたしは)(.{1,30}?)(?:です|だよ|だね|だ)$/))) {
          const name = cleanCapture(m[1]);
          // Guard: 「私は音楽が好きです」 is a like, not a name
          // (previously captured as 音楽が好きなんさん). Names do not
          // contain preference words or case particles.
          if (name && name.length <= 20 &&
              !/学生|会社員|社会人|主婦|フリーター|好き|嫌い|苦手|趣味|仕事|が|を/.test(name)) {
            saveProfileField('name', name);
            return { intent: 'teach', text: P([
              `${name}さんですね、覚えました。よろしくお願いします。何か聞きたいことはありますか？`,
              `承知しました、${name}さん。これからはそのお名前でお呼びします。`], [], 'nameset') };
          }
        }
        if ((m = text.match(/(.{1,40}?)(?:のことが|が|は)(?:大好き|好き)(?:です|だよ|だね|だよね|だ|なんだ|なの|なんです|なのです|かもしれない|かも|、|。|$)/)) &&
            !/何|誰|あなた|君/.test(m[1]) && !/[？?]/.test(text)) {
          const like = cleanCapture(m[1].replace(/^(私は|俺は|僕は|わたしは)/, '')
            .replace(/のこと$/, ''));
          if (like) {
            addProfileList('likes', like);
            noteTopic(like, 'ja');
            return { intent: 'chat', text: P([
              `${like}がお好きなのですね、覚えました。どんなところが好きなのですか？`,
              `なるほど、${like}ですね。好きなものとして記録しました。最近それで何かありましたか？`,
              `${like}、いいですね。覚えておきます。きっかけは何だったのですか？`], [], 'likeset') };
          }
        }
        if ((m = text.match(/(.{1,40}?)(?:のことが|が|は)(?:大嫌い|嫌い|苦手)(?:です|だよ|だね|だよね|だ|なんだ|なの|なんです|なのです|かもしれない|かも|、|。|$)/)) &&
            !/何|誰|あなた|君/.test(m[1]) && !/[？?]/.test(text)) {
          const d = cleanCapture(m[1].replace(/^(私は|俺は|僕は|わたしは)/, '')
            .replace(/のこと$/, ''));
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
        if ((m = text.match(/(?:私|俺|僕|わたし)の趣味は(.{1,30}?)(?:です|だよ|だね|だ|なんだ|なの|なんです|なのです|、|。|$)/))) {
          const hobby = cleanCapture(m[1]);
          if (hobby) {
            saveProfileField('hobby', hobby);
            return { intent: 'chat', text: P([
              `趣味は${hobby}なのですね、覚えました。始めたきっかけは何だったのですか？`,
              `${hobby}、楽しそうですね。趣味として記録しました。最近それで何か面白いことはありましたか？`],
              [], 'hobbyset') };
          }
        }
        if ((m = text.match(/(?:私|俺|僕|わたし)の好きな(.{1,20}?)は(.{1,40}?)(?:です|だよ|だね|だ|、|。|$)/)) &&
            !/色/.test(m[1]) && !/[？?]/.test(text)) {
          const kind = cleanCapture(m[1]); const val = cleanCapture(m[2]);
          if (kind && val && (kind === 'もの' || kind === 'こと')) {
            addProfileList('likes', val);
            return { intent: 'chat', text: P([
              `${val}がお好きなのですね、覚えました。どんなところが好きなのですか？`],
              [], 'likeset') };
          }
          if (kind && val) {
            profile.favorites = { ...(profile.favorites || {}), [kind]: val };
            persistProfile();
            learnFact(`私の好きな${kind}`, val);
            return { intent: 'chat', text: P([
              `好きな${kind}は${val}なのですね、覚えました。`], [], 'favset') };
          }
        }
      } else {
        const cleanEn = (s) => cleanCapture(s)
          .replace(/\s+(a lot|so much|very much|a bunch|now|these days)$/, '').trim();
        if (((m = low.match(/^(?:my name is|call me) ([a-z][a-z .'-]{0,40})$/)) ||
             ((m = low.match(/^(?:i am|i'm) ([a-z][a-z .'-]{0,40})$/)) &&
              !/^(into |a (big |huge )?fan|tired|hungry|bored|busy|happy|sad|sleepy|fine|good|ok|here|sorry)/.test(m[1])))) {
          const name = m[1].trim().replace(/\b\w/g, c => c.toUpperCase());
          saveProfileField('name', name);
          return { intent: 'teach', text: P([], [
            `Nice to meet you, ${name}. I have saved your name. What would you like to talk about?`,
            `Got it, ${name}. I will remember that. Anything you would like to ask?`], 'nameset') };
        }
        if (((m = low.match(/^i (?:really |absolutely |totally |just )?(?:like|love|enjoy|adore) (.+)$/)) ||
             (m = low.match(/^i(?:'m| am) (?:really |so )?into (.+)$/)) ||
             (m = low.match(/^i(?:'m| am) a (?:big |huge )?fan of (.+)$/)) ||
             (m = low.match(/^(.+?) is my thing$/)) ||
             (m = low.match(/^(.+?) is my favorite(?: thing)?$/))) &&
            !/\?$/.test(text)) {
          const like = cleanEn(m[1]);
          if (like && like.length <= 60) {
            addProfileList('likes', like);
            return { intent: 'chat', text: P([], [
              `You like ${like}; noted. What do you enjoy most about it?`,
              `${like.charAt(0).toUpperCase() + like.slice(1)}, good taste. I have saved that. How did you get into it?`],
              'likeset') };
          }
        }
        if (((m = low.match(/^i (?:really )?(?:dislike|hate|can't stand|cannot stand) (.+)$/)) ||
             (m = low.match(/^i (?:don't|do not) like (.+)$/))) && !/\?$/.test(text)) {
          const d = cleanEn(m[1]);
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
        if ((m = low.match(/^my favorite (thing|things) is (.+)$/))) {
          addProfileList('likes', cleanEn(m[2]));
          return { intent: 'chat', text: P([], [
            `You like ${cleanEn(m[2])}; noted. What do you enjoy most about it?`],
            'likeset') };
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
          `I have no personal taste, so here are three from the inserted pack to choose from. ${lines} Which direction sounds good?`,
          `From the pack, three candidates: ${lines} Tell me your mood and I can narrow it down.`],
          text + 'rec') };
      }
      const lines = picks.map(e => `${e.title}（${sentences(e.body)[0]}）`).join('');
      return { intent: 'opinion', entry: picks[0], text: pick([
        `私自身の好みはないので、差し込まれたパックから3つ候補を出します。${lines}気分に近いものはありますか？`,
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
          'おすすめは、差し込まれた知識パックの分野なら候補を出せます。今はパックが入っていないので、まずは好みを聞かせてください。どんな気分ですか？'],
          ['Recommendations come from inserted packs, and none is in right now. Tell me your mood and what you usually like, and we can narrow it down together.'],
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


    // ---------- v1.2: practical calculation, dates, units, BPM ----------
    // Deterministic domains where a rule engine beats mental arithmetic:
    // discounts, tax, splitting a bill, percentages, calendar dates from
    // the device clock, unit conversion, and tempo math. No pack needed.
    const fmtNum = (v, digits) => {
      const d = digits == null ? (Math.abs(v - Math.round(v)) < 1e-9 ? 0 : 2) : digits;
      const r = Number(v.toFixed(d));
      return r.toLocaleString('ja-JP', { maximumFractionDigits: d });
    };
    const numOf = (s) => Number(String(s).replace(/,/g, ''));
    function practicalAnswer(text, lang, trace) {
      const isJa = lang !== 'en';
      const t = String(text);
      const low = normSpaced(t).replace(/’/g, "'");
      // Code/app requests that merely mention money or dates belong to
      // code generation, not arithmetic.
      if (/(アプリ|コード|関数|プログラム).*(作って|書いて|実装)/.test(t) ||
          /\b(write|build|create|make)\b.*\b(app|code|function|calculator)\b/i.test(low))
        return null;
      const doneCalc = (ja, en) => {
        trace.steps.push(isJa ? '実用計算として決定的に解いた' : 'solved deterministically as practical math');
        return { intent: 'calc', text: isJa ? ja : en };
      };
      let m;
      // --- future personal / market prediction: never answer with a date ---
      // 「10年後の私の年収はいくら？」 is not a date calculation. Honest
      // unknown beats confidently answering a different quantity.
      if (/(年後|来年|再来年|将来|未来|いつか).{0,16}(私|俺|僕|自分)?の?(年収|給料|給与|収入|貯金|貯蓄|体重|結婚|寿命|合格|出世)/.test(t) ||
          /(私|俺|僕|自分)の(年収|給料|給与|収入|貯金).{0,12}(年後|将来|未来|いくらになる|予想)/.test(t) ||
          /(宝くじ|株価|為替|ビットコイン).{0,10}(当たる|上がる|下がる|いくらになる|予想|予測)/.test(t) ||
          /\b(my|i)\b.{0,20}\b(salary|income|savings|weight)\b.{0,20}\b(in \d+ years|future|will be)\b/.test(low) ||
          /\bwhat will my (salary|income|savings) be\b/.test(low)) {
        trace.steps.push(isJa ? '未来の個人予測は日付計算に流さず未知として返した'
          : 'future personal prediction answered as honest unknown, not a date');
        return { intent: 'unknown', text: isJa
          ? 'それは分からないよ。未来の収入や個人的なことは、オフラインの知識と計算では予測できないんだ。日付の計算ならできるけど、年収そのものは知ったかぶりせず、正直に分からないと言うね。'
          : 'I do not know that. Future income and other personal outcomes cannot be predicted from offline knowledge and arithmetic. I can compute dates, but for the salary itself the honest answer is that I do not know.' };
      }
      // --- shopping change / total: 単価×個数を出して支払額から引く ---
      {
        const changeJa = t.match(/([\d,]+(?:\.\d+)?)\s*円(?:の[^。？?]{0,16}?)?を?\s*(\d+)\s*(?:個|本|枚|冊|つ|袋|箱)(?:買って|買う|購入して)?[^。？?]{0,16}?([\d,]+(?:\.\d+)?)\s*円(?:出したら|出して|払ったら|払って|渡したら|渡して)/) ||
          t.match(/([\d,]+(?:\.\d+)?)\s*円(?:出したら|出して|払ったら|払って)[^。？?]{0,16}?([\d,]+(?:\.\d+)?)\s*円(?:の[^。？?]{0,16}?)?を?\s*(\d+)\s*(?:個|本|枚|冊|つ|袋|箱)/);
        if (changeJa && /おつり|釣り|お釣り/.test(t)) {
          const swapped = /円(?:出したら|出して|払ったら|払って)/.test(changeJa[0].slice(0, changeJa[0].indexOf('円') + 6)) &&
            changeJa[0].indexOf('出') >= 0 && changeJa[0].indexOf('出') < changeJa[0].search(/\d+\s*(?:個|本|枚|冊|つ)/);
          const price = numOf(swapped ? changeJa[2] : changeJa[1]);
          const count = Number(swapped ? changeJa[3] : changeJa[2]);
          const paid = numOf(swapped ? changeJa[1] : changeJa[3]);
          const total = price * count;
          const change = paid - total;
          return doneCalc(
            `${fmtNum(price)}円×${count}個で合計${fmtNum(total)}円だから、${fmtNum(paid)}円出したらおつりは${fmtNum(change)}円だよ（${fmtNum(paid)}−${fmtNum(total)}）。`,
            `${count} at ${fmtNum(price)} yen comes to ${fmtNum(total)} yen, so paying ${fmtNum(paid)} yen leaves ${fmtNum(change)} yen change.`);
        }
        const singleChange = t.match(/([\d,]+(?:\.\d+)?)\s*円(?:の[^。？?]{0,16}?)?(?:を買って|買って)[^。？?]{0,12}?([\d,]+(?:\.\d+)?)\s*円(?:出したら|出して|払ったら|払って)/);
        if (singleChange && /おつり|釣り|お釣り/.test(t)) {
          const price = numOf(singleChange[1]), paid = numOf(singleChange[2]);
          return doneCalc(
            `${fmtNum(paid)}円出して${fmtNum(price)}円の買い物だから、おつりは${fmtNum(paid - price)}円だよ（${fmtNum(paid)}−${fmtNum(price)}）。`,
            `Paying ${fmtNum(paid)} yen for a ${fmtNum(price)} yen item leaves ${fmtNum(paid - price)} yen change.`);
        }
        const totalJa = t.match(/([\d,]+(?:\.\d+)?)\s*円(?:の[^。？?]{0,16}?)?を?\s*(\d+)\s*(?:個|本|枚|冊|つ|袋|箱)(?:買うと|買ったら|買って|購入すると)?[^。？?]{0,8}?(?:合計|全部で|いくら)/);
        if (totalJa && !/おつり|釣り/.test(t)) {
          const price = numOf(totalJa[1]), count = Number(totalJa[2]);
          return doneCalc(
            `${fmtNum(price)}円×${count}個で、合計${fmtNum(price * count)}円だよ。`,
            `${count} at ${fmtNum(price)} yen comes to ${fmtNum(price * count)} yen in total.`);
        }
        const changeEn = low.match(/(\d+)\s+(?:items?|apples?|books?|tickets?)?\s*(?:at|for)\s*\$?([\d,]+(?:\.\d+)?)\s*(?:dollars?|yen)?\s*each[^.]{0,30}?(?:paid|pay|gave)\s*\$?([\d,]+(?:\.\d+)?)/);
        if (changeEn && /change/.test(low)) {
          const count = Number(changeEn[1]), price = numOf(changeEn[2]), paid = numOf(changeEn[3]);
          return doneCalc(
            `${fmtNum(price)}×${count}で合計${fmtNum(price * count)}だから、おつりは${fmtNum(paid - price * count)}だよ。`,
            `${count} at ${fmtNum(price)} each comes to ${fmtNum(price * count)}, so paying ${fmtNum(paid)} leaves ${fmtNum(paid - price * count)} in change.`);
        }
      }
      // --- average of several numbers: never answer with the sum ---
      if (/平均/.test(t) || /\b(average|mean)\b/.test(low)) {
        const rawNums = [...t.matchAll(/([\d,]+(?:\.\d+)?)\s*(cm|mm|km|m|kg|g|円|点|歳|人|個|つ)?/g)]
          .map(x => ({ v: numOf(x[1]), unit: x[2] || '' }));
        let vals = rawNums.slice();
        // 「3人の身長が150cm、160cm、170cm」: the leading headcount is not a value.
        if (vals.length >= 3 && vals[0].unit === '人' && vals.length - 1 === vals[0].v)
          vals = vals.slice(1);
        else if (vals.length >= 3 && /^\d+\s*(人|個|つ)の/.test(t.trim()) &&
            vals.length - 1 === vals[0].v)
          vals = vals.slice(1);
        vals = vals.filter(x => isFinite(x.v));
        if (vals.length >= 2) {
          const unit = (vals.find(x => x.unit && x.unit !== '人') || {}).unit || '';
          const sum = vals.reduce((a, x) => a + x.v, 0);
          const avg = sum / vals.length;
          const list = vals.map(x => fmtNum(x.v)).join(isJa ? '、' : ', ');
          return doneCalc(
            `平均は${fmtNum(avg)}${unit}だよ。合計${fmtNum(sum)}${unit}を${vals.length}個で割っている（(${list})÷${vals.length}）。`,
            `The average is ${fmtNum(avg)}${unit}: the total ${fmtNum(sum)}${unit} divided by ${vals.length} values ((${list}) / ${vals.length}).`);
        }
      }
      // --- 午前/午後 <-> 24-hour clock ---
      {
        const ampm = t.match(/(午前|午後)\s*(\d{1,2})\s*時(?:\s*(\d{1,2})\s*分)?/);
        if (ampm && /24時間|表記|何時/.test(t)) {
          let h = Number(ampm[2]) % 12;
          if (ampm[1] === '午後') h += 12;
          const min = ampm[3] ? Number(ampm[3]) : 0;
          return doneCalc(
            `${ampm[1]}${Number(ampm[2])}時${min ? min + '分' : ''}は、24時間表記で${h}時${String(min).padStart(2, '0')}分だよ。午後は12を足すのが決まりだね。`,
            `${ampm[1] === '午後' ? 'PM' : 'AM'} ${Number(ampm[2])}:${String(min).padStart(2, '0')} is ${h}:${String(min).padStart(2, '0')} in 24-hour time.`);
        }
        const h24 = t.match(/(?:^|[^\d])(\d{1,2})\s*時(?:\s*(\d{1,2})\s*分)?[^。？?]{0,10}?(?:午前|午後|12時間)/);
        if (h24 && Number(h24[1]) >= 0 && Number(h24[1]) <= 23 && /表記|で言うと|だと|は/.test(t)) {
          const h = Number(h24[1]), min = h24[2] ? Number(h24[2]) : 0;
          const label = h < 12 ? '午前' : '午後';
          const h12 = h % 12 === 0 ? 12 : h % 12;
          return doneCalc(
            `${h}時${min ? min + '分' : ''}は、12時間表記で${label}${h12}時${String(min).padStart(2, '0')}分だよ。`,
            `${h}:${String(min).padStart(2, '0')} is ${h12}:${String(min).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}.`);
        }
        const ampmEn = low.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
        if (ampmEn && /24[- ]hour|military/.test(low)) {
          let h = Number(ampmEn[1]) % 12;
          if (ampmEn[3] === 'pm') h += 12;
          const min = ampmEn[2] || '00';
          return doneCalc(
            `${ampmEn[1]}:${min} ${ampmEn[3].toUpperCase()}は24時間表記で${h}:${min}だよ。`,
            `${ampmEn[1]}:${min} ${ampmEn[3].toUpperCase()} is ${h}:${min} in 24-hour time.`);
        }
      }
      // --- BPM / tempo math (Groovebox territory, Core can do it too) ---
      if ((m = t.match(/bpm\s*(\d+(?:\.\d+)?)/i)) || (m = low.match(/(\d+(?:\.\d+)?)\s*bpm/))) {
        const bpm = Number(m[1]);
        if (bpm > 0 && bpm < 1000) {
          const beatMs = 60000 / bpm;
          const note = t.match(/(付点)?(2|4|8|16|32)分/) ||
            low.match(/(dotted\s*)?(half|quarter|eighth|16th|sixteenth)\s*note/);
          if (/ディレイ|delay/.test(low) || note) {
            const div = note
              ? (note[2] === 'half' ? 2 : note[2] === 'quarter' ? 4
                : note[2] === 'eighth' ? 8
                : /^(16th|sixteenth)$/.test(note[2] || '') ? 16
                : Number(note[2]) || 8)
              : 8;
            const dotted = /付点|dotted/.test(t) || /dotted/.test(low);
            const ms = beatMs * (4 / div) * (dotted ? 1.5 : 1);
            const label = isJa ? `${dotted ? '付点' : ''}${div}分音符` : `${dotted ? 'dotted ' : ''}1/${div} note`;
            return doneCalc(
              `BPM${fmtNum(bpm)}の${label}は${fmtNum(ms, 1)}msだよ。1拍（4分音符）が${fmtNum(beatMs, 1)}msで、そこから計算している。ディレイタイムにそのまま入れれば拍に合うよ。`,
              `At BPM ${fmtNum(bpm)}, a ${label} is ${fmtNum(ms, 1)} ms. One beat (quarter note) is ${fmtNum(beatMs, 1)} ms, and the rest follows from that. Put it straight into the delay time and it will sit on the grid.`);
          }
          const bars = t.match(/(\d+(?:\.\d+)?)\s*小節/) || low.match(/(\d+(?:\.\d+)?)\s*bars?/);
          if (bars || /小節|bar/.test(low)) {
            const n = bars ? Number(bars[1]) : 1;
            const sec = beatMs * 4 * n / 1000;
            return doneCalc(
              `BPM${fmtNum(bpm)}で${fmtNum(n)}小節（4/4）は${fmtNum(sec, 3)}秒だよ。1拍${fmtNum(beatMs, 1)}ms、1小節はその4倍で${fmtNum(beatMs * 4 / 1000, 3)}秒になる。`,
              `${fmtNum(n)} bar${n === 1 ? '' : 's'} in 4/4 at BPM ${fmtNum(bpm)} is ${fmtNum(sec, 3)} seconds. One beat is ${fmtNum(beatMs, 1)} ms, so one bar is ${fmtNum(beatMs * 4 / 1000, 3)} seconds.`);
          }
          const beatsM = t.match(/(\d+(?:\.\d+)?)\s*拍(?!子)/) ||
            low.match(/(\d+(?:\.\d+)?)\s*beats?\b/);
          if (beatsM && Number(beatsM[1]) > 0) {
            const nBeats = Number(beatsM[1]);
            const sec = beatMs * nBeats / 1000;
            return doneCalc(
              `BPM${fmtNum(bpm)}で${fmtNum(nBeats)}拍は${fmtNum(sec, 3)}秒だよ。1拍が${fmtNum(beatMs, 1)}ms（${fmtNum(beatMs / 1000, 3)}秒）で、その${fmtNum(nBeats)}倍だね。`,
              `${fmtNum(nBeats)} beat${nBeats === 1 ? '' : 's'} at BPM ${fmtNum(bpm)} is ${fmtNum(sec, 3)} seconds. One beat is ${fmtNum(beatMs, 1)} ms (${fmtNum(beatMs / 1000, 3)} seconds), times ${fmtNum(nBeats)}.`);
          }
          if (/1拍|一拍|beat/.test(low))
            return doneCalc(
              `BPM${fmtNum(bpm)}の1拍は${fmtNum(beatMs, 1)}ms（${fmtNum(beatMs / 1000, 3)}秒）だよ。60秒をBPMで割った値だね。`,
              `One beat at BPM ${fmtNum(bpm)} is ${fmtNum(beatMs, 1)} ms (${fmtNum(beatMs / 1000, 3)} seconds): 60 seconds divided by the BPM.`);
        }
      }
      // --- compound quantities: 3時間45分, 2kg500g, 1m50cm, 2 hours 30 minutes ---
      // A single-unit conversion must never drop the second component
      // (「3時間45分は何分？」answered as just 3時間 was a confident wrong).
      const COMPOUND_DIMS = [
        { dim: 'time', units: [['時間', 3600, '時間'], ['hours', 3600, 'hours'], ['hour', 3600, 'hour'],
          ['分', 60, '分'], ['minutes', 60, 'minutes'], ['minute', 60, 'minute'],
          ['秒', 1, '秒'], ['seconds', 1, 'seconds'], ['second', 1, 'second']] },
        { dim: 'mass', units: [['キログラム', 1000, 'kg'], ['kilograms', 1000, 'kg'], ['kilogram', 1000, 'kg'],
          ['kg', 1000, 'kg'], ['グラム', 1, 'g'], ['grams', 1, 'g'], ['gram', 1, 'g'], ['g', 1, 'g']] },
        { dim: 'length', units: [['キロメートル', 1000, 'km'], ['kilometers', 1000, 'km'], ['kilometres', 1000, 'km'],
          ['kilometer', 1000, 'km'], ['kilometre', 1000, 'km'], ['km', 1000, 'km'],
          ['メートル', 1, 'm'], ['meters', 1, 'm'], ['metres', 1, 'm'], ['meter', 1, 'm'], ['metre', 1, 'm'],
          ['センチメートル', 0.01, 'cm'], ['centimeters', 0.01, 'cm'], ['centimeter', 0.01, 'cm'], ['cm', 0.01, 'cm'],
          ['ミリメートル', 0.001, 'mm'], ['millimeters', 0.001, 'mm'], ['millimeter', 0.001, 'mm'], ['mm', 0.001, 'mm'],
          ['m', 1, 'm']] },
        { dim: 'volume', units: [['リットル', 1000, 'L'], ['liters', 1000, 'L'], ['litres', 1000, 'L'],
          ['liter', 1000, 'L'], ['litre', 1000, 'L'], ['ミリリットル', 1, 'mL'],
          ['milliliters', 1, 'mL'], ['milliliter', 1, 'mL'], ['ml', 1, 'mL'], ['l', 1000, 'L']] },
        { dim: 'data', units: [['gb', 1024, 'GB'], ['mb', 1, 'MB'], ['kb', 1 / 1024, 'KB']] },
        { dim: 'calendar', units: [['週間', 7, '週間'], ['weeks', 7, 'weeks'], ['week', 7, 'week'],
          ['週', 7, '週'], ['日間', 1, '日'], ['days', 1, 'days'], ['day', 1, 'day'], ['日', 1, '日']] },
        { dim: 'months', units: [['years', 12, 'years'], ['year', 12, 'year'], ['年', 12, '年'],
          ['か月', 1, 'か月'], ['ヶ月', 1, 'か月'], ['ヵ月', 1, 'か月'],
          ['months', 1, 'months'], ['month', 1, 'month']] },
      ];
      const compoundUnitOf = (word) => {
        const w = String(word).toLowerCase();
        for (const g of COMPOUND_DIMS) for (const [alias, factor, label] of g.units)
          if (alias === w) return { dim: g.dim, factor, label };
        return null;
      };
      {
        const aliasAlt = COMPOUND_DIMS.flatMap(g => g.units.map(u => u[0]))
          .sort((a, b) => b.length - a.length)
          .map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
        const compRe = new RegExp('([\\d,]+(?:\\.\\d+)?)\\s*(' + aliasAlt + ')(?![a-z])', 'gi');
        const comps = [];
        let cm;
        while ((cm = compRe.exec(t))) {
          const u = compoundUnitOf(cm[2]);
          if (u) comps.push({ value: numOf(cm[1]), unit: u, raw: cm[0],
            start: cm.index, end: cm.index + cm[0].length,
            half: t[cm.index + cm[0].length] === '半' });
        }
        // longest run of adjacent same-dimension components
        let bestRun = null;
        for (let i = 0; i < comps.length; i++) {
          const run = [comps[i]];
          for (let j = i + 1; j < comps.length; j++) {
            const gap = t.slice(run[run.length - 1].end, comps[j].start);
            if (comps[j].unit.dim !== run[0].unit.dim) break;
            if (!/^[\sと、,]*$/.test(gap) && !/^\s*(and\s*)?$/.test(gap)) break;
            run.push(comps[j]);
          }
          if (!bestRun || run.length > bestRun.length) bestRun = run;
        }
        // Single calendar/month quantity asked in another unit of the same
        // dimension (「1週間は何日？」「1年は何か月？」) converts too; the
        // target-unit requirement keeps dates (「3日後」) out of this path.
        const isCompound = bestRun && (bestRun.length >= 2 ||
          (bestRun.length === 1 && (bestRun[0].half ||
            (bestRun[0].unit.dim === 'calendar' || bestRun[0].unit.dim === 'months'))));
        if (isCompound) {
          const before = t.slice(0, bestRun[0].start);
          const after = t.slice(bestRun[bestRun.length - 1].end);
          const targetM = after.match(new RegExp('何\\s*(' + aliasAlt + ')(?![a-z])', 'i')) ||
            before.match(new RegExp('how many\\s+(' + aliasAlt + ')\\b', 'i')) ||
            after.match(new RegExp('\\bin\\s+(' + aliasAlt + ')\\b', 'i'));
          const target = targetM ? compoundUnitOf(targetM[1]) : null;
          if (target && target.dim === bestRun[0].unit.dim &&
              !(bestRun.length === 1 && !bestRun[0].half &&
                target.factor === bestRun[0].unit.factor)) {
            const totalBase = bestRun.reduce((sum, c) =>
              sum + (c.value + (c.half ? 0.5 : 0)) * c.unit.factor, 0);
            const out = totalBase / target.factor;
            const src = bestRun.map(c => fmtNum(c.value) + c.unit.label +
              (c.half ? '半' : '')).join(isJa ? '' : ' ');
            return doneCalc(
              `${src}は${fmtNum(out, Math.abs(out) < 1 ? 3 : 2)}${target.label}だよ。全部の分を足して計算している。`,
              `${src} is ${fmtNum(out, Math.abs(out) < 1 ? 3 : 2)} ${target.label}, adding every part together.`);
          }
        }
      }
      // --- speed x time / distance / time (時速60kmで2時間半, 60 km/h for 2.5 hours) ---
      const durationHours = (str) => {
        let dm = str.match(/([\d.]+)\s*時間\s*(半|([\d.]+)\s*分)?/);
        if (dm) return Number(dm[1]) + (dm[2] === '半' ? 0.5 : dm[3] ? Number(dm[3]) / 60 : 0);
        dm = str.match(/([\d.]+)\s*分\s*(半|([\d.]+)\s*秒)?/);
        if (dm) return (Number(dm[1]) + (dm[2] === '半' ? 0.5 : dm[3] ? Number(dm[3]) / 60 : 0)) / 60;
        dm = str.match(/([\d.]+)\s*hours?\s*(?:and\s*)?(?:([\d.]+)\s*minutes?)?/i);
        if (dm) return Number(dm[1]) + (dm[2] ? Number(dm[2]) / 60 : 0);
        dm = str.match(/([\d.]+)\s*minutes?/i);
        if (dm) return Number(dm[1]) / 60;
        return null;
      };
      {
        const jaSpeed = t.match(/(時速|分速|秒速)\s*([\d,]+(?:\.\d+)?)\s*(km|キロメートル|キロ|m|メートル)/i);
        const enSpeed = low.match(/([\d,]+(?:\.\d+)?)\s*(km\/h|km per hour|kilometers per hour|mph|miles per hour|m\/s)/);
        const hours = durationHours(t) != null ? durationHours(t) : durationHours(low);
        if ((jaSpeed || enSpeed) && hours != null && hours > 0 &&
            /何\s*(km|キロ|m|メートル|マイル)|how (far|many)|進む|走る|移動|distance/.test(t + ' ' + low)) {
          let kmh, label;
          if (jaSpeed) {
            const v = numOf(jaSpeed[2]);
            const isKm = /km|キロ/i.test(jaSpeed[3]);
            const perHour = jaSpeed[1] === '時速' ? v : jaSpeed[1] === '分速' ? v * 60 : v * 3600;
            kmh = isKm ? perHour : perHour / 1000;
            label = `${jaSpeed[1]}${fmtNum(v)}${isKm ? 'km' : 'm'}`;
          } else {
            const v = numOf(enSpeed[1]);
            kmh = /mph|miles/.test(enSpeed[2]) ? v * 1.609344
              : enSpeed[2] === 'm/s' ? v * 3.6 : v;
            label = `${fmtNum(v)} ${enSpeed[2]}`;
          }
          const distKm = kmh * hours;
          const wantMiles = /マイル|miles/.test(t + ' ' + low);
          const dist = wantMiles ? distKm / 1.609344 : distKm;
          const unit = wantMiles ? (isJa ? 'マイル' : 'miles') : 'km';
          return doneCalc(
            `${label}で${fmtNum(hours)}時間進むと${fmtNum(dist)}${unit}だよ（${fmtNum(kmh)}km/h × ${fmtNum(hours)}時間）。`,
            `At ${label} for ${fmtNum(hours)} hours you cover ${fmtNum(dist)} ${unit} (${fmtNum(kmh)} km/h x ${fmtNum(hours)} hours).`);
        }
        // distance / speed = time: 120kmを時速60kmで何時間？
        const distM = t.match(/([\d,]+(?:\.\d+)?)\s*(km|キロメートル|キロ)/i) ||
          low.match(/([\d,]+(?:\.\d+)?)\s*(km|kilometers?|miles?)\b/);
        if ((jaSpeed || enSpeed) && distM && /何時間|何分|how long/.test(t + ' ' + low)) {
          let kmh;
          if (jaSpeed) {
            const v = numOf(jaSpeed[2]);
            const perHour = jaSpeed[1] === '時速' ? v : jaSpeed[1] === '分速' ? v * 60 : v * 3600;
            kmh = /km|キロ/i.test(jaSpeed[3]) ? perHour : perHour / 1000;
          } else {
            const v = numOf(enSpeed[1]);
            kmh = /mph|miles/.test(enSpeed[2]) ? v * 1.609344 : v;
          }
          const distKm = /mile/.test(distM[2]) ? numOf(distM[1]) * 1.609344 : numOf(distM[1]);
          if (kmh > 0) {
            const h = distKm / kmh;
            return doneCalc(
              `${fmtNum(distKm)}kmを時速${fmtNum(kmh)}kmで進むと${fmtNum(h)}時間（${fmtNum(h * 60)}分）かかるよ。`,
              `${fmtNum(distKm)} km at ${fmtNum(kmh)} km/h takes ${fmtNum(h)} hours (${fmtNum(h * 60)} minutes).`);
          }
        }
      }
      // --- days until a specific date (今年の12月25日まであと何日) ---
      {
        const MONTHS_EN = { january: 1, february: 2, march: 3, april: 4, may: 5,
          june: 6, july: 7, august: 8, september: 9, october: 10, november: 11,
          december: 12, jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8,
          sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
        let target = null, explicitYear = null, dateLabel = '';
        let dm = t.match(/(今年|来年|再来年)?の?\s*(\d{1,2})月(\d{1,2})日まで(?:あと)?何日/) ||
          t.match(/(\d{4})年(\d{1,2})月(\d{1,2})日まで(?:あと)?何日/);
        if (dm && dm[1] && /^\d{4}$/.test(dm[1])) {
          explicitYear = Number(dm[1]);
          target = { month: Number(dm[2]), day: Number(dm[3]) };
        } else if (dm) {
          const nowY = new Date().getFullYear();
          explicitYear = dm[1] === '今年' ? nowY : dm[1] === '来年' ? nowY + 1
            : dm[1] === '再来年' ? nowY + 2 : null;
          target = { month: Number(dm[2]), day: Number(dm[3]) };
        }
        if (!target && /クリスマスまで(?:あと)?何日/.test(t))
          target = { month: 12, day: 25 };
        if (!target && /(大晦日|年末)まで(?:あと)?何日/.test(t) && !/今年あと|今年はあと/.test(t))
          target = { month: 12, day: 31 };
        if (!target && /(元日|お正月|新年)まで(?:あと)?何日/.test(t))
          target = { month: 1, day: 1 };
        if (!target) {
          const em = low.match(/how many days (?:are there )?(?:until|till|to|before)\s+(christmas|new year'?s day|([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?)/);
          if (em) {
            if (em[1] === 'christmas') target = { month: 12, day: 25 };
            else if (/new year/.test(em[1])) target = { month: 1, day: 1 };
            else if (MONTHS_EN[em[2]]) {
              target = { month: MONTHS_EN[em[2]], day: Number(em[3]) };
              if (em[4]) explicitYear = Number(em[4]);
            }
          }
        }
        if (target && target.month >= 1 && target.month <= 12 &&
            target.day >= 1 && target.day <= 31) {
          const now = new Date(); now.setHours(0, 0, 0, 0);
          let year = explicitYear != null ? explicitYear : now.getFullYear();
          let dest = new Date(year, target.month - 1, target.day);
          let diff = Math.round((dest - now) / 86400000);
          let rolled = false;
          if (explicitYear == null && diff < 0) {
            year += 1; rolled = true;
            dest = new Date(year, target.month - 1, target.day);
            diff = Math.round((dest - now) / 86400000);
          }
          dateLabel = isJa ? `${year}年${target.month}月${target.day}日`
            : dest.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
          if (diff < 0)
            return doneCalc(
              `${dateLabel}はもう過ぎていて、${-diff}日前だよ。端末の時計から数えている。`,
              `${dateLabel} has already passed; it was ${-diff} days ago, counting from your device clock.`);
          if (diff === 0)
            return doneCalc(`今日が${dateLabel}だよ。あと0日だね。`,
              `Today is ${dateLabel}; zero days to go.`);
          return doneCalc(
            `${dateLabel}まであと${diff}日だよ${rolled ? '（今年分は過ぎたので来年分で数えている）' : ''}。端末の時計から数えている。`,
            `There are ${diff} days until ${dateLabel}${rolled ? ' (this year\'s has passed, so this counts to next year)' : ''}, counting from your device clock.`);
        }
      }
      // --- English / currency money: % off, split + tip ---
      {
        const curM = t.match(/([$€£])\s*([\d,]+(?:\.\d+)?)/) ||
          low.match(/([\d,]+(?:\.\d+)?)\s*(dollars?|euros?|pounds?)\b/);
        const curSym = curM ? (curM[1].length === 1 && '$€£'.includes(curM[1])
          ? curM[1] : { dollar: '$', dollars: '$', euro: '€', euros: '€',
              pound: '£', pounds: '£' }[curM[2]] || '$') : null;
        const curAmt = curM ? numOf(curSym === curM[1] ? curM[2] : curM[1]) : null;
        const money = (v) => curSym + fmtNum(Math.round(v * 100) / 100);
        const tipM = low.match(/([\d.]+)\s*%\s*tip/) || t.match(/(?:チップ|サービス料)\s*([\d.]+)\s*%/) ||
          t.match(/([\d.]+)\s*%\s*(?:の)?(?:チップ|サービス料)/);
        const splitPeople = (low.match(/(?:among|between|for)\s+(\d+)\s*(?:people|persons|friends)?/) ||
          low.match(/split[^.]*?(\d+)\s*(?:ways|people)/) ||
          t.match(/(\d+)\s*人で(?:割|分け)/) || [])[1];
        if (curAmt != null && tipM && splitPeople &&
            /split|share|割り勘|割る|分ける/.test(low + t)) {
          const tipPct = Number(tipM[1]), people = Number(splitPeople);
          const total = curAmt * (1 + tipPct / 100);
          return doneCalc(
            `${money(curAmt)}にチップ${fmtNum(tipPct)}%を足すと合計${money(total)}で、${people}人で割ると1人${money(total / people)}だよ。`,
            `${money(curAmt)} with a ${fmtNum(tipPct)}% tip comes to ${money(total)} in total, so split among ${people} people that is ${money(total / people)} each.`);
        }
        // yen split with tip / service charge
        const yenSplit = t.match(/([\d,]+(?:\.\d+)?)\s*円を\s*(\d+)\s*人で(?:割|分け)/) ||
          t.match(/([\d,]+(?:\.\d+)?)\s*円の割り勘.*?(\d+)\s*人/);
        if (yenSplit && tipM) {
          const base = numOf(yenSplit[1]), people = Number(yenSplit[2]);
          const tipPct = Number(tipM[1]);
          const total = base * (1 + tipPct / 100);
          return doneCalc(
            `${fmtNum(base)}円に${fmtNum(tipPct)}%を足すと合計${fmtNum(total)}円で、${people}人で割ると1人${fmtNum(total / people)}円だよ。`,
            `${fmtNum(base)} yen plus ${fmtNum(tipPct)}% is ${fmtNum(total)} yen in total, or ${fmtNum(total / people)} yen each among ${people} people.`);
        }
        if (curAmt != null) {
          const offM = low.match(/([\d.]+)\s*%\s*off/) ||
            low.match(/([\d.]+)\s*%\s*(?:discount|reduction)/);
          if (offM) {
            const pct = Number(offM[1]);
            const pay = curAmt * (1 - pct / 100);
            return doneCalc(
              `${money(curAmt)}の${fmtNum(pct)}%オフは${money(pay)}だよ。引かれる分は${money(curAmt - pay)}だね。`,
              `${fmtNum(pct)}% off ${money(curAmt)} is ${money(pay)}; you save ${money(curAmt - pay)}.`);
          }
          if (tipM && /tip/.test(low)) {
            const pct = Number(tipM[1]);
            const tip = curAmt * pct / 100;
            return doneCalc(
              `${money(curAmt)}のチップ${fmtNum(pct)}%は${money(tip)}で、合計${money(curAmt + tip)}だよ。`,
              `A ${fmtNum(pct)}% tip on ${money(curAmt)} is ${money(tip)}, for a total of ${money(curAmt + tip)}.`);
          }
          if (splitPeople && /split|share/.test(low)) {
            const people = Number(splitPeople);
            return doneCalc(
              `${money(curAmt)}を${people}人で割ると1人${money(curAmt / people)}だよ。`,
              `${money(curAmt)} split among ${people} people is ${money(curAmt / people)} each.`);
          }
        }
      }
      // --- dates (device clock) ---
      const WD_JA = ['日', '月', '火', '水', '木', '金', '土'];
      const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
      const fmtDateJa = (d) => `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（${WD_JA[d.getDay()]}曜日）`;
      const fmtDateEn = (d) => d.toLocaleDateString('en-US',
        { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
      const dateAnswer = (d, jaLead, enLead) => doneCalc(
        `${jaLead}${fmtDateJa(d)}だよ。端末の時計から計算している。`,
        `${enLead}${fmtDateEn(d)}. Calculated from your device clock.`);
      if ((m = t.match(/(来週|今週|再来週)の(月|火|水|木|金|土|日)曜/))) {
        const target = WD_JA.indexOf(m[2]);
        const base = today0();
        const monday = new Date(base);
        monday.setDate(base.getDate() - ((base.getDay() + 6) % 7) +
          (m[1] === '来週' ? 7 : m[1] === '再来週' ? 14 : 0));
        monday.setDate(monday.getDate() + ((target + 6) % 7));
        return dateAnswer(monday, `${m[1]}の${m[2]}曜日は`, `That ${m[2]}曜日 is `);
      }
      if ((m = low.match(/\b(next|this) (monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/))) {
        const names = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
        const target = names.indexOf(m[2]);
        const base = today0();
        const monday = new Date(base);
        monday.setDate(base.getDate() - ((base.getDay() + 6) % 7) + (m[1] === 'next' ? 7 : 0));
        monday.setDate(monday.getDate() + ((target + 6) % 7));
        return dateAnswer(monday, '', `That ${m[2]} is `);
      }
      if ((m = t.match(/(\d+)\s*(日|週間|週|か月|ヶ月|か月後|年)後/)) ||
          (m = low.match(/\bin (\d+) (days?|weeks?|months?|years?)\b/))) {
        const n = Number(m[1]);
        const unit = m[2];
        const d = today0();
        if (/日|day/.test(unit)) d.setDate(d.getDate() + n);
        else if (/週|week/.test(unit)) d.setDate(d.getDate() + n * 7);
        else if (/か月|ヶ月|month/.test(unit)) d.setMonth(d.getMonth() + n);
        else d.setFullYear(d.getFullYear() + n);
        return dateAnswer(d, `${n}${/day|week|month|year/.test(unit) ? '' : unit}後は`,
          `In ${n} ${unit.replace(/s$/, '')}${n === 1 ? '' : 's'} it will be `);
      }
      if ((m = t.match(/(\d+)\s*日前/))) {
        const d = today0(); d.setDate(d.getDate() - Number(m[1]));
        return dateAnswer(d, `${m[1]}日前は`, `${m[1]} days ago was `);
      }
      if (/今年あと何日|今年はあと何日|年末まであと何日|今年残り/.test(t) ||
          /days (are )?left (in|this) year|how many days.*end of the year/.test(low)) {
        const now = today0();
        const end = new Date(now.getFullYear(), 11, 31);
        const left = Math.round((end - now) / 86400000);
        return doneCalc(
          `今年はあと${left}日だよ。今日を含めると${left + 1}日で、12月31日まで数えている。`,
          `There are ${left} days left this year after today, ${left + 1} including today, counting to December 31.`);
      }
      if (/月末まであと何日|今月あと何日/.test(t)) {
        const now = today0();
        const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
        const left = Math.round((end - now) / 86400000);
        return doneCalc(
          `今月はあと${left}日で、月末は${fmtDateJa(end)}だよ。`,
          `${left} days left this month; it ends on ${fmtDateEn(end)}.`);
      }
      if ((m = t.match(/(今日|明日|明後日|昨日|一昨日)は何曜日|何曜日[？?]?$/)) &&
          /(今日|明日|明後日|昨日)/.test(t)) {
        const offset = { '今日': 0, '明日': 1, '明後日': 2, '昨日': -1 }[m[1]] || 0;
        const d = today0(); d.setDate(d.getDate() + offset);
        return doneCalc(`${m[1]}は${WD_JA[d.getDay()]}曜日、${fmtDateJa(d)}だよ。`,
          `That day is ${fmtDateEn(d)}.`);
      }
      if ((m = t.match(/(明日|明後日)は何日/))) {
        const d = today0(); d.setDate(d.getDate() + (m[1] === '明日' ? 1 : 2));
        return dateAnswer(d, `${m[1]}は`, 'That day is ');
      }
      if (/今日は何曜日/.test(t)) {
        const d = today0();
        return doneCalc(`今日は${WD_JA[d.getDay()]}曜日、${fmtDateJa(d)}だよ。`,
          `Today is ${fmtDateEn(d)}.`);
      }
      // --- money: discount / tax / split / percent ---
      const yen = (v) => fmtNum(Math.round(v * 100) / 100) + '円';
      if ((m = t.match(/([\d,]+(?:\.\d+)?)\s*円の\s*(\d+(?:\.\d+)?)\s*割引/))) {
        const price = numOf(m[1]), wari = Number(m[2]);
        const pay = price * (1 - wari / 10);
        return doneCalc(
          `${yen(price)}の${wari}割引は${yen(pay)}だよ。引かれる分は${yen(price - pay)}で、元の${fmtNum((1 - wari / 10) * 100)}%を払う形だね。`,
          `${wari}割引 on ${yen(price)} leaves ${yen(pay)} to pay; you save ${yen(price - pay)}.`);
      }
      if ((m = t.match(/([\d,]+(?:\.\d+)?)\s*円の\s*(\d+(?:\.\d+)?)\s*(?:%|パーセント)\s*(?:オフ|引き|割引|off)/i)) ||
          (m = low.match(/(\d+(?:\.\d+)?)\s*%\s*off\s*(?:of\s*)?([\d,]+(?:\.\d+)?)/))) {
        const price = m[2] && /off/.test(low) && t === low ? numOf(m[2]) : numOf(m[1]);
        const pct = /off/.test(low) && t === low ? Number(m[1]) : Number(m[2]);
        const pay = price * (1 - pct / 100);
        return doneCalc(
          `${yen(price)}の${fmtNum(pct)}%オフは${yen(pay)}だよ。引かれる分は${yen(price - pay)}だね。`,
          `${fmtNum(pct)}% off ${yen(price)} is ${yen(pay)}; you save ${yen(price - pay)}.`);
      }
      if ((m = t.match(/([\d,]+(?:\.\d+)?)\s*円の半額/))) {
        const price = numOf(m[1]);
        return doneCalc(`${yen(price)}の半額は${yen(price / 2)}だよ。`,
          `Half of ${yen(price)} is ${yen(price / 2)}.`);
      }
      if ((m = t.match(/税込(?:み)?\s*([\d,]+(?:\.\d+)?)\s*円/)) && /税抜|本体/.test(t)) {
        const total = numOf(m[1]);
        const rateM = t.match(/(\d+(?:\.\d+)?)\s*(?:%|パーセント)/);
        const rate = rateM ? Number(rateM[1]) : 10;
        const base = total / (1 + rate / 100);
        return doneCalc(
          `税込${yen(total)}の税抜き価格は約${yen(base)}だよ（消費税${fmtNum(rate)}%として、${yen(total)}÷${fmtNum(1 + rate / 100)}）。税額分は約${yen(total - base)}だね。`,
          `${yen(total)} including ${fmtNum(rate)}% tax is about ${yen(base)} before tax; the tax part is about ${yen(total - base)}.`);
      }
      if ((m = t.match(/([\d,]+(?:\.\d+)?)\s*円に消費税\s*(\d+(?:\.\d+)?)?\s*(?:%|パーセント)?/)) ||
          ((m = t.match(/([\d,]+(?:\.\d+)?)\s*円.*税込(?:み)?(?:価格)?は/)) && !/税抜/.test(t))) {
        const price = numOf(m[1]);
        const rate = m[2] ? Number(m[2]) : 10;
        const total = price * (1 + rate / 100);
        return doneCalc(
          `${yen(price)}に消費税${fmtNum(rate)}%を足すと${yen(total)}だよ。税額は${yen(total - price)}だね。`,
          `${yen(price)} plus ${fmtNum(rate)}% consumption tax is ${yen(total)}; the tax is ${yen(total - price)}.`);
      }
      if ((m = t.match(/([\d,]+(?:\.\d+)?)\s*円を\s*(\d+)\s*人で(?:割る|割ると|割り勘|分ける)/)) ||
          (m = t.match(/([\d,]+(?:\.\d+)?)\s*円の割り勘.*?(\d+)\s*人/))) {
        const total = numOf(m[1]), people = Number(m[2]);
        if (people > 0) {
          const each = total / people;
          const rounded = Math.ceil(each);
          const extra = rounded * people - total;
          return doneCalc(
            `${yen(total)}を${people}人で割ると1人${fmtNum(each)}円だよ。` +
            (extra > 0 ? `きりのいい${yen(rounded)}ずつ集めると${yen(extra)}余る計算だね。` : 'ちょうど割り切れるね。'),
            `${yen(total)} split among ${people} people is ${fmtNum(each)} yen each.` +
            (extra > 0 ? ` Collecting a round ${yen(rounded)} each leaves ${yen(extra)} over.` : ' It divides exactly.'));
        }
      }
      if ((m = t.match(/([\d,]+(?:\.\d+)?)\s*は\s*([\d,]+(?:\.\d+)?)\s*の何(?:パーセント|%)/))) {
        const a = numOf(m[1]), b = numOf(m[2]);
        if (b !== 0) return doneCalc(
          `${fmtNum(a)}は${fmtNum(b)}の${fmtNum(a / b * 100)}%だよ（${fmtNum(a)}÷${fmtNum(b)}×100）。`,
          `${fmtNum(a)} is ${fmtNum(a / b * 100)}% of ${fmtNum(b)}.`);
      }
      if ((m = t.match(/([\d,]+(?:\.\d+)?)\s*の\s*(\d+(?:\.\d+)?)\s*(?:%|パーセント)/)) ||
          (m = low.match(/(\d+(?:\.\d+)?)\s*%\s*of\s*([\d,]+(?:\.\d+)?)/))) {
        const enForm = /% of/.test(low) && !/の/.test(t);
        const base = enForm ? numOf(m[2]) : numOf(m[1]);
        const pct = enForm ? Number(m[1]) : Number(m[2]);
        return doneCalc(
          `${fmtNum(base)}の${fmtNum(pct)}%は${fmtNum(base * pct / 100)}だよ。`,
          `${fmtNum(pct)}% of ${fmtNum(base)} is ${fmtNum(base * pct / 100)}.`);
      }
      if ((m = t.match(/([\d,]+(?:\.\d+)?)\s*円の\s*(\d+(?:\.\d+)?)\s*割(?:は|だと|に)/))) {
        const price = numOf(m[1]), wari = Number(m[2]);
        return doneCalc(`${yen(price)}の${wari}割は${yen(price * wari / 10)}だよ。`,
          `${wari}割 of ${yen(price)} is ${yen(price * wari / 10)}.`);
      }
      // --- unit conversion ---
      const UNITS = [
        // [aliases, toBase factor, label ja, label en] grouped by dimension
        { dim: 'length', units: [
          [['km', 'キロメートル', 'キロ', 'kilometers', 'kilometres', 'kilometer', 'kilometre'], 1000, 'km'], [['m', 'メートル', 'meters', 'metres', 'meter', 'metre'], 1, 'm'],
          [['cm', 'センチメートル', 'センチ', 'centimeters', 'centimetres', 'centimeter', 'centimetre'], 0.01, 'cm'], [['mm', 'ミリメートル', 'ミリ', 'millimeters', 'millimetres', 'millimeter', 'millimetre'], 0.001, 'mm'],
          [['マイル', 'mile', 'miles'], 1609.344, 'マイル'],
          [['フィート', 'feet', 'foot', 'ft'], 0.3048, 'フィート'],
          [['インチ', 'inch', 'inches'], 0.0254, 'インチ'],
          [['ヤード', 'yard', 'yards'], 0.9144, 'ヤード']] },
        { dim: 'mass', units: [
          [['kg', 'キログラム', 'kilograms', 'kilogram'], 1000, 'kg'], [['g', 'グラム', 'grams', 'gram'], 1, 'g'],
          [['ポンド', 'pound', 'pounds', 'lb', 'lbs'], 453.59237, 'ポンド'],
          [['オンス', 'ounce', 'ounces', 'oz'], 28.349523125, 'オンス'],
          [['トン', 'ton', 'tons'], 1000000, 'トン']] },
        { dim: 'data', units: [
          [['tb'], 1024 ** 4, 'TB'], [['gb'], 1024 ** 3, 'GB'],
          [['mb'], 1024 ** 2, 'MB'], [['kb'], 1024, 'KB'], [['バイト', 'byte', 'bytes'], 1, 'バイト']] },
        { dim: 'volume', units: [
          [['l', 'リットル', 'liters', 'litres', 'liter', 'litre'], 1000, 'L'], [['ml', 'ミリリットル', 'milliliters', 'millilitres', 'milliliter', 'millilitre'], 1, 'mL']] },
        { dim: 'time', units: [
          [['時間', 'hour', 'hours'], 3600, '時間'], [['分', 'minute', 'minutes'], 60, '分'],
          [['秒', 'second', 'seconds'], 1, '秒']] },
      ];
      // temperature is affine, handled separately
      if ((m = low.match(/(-?\d+(?:\.\d+)?)\s*(?:degrees?\s*)?(fahrenheit|°f)\b/)) &&
          /celsius|centigrade/.test(low)) {
        const f = Number(m[1]), c = (f - 32) * 5 / 9;
        return doneCalc(`${fmtNum(f)}°Fは摂氏${fmtNum(c)}℃だよ。`,
          `${fmtNum(f)} degrees Fahrenheit is ${fmtNum(c)} degrees Celsius.`);
      }
      if ((m = low.match(/(-?\d+(?:\.\d+)?)\s*(?:degrees?\s*)?(celsius|centigrade|°c)\b/)) &&
          /fahrenheit/.test(low)) {
        const c = Number(m[1]), f = c * 9 / 5 + 32;
        return doneCalc(`${fmtNum(c)}℃は華氏${fmtNum(f)}°Fだよ。`,
          `${fmtNum(c)} degrees Celsius is ${fmtNum(f)} degrees Fahrenheit.`);
      }
      if ((m = t.match(/(-?\d+(?:\.\d+)?)\s*(?:°\s*)?(F|℉|華氏)/)) && /摂氏|℃|celsius/i.test(t)) {
        const f = Number(m[1]), c = (f - 32) * 5 / 9;
        return doneCalc(`${fmtNum(f)}°Fは摂氏${fmtNum(c)}℃だよ（（${fmtNum(f)}−32）×5÷9）。`,
          `${fmtNum(f)}°F is ${fmtNum(c)}°C.`);
      }
      if ((m = t.match(/(-?\d+(?:\.\d+)?)\s*(?:°\s*)?(C|℃|摂氏)/)) && /華氏|℉|fahrenheit/i.test(t)) {
        const c = Number(m[1]), f = c * 9 / 5 + 32;
        return doneCalc(`${fmtNum(c)}℃は華氏${fmtNum(f)}°Fだよ（${fmtNum(c)}×9÷5＋32）。`,
          `${fmtNum(c)}°C is ${fmtNum(f)}°F.`);
      }
      const findUnit = (word) => {
        const w = word.toLowerCase();
        for (const g of UNITS) for (const [aliases, factor, label] of g.units)
          if (aliases.some(a => a.toLowerCase() === w))
            return { dim: g.dim, factor, label };
        return null;
      };
      const unitWords = UNITS.flatMap(g => g.units.flatMap(u => u[0]))
        .sort((a, b) => b.length - a.length)
        .map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
      const unitRe = new RegExp('(-?\\d+(?:\\.\\d+)?)\\s*(' + unitWords + ')', 'i');
      const um = t.match(unitRe);
      if (um && (/換算|変換|何|にすると|だと|は/.test(t) || /\b(how many|how much|convert|in|to|equals?)\b/i.test(t))) {
        const from = findUnit(um[2]);
        const rest = t.slice(um.index + um[0].length) + ' ' + t.slice(0, um.index);
        // ASCII unit names need word boundaries, or "how many miles"
        // matches the m in "many" and converts to meters.
        const targetAlt = UNITS.flatMap(g => g.units.flatMap(u => u[0]))
          .sort((a, b) => b.length - a.length)
          .map(w => {
            const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return /^[a-z]+$/i.test(w) ? '(?<![a-z])' + esc + '(?![a-z])' : esc;
          }).join('|');
        const targetRe = new RegExp('(' + targetAlt + ')', 'ig');
        let tm, to = null;
        while ((tm = targetRe.exec(rest))) {
          const cand = findUnit(tm[1]);
          if (cand && cand.dim === from.dim && cand.label !== from.label) { to = cand; break; }
        }
        if (from && to) {
          const v = Number(um[1]);
          const out = v * from.factor / to.factor;
          const note = from.dim === 'data'
            ? (isJa ? '（1GBは1024MBとして計算している）' : ' (using 1 GB = 1024 MB)') : '';
          const enLabel = (l) => ({ 'マイル': 'miles', 'フィート': 'feet',
            'インチ': 'inches', 'ヤード': 'yards', 'ポンド': 'pounds',
            'オンス': 'ounces', 'トン': 'tons', 'バイト': 'bytes',
            '時間': 'hours', '分': 'minutes', '秒': 'seconds' }[l] || l);
          return doneCalc(
            `${fmtNum(v)}${from.label}は${fmtNum(out, Math.abs(out) < 1 ? 3 : 2)}${to.label}だよ。${note}`,
            `${fmtNum(v)} ${enLabel(from.label)} is ${fmtNum(out, Math.abs(out) < 1 ? 3 : 2)} ${enLabel(to.label)}.${note}`);
        }
      }
      // --- antonyms (small closed vocabulary, Core conversation) ---
      const ANTONYMS = {
        '明るい': '暗い', '暗い': '明るい', '大きい': '小さい', '小さい': '大きい',
        '暑い': '寒い', '寒い': '暑い', '熱い': '冷たい', '冷たい': '熱い',
        '高い': '低い', '低い': '高い', '安い': '高い', '速い': '遅い', '遅い': '速い',
        '早い': '遅い', '長い': '短い', '短い': '長い', '多い': '少ない', '少ない': '多い',
        '重い': '軽い', '軽い': '重い', '強い': '弱い', '弱い': '強い',
        '新しい': '古い', '古い': '新しい', '近い': '遠い', '遠い': '近い',
        '広い': '狭い', '狭い': '広い', '太い': '細い', '細い': '太い',
        '甘い': '辛い', '辛い': '甘い', 'うるさい': '静か', '静か': 'うるさい',
        '忙しい': '暇', '暇': '忙しい', '難しい': '簡単', '簡単': '難しい',
        '好き': '嫌い', '嫌い': '好き', '上手': '下手', '下手': '上手',
        '便利': '不便', '不便': '便利', '安全': '危険', '危険': '安全',
        '自由': '不自由', '昼': '夜', '夜': '昼', '朝': '夜', '上': '下', '下': '上',
        '前': '後ろ', '後ろ': '前', '右': '左', '左': '右', '始まり': '終わり',
        '終わり': '始まり', '成功': '失敗', '失敗': '成功', '勝ち': '負け', '負け': '勝ち',
        '増える': '減る', '減る': '増える', '開く': '閉まる', '閉まる': '開く',
        '入る': '出る', '出る': '入る', '買う': '売る', '売る': '買う',
        '貸す': '借りる', '借りる': '貸す', '教える': '教わる', '行く': '帰る',
        '来る': '帰る', '起きる': '寝る', '寝る': '起きる', '笑う': '泣く', '泣く': '笑う',
      };
      if ((m = t.match(/^(.{1,12}?)(?:の|って)?反対(?:語|言葉)?(?:は|って)?[？?]?$/)) ||
          (m = t.match(/^(?:じゃあ|では)?(.{1,12}?)の反対は[？?]?$/))) {
        const word = m[1].replace(/^(じゃあ|では)/, '').trim();
        if (ANTONYMS[word]) {
          state.lastAntonym = word;
          return { intent: 'chat', text: isJa
            ? `「${word}」の反対は「${ANTONYMS[word]}」だよ。`
            : `The opposite of "${word}" is "${ANTONYMS[word]}".` };
        }
      }
      if (/^(それ|その|あれ)の反対は[？?]?$/.test(t) && state.lastAntonym) {
        const word = ANTONYMS[state.lastAntonym];
        const back = word && ANTONYMS[word];
        if (back) {
          state.lastAntonym = word;
          return { intent: 'chat', text: `「${word}」の反対は「${back}」だよ。` };
        }
      }
      return null;
    }

    // ---------- v1.2: conversation context & everyday check-ins ----------
    function contextAnswer(text, lang, trace) {
      const isJa = lang !== 'en';
      const t = String(text).trim();
      const low = normSpaced(t).replace(/’/g, "'");
      const turns = state.recentTurns || [];
      // User's own birthday is a celebration, not a question about the
      // assistant's age (selfAnswer must never swallow this).
      if ((isJa && /(私|俺|僕|今日は私|今日)の?誕生日|誕生日なんだ|誕生日です|誕生日だよ/.test(t) &&
            !/あなた|君|prism/i.test(t)) ||
          (!isJa && /\b(today is |it'?s |it is )?my birthday\b/.test(low)))
        return { intent: 'chat', text: isJa
          ? 'お誕生日おめでとう。今日が誕生日なんだね。何かお祝いらしい予定はある？ケーキでも食べられたらいいね。'
          : 'Happy birthday. Today is your birthday, then. Any celebration planned? Cake would be a good start.' };
      // Personal data about a third party (or the user): honest refusal,
      // never routed to the product-privacy explanation. Code requests
      // about phone-number validation etc. are not this.
      if (!/コード|正規表現|バリデーション|検証|形式|書いて|作って|関数|regex|validation|validate|format/i.test(t) &&
          ((isJa && /(電話番号|住所|メールアドレス|パスワード|口座番号|個人情報|携帯番号)/.test(t) &&
            /教えて|知りたい|知ってる|何番|どこ/.test(t) &&
            !/^(私|俺|僕)の/.test(t)) ||
           (!isJa && /\b(phone number|address|email|password|personal (data|information))\b/.test(low) &&
            /\b(tell me|give me|what is|do you know|find)\b/.test(low) &&
            !/\bmy (phone|address|email|password)\b/.test(low))))
        return { intent: 'unknown', text: isJa
          ? 'それは知らないし、個人の連絡先やパスワードのような情報は、持っていたとしても教えられないんだ。知ったかぶりはしない主義だから、正直に言うね。本人に直接聞くか、公式の連絡先を探すのが確実だよ。'
          : 'I do not know that, and personal contact details or passwords are not something I could share even if I had them. Asking the person directly, or finding an official contact route, is the reliable way.' };
      // Compositional translation of clock-time / travel-time sentences:
      // 「会議は3時から始まります」型 and 「駅までどのくらいかかりますか」型
      // generalize over subject and hour, so a rule beats memorized entries.
      {
        const isTranslateAsk = /translate (in)?to english|in english/i.test(t) ||
          /を英語で|英語で言うと|英語では|英訳/.test(t);
        if (isTranslateAsk) {
          const subjects = { '会議': 'The meeting', 'ミーティング': 'The meeting',
            '授業': 'The class', 'レッスン': 'The lesson', '映画': 'The movie',
            '公演': 'The show', 'イベント': 'The event', '店': 'The shop',
            '営業': 'Business hours', '受付': 'Reception', '試験': 'The exam',
            'テスト': 'The test', '面接': 'The interview', '仕事': 'Work',
            '学校': 'School', '開演': 'The show', '開場': 'Doors' };
          const tm = t.match(/(会議|ミーティング|授業|レッスン|映画|公演|イベント|店|営業|受付|試験|テスト|面接|仕事|学校|開演|開場)?は?\s*(\d{1,2})時(半|(\d{1,2})分)?\s*(から|に)?\s*(始まります|始まる|開始します|開始する|開きます|開く|始まりますか)/);
          if (tm) {
            const subj = subjects[tm[1]] || 'It';
            const hour = Number(tm[2]);
            const mins = tm[3] === '半' ? '30' : tm[4] ? String(tm[4]).padStart(2, '0') : null;
            const clock = mins ? `${hour}:${mins}` : `${hour} o'clock`;
            const verb = /開/.test(tm[6]) ? 'opens' : 'starts';
            return { intent: 'fact', text: isJa
              ? `「${subj} ${verb} at ${clock}.」だよ。時刻は at を付けて言うのが基本で、3時ちょうどなら at three o'clock、3時半なら at three thirty になる。`
              : `"${subj} ${verb} at ${clock}." Clock times take at: at three o'clock on the hour, at three thirty for half past.` };
          }
          const places = { '駅': 'the station', '空港': 'the airport',
            'ホテル': 'the hotel', '学校': 'the school', '会社': 'the office',
            '病院': 'the hospital', '港': 'the port', 'バス停': 'the bus stop' };
          const pm = t.match(/(ここから)?(駅|空港|ホテル|学校|会社|病院|港|バス停)まで(どのくらい|何分|どれくらい)(かかりますか|かかります|かかる)/);
          if (pm) {
            const place = places[pm[2]];
            const from = pm[1] ? ' from here' : '';
            return { intent: 'fact', text: isJa
              ? `「How long does it take to get to ${place}${from}?」だよ。所要時間を聞く定型で、答えは It takes about ten minutes. のように言う。`
              : `"How long does it take to get to ${place}${from}?" The answer pattern is: It takes about ten minutes.` };
          }
        }
      }
      // "What were we talking about?"
      if (isJa ? /さっき何の話|何の話してた|さっきの話題|今何の話/.test(t)
               : /\bwhat were we (talking|discussing) about\b/.test(low)) {
        const topics = (state.dialogue.topics || []).map(x => x.label).filter(Boolean);
        const lastUser = [...turns].reverse().find(x => x.user);
        if (topics.length || lastUser) {
          const main = topics[0] || (lastUser && lastUser.user.slice(0, 30));
          const rest = topics.slice(1, 3);
          trace.steps.push(`直近の話題を要約した：${main}`);
          return { intent: 'followup', text: isJa
            ? `さっきは${main}の話をしていたよ。${rest.length ? `その前後で${rest.join('や')}の話も出たね。` : ''}続きを話そうか、それとも別の話題にする？`
            : `We were just talking about ${main}. Want to keep going with that, or switch topics?` };
        }
        return { intent: 'followup', text: isJa
          ? 'まだ具体的な話題は始まっていないよ。気になっていることを投げてみて。'
          : 'We have not really started a topic yet. Throw me something you are curious about.' };
      }
      // Continuation without a knowledge entry: expand the last answer.
      if ((isJa ? /^(もっと詳しく|詳しく教えて|もっと教えて|続きを教えて)[？?]?$/.test(t)
                : /^(tell me more|more details|go on)$/.test(low)) &&
          !state.lastEntry && turns.length) {
        const last = turns[turns.length - 1];
        if (last && last.answer) {
          trace.steps.push('直前の返信を掘り下げる継続として扱った');
          return { intent: 'followup', text: isJa
            ? `うん、さっきの話をもう少し掘り下げるね。${last.answer.slice(0, 300)}気になった部分を言葉にしてくれたら、そこを中心に話そう。`
            : `Sure, let me expand on that. ${last.answer.slice(0, 300)} Tell me which part you want to dig into.` };
        }
      }
      if ((isJa ? /^(例ちょうだい|例を教えて|例えば[？?]?|具体例ちょうだい)$/.test(t)
                : /^(give me an example|example please|for example)$/.test(low))) {
        const last = turns[turns.length - 1];
        const topic = state.lastEntry ? state.lastEntry.title
          : (state.dialogue.topics[0] && state.dialogue.topics[0].label);
        if (topic || (last && last.answer)) {
          trace.steps.push('直前の話題への具体例の依頼として扱った');
          return { intent: 'followup', text: isJa
            ? `例えば、${topic ? `「${topic}」で言うと` : 'さっきの話で言うと'}、日常の場面に置き換えて考えると分かりやすいよ。${last && last.answer ? last.answer.slice(0, 200) : ''}別の例も欲しければ、場面を指定してみて。`
            : `For example, putting ${topic || 'that'} into an everyday situation makes it concrete. ${last && last.answer ? last.answer.slice(0, 200) : ''} Ask for another example with a situation if you want.` };
        }
      }
      // Pack purpose / file capability: self questions with a named subject
      // that the generic self-answer must not swallow.
      if (isJa && /パックって何のため|パックは何のため|知識パック.*(何のため|目的)/.test(t))
        return { intent: 'chat', text: 'パックは、分野の知識と生成ルールをカートリッジみたいに差し替えるためのものだよ。Coreは会話と理解と記憶を担当して、事実はパック側に置く。だから用途に合わせてWorkbenchやGrooveboxみたいなパックを差し込むと、その分野で答えられるようになるんだ。' };
      if ((isJa ? /(txt|md|csv|json|ファイル).*(読み込|読める|開ける)/i.test(t) &&
            !/(コード|関数|書いて|実装|プログラム)/.test(t)
               : /\b(can you (read|open|load)|read) (a )?(txt|md|csv|json|file)/i.test(low)))
        return { intent: 'chat', text: isJa
          ? '読めるよ。txt、md、csv、jsonのファイルをこの画面にドロップするか、入力欄の横の添付ボタンから選んでみて。読み込んだら「要約して」「○○について書いてある？」「合計を出して」みたいに聞ける。全部このブラウザの中だけで処理して、外部には送らないよ。'
          : 'Yes. Drop a txt, md, csv, or json file onto this page, or use the attach button next to the input. Then ask me to summarize it, search it, or total a column. Everything stays in this browser; nothing is sent out.' };
      if (isJa && /ありがとう.*(助かった|助かりました)|助かった.*ありがとう/.test(t))
        return { intent: 'chat', text: 'どういたしまして、役に立ててよかったよ。また困ったらいつでも聞いてね。' };
      if (isJa && /(論文|記事|文章|本|資料)を?(英訳|翻訳)して/.test(t) &&
          !/「[^」]{2,}」/.test(t))
        return { intent: 'unknown', text: 'その文書自体は手元にないから、英訳はできないんだ。txtやmdファイルをドロップしてくれたら中身を読めるし、短い文なら「〜」と引用して聞いてくれたら訳すよ。' };
      // Personal specifics and realtime facts are honestly unknown.
      if (isJa && /私の(住所|電話番号|学校|会社|上司|先生|家族|友達|パスポート)/.test(t) &&
          /知ってる|誰|何|教えて/.test(t))
        return { intent: 'unknown', text: 'それはまだ教えてもらっていないから知らないよ。知ったかぶりはしない主義なんだ。覚えてほしいことがあれば「私の○○は△△だよ」と言ってくれたら記憶するね。' };
      if (isJa && /(明日|今日|来週|昨日).{0,10}(天気|株価|セトリ|結果|ニュース)/.test(t))
        return { intent: 'unknown', text: 'それはリアルタイムの情報で、オフラインの私には見られないんだ。知ったかぶりはしない主義だから、正直に言うね。仕組みや一般論の話なら付き合えるよ。' };
      // Everyday check-ins: acknowledge first, then ask one concrete thing.
      if (isJa) {
        const checkins = [
          [/明日.*(テスト|試験)|テスト.*明日/, '明日テストなんだね。応援してるよ。何の科目のテスト？範囲が決まってるなら、一緒に要点を整理しようか。'],
          [/(テスト|試験)が(ある|近い)|試験勉強/, 'テストが近いんだね。応援してるよ。何の科目から手をつける？苦手な範囲があれば一緒に整理しよう。'],
          [/面接が(ある|近い)|来週面接|明日面接/, '面接があるんだね、緊張するよね。準備は進んでる？想定質問を一緒に練習することもできるよ。'],
          [/ミスしちゃった|ミスした|失敗しちゃった|やらかした/, 'ミスしちゃったんだね、大丈夫？誰にでもあることだよ。次に同じことが起きない形にできれば、それで十分だと思う。何があったか話せる範囲で聞かせて。'],
          [/眠れない|寝れない|眠れなかった/, '眠れないのはしんどいね。寝る前に画面を落として、部屋を暗くして、呼吸をゆっくりにすると少し入りやすくなるよ。最近、寝る時間は一定にできてる？'],
          [/風邪|熱がある|具合が悪い|体調が悪い/, '体調が悪いんだね、無理しないで休んでね。水分を取って、温かくして寝るのが一番だよ。熱は測れた？'],
          [/仕事が忙しい|忙しすぎ|残業/, '仕事が忙しいんだね、お疲れさま。休める時間は確保できてる？無理が続くと回復に時間がかかるから、短くても休憩を挟んでね。'],
          [/発表がある|プレゼンがある|登壇/, '発表があるんだね。準備はどこまで進んでる？冒頭の30秒だけでも一緒に整えると、入りが安定するよ。'],
          [/締切が近い|締め切りが近い|納期が近い/, '締切が近いんだね。残りの作業を小さい塊に分けると進めやすいよ。今一番重いのはどの部分？'],
          [/落ち込んで|へこんで|つらい|しんどい/, 'しんどいんだね。無理に元気を出さなくて大丈夫だよ。話せる範囲で、何があったか聞かせて。'],
          [/嬉しいことがあった|うれしいことがあった|やったー/, 'それはよかったね。何があったの？聞かせて。'],
          [/引っ越し|引っ越す/, '引っ越しなんだね。準備は進んでる？手続きと荷造り、どっちが残ってる？'],
          [/ライブがある|本番がある|ステージ/, '本番があるんだね。準備は順調？当日の流れを一度なぞっておくと安心だよ。'],
        ];
        for (const [re, reply] of checkins)
          // A writing/generation request mentioning the topic (引っ越しの
          // 挨拶状の文面ちょうだい) is not a check-in; let templates/guard win.
          if (re.test(t) && !/問題は|何が出る|範囲は|答えは/.test(t) &&
              !/文面|案内文|挨拶状|メール|手紙|テンプレート|書いて|作って|ちょうだい/.test(t)) {
            trace.steps.push('近況の受け止めとして返した');
            return { intent: 'chat', text: reply };
          }
      } else {
        const checkinsEn = [
          [/\b(test|exam) tomorrow\b/, 'A test tomorrow, then. I am rooting for you. What subject is it? We can sort out the key points together if you like.'],
          [/\binterview (next week|tomorrow|coming up)\b/, 'An interview coming up is nerve-wracking. How is the preparation going? We can practice likely questions together.'],
          [/\b(made a mistake|screwed up|messed up)\b/, 'That happens to everyone, honestly. If you can turn it into a setup where it will not happen again, that is enough. Want to talk through what happened?'],
          [/\b(can'?t sleep|couldn'?t sleep|insomnia)\b/, 'Not being able to sleep is rough. Dimming screens, darkening the room, and slowing your breathing can help a little. Has your sleep schedule been regular lately?'],
        ];
        for (const [re, reply] of checkinsEn)
          if (re.test(low)) return { intent: 'chat', text: reply };
      }
      return null;
    }

    // ---------- v1.2: loaded document (txt/md/csv/json) ----------
    // Extractive summary + keyword search + CSV aggregation, fully
    // offline. The UI hands the file text to setDocument(); questions
    // about it are answered from the text itself, with line references.
    const DOC_LIMITS = { chars: 400000, lines: 20000 };
    function parseCsvRows(text) {
      const rows = [];
      let row = [], cell = '', quoted = false;
      const src = String(text).replace(/\r\n?/g, '\n');
      for (let i = 0; i < src.length; i++) {
        const c = src[i];
        if (quoted) {
          if (c === '"') {
            if (src[i + 1] === '"') { cell += '"'; i++; }
            else quoted = false;
          } else cell += c;
        } else if (c === '"') quoted = true;
        else if (c === ',') { row.push(cell); cell = ''; }
        else if (c === '\n') { row.push(cell); cell = ''; rows.push(row); row = []; }
        else cell += c;
      }
      if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
      return rows.filter(r => r.some(c => String(c).trim() !== ''));
    }
    function setDocument(doc) {
      if (!doc || typeof doc.text !== 'string') { state.document = null; return null; }
      const name = String(doc.name || 'document.txt').slice(0, 120);
      const ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1];
      const kind = doc.kind || (ext ? ext.toLowerCase() : 'txt');
      let text = doc.text;
      let truncated = false;
      if (text.length > DOC_LIMITS.chars) {
        text = text.slice(0, DOC_LIMITS.chars); truncated = true;
      }
      const lines = text.split(/\r\n?|\n/);
      const stored = { name, kind, text, truncated,
        lineCount: lines.length, charCount: doc.text.length,
        rows: kind === 'csv' ? parseCsvRows(text) : null,
        loadedAt: Date.now() };
      state.document = stored;
      return { name, kind, lines: stored.lineCount, chars: stored.charCount,
        truncated, rows: stored.rows ? stored.rows.length : null,
        columns: stored.rows && stored.rows[0] ? stored.rows[0].length : null };
    }
    function documentInfo() {
      const d = state.document;
      if (!d) return null;
      return { name: d.name, kind: d.kind, lines: d.lineCount,
        chars: d.charCount, truncated: d.truncated,
        rows: d.rows ? d.rows.length : null,
        columns: d.rows && d.rows[0] ? d.rows[0].length : null };
    }
    function docSentences(text) {
      return String(text).replace(/\r\n?/g, '\n').split('\n')
        .flatMap(line => line.split(/(?<=[。！？.!?])\s*/))
        .map(s => s.trim()).filter(s => s.length >= 8);
    }
    function summarizeDocument(d, isJa) {
      if (d.kind === 'csv' && d.rows && d.rows.length) {
        const head = d.rows[0];
        const numeric = head.map((h, i) => {
          const vals = d.rows.slice(1).map(r => Number(String(r[i]).replace(/,/g, '')))
            .filter(v => Number.isFinite(v));
          return vals.length >= Math.max(1, (d.rows.length - 1) * 0.6)
            ? { name: h || `列${i + 1}`, count: vals.length,
                sum: vals.reduce((a, b) => a + b, 0) } : null;
        }).filter(Boolean);
        const cols = numeric.map(c =>
          `${c.name}: 合計${fmtNum(c.sum)}、平均${fmtNum(c.sum / c.count)}（${c.count}件）`).join('。');
        return isJa
          ? `「${d.name}」は${d.rows.length - 1}行のデータで、列は${head.join('、')}だよ。${cols ? '数値の列を集計すると、' + cols + '。' : ''}「○○の合計を出して」みたいに列名で聞いてくれたら、その列だけ集計するよ。`
          : `"${d.name}" has ${d.rows.length - 1} data rows with columns ${head.join(', ')}. ${cols} Ask for a column by name to aggregate just that one.`;
      }
      if (d.kind === 'json') {
        let parsed = null;
        try { parsed = JSON.parse(d.text); } catch (e) { /* fall through */ }
        if (parsed && typeof parsed === 'object') {
          const keys = Array.isArray(parsed)
            ? [`配列で${parsed.length}件`]
            : Object.keys(parsed).slice(0, 12);
          return isJa
            ? `「${d.name}」はJSONで、${Array.isArray(parsed) ? keys[0] : 'キーは' + keys.join('、')}だよ。「○○について書いてある？」と聞いてくれたら中身を検索するね。`
            : `"${d.name}" is JSON (${Array.isArray(parsed) ? parsed.length + ' items' : 'keys: ' + keys.join(', ')}). Ask about a keyword and I will search inside.`;
        }
      }
      const sents = docSentences(d.text);
      if (!sents.length)
        return isJa ? `「${d.name}」は${d.lineCount}行、${fmtNum(d.charCount)}文字のファイルだよ。要約できる文が見つからなかった。`
          : `"${d.name}" has ${d.lineCount} lines and ${fmtNum(d.charCount)} characters, with no sentences to summarize.`;
      // Extractive: score sentences by shared vocabulary with the whole
      // document (centroid), keep the top ones in original order.
      const freq = new Map();
      for (const s of sents)
        for (const g of ngrams(s)) if (!STOP.has(g)) freq.set(g, (freq.get(g) || 0) + 1);
      const scored = sents.map((s, i) => {
        let score = 0;
        for (const g of new Set(ngrams(s))) score += Math.min(freq.get(g) || 0, 8);
        return { s, i, score: score / Math.sqrt(s.length) };
      }).sort((a, b) => b.score - a.score).slice(0, 4)
        .sort((a, b) => a.i - b.i);
      const body = scored.map(x => x.s.replace(/。?$/, '。')).join('');
      return isJa
        ? `「${d.name}」（${d.lineCount}行、${fmtNum(d.charCount)}文字）の要約だよ。抽出式の要約で、本文の文をそのまま選んでいる。${body}気になる言葉があれば「○○について書いてある？」と聞いてみて。`
        : `Summary of "${d.name}" (${d.lineCount} lines, ${fmtNum(d.charCount)} characters), extractive from the text itself. ${body} Ask about a keyword to search inside.`;
    }
    function documentAnswer(text, lang, trace) {
      const d = state.document;
      if (!d) return null;
      const isJa = lang !== 'en';
      const t = String(text);
      const low = normSpaced(t);
      const aboutDoc = /ファイル|文書|ドキュメント|この文章|このテキスト|読み込んだ|添付/.test(t) ||
        /\b(file|document|attached|loaded)\b/.test(low) ||
        t.includes(d.name);
      if (/要約|まとめ|何が書いて|内容を教えて|summar/i.test(t) &&
          (aboutDoc || /^(要約して|まとめて|要約ちょうだい)/.test(t) ||
           /\bsummarize\b/.test(low))) {
        trace.steps.push(`読み込んだファイル「${d.name}」を要約した`);
        return { intent: 'document', text: summarizeDocument(d, isJa) };
      }
      // CSV aggregation: 合計/平均/最大/最小/件数 (+ optional column name)
      if (d.kind === 'csv' && d.rows && d.rows.length > 1 &&
          /合計|平均|最大|最小|件数|行数|sum|average|total|count|max|min/i.test(t)) {
        const head = d.rows[0].map(h => String(h).trim());
        const colIdx = head.findIndex(h => h && t.includes(h));
        const agg = (i) => {
          const vals = d.rows.slice(1)
            .map(r => Number(String(r[i]).replace(/[,¥円\s]/g, '')))
            .filter(v => Number.isFinite(v));
          if (!vals.length) return null;
          const sum = vals.reduce((a, b) => a + b, 0);
          return { name: head[i] || `列${i + 1}`, count: vals.length, sum,
            avg: sum / vals.length, max: Math.max(...vals), min: Math.min(...vals) };
        };
        const targets = colIdx >= 0 ? [agg(colIdx)].filter(Boolean)
          : head.map((_, i) => agg(i)).filter(Boolean);
        if (/件数|行数|count/i.test(t) && colIdx < 0)
          return { intent: 'document', text: isJa
            ? `「${d.name}」は見出しを除いて${d.rows.length - 1}件のデータだよ。列は${head.join('、')}だね。`
            : `"${d.name}" has ${d.rows.length - 1} data rows; columns are ${head.join(', ')}.` };
        if (targets.length) {
          trace.steps.push(`CSV「${d.name}」を集計した`);
          const lines = targets.map(c => isJa
            ? `${c.name}は、合計${fmtNum(c.sum)}、平均${fmtNum(c.avg)}、最大${fmtNum(c.max)}、最小${fmtNum(c.min)}（数値${c.count}件）だよ。`
            : `${c.name}: total ${fmtNum(c.sum)}, average ${fmtNum(c.avg)}, max ${fmtNum(c.max)}, min ${fmtNum(c.min)} (${c.count} numeric values).`);
          return { intent: 'document', text: lines.join('') };
        }
        return { intent: 'document', text: isJa
          ? `「${d.name}」の列は${head.join('、')}だよ。数値として読める列が見つからなかった。列名を指定して聞いてみて。`
          : `Columns in "${d.name}" are ${head.join(', ')}, but none read as numbers. Try naming a column.` };
      }
      // Keyword search inside the document.
      const kw = t.match(/(?:「([^」]{1,40})」|(.{1,30}?))(?:について|の(?:こと|記述|記載))?(?:書いてある|書かれて|載って|含まれ|ある)[？?]?$/) ||
        t.match(/(.{1,30}?)について(?:書いてある|教えて)[？?]?$/);
      const searchWord = kw && aboutDoc || kw && /書いてある|載って/.test(t)
        ? (kw[1] || kw[2] || '').replace(/^(この)?(ファイル|文書|ドキュメント)(に|には|で)?/, '').trim()
        : null;
      if (searchWord && searchWord.length >= 1) {
        const lines = d.text.split(/\r\n?|\n/);
        const hits = [];
        lines.forEach((line, i) => {
          if (line.includes(searchWord) && hits.length < 5)
            hits.push({ n: i + 1, line: line.trim().slice(0, 160) });
        });
        trace.steps.push(`ファイル内検索「${searchWord}」：${hits.length}件`);
        if (!hits.length)
          return { intent: 'document', text: isJa
            ? `「${d.name}」の中に「${searchWord}」は見つからなかったよ。別の言葉で試してみて。`
            : `"${searchWord}" was not found in "${d.name}". Try another word.` };
        return { intent: 'document', text: isJa
          ? `「${d.name}」に「${searchWord}」は${hits.length}件あったよ。` +
            hits.map(h => `${h.n}行目：「${h.line}」`).join('。') + '。'
          : `Found "${searchWord}" in "${d.name}": ` +
            hits.map(h => `line ${h.n}: "${h.line}"`).join('; ') + '.' };
      }
      return null;
    }

    // ---------- PrismCore conversation layer ----------
    // Design: CORE_DESIGN.md. The pipeline is: normalize sentence endings
    // and discourse markers -> dialogue act -> polarity / modality / tense
    // -> reference resolution against dialogue state -> memory update ->
    // response policy. Factual knowledge is NOT here; it lives in packs.
    // This layer owns what every pack needs: understanding the user.
    const EMOTIONS_JA = [
      ['tired', /疲れ|しんどい|きつい|だるい|へとへと/],
      ['sleepy', /眠い|ねむい|眠たい|寝不足/],
      ['hungry', /お腹すい|腹減っ|おなかすい/],
      ['sad', /悲しい|かなしい|落ち込|へこん|泣きそう|寂しい|さみしい/],
      ['anxious', /不安|心配|緊張|ドキドキ|怖い|こわい/],
      ['angry', /腹立|イライラ|むかつ|怒っ/],
      ['happy', /嬉しい|うれしい|楽しい|たのしい|最高|幸せ|しあわせ/],
      ['bored', /暇|ひま|退屈/],
      ['sick', /体調悪い|頭痛い|熱が|風邪|具合悪い|お腹痛い/],
      ['busy', /忙し|バタバタ|大変だった|大変だ/],
    ];
    const EMOTIONS_EN = [
      ['tired', /\b(tired|exhausted|worn out|drained)\b/],
      ['sleepy', /\b(sleepy|drowsy|need sleep)\b/],
      ['hungry', /\b(hungry|starving)\b/],
      ['sad', /\b(sad|down|depressed|lonely|crying)\b/],
      ['anxious', /\b(anxious|worried|nervous|stressed|scared)\b/],
      ['angry', /\b(angry|annoyed|frustrated|furious)\b/],
      ['happy', /\b(happy|glad|excited|great|awesome|fun)\b/],
      ['bored', /\b(bored|boring)\b/],
      ['sick', /\b(sick|ill|headache|fever)\b/],
      ['busy', /\b(busy|overwhelmed|swamped)\b/],
    ];
    // Japanese sentence-ending canonicalization. The root cause of the
    // 「音楽が好きなんです」 miss was matching profile patterns against raw
    // endings. Peel explanatory / softening endings first, match the core,
    // and keep the nuance (uncertainty, seeking agreement) as flags.
    function canonicalizeJa(text) {
      let t = String(text || '').trim();
      const flags = { uncertain: false, agreement: false, explanatory: false,
        concession: false, reason: false, hearsay: false };
      if (/かもしれない|かも[。ねよ]?$/.test(t)) flags.uncertain = true;
      if (/(だよね|ですよね|よね|じゃん)[。？?]?$/.test(t)) flags.agreement = true;
      if (/なんです|なのです|なんだ|なの[。？?]?$/.test(t)) flags.explanatory = true;
      if (/けど|けれど|のに|でも/.test(t)) flags.concession = true;
      if (/から|ので|ため/.test(t)) flags.reason = true;
      if (/らしい|そうだ|みたい/.test(t)) flags.hearsay = true;
      t = t
        .replace(/^(えっと|えーと|あのね|あの|そのね|なんか|まあ|ええと)[、,]?\s*/, '')
        .replace(/なんですけど[。]?$/, 'です')
        .replace(/なんですよ[。]?$/, 'ですよ')
        .replace(/なんです[。]?$/, 'です')
        .replace(/なのです[。]?$/, 'です')
        .replace(/なんだよね[。]?$/, 'だよね')
        .replace(/なんだよ[。]?$/, 'だよ')
        .replace(/なんだ[。]?$/, 'だ')
        .replace(/なんですか[？?]?$/, 'ですか')
        .replace(/なんでしょうか[？?]?$/, 'でしょうか')
        .replace(/じゃん[。]?$/, 'だね')
        .replace(/ってば[。]?$/, '')
        .replace(/かも[。]?$/, 'かもしれない');
      return { text: t, flags };
    }
    function canonicalizeEn(text) {
      let t = String(text || '').trim();
      const flags = { uncertain: false, agreement: false, explanatory: false,
        concession: false, reason: false, hearsay: false };
      const low = normSpaced(t).replace(/’/g, "'");
      if (/\b(maybe|perhaps|probably|kind of|sort of|i guess)\b/.test(low)) flags.uncertain = true;
      if (/\b(right|isn't it|don't you think)\??$/.test(low)) flags.agreement = true;
      if (/\b(but|though|although|however)\b/.test(low)) flags.concession = true;
      if (/\b(because|since|so that)\b/.test(low)) flags.reason = true;
      if (/\b(apparently|i heard|seems like)\b/.test(low)) flags.hearsay = true;
      t = t.replace(/^(well|so|actually|like|um+|uh+)[, ]+/i, '');
      return { text: t, flags };
    }
    function analyzeUtterance(text, lang) {
      const isJa = lang !== 'en';
      const canon = isJa ? canonicalizeJa(text) : canonicalizeEn(text);
      const t = canon.text;
      const low = normSpaced(t).replace(/’/g, "'");
      const acts = [];
      const add = (a) => { if (!acts.includes(a)) acts.push(a); };
      if (isJa ? /^(こんにちは|おはよう|こんばんは|やあ|やっほー|おっす|はじめまして|ども)/.test(t)
               : /^(hello|hi|hey|good morning|good evening|yo)\b/.test(low)) add('greeting');
      if (/[？?]$/.test(t.trim()) || (isJa
          ? /何|なに|なぜ|なんで|どうして|どう|いつ|どこ|誰|だれ|どれ|どっち|ですか|ますか/.test(t)
          : /^(what|why|how|when|where|who|which|whose|can|could|do|does|is|are)\b/.test(low))) add('question');
      if (isJa ? /好き|嫌い|苦手|大好き|大嫌い/.test(t)
               : /\b(like|love|enjoy|hate|dislike|into|fan of|my thing|favorite)\b/.test(low)) add('preference');
      const emotionList = isJa ? EMOTIONS_JA : EMOTIONS_EN;
      const emotionHit = emotionList.find(([, re]) => re.test(isJa ? t : low));
      if (emotionHit) add('emotion');
      if (isJa ? /^(違う|ちがう|そうじゃない|いや|やっぱり|訂正)/.test(t)
               : /^(no wait|actually|i meant|not that|that's wrong|correction)\b/.test(low)) add('repair');
      if (isJa ? /^(うん|そうそう|そうだね|確かに|たしかに|なるほど|へえ|まじか|わかる|分かる)/.test(t)
               : /^(yeah|yes|right|exactly|makes sense|i see|oh really|uh huh)\b/.test(low)) add('backchannel');
      if (isJa ? /ところで|話は変わ|話変わる|別の話/.test(t)
               : /\b(by the way|changing the subject|on another note)\b/.test(low)) add('topic-shift');
      if (isJa ? /さっきの話|前の話|話に戻|続き/.test(t)
               : /\b(back to|as i was saying|anyway)\b/.test(low)) add('topic-return');
      if (isJa ? /ありがとう|助かった/.test(t) : /\b(thanks|thank you)\b/.test(low)) add('thanks');
      if (isJa ? /ごめん|すまん|申し訳/.test(t) : /\b(sorry|my bad)\b/.test(low)) add('apology');
      if (isJa ? /したい|欲しい|ほしい|目標|目指/.test(t)
               : /\b(i want to|i'd like to|my goal|i hope to)\b/.test(low)) add('desire');
      if (isJa ? /明日|今度|来週|予定|つもり/.test(t)
               : /\b(tomorrow|next week|i will|i'm going to|plan to)\b/.test(low)) add('plan');
      if (isJa ? /教えて|聞かせて|手伝って|お願い|ください/.test(t)
               : /\b(please|can you|could you|help me|tell me)\b/.test(low)) add('request');
      if (!acts.length) add('statement');
      const polarity = (isJa
        ? /じゃない|ではない|じゃなかった|くない|ません|ない[。ねよ]?$/.test(t.replace(/かもしれない/g, ''))
        : /\b(not|no|never|don't|doesn't|didn't|can't|won't|isn't|aren't)\b/.test(low))
        ? 'negative' : 'positive';
      const tense = (isJa
        ? /だった|ました|した|行った|見た|食べた|買った|作った/.test(t)
        : /\b(was|were|did|went|saw|ate|bought|made|yesterday|last night)\b/.test(low))
        ? 'past' : (acts.includes('plan') ? 'future' : 'present');
      return { original: text, canonical: t, acts, polarity, tense,
        emotion: emotionHit ? emotionHit[0] : null, flags: canon.flags, lang };
    }
    function noteTopic(label, lang) {
      if (!label) return;
      const topics = state.dialogue.topics;
      const clean = String(label).trim().slice(0, 40);
      if (!clean) return;
      const existing = topics.find(x => x.label === clean);
      if (existing) { existing.turn = state.turn; existing.salience = 1; }
      else topics.push({ label: clean, lang: lang || state.lang, turn: state.turn, salience: 1 });
      for (const x of topics) x.salience *= 0.92;
      topics.sort((a, b) => b.salience - a.salience);
      if (topics.length > 12) topics.length = 12;
    }
    function rememberEvent(kind, text, lang) {
      profile.events = Array.isArray(profile.events) ? profile.events : [];
      profile.events.push({ kind, text: String(text).slice(0, 160),
        lang: lang || state.lang, turn: state.turn, at: Date.now() });
      profile.events = profile.events.slice(-60);
      persistProfile();
    }
    // Core conversation handling: everything that is about the user and the
    // conversation itself, independent of any knowledge pack. Returns null
    // to fall through to smalltalk / calc / code / pack search.
    function coreConversation(text, lang, trace, analysis) {
      const isJa = lang !== 'en';
      const t = analysis ? analysis.canonical : text;
      const low = normSpaced(t).replace(/’/g, "'").replace(/[?!.]+$/, '').trim();
      const P = (jaArr, enArr, seed) => pick(isJa ? jaArr : enArr, 'core:' + seed);
      const reply = (intent, jaArr, enArr, seed) =>
        ({ intent, text: P(jaArr, enArr, seed) });
      let m;
      // Questions about the assistant itself belong to selfAnswer.
      if (isJa ? /(君|あなた|ComfyPrism).*(誰|何|名前|仕組み|できる|できない|好き|趣味|感情|気持ち|目標|目的)/.test(t) ||
                 /自己紹介|仕組みは|どうやって動いて/.test(t)
               : /\b(who are you|how do you work|what can you do|your (name|goal|purpose|feelings))\b/.test(low))
        return null;
      // Reason-only follow-up: 「理由は〜」 answering "what do you like about it?"
      if (isJa && (m = t.match(/^(?:理由は|なぜなら|だって)(.{2,80})$/))) {
        const reason = cleanCapture(m[1]);
        const like = (profile.likes || []).slice(-1)[0] ||
          (state.dialogue.topics[0] && state.dialogue.topics[0].label);
        if (reason && like) {
          profile.likeReasons = { ...(profile.likeReasons || {}), [like]: reason };
          persistProfile();
          trace.steps.push(`理由を「${like}」に紐付けて覚えた`);
          return reply('chat', [
            `なるほど、${reason}から${like}が好きなんだね。理由ごと覚えたよ。`,
            `${like}の理由は${reason}、だね。しっかり記録したよ。`], [], 'reason-only');
        }
      }
      if (!isJa && (m = low.match(/^because (.+)$/))) {
        const reason = cleanCapture(m[1]);
        const like = (profile.likes || []).slice(-1)[0];
        if (reason && like) {
          profile.likeReasons = { ...(profile.likeReasons || {}), [like]: reason };
          persistProfile();
          return reply('chat', [], [
            `Because ${reason}. That is why you like ${like}; saved with the reason.`], 'reason-only-en');
        }
      }

      // --- short answer to the assistant's open question (grounding) ---
      const openQ = state.dialogue.openQuestion;
      const isShort = (isJa ? t.length <= 24 : low.split(' ').length <= 6);
      if (openQ && isShort && state.turn - openQ.turn <= 2 &&
          analysis && !analysis.acts.includes('repair') && (analysis.acts.includes('backchannel') ||
            /^(うん|そう|はい|いいえ|違う|まあ|たぶん|yes|yeah|no|maybe|kind of|not really)/.test(isJa ? t : low))) {
        const topic = state.dialogue.topics[0] ? state.dialogue.topics[0].label : null;
        state.dialogue.openQuestion = null;
        trace.steps.push(isJa ? '短い返答を直前の質問への答えとして受けた'
                              : 'short reply grounded as an answer to the open question');
        const negative = analysis.polarity === 'negative' ||
          /^(いいえ|違う|no|not really)/.test(isJa ? t : low);
        if (negative) return reply('chat', [
          'そっか、了解。じゃあ無理に広げないね。他に話したいことがあればどうぞ。',
          'なるほど、違うんだね。教えてくれてありがとう。別の角度で話そうか。'],
          ['Got it, thanks for clarifying. We do not have to push that direction. Anything else on your mind?',
           'Okay, not that then. Thanks for saying so. Shall we take it from another angle?'], 'openq-no');
        return reply('chat', [
          topic ? `うん、${topic}の話だね。その調子で、もう少し聞かせて。`
                : 'うん、了解。その調子で、もう少し聞かせて。',
          'そうなんだね。じゃあ、その先はどうなったの？',
          'なるほど。聞いてるよ、続きがあればどうぞ。'],
          [topic ? `Right, back to ${topic}. Tell me a bit more.` : 'Right, I am with you. Tell me a bit more.',
           'I see. So what happened next?',
           'Makes sense. I am listening, go on if you like.'], 'openq-yes');
      }

      // --- repair with content: adopt the correction, update memory ---
      if (isJa && (m = t.match(/^(?:違う|ちがう|そうじゃない|いや)[、。]?\s*(.{2,40}?)(?:だよ|です|だ|なんだ)?[。]?$/)) &&
          !/[？?]/.test(t)) {
        const corrected = cleanCapture(m[1]);
        if (corrected && corrected.length >= 2) {
          const prevLike = (profile.likes || []).slice(-1)[0];
          if (prevLike && prevLike !== corrected &&
              state.dialogue.topics.some(x => x.label === prevLike)) {
            profile.likes = profile.likes.filter(x => x !== prevLike);
            addProfileList('likes', corrected);
            if (profile.likeReasons && profile.likeReasons[prevLike]) {
              profile.likeReasons[corrected] = profile.likeReasons[prevLike];
              delete profile.likeReasons[prevLike];
            }
            persistProfile();
          }
          noteTopic(corrected, 'ja');
          trace.steps.push(`訂正を受け入れた：「${corrected}」`);
          return reply('chat', [
            `あ、ごめん。${corrected}だね、そっちで覚え直したよ。続きを聞かせて。`,
            `了解、${corrected}の方だね。取り違えてごめん。その話を続けようか。`],
            [], 'repair-content');
        }
      }
      if (!isJa && (m = low.match(/^(?:no wait|actually|i meant)[, ]+(.{2,60})$/))) {
        const corrected = m[1].trim();
        noteTopic(corrected, 'en');
        trace.steps.push(`correction accepted: "${corrected}"`);
        return reply('chat', [], [
          `Ah, sorry about that. ${corrected.charAt(0).toUpperCase() + corrected.slice(1)} it is. Tell me more.`,
          `Got it, ${corrected}. My mistake. Let us go with that.`], 'repair-content-en');
      }
      // change of mind about a preference: やっぱりXが好き / actually I like X now
      if (isJa && (m = t.match(/^やっぱり(.{1,30}?)(?:が|は)(?:大好き|好き)(?:です|だよ|だ|かもしれない|かも)?[。]?$/))) {
        const like = cleanCapture(m[1]);
        if (like) {
          addProfileList('likes', like);
          profile.dislikes = (profile.dislikes || []).filter(x => x !== like);
          persistProfile(); noteTopic(like, 'ja');
          return reply('chat', [
            `やっぱり${like}なんだね。好きなものとして覚え直したよ。何が決め手だったの？`,
            `了解、${like}に更新したよ。気持ちが変わることもあるよね。`], [], 'mindchange');
        }
      }

      // --- negative preference (好きじゃない / not really into) ---
      if (isJa && (m = t.match(/(.{1,30}?)(?:は|が)(?:あまり|あんまり|そんなに)?(?:好きじゃない|好きではない|好きじゃなかった|得意じゃない)(?:です|だよ|だ)?[。]?$/)) &&
          !/[？?]/.test(t)) {
        const d = cleanCapture(m[1].replace(/^(私は|俺は|僕は|わたしは)/, ''));
        if (d && !/何|誰|あなた/.test(d)) {
          addProfileList('dislikes', d);
          profile.likes = (profile.likes || []).filter(x => x !== d);
          persistProfile(); noteTopic(d, 'ja');
          return reply('chat', [
            `そっか、${d}はあまり好きじゃないんだね。覚えたよ。その話題は無理に振らないね。`,
            `了解、${d}は苦手寄りだね。記録したよ。`], [], 'negpref');
        }
      }
      if (!isJa && (m = low.match(/^i(?:'m| am) not (?:really |that )?into (.+)$/)) ||
          (!isJa && (m = low.match(/^i(?:'m| am) not a fan of (.+)$/)))) {
        const d = cleanCapture(m[1]);
        if (d) {
          addProfileList('dislikes', d);
          profile.likes = (profile.likes || []).filter(x => x !== d);
          persistProfile(); noteTopic(d, 'en');
          return reply('chat', [], [
            `Fair enough, ${d} is not your thing. Noted.`,
            `Got it, you are not into ${d}. I will remember that.`], 'negpref-en');
        }
      }

      // --- preference with a reason: Xが好き。理由は〜 / I like X because 〜 ---
      if (isJa && (m = t.match(/(.{1,30}?)(?:が|は)(?:大好き|好き)(?:です|だよ|だ)?[。,]?\s*(?:理由は|なぜなら|だって)(.{2,80})$/))) {
        const like = cleanCapture(m[1].replace(/^(私は|俺は|僕は|わたしは)/, ''));
        const reason = cleanCapture(m[2]);
        if (like && reason) {
          addProfileList('likes', like);
          profile.likeReasons = { ...(profile.likeReasons || {}), [like]: reason };
          persistProfile(); noteTopic(like, 'ja');
          return reply('chat', [
            `${like}が好きで、理由は${reason}、だね。理由ごと覚えたよ。`,
            `なるほど、${reason}から${like}が好きなんだね。しっかり記録したよ。`], [], 'likereason');
        }
      }
      if (!isJa && (m = low.match(/^i (?:really )?(?:like|love|enjoy) (.+?) because (.+)$/))) {
        const like = cleanCapture(m[1]); const reason = cleanCapture(m[2]);
        if (like && reason) {
          addProfileList('likes', like);
          profile.likeReasons = { ...(profile.likeReasons || {}), [like]: reason };
          persistProfile(); noteTopic(like, 'en');
          return reply('chat', [], [
            `You like ${like} because ${reason}. I have saved the reason too.`,
            `That makes sense. ${like}, because ${reason}. Noted.`], 'likereason-en');
        }
      }
      // why do I like X (recall the reason)
      if (isJa && (m = t.match(/(?:私|俺|僕)が(.{1,30}?)を好きな理由|なぜ(.{1,30}?)が好き(?:なの|か|だ|です)?/))) {
        const like = cleanCapture(m[1] || m[2] || '');
        const reason = (profile.likeReasons || {})[like];
        if (reason) return reply('recall', [
          `${like}が好きな理由は、${reason}、と聞いているよ。`], [], 'whyrecall');
        if ((profile.likes || []).includes(like))
          return reply('recall', [
            `${like}が好きなことは覚えているけど、理由までは聞いていなかったな。よかったら教えて。`], [], 'whyrecall-none');
      }

      // --- goals / plans / desires (memory, not facts) ---
      if (isJa && ((m = t.match(/(?:私|俺|僕|わたし)の目標は(.{2,60}?)(?:です|だよ|だ|こと)?[。]?$/)) ||
                   (m = t.match(/(.{2,40}?)(?:になりたい|を達成したい|できるようになりたい)[。]?$/)))) {
        const goal = cleanCapture(m[1]).replace(/こと$/, '');
        if (goal) {
          profile.goals = [...new Set([...(profile.goals || []), goal])].slice(-20);
          persistProfile(); rememberEvent('goal', goal, 'ja'); noteTopic(goal, 'ja');
          return reply('chat', [
            `目標は${goal}、だね。覚えたよ。今はどのあたりまで進んでる？`,
            `いい目標だね、${goal}。記録したよ。最初の一歩は何にする？`], [], 'goal');
        }
      }
      if (!isJa && ((m = low.match(/^my goal is (?:to )?(.+)$/)) ||
                    (m = low.match(/^i want to (?:become |be )?(.+)$/)))) {
        const goal = cleanCapture(m[1]);
        if (goal && goal.length <= 80) {
          profile.goals = [...new Set([...(profile.goals || []), goal])].slice(-20);
          persistProfile(); rememberEvent('goal', goal, 'en'); noteTopic(goal, 'en');
          return reply('chat', [], [
            `Your goal is ${goal}. Saved. How far along are you?`,
            `Good goal: ${goal}. I have noted it. What is the first step?`], 'goal-en');
        }
      }
      if (isJa ? /私の目標|目標.*覚えて/.test(t) : /\bwhat(?:'s| is) my goal\b/.test(low)) {
        const goals = profile.goals || [];
        return reply('recall', [
          goals.length ? `目標として、${goals.join('、')}を覚えているよ。` : '目標はまだ聞いていないな。「私の目標は〜」と教えてくれたら覚えるよ。'],
          [goals.length ? `Your goal, as I have it: ${goals.join(', ')}.` : 'You have not told me a goal yet. Say "my goal is ..." and I will keep it.'],
          'goalrecall');
      }
      if (isJa && (m = t.match(/^(明日|明後日|来週|今度|週末)(?:は|に)?(.{2,50}?)(?:する|行く|会う|見る|食べる|買う|作る|予定|つもり)(?:です|だよ|だ)?[。]?$/)) &&
          !/[？?]/.test(t)) {
        const when = m[1]; const what = cleanCapture(m[2]);
        if (what) {
          rememberEvent('plan', `${when}：${what}`, 'ja'); noteTopic(what, 'ja');
          return reply('chat', [
            `${when}は${what}んだね。覚えたよ。楽しみ？それとも少し緊張する？`,
            `了解、${when}の予定として記録したよ。準備はできてる？`], [], 'plan');
        }
      }
      if (!isJa && (m = low.match(/^(tomorrow|next week|this weekend) i(?:'m| am)? (?:going to |will )?(.+)$/))) {
        rememberEvent('plan', `${m[1]}: ${m[2]}`, 'en'); noteTopic(m[2], 'en');
        return reply('chat', [], [
          `Tomorrow's plan noted: ${m[2]}. Looking forward to it?`,
          `Got it, saved for ${m[1]}: ${m[2]}. All set for it?`], 'plan-en');
      }

      // --- emotion with a cause: 仕事が大変で疲れた / stressed because of work ---
      if (analysis && analysis.emotion && analysis.acts.includes('emotion')) {
        const causeJa = isJa && t.match(/(.{2,30}?)(?:で|から|ので|て)(?:疲れ|しんど|つら|悲し|不安|イライラ|眠)/);
        const causeEn = !isJa && low.match(/\b(?:because of|due to|from) (.+)$/);
        const cause = causeJa ? cleanCapture(causeJa[1]) : causeEn ? cleanCapture(causeEn[1]) : null;
        state.dialogue.lastEmotion = analysis.emotion;
        if (cause) {
          noteTopic(cause, lang);
          trace.steps.push(isJa ? `感情（${analysis.emotion}）と原因「${cause}」を受けた`
                                : `emotion (${analysis.emotion}) with cause "${cause}"`);
          const negative = ['tired','sleepy','sad','anxious','angry','sick','busy'].includes(analysis.emotion);
          return reply('chat', [
            negative ? `そっか、${cause}で大変だったんだね。お疲れさま。少し休めるといいけど、今はどんな感じ？`
                     : `へえ、${cause}でそうなんだね。いい話だね、もう少し聞かせて。`,
            negative ? `${cause}か、それは疲れるよね。無理しないで。少し休めそう？`
                     : `${cause}、いいね。その話、続きが気になる。`],
            [negative ? `That sounds rough, dealing with ${cause}. How are you holding up right now?`
                      : `Oh nice, ${cause} does that. Tell me more.`,
             negative ? `${cause} would wear anyone out. Take it easy. I am here if talking helps.`
                      : `${cause}, good stuff. I want to hear the rest.`], 'emotion-cause');
        }
      }

      // --- topic shift / return to a non-entry topic (profile, events) ---
      if (analysis && analysis.acts.includes('topic-shift')) {
        const rest = isJa ? t.replace(/^.*?(ところで|話は変わるけど|話変わるけど|別の話)[、。]?\s*/, '')
                          : low.replace(/^.*?\b(by the way|changing the subject|on another note)\b[, ]*/, '');
        if (rest && rest.length >= 2 && rest !== t && rest !== low) {
          noteTopic(rest.slice(0, 30), lang);
          trace.steps.push(isJa ? '話題転換を受けた' : 'topic shift accepted');
          return reply('chat', [
            `うん、話題変えよう。${rest}、だね。詳しく聞かせて。`,
            `了解、そっちの話にしよう。${rest}って、どういうこと？`],
            [`Sure, let us switch. ${rest}. Tell me more.`,
             `Okay, new topic: ${rest}. What about it?`], 'topicshift');
        }
      }
      if (isJa && (m = t.match(/(?:さっき|前)の(.{1,20}?)の話に戻/))) {
        const key = cleanCapture(m[1]);
        const found = state.dialogue.topics.find(x =>
          x.label.includes(key) || key.includes(x.label)) ||
          (profile.likes || []).filter(x => x.includes(key) || key.includes(x))
            .map(label => ({ label }))[0];
        if (found) {
          noteTopic(found.label, 'ja');
          const reason = (profile.likeReasons || {})[found.label];
          return reply('followup', [
            reason ? `うん、${found.label}の話に戻ろう。${reason}から好き、って言ってたね。どこから続きを話そうか。`
                   : `うん、${found.label}の話に戻ろう。どこから続きを話そうか。`,
            `了解、${found.label}だね。気になってたのはどのあたり？`], [], 'topicreturn-core');
        }
      }

      if (isJa && (m = t.match(/^(.{1,20}?)(?:が|は)?(?:大好き|好き)(?:です|だ|かもしれない|かも)?[。]?$/)) &&
          !/[？?]/.test(t) && !/何|誰|あなた|君|もの|こと/.test(m[1])) {
        const like = cleanCapture(m[1].replace(/^(私は|俺は|僕は|わたしは)/, ''));
        if (like) {
          addProfileList('likes', like);
          profile.dislikes = (profile.dislikes || []).filter(x => x !== like);
          persistProfile(); noteTopic(like, 'ja');
          return reply('chat', [
            `${like}が好きなんだね、覚えたよ。どんなところが好き？`,
            `なるほど、${like}か。好きなものとして記録したよ。きっかけは何だったの？`], [], 'likeset-core');
        }
      }
      if (isJa && /^(知りたい|教えて|聞きたい|気になる)[。？?]?$/.test(t))
        return reply('chat', [
          'うん、何について知りたい？言葉を一つ投げてくれれば、そこから話そう。',
          'いいよ。何の話から始める？'], [], 'clarify-objectless');
      if (!isJa && /^(tell me|i want to know|curious)$/.test(low))
        return reply('chat', [], [
          'Sure. About what? Give me one word and we will start there.'], 'clarify-objectless-en');

      // --- ambiguous single word: clarify instead of guessing ---
      if (isJa && /^[ぁ-んァ-ヶ一-龥ー]{2,6}$/.test(t) &&
          !(analysis && analysis.acts.some(a =>
            ['greeting','backchannel','emotion','thanks','apology','repair','preference','question'].includes(a))) &&
          !/^(こんにちは|おはよう|こんばんは|やっほー|おっす|ありがとう|さようなら|なるほど|そうだね|疲れた|眠い|暇だ|嬉しい|悲しい|了解|おけ)$/.test(t) &&
          !/(たい|教えて|聞きたい|知りたい|書いて|作って|ちょうだい|ください)$/.test(t) &&
          !findEntities(t).length && !(profile.likes || []).includes(t)) {
        state.dialogue.pendingClarify = { text: t, turn: state.turn };
        noteTopic(t, 'ja');
        return reply('chat', [
          `${t}の話だね。知りたいことがあるのか、それとも${t}について話したい感じ？`,
          `${t}か。気になってるのは、意味とか仕組みとか、そのあたり？それとも近況の話？`], [], 'clarify-word');
      }
      if (!isJa && /^[a-z][a-z ]{1,20}$/.test(low) && low.split(' ').length <= 2 &&
          !(analysis && analysis.acts.some(a =>
            ['greeting','backchannel','emotion','thanks','apology','repair'].includes(a))) &&
          !findEntities(t).length && !/^(hello|hi|hey|thanks|bye|yes|no|yeah|okay|ok)$/.test(low)) {
        state.dialogue.pendingClarify = { text: low, turn: state.turn };
        noteTopic(low, 'en');
        return reply('chat', [], [
          `${low.charAt(0).toUpperCase() + low.slice(1)}. Do you want to know about it, or talk about it?`,
          `Tell me a bit more about ${low}. What is on your mind?`], 'clarify-word-en');
      }

      return null;
    }
    function packStatusNote(lang) {
      const isJa = lang !== 'en';
      if (packEntries.length > 0) return isJa
        ? `今入っている知識パック（${packEntries.length.toLocaleString('ja-JP')}件）の中にも見つからなかった。`
        : `It is not in the inserted pack either (${packEntries.length.toLocaleString('en-US')} entries).`;
      return isJa
        ? '今のCoreには事実知識が入っていないから、その分野のパックを差し込むと答えられるようになる。'
        : 'The Core carries no factual knowledge right now, so inserting a pack for that domain would make this answerable.';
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
      // Short casual inputs wobble a lot: やほ / やっほ / やほー are the
      // same greeting as やっほー, and こんにちわ / おはよ / あんがと are
      // one kana off their standard forms. Exact patterns dropped all of
      // those into "unknown" (あんがと even matched あんこ). Fold a short
      // standalone utterance to a skeleton (drop っ and ー, collapse
      // repeats) and match it against known casual forms, allowing one
      // edit for 4+ kana so a small typo keeps the turn alive (3-kana
      // words collide too easily: ごはん/ごめん, いいえ/いいね). Only
      // standalone short inputs qualify, so real questions are untouched.
      const skeleton = (s) => s.replace(/[っー]/g, '')
        .replace(/ぁ/g, 'あ').replace(/ぃ/g, 'い').replace(/ぅ/g, 'う')
        .replace(/ぇ/g, 'え').replace(/ぉ/g, 'お').replace(/ゃ/g, 'や')
        .replace(/ゅ/g, 'ゆ').replace(/ょ/g, 'よ').replace(/(.)\1+/g, '$1');
      const edit1 = (a, b) => {
        if (Math.abs(a.length - b.length) > 1) return false;
        let i = 0, j = 0, edits = 0;
        while (i < a.length && j < b.length) {
          if (a[i] === b[j]) { i++; j++; continue; }
          if (++edits > 1) return false;
          if (a.length > b.length) i++;
          else if (b.length > a.length) j++;
          else { i++; j++; }
        }
        return edits + (a.length - i) + (b.length - j) <= 1;
      };
      const casualForms = [
        ['やほ', 'やっほー'], ['おす', 'おっす'], ['ちわ', 'こんにちは'],
        ['こんちは', 'こんにちは'], ['こんにちは', 'こんにちは'],
        ['こんにちわ', 'こんにちは'], ['おはよ', 'おはよう'],
        ['おはよう', 'おはよう'], ['こんばんは', 'こんばんは'],
        ['こんばんわ', 'こんばんは'], ['ども', 'ども'],
        ['あざす', 'ありがとう'], ['ありがと', 'ありがとう'],
        ['あんがと', 'ありがとう'], ['りょ', '了解'], ['おけ', '了解'],
        ['まじか', 'まじか'], ['すごい', 'すごい'], ['すげ', 'すごい'],
        ['えぐい', 'すごい'], ['わろた', '笑'], ['ねむい', '眠い'],
        ['ねむ', '眠い'], ['はらへた', 'お腹すいた'], ['ひま', '暇'],
        ['おつ', 'お疲れさま'], ['だるい', '疲れた'],
        ['めんどい', '疲れた'], ['うれしい', '嬉しい'],
        ['たのしい', '楽しい'], ['なるほど', 'なるほど'], ['へえ', 'へえ'],
        ['いいね', 'いいね'], ['さいこう', '最高'], ['ばいばい', 'バイバイ'],
        ['またね', 'またね'], ['ごめん', 'ごめん'], ['おやすみ', 'おやすみ'],
      ];
      const core = t.replace(/[。！!？?、,\s]+$/, '');
      if (core.length <= 8 && /^[ぁ-んー]+$/.test(core)) {
        const sk = skeleton(core);
        for (const [form, canonical] of casualForms) {
          const fk = skeleton(form);
          if (sk === fk || (sk.length >= 4 && fk.length >= 4 && edit1(sk, fk))) {
            return canonical;
          }
        }
      }
      const jaRules = [
        [/やっ?ほー*/g, 'やっほー'], [/おっ?す(?=[。！!？?、,\s]|$)/g, 'おっす'],
        [/^ちわ[ーっ]?/g, 'こんにちは'],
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
      // Question paraphrases fold to the canonical definition form, so
      // 「Xって何なんですか」「Xとはどういうことですか」「Xについて
      // 教えてほしいんですけど」 land on the same path as 「Xって何？」.
      t = t
        .replace(/(って|とは)(何|なに)(なんですか|なのですか|なんです|なのです|ですか|なの|なん)?[？?]?$/, 'って何？')
        .replace(/(って|とは)どういうこと(なんですか|なのですか|ですか|なの|なん)?[？?]?$/, 'って何？')
        .replace(/について教えて(ほしい|欲しい|ください|もらえますか|いただけますか)?(んですけど|んです|ですけど|けど)?[？?。]?$/, 'について教えて')
        .replace(/教えて(ほしい|欲しい)(んですけど|んです|ですけど|けど)?[？?。]?$/, '教えて');
      // Sentence-ending wobble: explanatory / hedging endings fold to the
      // plain copula before intent and profile extraction, so
      // 「音楽が好きなんです」「〜好きなんですけど」「〜好きなんだ」
      // behave exactly like 「音楽が好きです」. Tone was already scored
      // from the raw text in reply(), so polite/casual detection is
      // unaffected by this folding.
      t = t
        .replace(/(なんですけど|なのですけど|んですけど|なんですけれど|ですけど|ますけど)、/g, '、')
        .replace(/(なんです|なのです|んです)(けど|けれど|けれども|よね|よ|ね)?([。！!？?]?)$/, 'です$3')
        .replace(/(です|ます)(けど|けれど|けれども|よね|よ|ね)([。！!？?]?)$/, '$1$3')
        .replace(/(なんだ|なの)(よね|よ|ね|けど)?([。！!？?]?)$/, 'だ$3')
        .replace(/(だよね|だよな)([。！!？?]?)$/, 'だ$2');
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
      let answer = pick(['Hmm, I could not find that. I would rather say so than make something up.',
        'I do not have anything solid on that, sorry.',
        'I checked, but that is not covered. Guessing would not help either of us.'], words.join(' ')) + ' ' + packStatusNote('en');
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

      // --- v1.2: document / context / practical math first (specific) ---
      const docEn = documentAnswer(text, 'en', trace);
      if (docEn) return done(docEn.text, docEn.intent, 1, null);
      const ctxEn = contextAnswer(text, 'en', trace);
      if (ctxEn) return done(ctxEn.text, ctxEn.intent, 1, null);
      const pracEn = practicalAnswer(text, 'en', trace);
      if (pracEn) return done(pracEn.text, pracEn.intent, 1, null);
      // --- self / profile / conversation extras ---
      const coreEn = coreConversation(text, 'en', trace, state.dialogue.lastAnalysis);
      if (coreEn) return done(coreEn.text, coreEn.intent, 1, null);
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
        return done(`I forgot all ${n} things you taught me. The Core and any inserted packs are untouched.`, 'forget', 1, null);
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
        return done(`"${target}" is not in the knowledge you taught me. Core and pack contents cannot be forgotten from here.`, 'forget', 0.8, null);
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

      const dictEn = tryDictLookup(text, 'en', trace);
      if (dictEn) return done(dictEn.text, dictEn.intent, dictEn.confidence, dictEn.entry || null);
      // --- code review / error diagnosis ---
      const reviewEn = tryCodeReview(text, 'en', trace);
      if (reviewEn) return done(reviewEn.text, reviewEn.intent, reviewEn.confidence, null, null);
      // --- generic pack diagnosis / generation (non-code packs) ---
      // Before code generation: 「make a quiz」 is a document request when
      // a pack template matches, not a quiz app. Explicit code wording is
      // excluded inside tryPackGenerate.
      const diagEn = tryPackDiagnose(text, 'en', trace);
      if (diagEn) return done(diagEn.text, diagEn.intent, diagEn.confidence, null, null);
      const genEn = tryPackGenerate(text, 'en', trace);
      if (genEn) return done(genEn.text, genEn.intent, genEn.confidence, null, null);
      // --- code generation ---
      const codeEn = tryCodeGen(text, 'en', trace);
      if (codeEn) return done(codeEn.text, codeEn.intent, codeEn.confidence, null, codeEn.verify);
      const guardEn = generationGuard(text, 'en', trace);
      if (guardEn) return done(guardEn.text, guardEn.intent, guardEn.confidence, null, null);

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
      const phrase = low.replace(/^(what do you think about|do you like|what about)\s+/, '')
        .replace(/^(what is|what'?s|what are|define|describe|explain how|explain|tell me about|who is|where is|when was|how does|how do|why is|why does)\s+/, '')
        .replace(/^(the|a|an)\s+/, '').replace(/\s+works$/, '').trim();
      const exact = exactByName.get(norm(phrase));
      const questionish = /^(what|where|who|when|why|how|which|whose|can|could|do|does|is|are|tell|describe|explain|define|compare|give|capital|symbol|atomic number)\b/.test(low) ||
        /\?$/.test(text.trim());
      if (exact && (questionish || norm(phrase) === norm(low))) {
        let intent = 'definition';
        if (/^why\b/.test(low)) intent = 'why';
        else if (/^how\b/.test(low)) intent = 'how';
        else if (/\b(capital|atomic number|symbol|height|population)\b/.test(low)) intent = 'fact';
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
      else if (/\b(capital|atomic number|symbol|height|population)\b/.test(low)) intent = 'fact';
      else if (/^what\b|^who\b|^define\b|^describe\b|^tell\b/.test(low)) intent = 'definition';
      if (isOpinion) intent = 'opinion';

      let hits = search(text, 8);
      hits = hits.filter(h => !scopeMismatch(text, h.entry)).slice(0, 5);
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
      const second = hits.find(h => h.entry !== top.entry);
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
        if (state.lastUserText) {
          state.recentTurns.push({ user: state.lastUserText, answer, intent });
          if (state.recentTurns.length > 12)
            state.recentTurns.splice(0, state.recentTurns.length - 12);
        }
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
        if (/[？?]/.test(answer))
          state.dialogue.openQuestion = { text: answer.slice(-120), turn: state.turn };
        else if (intent !== 'chat') state.dialogue.openQuestion = null;
        if (entry) noteTopic(state.lang === 'en' && entry.en && entry.en.t ? entry.en.t : entry.title, state.lang);
        const topicEntry = state.lastEntry;
        const source = entry
          ? { pack: (entry.source && entry.source.pack) ||
                (learned.includes(entry) ? 'Your memory' : 'PrismCore'),
              title: state.lang === 'en' && entry.en && entry.en.t
                ? entry.en.t : entry.title }
          : (['code', 'generate', 'diagnose', 'code-review'].includes(intent) &&
             activePackNames.length
              ? { pack: activePackNames[0], title: null } : null);
        return { text: answer, intent, confidence, trace, verify: verify || null, action: action || null, source,
          topic: topicEntry
            ? (state.lang === 'en' && topicEntry.en && topicEntry.en.t
                ? topicEntry.en.t : topicEntry.title)
            : null };
      };
      if (!text) return done('何か話してみてください。雑談でも、好みの話でも、質問でも大丈夫です。', 'chat', 1, null);

      const forcedLang = state.settings.language;
      state.lang = (forcedLang === 'en' || forcedLang === 'ja')
        ? forcedLang : detectLang(text);
      updateToneFromUser(text, state.lang);
      // Pasted code / stack traces keep their line structure: diagnose the
      // raw text before slang normalization collapses whitespace.
      if (/\n/.test(text) &&
          (/```|Traceback|\b\w*Error\b|error\[E\d+\]|peer-unavailable/i.test(text))) {
        const review = tryCodeReview(text, state.lang, trace);
        if (review) return done(review.text, review.intent, review.confidence, null, null);
      }
      text = normalizeSlang(text, state.lang);
      state.lastUserText = text;
      const analysis = analyzeUtterance(text, state.lang);
      state.dialogue.lastAnalysis = analysis;
      state.dialogue.lastAct = analysis.acts[0] || null;
      if (analysis.emotion) state.dialogue.lastEmotion = analysis.emotion;
      trace.analysis = { acts: analysis.acts, polarity: analysis.polarity,
        tense: analysis.tense, emotion: analysis.emotion, flags: analysis.flags };
      trace.steps.push(state.lang === 'en'
        ? `dialogue act: ${analysis.acts.join('/')} polarity=${analysis.polarity} tense=${analysis.tense}`
        : `対話行為：${analysis.acts.join('/')} 極性=${analysis.polarity} 時制=${analysis.tense}`);
      if (analysis.canonical !== text)
        trace.steps.push(state.lang === 'en'
          ? `normalized: "${text}" -> "${analysis.canonical}"`
          : `文末正規化：「${text}」→「${analysis.canonical}」`);
      text = analysis.canonical;
      // Follow-up edits to the last assembled app win over smalltalk and
      // generic generation: 「検索は外して」is an instruction about the
      // app on screen, not a chat topic.
      if (state.lastAppSpec) {
        const edited = tryAppEdit(text, state.lang, trace);
        if (edited) return done(edited.text, edited.intent,
          edited.confidence, null, null);
      }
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

      // --- v1.2: document / context / practical math first (specific) ---
      const docJa = documentAnswer(text, 'ja', trace);
      if (docJa) return done(docJa.text, docJa.intent, 1, null);
      const ctxJa = contextAnswer(text, 'ja', trace);
      if (ctxJa) return done(ctxJa.text, ctxJa.intent, 1, null);
      const pracJa = practicalAnswer(text, 'ja', trace);
      if (pracJa) return done(pracJa.text, pracJa.intent, 1, null);
      // --- self / profile / conversation extras ---
      const coreJa = coreConversation(text, 'ja', trace, analysis);
      if (coreJa) return done(coreJa.text, coreJa.intent, 1, null);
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
        return done(`覚えたこと${n}件を全部忘れたよ。Coreの自己知識とパックはそのまま残っている。`, 'forget', 1, null);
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
        return done(`「${target}」は、教えてもらって覚えた知識の中にはなかったよ。Coreの自己知識やパックの中身は、ここからは消せない仕組みになっている。`, 'forget', 0.8, null);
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

      if (/今日は何日|何月何日|今月は何月|今日の日付/.test(text) &&
          !/関数|コード|作って|書いて|整形|フォーマット|変換/.test(text)) {
        const d = new Date();
        return done(`今日は${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日だよ。端末の時計から読んでいる。`, 'fact', 1, null);
      }

      // --- code review / error diagnosis ---
      const dictJa = tryDictLookup(text, 'ja', trace);
      if (dictJa) return done(dictJa.text, dictJa.intent, dictJa.confidence, dictJa.entry || null);
      const reviewJa = tryCodeReview(text, 'ja', trace);
      if (reviewJa) return done(reviewJa.text, reviewJa.intent, reviewJa.confidence, null, null);
      // --- generic pack diagnosis / generation (non-code packs) ---
      // Before smalltalk and code generation: 「自己紹介文を書いて」 is a
      // writing-pack request, not the bot introducing itself, and
      // 「地理クイズを作って」 is a document request when a pack template
      // matches, not a quiz app. Explicit code wording is excluded
      // inside tryPackGenerate.
      const diagJa = tryPackDiagnose(text, 'ja', trace);
      if (diagJa) return done(diagJa.text, diagJa.intent, diagJa.confidence, null, null);
      const genJa = tryPackGenerate(text, 'ja', trace);
      if (genJa) return done(genJa.text, genJa.intent, genJa.confidence, null, null);
      const guardJa = generationGuard(text, 'ja', trace);
      if (guardJa) return done(guardJa.text, guardJa.intent, guardJa.confidence, null, null);

      // --- greeting / everyday conversation ---
      const stJa = smalltalkJa(text);
      if (stJa) return done(stJa.text, stJa.intent, 1, null);

      // --- calc ---
      const calc = parseCalc(text);
      if (calc && calc.error === 'zero-div')
        return done('0で割る計算はできないよ。数学的には定義されていないんだ。', 'calc', 1, null);
      if (calc && (/[0-9]/.test(text)) && !isCodeRequest(text, 'ja') &&
          (/計算|たす|ひく|かける|わる|足す|引く|掛ける|割る|で割|を割|[+\-*/×÷^%]/.test(text))) {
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

      let hits = search(text, 8);
      const scopedHits = hits.filter(h => !scopeMismatch(text, h.entry));
      if (scopedHits.length !== hits.length)
        trace.steps.push('範囲語（日本で/世界で）と合わない最上級の知識を除外した');
      hits = scopedHits.slice(0, 5);
      trace.hits = hits.map(h => ({ title: h.entry.title, score: +h.score.toFixed(2) }));
      trace.steps.push(`BM25検索の上位：${trace.hits.map(h => `${h.title}(${h.score})`).join('、') || 'なし'}`);
      let top = hits[0];
      // An entry whose exact title is named in the question beats a BM25
      // hit that merely mentions the word often (e.g. プログラミングの
      // 始め方 vs a framework entry repeating プログラミング).
      const named = entities.filter(e => e.title.length >= 3 ||
          (e.title.length >= 2 && /って何|とは|について|意味|教えて/.test(text)))
        .sort((a, b) => b.title.length - a.title.length)[0];
      // Core-word exact match beats a longer compound title that merely
      // contains it: 「変数って何」 must not be answered with 環境変数 just
      // because the compound entry mentions プログラミング more often.
      const exactCore = entities.find(e => {
        if (!top || top.entry === e || e.title.length < 2 ||
            !text.includes(e.title) || text.includes(top.entry.title) ||
            !norm(top.entry.title).includes(norm(e.title)) ||
            !/って何[？?]?$|ってなに|とは[？?]?$|について(教えて)?[？?]?$|の意味は[？?]?$|って何？|教えて[？?]?$/.test(text) ||
            /何のため|何の略|何年|いつ|どこ|誰|なぜ|どうして|どうやって/.test(text)) return false;
        // Only compound words (環境変数 vs 変数), not phrase titles
        // (TypeScript strict... / React 19.3.1): a space next to the core
        // word means the top hit is a qualified topic of its own.
        const at = top.entry.title.indexOf(e.title);
        const before = at > 0 ? top.entry.title[at - 1] : '';
        const after = top.entry.title[at + e.title.length] || '';
        if (/\s/.test(before) || /\s/.test(after)) return false;
        // 「うるう年の目的」「DNAの正式名称」 are attribute entries, not
        // compounds: a particle right after the core word means the top
        // hit answers a specific aspect and keeps priority.
        if (/[のはがをに]/.test(after)) return false;
        // Versioned entries keep priority when the qualifier itself is in
        // the question: 「React 19とは」 is not plain React.
        const extra = top.entry.title.replace(e.title, '').trim();
        const extraHead = (extra.match(/[0-9]+|[^\s・]+/) || [''])[0];
        return !(extraHead && text.includes(extraHead));
      });
      // ...unless the search hit is decisive (e.g. a versioned entry for
      // "Python 3.14" outscoring the generic "Python" entity).
      const attrQuestion = /一番|最も|何個|いくつ|何人|何年|距離|高さ|長さ|大きさ|数は|何県|何歳/.test(text);
      if (exactCore && !attrQuestion) {
        trace.steps.push(`核語の完全一致「${exactCore.title}」を、複合語の上位ヒット「${top.entry.title}」より優先した`);
        top = { entry: exactCore, score: Math.max(top ? top.score : 0, 10) };
      } else if (named && !attrQuestion && (!top || top.entry !== named) && (!top || top.score < 22)) {
        trace.steps.push(`質問中で名指しされた「${named.title}」を優先した`);
        top = { entry: named, score: Math.max(top ? top.score : 0, 10) };
      }
      let confidence = top ? Math.min(0.97, top.score / (top.score + 8)) : 0;

      // Hiragana included: without it, nonsense like 「あいうえお」 had no
      // content runs, counted as fully covered, and pulled unrelated topics.
      const contentText = norm(text)
        .replace(/って何|とは何|ってなに|とは|について|の意味は|意味は|意味|教えてください|教えて|ください|なんで|なぜ|どうして|どうやって|どうすれば|ですか|ますか|どう違うの|どう違う|違いは|違い|違う|の話|って|はどう|ちょうだい|お願いします|してほしい|したいんだけど|したい|何のため|コツは|やり方|書き方|基本は|例文|を英語で言うと|を英語で|英語で言うと|英語で|って英語だと|どう求める|何に気をつける|んだけど|作り方/g, '');
      const contentRuns = (contentText.match(/[一-龥ぁ-んァ-ヶー]{3,}/g) || [])
        .filter(r => !/^[はがをにのともへでかねよだ]+$/.test(r));
      const evaluateCoverage = (entry) => {
        const topText = entry ? norm(entry.title + (entry.keywords || []).join('') + entry.body) : '';
        // Particle differences must not fail coverage: 「地震は起こる」
        // vs title 「地震が起こる原因」 is the same core words with は/が
        // swapped. Compare particle-stripped forms as well.
        const topStripped = topText.replace(/[はがをにのともへで]/g, '');
        const matchedRuns = contentRuns.filter(r => {
          const core = r.replace(/[はがをにのともへでかねよ]+$/, '')
            .replace(/(です|ます|でした|ました)$/, '');
          const coreStripped = core.replace(/[はがをにのともへで]/g, '');
          if (coreStripped.length >= 3 && topStripped.includes(coreStripped))
            return true;
          if (topText.includes(r) || (core.length >= 2 && topText.includes(core)) ||
              (entry && (r.includes(norm(entry.title)) || core.includes(norm(entry.title)))))
            return true;
          // v1.2: a long content run is the whole question glued together
          // (norm strips spaces/particles), so exact containment almost
          // never holds even when the top hit is clearly right. A
          // substantial substring of the run inside the entry counts.
          if (core.length >= 5) {
            const win = Math.min(4, core.length - 1);
            for (let i = 0; i + win <= core.length; i++)
              if (topText.includes(core.slice(i, i + win))) return true;
          }
          return false;
        });
        // Distinctive ASCII terms named in the question (Next.js, unknown,
        // Stripe...) must actually appear in the chosen entry. Without
        // this, 「Next.jsに認証と課金を追加」 matched a WCAG entry that
        // merely mentions 認証, and answered about accessibility.
        const asciiTerms = [...new Set((normSpaced(text)
          .match(/[a-z][a-z0-9.+#-]{2,}/g) || [])
          .map(t => t.replace(/[.+#-]+$/, ''))
          .filter(t => t.length >= 3 &&
            !['the', 'and', 'for', 'with', 'what', 'how', 'why', 'code',
              'app', 'web', 'www', 'com'].includes(t)))];
        const missingAscii = entry
          ? asciiTerms.filter(t => !topText.includes(norm(t))) : [];
        const covered = (!contentRuns.length ||
          matchedRuns.length / contentRuns.length >= 0.5) &&
          !missingAscii.length;
        return { matchedRuns, missingAscii, covered };
      };
      let { matchedRuns, missingAscii, covered } =
        evaluateCoverage(top ? top.entry : null);
      // A near-synonym entry can outscore the exact one (承知しました vs
      // かしこまりました via synonym expansion) and then fail coverage,
      // turning a known answer into unknown. Fall through to the first
      // later hit that actually covers the question's core words.
      if (top && !covered) {
        const coreRuns = contentRuns.map(r => r
          .replace(/[はがをにのともへでかねよ]+$/, '')
          .replace(/(です|ます|でした|ました)$/, ''));
        const alt = hits.find(h => h.entry !== top.entry && h.score >= 4 &&
          evaluateCoverage(h.entry).covered &&
          coreRuns.some(c => c.length >= 2 &&
            norm(h.entry.title + (h.entry.keywords || []).join('')).includes(c)));
        if (alt) {
          trace.steps.push(`上位ヒット「${top.entry.title}」が核語を覆わないため、覆う次点「${alt.entry.title}」を採用した`);
          top = alt;
          ({ matchedRuns, missingAscii, covered } = evaluateCoverage(top.entry));
          confidence = Math.min(0.97, top.score / (top.score + 8));
        }
      }
      if (missingAscii.length)
        trace.steps.push(`質問中の固有名詞「${missingAscii.join('、')}」が上位ヒットに含まれないため、無関係な知識を返さず未知として扱った`);
      const tooShort = norm(text).length <= 3 && !entities.length;
      if (!covered) trace.steps.push(`質問の核となる語「${contentRuns.join('、')}」が上位ヒットの本文に含まれないため、未知として扱った`);
      if (tooShort) trace.steps.push('短い入力で実体も見つからないため、無関係な知識を引かず未知として返した');
      if (!top || top.score < 4 || !covered || tooShort) {
        const near = matchedRuns.length
          ? hits.filter(h => h.score >= 1.5).slice(0, 3) : [];
        let answer = pick(['ごめん、それは見つからなかった。知ったかぶりはしない主義なんだ。',
          'うーん、その件は持っていないみたい。正直に言うね。',
          '探してみたけど、入っていなかった。知ったかぶりはしない主義なんだ。'], text + 'unknown')
          + packStatusNote('ja');
        if (near.length)
          answer += `近い話題なら、${near.map(h => h.entry.title).join('、')}あたりはある。そっちの話なら答えられるよ。`;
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
        packEntries: packEntries.length, packPatterns: packPatterns.length,
        packOps: packOps.length, packDiagnostics: packDiagnostics.length,
        packAppTypes: packAppBuilders.reduce((n, a) => n + a.appTypes.length, 0),
        builtinPatterns: CODE_PATTERNS.length,
        version: APP_VERSION,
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
      setPacks(list, prebuiltIndex) {
        packEntries = [];
        let added = 0;
        loadPackEngines(list);
        for (const pack of (Array.isArray(list) ? list : [])) {
          const source = packSourceOf(pack);
          for (const e of (pack && (pack.entries || pack.knowledge)) || []) {
            if (!e || !e.title || !e.body) continue;
            packEntries.push({ id: e.id || ('pack-restored-' + added), title: String(e.title),
              keywords: Array.isArray(e.keywords) ? e.keywords.map(String) : [],
              body: String(e.body),
              triples: Array.isArray(e.triples) ? e.triples.filter(t => Array.isArray(t) && t.length === 3) : [],
              category: e.category ? String(e.category) : '追加パック',
              attrs: (e.attrs && typeof e.attrs === 'object') ? e.attrs : {},
              en: (e.en && typeof e.en === 'object') ? e.en : undefined,
              source });
            added++;
          }
        }
        syncEntries(prebuiltIndex);
        return added;
      },
      async setPacksAsync(list, prebuiltIndex, onProgress) {
        packEntries = [];
        let added = 0;
        loadPackEngines(list);
        for (const pack of (Array.isArray(list) ? list : [])) {
          const source = packSourceOf(pack);
          for (const e of (pack && (pack.entries || pack.knowledge)) || []) {
            if (!e || !e.title || !e.body) continue;
            packEntries.push({ id: e.id || ('pack-restored-' + added), title: String(e.title),
              keywords: Array.isArray(e.keywords) ? e.keywords.map(String) : [],
              body: String(e.body),
              triples: Array.isArray(e.triples) ? e.triples.filter(t => Array.isArray(t) && t.length === 3) : [],
              category: e.category ? String(e.category) : '追加パック',
              attrs: (e.attrs && typeof e.attrs === 'object') ? e.attrs : {},
              en: (e.en && typeof e.en === 'object') ? e.en : undefined,
              source });
            added++;
          }
        }
        await syncEntriesAsync(prebuiltIndex, onProgress);
        return added;
      },
      // Full entry behind a Source chip, for the detail view.
      entryDetail(title, packName) {
        const wanted = norm(title || '');
        const found = entries.find(e => norm(e.title) === wanted &&
            (!packName || (e.source && e.source.pack === packName) ||
             packName === 'Your memory' || packName === 'PrismCore')) ||
          entries.find(e => norm(e.title) === wanted) ||
          (byTitle ? byTitle.get(wanted) : null);
        if (!found) return null;
        return { title: found.title, body: found.body,
          category: found.category || '',
          keywords: (found.keywords || []).slice(0, 12),
          triples: (found.triples || []).slice(0, 8),
          pack: found.source ? found.source.pack : null,
          enBody: found.en && found.en.b ? found.en.b : null };
      },
      getProfile: () => JSON.parse(JSON.stringify(profile)),
      setProfile(next) {
        profile = (next && typeof next === 'object') ? next : {};
        state.userName = profile.name || null;
        persistProfile();
        return JSON.parse(JSON.stringify(profile));
      },
      setContextProvider(fn) { state.contextProvider = typeof fn === 'function' ? fn : null; },
      setDocument, documentInfo,
      clearDocument() { state.document = null; },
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
        state.dialogue = { topics: [], openQuestion: null, pendingClarify: null,
          lastAct: null, lastEmotion: null, lastAnalysis: null };
        state.lastAppSpec = null;
        state.recentTurns = [];
        state.lastAntonym = null;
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
    indexFingerprint, parseCpack, CPACK_FORMAT, CPACK_VERSION,
    _nb: nb, _ngrams: ngrams };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ComfyEngine;
