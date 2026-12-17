// ComfyPrism UI + boot sequence.
// Knowledge master copy lives inside this HTML as chunked JSON blocks.
// Boot concatenates the knowledge chunks (yielding to the browser when a
// time slice runs out) and removes each block from the DOM, so the full
// knowledge payload is never retained as DOM. The search index is cached
// in IndexedDB under a fingerprint of the knowledge + learned facts +
// imported packs, so repeat launches skip the index rebuild; the cache is
// disposable and does not travel with the file. Chat history is kept in
// localStorage (browser-side only, same caveat).
(async () => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const scrollEl = $('scroll'), log = $('log'), input = $('input'), sendBtn = $('send');
  const emptyEl = $('empty'), historyEl = $('history');
  const sidebar = $('sidebar'), scrim = $('scrim');

  const storage = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* chat continues without persistence */ } },
    remove(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };

  // ---- rename migration: pre-rename builds stored data under the old
  // product name. Copy each legacy key to its new key once (only when the
  // new key is absent) so chats, settings, and taught facts survive.
  // Legacy keys are left in place as a backup; the clear/reset actions
  // below remove both copies so cleared data cannot resurrect.
  const LEGACY_KEYS = {
    'comfyprism.settings.v1': 'comfymind.settings.v1',
    'comfyprism.chats.v1': 'comfymind.chats.v1',
    'comfyprism.learned': 'comfymind.learned',
    'comfyprism.showReasoning': 'comfymind.showReasoning',
  };
  for (const [next, legacy] of Object.entries(LEGACY_KEYS)) {
    if (storage.get(next) === null) {
      const value = storage.get(legacy);
      if (value !== null) storage.set(next, value);
    }
  }
  function removeWithLegacy(key) {
    storage.remove(key);
    if (LEGACY_KEYS[key]) storage.remove(LEGACY_KEYS[key]);
  }

  // ---- settings (localStorage, applied immediately) ----
  // Engine contract: the current settings are passed to createEngine as
  // opts.settings, refreshed via engine.setSettings(settings) when the
  // engine provides it, and also passed as reply(text, { settings }).
  // Engines that ignore these keep working unchanged.
  const SETTINGS_KEY = 'comfyprism.settings.v1';
  const SETTING_DEFAULTS = Object.freeze({
    theme: 'system',          // 'light' | 'dark' | 'system'
    answerLength: 'balanced', // 'short' | 'balanced' | 'detailed'
    streaming: true,
    streamingSpeed: 'normal', // 'slow' | 'normal' | 'fast'
    showReasoning: false,
    language: 'auto',         // 'auto' | 'en' | 'ja'
    enterToSend: true,
    fontSize: 'medium',       // 'small' | 'medium' | 'large'
    tone: 'auto',             // 'auto' | 'polite' | 'friendly' | 'casual'
  });
  const SETTING_ENUMS = {
    theme: ['light', 'dark', 'system'],
    answerLength: ['short', 'balanced', 'detailed'],
    streamingSpeed: ['slow', 'normal', 'fast'],
    language: ['auto', 'en', 'ja'],
    fontSize: ['small', 'medium', 'large'],
    tone: ['auto', 'polite', 'friendly', 'casual'],
  };
  function sanitizeSettings(raw) {
    const out = { ...SETTING_DEFAULTS };
    if (!raw || typeof raw !== 'object') return out;
    for (const k of Object.keys(SETTING_ENUMS))
      if (SETTING_ENUMS[k].includes(raw[k])) out[k] = raw[k];
    for (const k of ['streaming', 'showReasoning', 'enterToSend'])
      if (typeof raw[k] === 'boolean') out[k] = raw[k];
    return out;
  }
  let settings = (() => {
    try {
      const raw = storage.get(SETTINGS_KEY);
      if (raw) return sanitizeSettings(JSON.parse(raw));
    } catch (e) { /* fall through to defaults */ }
    const migrated = { ...SETTING_DEFAULTS };
    // migrate the pre-v0.4 standalone reasoning toggle key
    if (storage.get('comfyprism.showReasoning') === '1') migrated.showReasoning = true;
    return migrated;
  })();
  const settingsListeners = new Set();
  const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function resolvedTheme() {
    if (settings.theme === 'dark') return 'dark';
    if (settings.theme === 'light') return 'light';
    return darkQuery && darkQuery.matches ? 'dark' : 'light';
  }
  function applySettings() {
    const root = document.documentElement;
    const theme = resolvedTheme();
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-theme-preference', settings.theme);
    root.setAttribute('data-font-size', settings.fontSize);
    root.style.colorScheme = theme;
    document.body.classList.toggle('show-reasoning', settings.showReasoning);
    const toggle = $('reasoning-toggle');
    if (toggle) toggle.checked = settings.showReasoning;
    const hint = $('composer-hint');
    if (hint) hint.textContent = settings.enterToSend
      ? 'Enter to send · Shift+Enter for a new line'
      : 'Enter for a new line · Ctrl+Enter to send';
    document.querySelectorAll('.segmented[data-setting]').forEach((seg) => {
      const key = seg.getAttribute('data-setting');
      seg.querySelectorAll('button[data-value]').forEach((btn) => {
        btn.setAttribute('aria-pressed',
          String(settings[key]) === btn.getAttribute('data-value') ? 'true' : 'false');
      });
    });
    const speedSeg = $('streaming-speed-seg');
    if (speedSeg) speedSeg.classList.toggle('disabled', !settings.streaming);
  }
  function persistSettings() { storage.set(SETTINGS_KEY, JSON.stringify(settings)); }
  function notifySettings() {
    try {
      if (typeof engine !== 'undefined' && engine && typeof engine.setSettings === 'function')
        engine.setSettings({ ...settings });
    } catch (e) { /* engine not created yet, or it does not take settings */ }
    for (const fn of settingsListeners) { try { fn({ ...settings }); } catch (e) { /* listener error */ } }
  }
  window.ComfySettings = {
    defaults: SETTING_DEFAULTS,
    get() { return { ...settings }; },
    get current() { return { ...settings }; },
    set(partial) {
      settings = sanitizeSettings({ ...settings, ...(partial || {}) });
      persistSettings();
      applySettings();
      notifySettings();
      return { ...settings };
    },
    reset() {
      settings = { ...SETTING_DEFAULTS };
      persistSettings();
      applySettings();
      notifySettings();
      return { ...settings };
    },
    subscribe(fn) { settingsListeners.add(fn); return () => settingsListeners.delete(fn); },
  };
  const comfySettings = window.ComfySettings;
  if (darkQuery && darkQuery.addEventListener)
    darkQuery.addEventListener('change', () => {
      if (settings.theme === 'system') applySettings();
    });
  applySettings();

  // ---- IndexedDB: rebuildable cache + imported packs (browser-side only) ----
  const idb = {
    db: null,
    open() {
      return new Promise((resolve) => {
        if (!window.indexedDB) return resolve(null);
        const req = indexedDB.open('comfyprism', 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('cache');
          req.result.createObjectStore('packs', { autoIncrement: true });
        };
        req.onsuccess = () => { idb.db = req.result; resolve(idb.db); };
        req.onerror = () => resolve(null);
      });
    },
    get(store, key) {
      return new Promise((resolve) => {
        if (!idb.db) return resolve(null);
        const req = idb.db.transaction(store).objectStore(store).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    },
    put(store, value, key) {
      return new Promise((resolve) => {
        if (!idb.db) return resolve(false);
        const tx = idb.db.transaction(store, 'readwrite');
        const os = tx.objectStore(store);
        if (key === undefined) os.add(value); else os.put(value, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      });
    },
    clear(store) {
      return new Promise((resolve) => {
        if (!idb.db) return resolve(false);
        const tx = idb.db.transaction(store, 'readwrite');
        tx.objectStore(store).clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      });
    },
    all(store) {
      return new Promise((resolve) => {
        if (!idb.db) return resolve([]);
        const req = idb.db.transaction(store).objectStore(store).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      });
    },
  };

  // ---- decode chunked, dictionary-encoded knowledge ----
  // Replaced by build.mjs with the fingerprint of the embedded knowledge,
  // so boot does not have to hash every entry to key the index cache.
  const BUILTIN_FINGERPRINT = '__KNOWLEDGE_FINGERPRINT__';
  async function loadKnowledge() {
    const blocks = [...document.querySelectorAll('script[data-knowledge-chunk]')];
    let text = '';
    let lastYield = performance.now();
    for (const block of blocks) {
      text += block.textContent;
      block.remove();
      // Yield only when a time slice runs out: yielding per chunk costs a
      // timer round-trip each (30 chunks) for no visible benefit.
      if (performance.now() - lastYield > 12) {
        await new Promise(r => setTimeout(r, 0));
        lastYield = performance.now();
      }
    }
    const data = JSON.parse(text);
    const entries = data.entries.map(([title, kwIdx, body, triples, catIdx, attrs, en]) => {
      const entry = {
        id: 'seed-' + title,
        title,
        keywords: kwIdx.map(i => data.dict[i]),
        body,
        triples: triples.map(([s, pIdx, o]) => [s, data.dict[pIdx], o]),
        category: data.dict[catIdx],
        attrs: attrs || {},
      };
      if (en) {
        entry.en = { t: en[0], b: en[1], a: (en[2] || []).map(i => data.dict[i]) };
        if (en[3]) {
          entry.en.f = {};
          for (const [kIdx, vIdx] of en[3])
            entry.en.f[data.dict[kIdx]] = data.dict[vIdx];
        }
      }
      return entry;
    });
    return { entries, chunkCount: blocks.length };
  }

  const { entries, chunkCount } = await loadKnowledge();

  // Imported packs (browser-side only) load before the engine is created,
  // so they are part of the initial index instead of triggering a rebuild
  // per pack, and the index cache fingerprint can cover them.
  await idb.open();
  let importedPacks = await idb.all('packs');

  // rename migration: imported packs from the pre-rename database
  // ('comfymind') are copied into the new one ('comfyprism') once.
  if (idb.db && importedPacks.length === 0 && window.indexedDB) {
    try {
      const legacyDb = await new Promise((resolve) => {
        const req = indexedDB.open('comfymind', 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('cache');
          req.result.createObjectStore('packs', { autoIncrement: true });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      });
      if (legacyDb) {
        const legacyPacks = await new Promise((resolve) => {
          const req = legacyDb.transaction('packs').objectStore('packs').getAll();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => resolve([]);
        });
        for (const pack of legacyPacks) {
          importedPacks.push(pack);
          await idb.put('packs', pack);
        }
        legacyDb.close();
      }
    } catch (e) { /* legacy packs unavailable: built-in knowledge still works */ }
  }
  let importedPackCount = importedPacks.length;

  // ---- pack cartridge selection: one active pack, Core only, or (legacy
  // default before any selection) every imported pack at once ----
  const packKey = (pack) => [pack.name || '', pack.importedAt || '',
    (pack.entries || []).length].join('|');
  let activePackKey = storage.get('comfyprism.activePack');
  function activePacks() {
    if (activePackKey === '__none__') return [];
    if (activePackKey && activePackKey !== '__all__') {
      const found = importedPacks.find((pack) => packKey(pack) === activePackKey);
      if (found) return [found];
    }
    return importedPacks;
  }
  let favoritePacks = new Set();
  try {
    favoritePacks = new Set(JSON.parse(storage.get('comfyprism.favoritePacks') || '[]'));
  } catch (e) { favoritePacks = new Set(); }

  // Index cache: fingerprint covers the embedded knowledge, the learned
  // facts (raw storage string), and every imported pack entry. Any change
  // misses the cache and rebuilds; the rebuilt index is then cached during
  // idle time so saving it never blocks the first interaction.
  const builtinFp = BUILTIN_FINGERPRINT.startsWith('__')
    ? ComfyEngine.indexFingerprint([entries]) : BUILTIN_FINGERPRINT;
  const fingerprint = builtinFp + '|' + ComfyEngine.indexFingerprint(
    activePacks().map(pack => pack.entries || []),
    [storage.get('comfyprism.learned') || '']);
  const cachedIndex = idb.db ? await idb.get('cache', 'index-v1') : null;
  const prebuiltIndex = cachedIndex && cachedIndex.fingerprint === fingerprint
    ? cachedIndex.index : null;
  const engine = ComfyEngine.createEngine({ entries, storage,
    settings: comfySettings.get(), packs: activePacks(), prebuiltIndex });
  let importedEntryCount = engine.stats().packEntries;
  let indexCacheStatus;
  if (!idb.db) {
    indexCacheStatus = 'IndexedDB unavailable; index rebuilt in memory';
  } else if (prebuiltIndex && engine.indexGeneration() === 0) {
    indexCacheStatus = 'restored from IndexedDB cache; index rebuild skipped';
  } else {
    indexCacheStatus = 'rebuilt in memory; caching index for next launch';
    const generation = engine.indexGeneration();
    const saveCache = () => {
      // Skip if the index changed since boot (taught fact, pack import,
      // backup restore): the fingerprint would no longer describe it.
      if (engine.indexGeneration() !== generation) return;
      try {
        idb.put('cache', { fingerprint, index: engine.exportIndex(),
          builtAt: Date.now() }, 'index-v1');
      } catch (e) { /* cache is disposable; next launch rebuilds */ }
    };
    if (window.requestIdleCallback)
      requestIdleCallback(saveCache, { timeout: 3000 });
    else setTimeout(saveCache, 0);
  }

  function refreshStats() {
    $('stat-entries').textContent = engine.stats().total.toLocaleString('en-US');
  }
  refreshStats();

  // ---------- pack selector (model-selector style) ----------
  const packBtn = $('pack-btn'), packPanel = $('pack-panel'),
    packList = $('pack-list'), packSearch = $('pack-search');
  let packFilter = 'all';
  function packDisplayName(pack) {
    const m = pack.manifest;
    if (m && m.name && (m.name.en || m.name.ja))
      return m.name.en || m.name.ja;
    return String(pack.name || 'Untitled pack').replace(/\.(jsonl|cpack)$/i, '');
  }
  // Generation rules a pack carries: declarative patterns + pipeline ops.
  function packGeneratorCount(pack) {
    const eng = pack.engine || {};
    const patterns = Array.isArray(eng.patterns) ? eng.patterns.length : 0;
    const ops = (Array.isArray(eng.pipelines) ? eng.pipelines : [])
      .reduce((n, p) => n + ((p && p.ops) || []).length, 0);
    return patterns + ops;
  }
  function activePackLabel() {
    if (activePackKey === '__none__') return 'Core only';
    if (activePackKey && activePackKey !== '__all__') {
      const found = importedPacks.find((pack) => packKey(pack) === activePackKey);
      if (found) return packDisplayName(found);
    }
    if (!importedPacks.length) return 'Select pack';
    return importedPacks.length === 1
      ? packDisplayName(importedPacks[0]) : 'All packs';
  }
  function renderPackButton() {
    $('pack-btn-label').textContent = activePackLabel();
  }
  function selectPack(key) {
    activePackKey = key;
    storage.set('comfyprism.activePack', key);
    if (typeof engine.setPacks === 'function')
      importedEntryCount = engine.setPacks(activePacks());
    refreshStats();
    renderPackButton();
    renderPackList();
  }
  function packRow({ key, name, meta, active, favKey }) {
    const row = document.createElement('div');
    row.className = 'pack-row' + (active ? ' active' : '');
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', active ? 'true' : 'false');
    row.tabIndex = 0;
    const main = document.createElement('div');
    main.className = 'pack-row-main';
    const nameEl = document.createElement('div');
    nameEl.className = 'pack-row-name';
    nameEl.textContent = name;
    const metaEl = document.createElement('div');
    metaEl.className = 'pack-row-meta';
    metaEl.textContent = meta;
    main.append(nameEl, metaEl);
    row.appendChild(main);
    const idx = packList.children.length + 1;
    if (idx <= 9) {
      const chip = document.createElement('span');
      chip.className = 'pack-chip';
      chip.textContent = 'Ctrl+' + idx;
      row.appendChild(chip);
    }
    if (favKey) {
      const star = document.createElement('button');
      star.type = 'button';
      star.className = 'pack-star' + (favoritePacks.has(favKey) ? ' fav' : '');
      star.setAttribute('aria-label', 'Favorite ' + name);
      star.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5Z"/></svg>';
      star.onclick = (ev) => {
        ev.stopPropagation();
        if (favoritePacks.has(favKey)) favoritePacks.delete(favKey);
        else favoritePacks.add(favKey);
        storage.set('comfyprism.favoritePacks', JSON.stringify([...favoritePacks]));
        renderPackList();
      };
      row.appendChild(star);
    }
    const choose = () => { selectPack(key); closePackPanel(); input.focus(); };
    row.onclick = choose;
    row.onkeydown = (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); choose(); }
    };
    row.dataset.packKey = key;
    packList.appendChild(row);
  }
  function renderPackList() {
    const q = packSearch.value.trim().toLowerCase();
    packList.textContent = '';
    $('pack-rail-fav').classList.toggle('active', packFilter === 'fav');
    $('pack-rail-all').classList.toggle('active', packFilter === 'all');
    const rows = [{
      key: '__none__', name: 'Core only',
      meta: 'PrismCore · conversation and memory',
      active: activePackKey === '__none__' ||
        (!importedPacks.length && !activePackKey),
    }];
    if (importedPacks.length > 1) rows.push({
      key: '__all__', name: 'All packs',
      meta: importedPacks.length + ' packs · ' +
        importedPacks.reduce((n, p) => n + (p.entries || []).length, 0)
          .toLocaleString('en-US') + ' entries' +
        (importedPacks.reduce((n, p) => n + packGeneratorCount(p), 0)
          ? ' · ' + importedPacks.reduce((n, p) => n + packGeneratorCount(p), 0) +
            ' generators' : ''),
      active: !activePackKey || activePackKey === '__all__',
    });
    for (const pack of importedPacks) {
      const key = packKey(pack);
      const gens = packGeneratorCount(pack);
      rows.push({
        key, name: packDisplayName(pack),
        meta: (pack.entries || []).length.toLocaleString('en-US') +
          ' entries' + (gens ? ' · ' + gens + ' generators' : '') +
          ' · ' + (pack.fileName || pack.name || 'imported pack'),
        active: activePackKey === key ||
          (!activePackKey && importedPacks.length === 1),
        favKey: key,
      });
    }
    let shown = 0;
    for (const row of rows) {
      if (packFilter === 'fav' && !(row.favKey && favoritePacks.has(row.favKey)))
        continue;
      if (q && !(row.name + ' ' + row.meta).toLowerCase().includes(q)) continue;
      packRow(row);
      shown++;
    }
    if (!shown) {
      const empty = document.createElement('div');
      empty.className = 'pack-empty';
      empty.textContent = importedPacks.length
        ? 'No packs match. Clear the search or import a pack below.'
        : 'No packs imported yet. Import a .cpack or JSONL pack below, then it appears here as a cartridge.';
      packList.appendChild(empty);
    }
  }
  function openPackPanel() {
    renderPackList();
    packPanel.classList.add('open');
    packBtn.setAttribute('aria-expanded', 'true');
    packSearch.focus();
  }
  function closePackPanel() {
    packPanel.classList.remove('open');
    packBtn.setAttribute('aria-expanded', 'false');
  }
  packBtn.onclick = () =>
    packPanel.classList.contains('open') ? closePackPanel() : openPackPanel();
  $('pack-panel-close').onclick = closePackPanel;
  $('pack-rail-fav').onclick = () => { packFilter = 'fav'; renderPackList(); };
  $('pack-rail-all').onclick = () => { packFilter = 'all'; renderPackList(); };
  packSearch.addEventListener('input', renderPackList);
  $('pack-import-btn').onclick = () => $('dev-import-file').click();
  document.addEventListener('click', (ev) => {
    if (packPanel.classList.contains('open') &&
        !packPanel.contains(ev.target) && !packBtn.contains(ev.target))
      closePackPanel();
  });
  document.addEventListener('keydown', (ev) => {
    if (!packPanel.classList.contains('open')) return;
    if (ev.key === 'Escape') { closePackPanel(); input.focus(); return; }
    if ((ev.ctrlKey || ev.metaKey) && /^[1-9]$/.test(ev.key)) {
      const row = packList.children[Number(ev.key) - 1];
      if (row && row.dataset && row.dataset.packKey) {
        ev.preventDefault();
        selectPack(row.dataset.packKey);
        closePackPanel();
        input.focus();
      }
    }
  });
  renderPackButton();

  // ---------- chat history (localStorage, multiple chats) ----------
  const CHATS_KEY = 'comfyprism.chats.v1';
  let chats = [];
  try { chats = JSON.parse(storage.get(CHATS_KEY) || '[]'); } catch (e) { chats = []; }
  if (!Array.isArray(chats)) chats = [];
  let activeId = null;
  let busy = false;
  let lastDebug = null;

  function saveChats() {
    chats = chats.slice(0, 50);
    storage.set(CHATS_KEY, JSON.stringify(chats));
  }
  function activeChat() { return chats.find(c => c.id === activeId) || null; }
  if (typeof engine.setContextProvider === 'function')
    engine.setContextProvider(() => ({
      chats: chats.length,
      messages: chats.reduce((n, c) => n + c.messages.length, 0),
    }));

  function renderHistory() {
    historyEl.innerHTML = '';
    if (!chats.length) {
      const d = document.createElement('div');
      d.className = 'history-empty';
      d.textContent = 'No chats yet. Start one below.';
      historyEl.appendChild(d);
      return;
    }
    for (const chat of chats) {
      const item = document.createElement('div');
      item.className = 'history-item' + (chat.id === activeId ? ' active' : '');
      item.setAttribute('role', 'button');
      item.tabIndex = 0;
      const title = document.createElement('span');
      title.className = 'title';
      title.textContent = chat.title || 'New chat';
      const del = document.createElement('button');
      del.className = 'del';
      del.setAttribute('aria-label', 'Delete chat');
      del.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      del.onclick = (ev) => { ev.stopPropagation(); deleteChat(chat.id); };
      item.appendChild(title);
      item.appendChild(del);
      item.onclick = () => openChat(chat.id);
      item.onkeydown = (ev) => { if (ev.key === 'Enter') openChat(chat.id); };
      historyEl.appendChild(item);
    }
  }

  function deleteChat(id) {
    chats = chats.filter(c => c.id !== id);
    saveChats();
    if (activeId === id) startNewChat();
    renderHistory();
  }

  function startNewChat() {
    activeId = null;
    engine.resetConversation();
    log.innerHTML = '';
    emptyEl.style.display = '';
    renderHistory();
    closeDrawer();
    input.focus();
  }

  function openChat(id) {
    const chat = chats.find(c => c.id === id);
    if (!chat) return;
    activeId = id;
    engine.resetConversation();
    log.innerHTML = '';
    emptyEl.style.display = chat.messages.length ? 'none' : '';
    let lastTopic = null;
    for (const m of chat.messages) {
      if (m.role === 'user') addUserRow(m.text);
      else {
        addAssistantRow(m, { instant: true });
        if (m.topic) lastTopic = m.topic;
      }
    }
    if (lastTopic) engine.restoreTopic(lastTopic);
    renderHistory();
    closeDrawer();
    scrollToBottom(false);
  }

  // ---------- rendering ----------
  function scrollToBottom(smooth = true) {
    try {
      scrollEl.scrollTo({ top: scrollEl.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    } catch (e) { scrollEl.scrollTop = scrollEl.scrollHeight; }
  }
  function nearBottom() {
    return scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < 160;
  }

  const copyIcon = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';

  // Render text with ```lang fenced blocks as copyable code blocks.
  // Tolerates a not-yet-closed fence (streaming) by rendering it as code.
  function renderRich(container, text) {
    container.innerHTML = '';
    const segments = [];
    let rest = String(text);
    for (;;) {
      const open = rest.indexOf('```');
      if (open === -1) { if (rest) segments.push({ code: false, text: rest }); break; }
      if (open > 0) segments.push({ code: false, text: rest.slice(0, open) });
      const afterOpen = rest.slice(open + 3);
      const nl = afterOpen.indexOf('\n');
      const lang = (nl === -1 ? afterOpen : afterOpen.slice(0, nl)).trim() || 'code';
      const bodyStart = nl === -1 ? afterOpen.length : nl + 1;
      const close = afterOpen.indexOf('```', bodyStart);
      if (close === -1) {
        segments.push({ code: true, lang, text: afterOpen.slice(bodyStart) });
        break;
      }
      segments.push({ code: true, lang, text: afterOpen.slice(bodyStart, close) });
      rest = afterOpen.slice(close + 3);
    }
    for (const seg of segments) {
      if (!seg.code) {
        const span = document.createElement('span');
        span.className = 'assistant-text';
        span.textContent = seg.text;
        container.appendChild(span);
      } else {
        const block = document.createElement('div');
        block.className = 'code-block';
        const head = document.createElement('div');
        head.className = 'code-head';
        const langEl = document.createElement('span');
        langEl.textContent = seg.lang;
        const btn = document.createElement('button');
        btn.className = 'copy-btn';
        btn.innerHTML = copyIcon + '<span>Copy</span>';
        const codeText = seg.text.replace(/\n$/, '');
        btn.onclick = async () => {
          const label = btn.querySelector('span');
          try {
            await navigator.clipboard.writeText(codeText);
            label.textContent = 'Copied';
          } catch (e) { label.textContent = 'Copy failed'; }
          setTimeout(() => { label.textContent = 'Copy'; }, 1500);
        };
        head.appendChild(langEl);
        head.appendChild(btn);
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = codeText;
        pre.appendChild(code);
        block.appendChild(head);
        block.appendChild(pre);
        container.appendChild(block);
      }
    }
  }

  function reasoningText(m) {
    const lines = [];
    if (m.intent) lines.push(`intent: ${m.intent}` +
      (typeof m.confidence === 'number' ? ` · confidence: ${Math.round(m.confidence * 100)}%` : '') +
      (m.topic ? ` · topic: ${m.topic}` : ''));
    const trace = m.trace || {};
    if (trace.hits && trace.hits.length)
      lines.push('search hits: ' + trace.hits.map(h => `${h.title} (${h.score})`).join(', '));
    for (const s of trace.steps || []) lines.push('· ' + s);
    if (m.verifyText) lines.push('· ' + m.verifyText);
    return lines.join('\n');
  }

  function followupsFor(m) {
    if (!m.topic) return [];
    if (['definition', 'fact', 'why', 'how', 'compare', 'followup'].includes(m.intent))
      return ['Tell me more', 'Why?', 'Give me an example'];
    return [];
  }

  function addUserRow(text) {
    const row = document.createElement('div');
    row.className = 'row user';
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = text;
    row.appendChild(bubble);
    log.appendChild(row);
    return row;
  }

  // m: {text, intent, confidence, topic, trace, verifyText}
  function addAssistantRow(m, opts = {}) {
    const row = document.createElement('div');
    row.className = 'row assistant';
    const avatar = document.createElement('div');
    avatar.className = 'logo-mark sm';
    const logoSvg = document.querySelector('.logo-mark svg');
    if (logoSvg) avatar.appendChild(logoSvg.cloneNode(true));
    const body = document.createElement('div');
    body.className = 'assistant-body';
    const content = document.createElement('div');
    body.appendChild(content);
    row.appendChild(avatar);
    row.appendChild(body);
    log.appendChild(row);

    const finish = () => {
      renderRich(content, m.text);
      const rText = reasoningText(m);
      if (rText) {
        const r = document.createElement('div');
        r.className = 'reasoning';
        const head = document.createElement('div');
        head.className = 'r-head';
        head.textContent = 'Reasoning';
        r.appendChild(head);
        r.appendChild(document.createTextNode(rText));
        body.appendChild(r);
        row._reasoningEl = r;
      }
      const chips = followupsFor(m);
      if (chips.length && !opts.noChips) {
        const wrap = document.createElement('div');
        wrap.className = 'followups';
        for (const q of chips) {
          const b = document.createElement('button');
          b.className = 'followup';
          b.textContent = q;
          b.onclick = () => { if (!busy) send(q); };
          wrap.appendChild(b);
        }
        body.appendChild(wrap);
      }
      if (nearBottom()) scrollToBottom(false);
    };

    if (opts.instant || !settings.streaming) {
      finish();
      if (opts.onDone) opts.onDone(row);
      return row;
    }

    // thinking indicator, then streaming reveal
    const speed = {
      slow: { interval: 55, charsPerTick: 5, thinkScale: 1.3 },
      normal: { interval: 18, charsPerTick: 9, thinkScale: 1 },
      fast: { interval: 8, charsPerTick: 22, thinkScale: 0.5 },
    }[settings.streamingSpeed] || { interval: 18, charsPerTick: 9, thinkScale: 1 };
    const thinking = document.createElement('div');
    thinking.className = 'thinking';
    thinking.innerHTML = '<span></span><span></span><span></span>';
    content.appendChild(thinking);
    scrollToBottom(false);
    const thinkMs = (380 + Math.min(420, m.text.length)) * speed.thinkScale;
    setTimeout(() => {
      const full = m.text;
      const totalTicks = Math.max(10, Math.min(120, Math.ceil(full.length / speed.charsPerTick)));
      const perTick = Math.max(2, Math.ceil(full.length / totalTicks));
      let shown = 0;
      const tick = () => {
        shown = Math.min(full.length, shown + perTick);
        renderRich(content, full.slice(0, shown));
        if (shown < full.length) {
          const cursor = document.createElement('span');
          cursor.className = 'cursor';
          content.appendChild(cursor);
          if (nearBottom()) scrollToBottom(false);
          setTimeout(tick, speed.interval);
        } else {
          finish();
          if (opts.onDone) opts.onDone(row);
        }
      };
      tick();
    }, thinkMs);
    return row;
  }

  // Run generated JS in a throwaway Worker; report the real result into the
  // reasoning panel (visible when "Show reasoning" is on).
  function verifyGeneratedCode(r, msg, row) {
    if (!r.verify || r.verify.lang !== 'javascript') return;
    const finish = (text) => {
      msg.verifyText = text;
      const chat = activeChat();
      if (chat) saveChats();
      if (row._reasoningEl) {
        row._reasoningEl.appendChild(document.createTextNode('\n· ' + text));
      } else {
        const body = row.querySelector('.assistant-body');
        const el = document.createElement('div');
        el.className = 'reasoning';
        const head = document.createElement('div');
        head.className = 'r-head';
        head.textContent = 'Reasoning';
        el.appendChild(head);
        el.appendChild(document.createTextNode('· ' + text));
        body.appendChild(el);
        row._reasoningEl = el;
      }
    };
    const cases = (r.verify.cases && r.verify.cases.length)
      ? r.verify.cases : [r.verify];
    let worker;
    try {
      const calls = cases.map(c => '(' + c.call + ')').join(',');
      const src = r.verify.code +
        '\n;postMessage((function(){try{return{ok:true,values:[' + calls +
        ']};}catch(e){return{ok:false,error:String(e)};}})());';
      worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    } catch (e) {
      finish('code verification (Worker): could not start a Worker, so this is unverified');
      return;
    }
    const timeout = setTimeout(() => {
      worker.terminate();
      finish('code verification (Worker): timed out, so this is unverified');
    }, 2000);
    worker.onmessage = (ev) => {
      clearTimeout(timeout);
      worker.terminate();
      const res = ev.data || {};
      if (!res.ok) {
        finish(`code verification (Worker): ${r.verify.call} threw an error (${res.error})`);
        return;
      }
      const values = res.values || [res.value];
      const passed = cases.filter((c, i) =>
        JSON.stringify(values[i]) === JSON.stringify(c.expect)).length;
      const detail = cases.map((c, i) =>
        `${c.call} = ${JSON.stringify(values[i])} (expected ${JSON.stringify(c.expect)})`
      ).join('; ');
      finish(`code verification (Worker): ${passed}/${cases.length} cases match — ${detail}`);
    };
    worker.onerror = () => {
      clearTimeout(timeout);
      worker.terminate();
      finish('code verification (Worker): runtime error, so this is unverified');
    };
  }

  // ---------- sending ----------
  function ensureChat(firstText) {
    let chat = activeChat();
    if (!chat) {
      chat = {
        id: 'chat-' + Date.now() + '-' + Math.floor(Math.random() * 1e6),
        title: firstText.replace(/\s+/g, ' ').slice(0, 42),
        createdAt: Date.now(),
        messages: [],
      };
      chats.unshift(chat);
      activeId = chat.id;
    }
    return chat;
  }

  function send(preset) {
    const text = (preset !== undefined ? preset : input.value).trim();
    if (!text || busy) return;
    busy = true;
    if (preset === undefined) { input.value = ''; autoResize(); }
    emptyEl.style.display = 'none';
    const chat = ensureChat(text);
    chat.messages.push({ role: 'user', text });
    saveChats();
    renderHistory();
    addUserRow(text);
    scrollToBottom(false);

    let r;
    try {
      try {
        if (typeof engine.setSettings === 'function') engine.setSettings(comfySettings.get());
      } catch (e) { /* engine does not take settings yet */ }
      r = engine.reply(text, { settings: comfySettings.get() });
    } catch (e) {
      // Never leave the composer locked by a reply failure.
      const msg = { role: 'assistant',
        text: 'Sorry, something went wrong while answering that. Please try again.',
        intent: 'error', confidence: 0, topic: null, trace: {}, verifyText: null };
      chat.messages.push(msg);
      saveChats();
      addAssistantRow(msg, { instant: true });
      busy = false;
      input.focus();
      return;
    }
    lastDebug = {
      query: text,
      intent: r.intent,
      confidence: r.confidence,
      topic: r.topic || null,
      entities: (r.trace && r.trace.entities) || r.entities || null,
      trace: r.trace || {},
      settings: comfySettings.get(),
    };
    const msg = {
      role: 'assistant',
      text: r.text,
      intent: r.intent,
      confidence: r.confidence,
      topic: r.topic,
      trace: r.trace,
      verifyText: null,
    };
    chat.messages.push(msg);
    saveChats();
    const row = addAssistantRow(msg, {
      onDone: () => { busy = false; input.focus(); },
    });
    verifyGeneratedCode(r, msg, row);
    refreshStats();
    if (r.action === 'export-backup') exportPrismBackup();
    if (r.action === 'import-backup') {
      openSettings();
      const f = $('backup-import-file');
      if (f) f.click();
    }
  }

  // ---------- composer ----------
  function autoResize() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 180) + 'px';
    sendBtn.disabled = !input.value.trim();
  }
  input.addEventListener('input', autoResize);
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); send(); return; }
    if (!e.shiftKey && settings.enterToSend) {
      e.preventDefault();
      send();
    }
  });
  sendBtn.onclick = () => send();

  // ---------- chrome: drawer, new chat, reasoning toggle ----------
  function closeDrawer() {
    sidebar.classList.remove('open');
    scrim.classList.remove('open');
  }
  $('hamburger').onclick = () => {
    sidebar.classList.add('open');
    scrim.classList.add('open');
  };
  scrim.onclick = closeDrawer;
  $('new-chat').onclick = startNewChat;

  const toggle = $('reasoning-toggle');
  toggle.checked = settings.showReasoning;
  document.body.classList.toggle('show-reasoning', toggle.checked);
  toggle.addEventListener('change', () => {
    comfySettings.set({ showReasoning: toggle.checked });
  });

  // ---------- settings modal ----------
  const overlay = $('settings-overlay');
  const settingsBtn = $('settings-btn');
  function openSettings() {
    applySettings();
    overlay.classList.add('open');
    try { renderDeveloper(); } catch (e) { /* developer stats are optional */ }
    $('settings-close').focus();
  }
  function closeSettings() {
    overlay.classList.remove('open');
    settingsBtn.focus();
  }
  settingsBtn.onclick = openSettings;
  $('settings-close').onclick = closeSettings;
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeSettings(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlay.classList.contains('open')) closeSettings();
  });
  document.querySelectorAll('.segmented[data-setting] button[data-value]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.closest('.segmented').getAttribute('data-setting');
      const raw = btn.getAttribute('data-value');
      const value = raw === 'true' ? true : raw === 'false' ? false : raw;
      comfySettings.set({ [key]: value });
    });
  });


  // ---------- .prism backup / restore (Data & backup) ----------
  function collectLocalStorage() {
    const out = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && /^(comfyprism|comfy[m]ind)\./.test(k)) out[k] = localStorage.getItem(k);
      }
    } catch (e) { /* storage unavailable */ }
    return out;
  }
  function currentData() {
    return {
      settings: comfySettings.get(),
      chats,
      learned: typeof engine.learnedList === 'function' ? engine.learnedList() : [],
      profile: typeof engine.getProfile === 'function' ? engine.getProfile() : {},
      packs: importedPacks,
      localStorage: collectLocalStorage(),
    };
  }
  function exportPrismBackup() {
    const status = $('backup-status');
    try {
      const backup = ComfyPrismBackup.createBackup(currentData());
      const text = JSON.stringify(backup, null, 2);
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = ComfyPrismBackup.backupFilename();
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      const sum = ComfyPrismBackup.summarize(backup);
      if (status) status.textContent =
        `Exported ${a.download}: ${sum.chats} chats, ${sum.learned} learned facts, ` +
        `${sum.packs} knowledge packs. Keep the file somewhere safe; importing it restores everything.`;
      return backup;
    } catch (e) {
      if (status) status.textContent = 'Export failed: ' + e.message;
      return null;
    }
  }
  async function applyBackupData(data) {
    // settings first so theme/tone flip immediately
    comfySettings.set(data.settings || {});
    // chats
    chats = Array.isArray(data.chats) ? data.chats : [];
    saveChats();
    // learned + profile + packs through the engine (rebuilds the index)
    if (typeof engine.setLearned === 'function') engine.setLearned(data.learned || []);
    if (typeof engine.setProfile === 'function') engine.setProfile(data.profile || {});
    importedPacks = Array.isArray(data.packs) ? data.packs : [];
    importedPackCount = importedPacks.length;
    activePackKey = '__all__';
    storage.set('comfyprism.activePack', activePackKey);
    if (typeof engine.setPacks === 'function')
      importedEntryCount = engine.setPacks(activePacks());
    renderPackButton();
    renderPackList();
    await idb.clear('packs');
    for (const pack of importedPacks) await idb.put('packs', pack);
    // any other comfyprism.* keys verbatim
    for (const [k, v] of Object.entries(data.localStorage || {})) {
      if (k === SETTINGS_KEY || k === CHATS_KEY) continue;
      storage.set(k, v);
    }
    persistSettings();
    applySettings();
    notifySettings();
    refreshStats();
    renderDeveloper();
    if (chats.length) openChat(chats[0].id);
    else startNewChat();
    renderHistory();
  }
  let pendingBackup = null;
  const backupFile = $('backup-import-file');
  $('backup-export-btn').onclick = exportPrismBackup;
  $('backup-import-btn').onclick = () => backupFile.click();
  backupFile.addEventListener('change', async () => {
    const file = backupFile.files && backupFile.files[0];
    backupFile.value = '';
    if (!file) return;
    const status = $('backup-status');
    const confirmBox = $('backup-confirm');
    try {
      const parsed = ComfyPrismBackup.parseBackup(await file.text());
      if (!parsed.ok) {
        pendingBackup = null;
        confirmBox.hidden = true;
        status.textContent = 'Import failed: ' + parsed.error;
        return;
      }
      pendingBackup = parsed.backup;
      const sum = parsed.summary;
      $('backup-summary').textContent =
        `Backup from ${sum.exportedAt || 'unknown date'} (app v${sum.appVersion}): ` +
        `${sum.chats} chats (${sum.messages} messages), ${sum.learned} learned facts, ` +
        `${sum.packs} knowledge packs (${sum.packEntries} entries)` +
        (sum.profileName ? `, profile for ${sum.profileName}` : '') +
        '. Replace deletes current data first; Merge keeps both. Nothing changes until you choose.';
      confirmBox.hidden = false;
      status.textContent = '';
    } catch (e) {
      status.textContent = 'Import failed: ' + e.message;
    }
  });
  $('backup-cancel-btn').onclick = () => {
    pendingBackup = null;
    $('backup-confirm').hidden = true;
    $('backup-status').textContent = 'Import cancelled. Current data is unchanged.';
  };
  $('backup-replace-btn').onclick = async () => {
    if (!pendingBackup) return;
    const data = pendingBackup.data;
    pendingBackup = null;
    $('backup-confirm').hidden = true;
    await applyBackupData(data);
    $('backup-status').textContent = 'Restored from backup (replace). Settings, chats, learned facts, profile, and packs are back.';
  };
  $('backup-merge-btn').onclick = async () => {
    if (!pendingBackup) return;
    const merged = ComfyPrismBackup.mergeData(currentData(), pendingBackup.data);
    pendingBackup = null;
    $('backup-confirm').hidden = true;
    await applyBackupData(merged);
    $('backup-status').textContent = 'Restored from backup (merge). Current and backup data were combined.';
  };

  // ---------- developer panel (inside Settings only) ----------
  function kvRows(el, rows) {
    el.innerHTML = '';
    for (const [k, v] of rows) {
      const kEl = document.createElement('span');
      kEl.className = 'k'; kEl.textContent = k;
      const vEl = document.createElement('span');
      vEl.className = 'v'; vEl.textContent = String(v);
      el.appendChild(kEl); el.appendChild(vEl);
    }
  }
  function renderDeveloper() {
    const stats = engine.stats();
    kvRows($('dev-knowledge'), [
      ['Total entries', stats.total.toLocaleString('en-US')],
      ['Learned from you', stats.learned.toLocaleString('en-US')],
      ['Categories', Object.keys(stats.categories).length],
    ]);
    const catsEl = $('dev-categories');
    catsEl.innerHTML = '';
    for (const [name, count] of Object.entries(stats.categories)
        .sort((a, b) => b[1] - a[1])) {
      const chip = document.createElement('span');
      chip.className = 'dev-cat';
      chip.textContent = name + ' · ' + count.toLocaleString('en-US');
      catsEl.appendChild(chip);
    }
    kvRows($('dev-index'), [
      ['Knowledge chunks in file (parsed at boot)', chunkCount],
      ['Chunk blocks left in DOM', document.querySelectorAll('script[data-knowledge-chunk]').length],
      ['Built-in entries parsed at boot', entries.length.toLocaleString('en-US')],
      ['Imported packs (this browser)', importedPackCount],
      ['Imported entries added', importedEntryCount.toLocaleString('en-US')],
      ['Index cache', indexCacheStatus],
      ['Knowledge fingerprint', fingerprint],
      ['Settings storage key', SETTINGS_KEY],
    ]);
    const debugEl = $('dev-debug');
    if (!lastDebug) {
      debugEl.textContent = 'No reply yet in this session. Send a message, then reopen Settings.';
    } else {
      const trace = lastDebug.trace || {};
      const lines = [
        'query: ' + lastDebug.query,
        'intent: ' + lastDebug.intent +
          (typeof lastDebug.confidence === 'number'
            ? '  confidence: ' + Math.round(lastDebug.confidence * 100) + '%' : ''),
        'topic: ' + (lastDebug.topic || '(none)'),
      ];
      if (Array.isArray(lastDebug.entities) && lastDebug.entities.length)
        lines.push('entities: ' + lastDebug.entities
          .map(e => (e && e.title) ? e.title : String(e)).join(', '));
      else
        lines.push('entities: (not exposed in the engine trace; see search hits)');
      if (trace.nbTop) lines.push('intent classifier top: ' + trace.nbTop);
      if (trace.hits && trace.hits.length)
        lines.push('search hits: ' + trace.hits
          .map(h => h.title + ' (' + h.score + ')').join(', '));
      else lines.push('search hits: (none recorded)');
      for (const step of trace.steps || []) lines.push('- ' + step);
      lines.push('settings at reply: ' + JSON.stringify(lastDebug.settings));
      debugEl.textContent = lines.join('\n');
    }
  }

  function downloadText(filename, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/x-ndjson' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function entryToJsonl(e) {
    const out = {
      title: e.title,
      keywords: e.keywords || [],
      body: e.body,
      triples: e.triples || [],
      category: e.category || '追加パック',
      attrs: e.attrs || {},
    };
    if (e.en) out.en = e.en;
    return JSON.stringify(out);
  }
  $('dev-export-all').onclick = () => {
    const list = typeof engine.entries === 'function' ? engine.entries() : entries;
    downloadText('comfyprism-knowledge.jsonl', list.map(entryToJsonl).join('\n') + '\n');
    $('dev-pack-status').textContent = 'Exported ' + list.length.toLocaleString('en-US') + ' entries as JSONL.';
  };
  $('dev-export-learned').onclick = () => {
    const list = typeof engine.learnedList === 'function' ? engine.learnedList() : [];
    downloadText('comfyprism-learned.jsonl',
      list.length ? list.map(entryToJsonl).join('\n') + '\n' : '');
    $('dev-pack-status').textContent = list.length
      ? 'Exported ' + list.length + ' learned entries as JSONL.'
      : 'Nothing learned yet, so the exported file is empty.';
  };
  const importFile = $('dev-import-file');
  $('dev-import-btn').onclick = () => importFile.click();
  importFile.addEventListener('change', async () => {
    const file = importFile.files && importFile.files[0];
    importFile.value = '';
    if (!file) return;
    const status = $('dev-pack-status');
    try {
      const text = await file.text();
      const trimmed = text.trim();
      // .cpack: single JSON object with manifest / lexicon / knowledge /
      // declarative engine. Validated by the Core; the whole pack (engine
      // included) is stored in IndexedDB so it survives restarts.
      if (/\.cpack$/i.test(file.name) ||
          (trimmed.startsWith('{') && trimmed.includes('comfyprism.cpack'))) {
        const parsed = ComfyEngine.parseCpack(text);
        if (!parsed.ok) {
          status.textContent = 'Import failed: ' + parsed.error;
          return;
        }
        const newPack = { ...parsed.pack, importedAt: Date.now(),
          fileName: file.name };
        importedPacks.push(newPack);
        importedPackCount++;
        await idb.put('packs', newPack);
        selectPack(packKey(newPack));
        renderPackList();
        renderDeveloper();
        status.textContent = 'Imported ' + packDisplayName(newPack) + ' from ' +
          file.name + ': ' + parsed.summary.entries + ' entries, ' +
          (parsed.summary.patterns + parsed.summary.ops) + ' generators' +
          (parsed.summary.diagnostics
            ? ', ' + parsed.summary.diagnostics + ' diagnostic rules' : '') +
          (parsed.summary.appTypes
            ? ', ' + parsed.summary.appTypes + ' app types from ' +
              (parsed.summary.appFields + parsed.summary.appFeatures) +
              ' assembly parts' : '') +
          '. Kept in this browser only.';
        return;
      }
      let list;
      if (trimmed.startsWith('[')) list = JSON.parse(trimmed);
      else list = trimmed.split(/\r?\n/).filter(l => l.trim()).map(l => JSON.parse(l));
      if (!Array.isArray(list)) throw new Error('not a list');
      const valid = list.filter(e => e && e.title && e.body);
      if (!valid.length) {
        status.textContent = 'No valid entries found. Each line needs at least a title and a body.';
        return;
      }
      const newPack = { entries: valid, importedAt: Date.now(), name: file.name };
      importedPacks.push(newPack);
      importedPackCount++;
      const added = valid.length;
      await idb.put('packs', newPack);
      selectPack(packKey(newPack));
      renderPackList();
      renderDeveloper();
      status.textContent = 'Imported ' + added + ' entries from ' + file.name +
        ' (' + (list.length - valid.length) + ' skipped). Kept in this browser only.';
    } catch (e) {
      status.textContent = 'Import failed: the file is not a valid .cpack or JSONL pack (' + e.message + ').';
    }
  });

  // two-step confirm for destructive actions (no native dialogs)
  function armConfirm(btn, action) {
    const original = btn.textContent;
    let timer = null;
    btn.onclick = () => {
      if (!btn.classList.contains('confirming')) {
        btn.classList.add('confirming');
        btn.textContent = 'Click again to confirm';
        timer = setTimeout(() => {
          btn.classList.remove('confirming');
          btn.textContent = original;
        }, 4000);
        return;
      }
      clearTimeout(timer);
      btn.classList.remove('confirming');
      btn.textContent = original;
      action();
    };
  }
  armConfirm($('dev-clear-learned'), () => {
    const before = engine.stats().learned;
    if (typeof engine.clearLearned === 'function') engine.clearLearned();
    else if (typeof engine.forgetAll === 'function') engine.forgetAll();
    else {
      // current engine: the forget command clears learned knowledge in
      // memory and in storage; reset so it does not steer the chat
      engine.reply('forget everything', { settings: comfySettings.get() });
      engine.resetConversation();
    }
    removeWithLegacy('comfyprism.learned');
    refreshStats();
    renderDeveloper();
    $('dev-data-status').textContent = engine.stats().learned === 0
      ? 'Cleared ' + before + ' learned entries. Built-in knowledge is untouched.'
      : 'Learned knowledge was removed from storage; reload the page to finish clearing it.';
  });
  armConfirm($('dev-clear-chats'), () => {
    const count = chats.length;
    chats = [];
    removeWithLegacy(CHATS_KEY);
    saveChats();
    startNewChat();
    renderHistory();
    $('dev-data-status').textContent = 'Cleared ' + count + ' chats from this browser.';
  });
  $('dev-reset-settings').onclick = () => {
    removeWithLegacy('comfyprism.showReasoning');
    comfySettings.reset();
    removeWithLegacy(SETTINGS_KEY);
    persistSettings();
    $('dev-data-status').textContent = 'Settings reset to defaults.';
  };

  renderHistory();
  autoResize();
  input.focus();
})();
