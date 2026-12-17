// ComfyPrism .prism backup format: pure data layer (no DOM), so the exact
// same code runs in the browser and in Node tests. A .prism file is JSON:
// { format, schema, app, appVersion, exportedAt, data, checksum }.
// data holds everything that lives only in the browser: settings, chats,
// learned facts, the user profile, imported knowledge packs, and every
// comfyprism.* localStorage key. Restoring it into a fresh browser brings
// the whole state back; built-in knowledge travels inside the HTML itself.
const ComfyPrismBackup = (() => {
  'use strict';
  const FORMAT = 'comfyprism-backup';
  const SCHEMA = 1;
  const APP_VERSION = '1.0';

  // cyrb53: small synchronous hash, enough to detect a corrupted/truncated
  // file before it touches existing data (not a security mechanism).
  function hash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }
  const checksumOf = (data) => hash(JSON.stringify(data));

  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max || 200000) : null);

  function sanitizeSettings(raw) {
    const out = {};
    if (!isObj(raw)) return out;
    const enums = {
      theme: ['light', 'dark', 'system'],
      answerLength: ['short', 'balanced', 'detailed'],
      streamingSpeed: ['slow', 'normal', 'fast'],
      language: ['auto', 'en', 'ja'],
      fontSize: ['small', 'medium', 'large'],
      tone: ['auto', 'polite', 'friendly', 'casual'],
    };
    for (const [k, vals] of Object.entries(enums))
      if (vals.includes(raw[k])) out[k] = raw[k];
    for (const k of ['streaming', 'showReasoning', 'enterToSend'])
      if (typeof raw[k] === 'boolean') out[k] = raw[k];
    return out;
  }
  function sanitizeChats(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const c of raw.slice(0, 200)) {
      if (!isObj(c) || !Array.isArray(c.messages)) continue;
      const messages = [];
      for (const m of c.messages.slice(0, 2000)) {
        if (!isObj(m) || typeof m.text !== 'string') continue;
        const msg = { role: m.role === 'user' ? 'user' : 'assistant', text: m.text.slice(0, 50000) };
        for (const k of ['intent', 'topic', 'verifyText'])
          if (typeof m[k] === 'string') msg[k] = m[k].slice(0, 500);
        if (typeof m.confidence === 'number') msg.confidence = m.confidence;
        if (isObj(m.trace)) msg.trace = m.trace;
        messages.push(msg);
      }
      out.push({
        id: str(c.id, 120) || ('chat-restored-' + out.length),
        title: str(c.title, 200) || 'Restored chat',
        createdAt: typeof c.createdAt === 'number' ? c.createdAt : Date.now(),
        messages,
      });
    }
    return out;
  }
  function sanitizeEntries(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const e of raw.slice(0, 20000)) {
      if (!isObj(e) || typeof e.title !== 'string' || typeof e.body !== 'string') continue;
      const entry = {
        id: str(e.id, 120) || ('restored-' + out.length),
        title: e.title.slice(0, 300),
        keywords: Array.isArray(e.keywords) ? e.keywords.filter(k => typeof k === 'string').slice(0, 50) : [],
        body: e.body.slice(0, 20000),
        triples: Array.isArray(e.triples)
          ? e.triples.filter(t => Array.isArray(t) && t.length === 3 && t.every(x => typeof x === 'string')).slice(0, 50)
          : [],
        category: str(e.category, 80) || '追加パック',
        attrs: isObj(e.attrs) ? e.attrs : {},
      };
      if (isObj(e.en)) {
        entry.en = {
          t: str(e.en.t, 300), b: str(e.en.b, 20000),
          a: Array.isArray(e.en.a) ? e.en.a.filter(k => typeof k === 'string').slice(0, 50) : [],
        };
        if (isObj(e.en.f)) entry.en.f = e.en.f;
      }
      out.push(entry);
    }
    return out;
  }
  function sanitizeProfile(raw) {
    const out = {};
    if (!isObj(raw)) return out;
    for (const k of ['name', 'location', 'job', 'hobby'])
      if (typeof raw[k] === 'string' && raw[k].trim()) out[k] = raw[k].trim().slice(0, 120);
    for (const k of ['likes', 'dislikes'])
      if (Array.isArray(raw[k]))
        out[k] = [...new Set(raw[k].filter(v => typeof v === 'string' && v.trim())
          .map(v => v.trim().slice(0, 120)))].slice(0, 100);
    if (isObj(raw.favorites)) {
      out.favorites = {};
      for (const [k, v] of Object.entries(raw.favorites).slice(0, 50))
        if (typeof v === 'string' && v.trim()) out.favorites[k.slice(0, 60)] = v.trim().slice(0, 120);
    }
    return out;
  }
  function sanitizePacks(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const p of raw.slice(0, 200)) {
      if (!isObj(p)) continue;
      const entries = sanitizeEntries(p.entries);
      // .cpack packs also carry manifest / lexicon / declarative engine.
      // They are pure JSON data here; the Core re-validates every rule on
      // load, so carrying them through a backup cannot smuggle in code.
      const clone = (v) => {
        if (!isObj(v)) return undefined;
        try {
          const text = JSON.stringify(v);
          return text.length <= 8000000 ? JSON.parse(text) : undefined;
        } catch (e) { return undefined; }
      };
      const engine = clone(p.engine);
      if (!entries.length && !engine) continue;
      const pack = {
        name: str(p.name, 200) || 'imported pack',
        importedAt: typeof p.importedAt === 'number' ? p.importedAt : Date.now(),
        entries,
      };
      if (typeof p.fileName === 'string') pack.fileName = p.fileName.slice(0, 200);
      const manifest = clone(p.manifest);
      if (manifest) pack.manifest = manifest;
      const lexicon = clone(p.lexicon);
      if (lexicon) pack.lexicon = lexicon;
      if (engine) pack.engine = engine;
      const cpack = clone(p.cpack);
      if (cpack) pack.cpack = cpack;
      out.push(pack);
    }
    return out;
  }
  function sanitizeData(raw) {
    const d = isObj(raw) ? raw : {};
    const localStorage = {};
    if (isObj(d.localStorage))
      for (const [k, v] of Object.entries(d.localStorage))
        if (/^(comfyprism|comfy[m]ind)\./.test(k) && typeof v === 'string')
          localStorage[k] = v.slice(0, 5000000);
    return {
      settings: sanitizeSettings(d.settings),
      chats: sanitizeChats(d.chats),
      learned: sanitizeEntries(d.learned),
      profile: sanitizeProfile(d.profile),
      packs: sanitizePacks(d.packs),
      localStorage,
    };
  }

  function createBackup(data, opts) {
    const clean = sanitizeData(data);
    const backup = {
      format: FORMAT,
      schema: SCHEMA,
      app: 'ComfyPrism',
      appVersion: (opts && opts.appVersion) || APP_VERSION,
      exportedAt: (opts && opts.exportedAt) || new Date().toISOString(),
      data: clean,
    };
    backup.checksum = checksumOf(clean);
    return backup;
  }

  // Returns { ok:true, backup, summary } or { ok:false, error } with a
  // human-readable reason. Never throws on bad input.
  function parseBackup(text) {
    let obj;
    try { obj = JSON.parse(String(text || '')); }
    catch (e) { return { ok: false, error: 'The file is not valid JSON, so it cannot be a .prism backup.' }; }
    if (!isObj(obj) || obj.format !== FORMAT)
      return { ok: false, error: 'This is not a ComfyPrism .prism backup file (format marker missing).' };
    if (typeof obj.schema !== 'number')
      return { ok: false, error: 'The backup has no schema version, so it cannot be trusted.' };
    if (obj.schema > SCHEMA)
      return { ok: false, error: `This backup uses schema ${obj.schema}, which is newer than this app understands (${SCHEMA}). Open it with a newer ComfyPrism.` };
    if (!isObj(obj.data))
      return { ok: false, error: 'The backup contains no data section.' };
    const data = sanitizeData(obj.data);
    if (typeof obj.checksum === 'string' && obj.checksum !== checksumOf(data) &&
        obj.checksum !== checksumOf(obj.data))
      return { ok: false, error: 'Checksum mismatch: the file looks corrupted or truncated. Nothing was changed.' };
    const backup = {
      format: FORMAT, schema: obj.schema, app: 'ComfyPrism',
      appVersion: str(obj.appVersion, 40) || 'unknown',
      exportedAt: str(obj.exportedAt, 60) || null,
      data, checksum: obj.checksum || null,
    };
    return { ok: true, backup, summary: summarize(backup) };
  }

  function summarize(backup) {
    const d = backup.data;
    return {
      exportedAt: backup.exportedAt,
      appVersion: backup.appVersion,
      chats: d.chats.length,
      messages: d.chats.reduce((n, c) => n + c.messages.length, 0),
      learned: d.learned.length,
      packs: d.packs.length,
      packEntries: d.packs.reduce((n, p) => n + p.entries.length, 0),
      profileName: d.profile.name || null,
      hasSettings: Object.keys(d.settings).length > 0,
    };
  }

  // Merge incoming backup data into current data. Chats/learned/packs are
  // unioned (incoming wins on identical keys); profile fields combine;
  // settings come from the backup so the restored feel matches the export.
  function mergeData(current, incoming) {
    const cur = sanitizeData(current);
    const inc = sanitizeData(incoming);
    const chatKey = (c) => c.id + '|' + c.messages.length + '|' +
      (c.messages.length ? c.messages[c.messages.length - 1].text.slice(0, 80) : '');
    const chatsByKey = new Map(cur.chats.map(c => [chatKey(c), c]));
    for (const c of inc.chats) chatsByKey.set(chatKey(c), c);
    const learnedByTitle = new Map(cur.learned.map(e => [e.title.toLowerCase(), e]));
    for (const e of inc.learned) learnedByTitle.set(e.title.toLowerCase(), e);
    const packKey = (p) => p.name + '|' + p.entries.length + '|' +
      (p.entries[0] ? p.entries[0].title : '');
    const packsByKey = new Map(cur.packs.map(p => [packKey(p), p]));
    for (const p of inc.packs) packsByKey.set(packKey(p), p);
    const profile = { ...cur.profile, ...inc.profile };
    for (const k of ['likes', 'dislikes'])
      profile[k] = [...new Set([...(cur.profile[k] || []), ...(inc.profile[k] || [])])];
    profile.favorites = { ...(cur.profile.favorites || {}), ...(inc.profile.favorites || {}) };
    return {
      settings: { ...cur.settings, ...inc.settings },
      chats: [...chatsByKey.values()]
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 200),
      learned: [...learnedByTitle.values()],
      profile: sanitizeProfile(profile),
      packs: [...packsByKey.values()],
      localStorage: { ...cur.localStorage, ...inc.localStorage },
    };
  }

  function backupFilename(date) {
    const d = date || new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `comfyprism-backup-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` +
      `-${p(d.getHours())}${p(d.getMinutes())}.prism`;
  }

  return { FORMAT, SCHEMA, APP_VERSION, createBackup, parseBackup, summarize,
    mergeData, sanitizeData, backupFilename, checksumOf };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ComfyPrismBackup;
