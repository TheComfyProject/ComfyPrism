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

  // ---- UI language: follows the Language setting (auto = browser) ----
  const STRINGS = {
    en: {
      newChat: 'New chat', chats: 'Chats', model: 'Offline Cognitive System',
      showReasoning: 'Show reasoning', emptyTitle: 'What can I help with?',
      inputPlaceholder: 'Message ComfyPrism…',
      hintEnter: 'Enter to send · Shift+Enter for a new line',
      hintCtrl: 'Enter for a new line · Ctrl+Enter to send',
      selectPack: 'Select pack', searchPacks: 'Search packs...',
      importPack: 'Import pack', dropNote: 'Drop .cpack packs or txt/md/csv/json files anywhere',
      dropBox: 'Drop .cpack packs, or a txt / md / csv / json file to read',
      attachTitle: 'Attach a txt / md / csv / json file (or a .cpack pack)',
      docLoaded: (name, meta) => 'Loaded ' + name + ' (' + meta + '). Ask me to summarize it, search it, or total a column.',
      docTooBig: (name) => name + ' is too large to read here (limit 2 MB). Split it or trim it first.',
      docFailed: (name, why) => 'Could not read ' + name + ': ' + why,
      docCleared: 'Loaded file removed.',
      docTruncated: 'truncated', linesWord: 'lines', charsWord: 'chars',
      patternsWord: 'patterns', diagnosticsWord: 'diagnostics',
      warningsWord: 'Warnings',
      settings: 'Settings',
      settingsSub: 'Saved in this browser, applied right away.',
      coreOnly: 'Core only', allPacks: 'All packs', entries: 'entries',
      generators: 'generators', packsWord: 'packs',
      coreMeta: 'PrismCore · conversation and memory',
      noPackMatch: 'No packs match. Clear the search or import a pack below.',
      noPacksYet: 'No packs imported yet. Import .cpack files below, or drop them anywhere on this page.',
      removeQ: 'Remove?', removeTitle: 'Remove pack from this browser',
      source: 'Source', generatedWith: 'Generated with',
      reasoning: 'Reasoning', followMore: 'Tell me more', followWhy: 'Why?',
      followExample: 'Give me an example',
      insertAsk: (name) => 'Insert ' + name + ' and ask again',
      memory: 'Memory', memoryTag: 'Learned from you',
      memoryDesc: 'Facts you taught Prism in conversation. Edit or delete them one by one; pack and Core knowledge are never changed here.',
      memoryEmpty: 'Nothing learned yet. Teach Prism in chat, for example "my favorite color is blue", and it appears here.',
      edit: 'Edit', del: 'Delete', delQ: 'Delete?', save: 'Save',
      cancel: 'Cancel', addFact: 'Add fact',
      titlePh: 'Title (e.g. favorite color)', factPh: 'Fact (e.g. blue)',
      myPack: 'Export as My Pack (.cpack)',
      myPackNote: 'Your learned facts become a cartridge you can keep, share, or re-import on another browser.',
      missTitle: 'Unanswered questions', missTag: 'Grow Prism',
      missDesc: 'Questions Prism could not answer are collected here, only in this browser. Teach the answer and it is remembered right away.',
      missEmpty: 'Nothing here yet. When Prism cannot answer a question, it lands in this list.',
      teach: 'Teach', teachPh: 'Type the answer…',
      missExport: 'Export list', missClear: 'Clear list',
      backup: 'Data & backup', dev: 'Developer', devTag: 'Advanced',
      loading: 'Loading', loadingWait: 'Still loading the pack index. One moment.',
      taught: 'Learned it. Ask me again and I will answer.',
      factAdded: 'Fact added to memory.',
      myPackDone: (n) => 'Exported My Pack with ' + n + ' facts. Import it anywhere to insert your cartridge.',
      myPackEmpty: 'Nothing learned yet. Teach Prism a fact first, then export your pack.',
      missCleared: 'Unanswered list cleared.',
      removedPack: (name) => 'Removed ' + name + ' from this browser.',
      updated: 'Updated', imported: 'Imported', failedWord: 'Failed',
      keptBrowser: 'Kept in this browser only.',
      memoryUpdated: 'Memory updated.',
      forgot: (title) => 'Forgot "' + title + '".',
      copy: 'Copy', copied: 'Copied', copyFailed: 'Copy failed',
      preview: 'Preview', hidePreview: 'Hide preview',
      downloadHtml: 'Download .html',
      historyEmpty: 'No chats yet. Start one below.',
      coreNoteShelf: 'Core only: conversation and memory. Insert a pack below for facts.',
      coreNoteEmpty: 'Core only: conversation and memory. Drop .cpack files anywhere, or import packs below, to add factual knowledge.',
      inserted: 'inserted', packsInserted: (n) => n + ' packs inserted',
      sideFoot: 'core + pack entries<br>Runs offline, in this one file',
      exportPrism: 'Export .prism', importPrism: 'Import .prism',
      replaceAll: 'Replace everything', mergeData: 'Merge with current data',
      importPacks: 'Import packs', exportAll: 'Export all knowledge',
      exportLearned: 'Export learned only',
      clearLearned: 'Clear learned knowledge',
      clearChats: 'Clear all chat history', resetSettings: 'Reset settings',
      confirmAgain: 'Click again to confirm',
    },
    ja: {
      newChat: '新しいチャット', chats: 'チャット', model: 'オフライン認知システム',
      showReasoning: '推論を表示', emptyTitle: '何か手伝おうか？',
      inputPlaceholder: 'ComfyPrismにメッセージ…',
      hintEnter: 'Enterで送信 · Shift+Enterで改行',
      hintCtrl: 'Enterで改行 · Ctrl+Enterで送信',
      selectPack: 'パックを選ぶ', searchPacks: 'パックを検索...',
      importPack: 'パックを取り込む', dropNote: '.cpackやtxt/md/csv/jsonをどこに落としてもOK',
      dropBox: '.cpackパック、またはtxt / md / csv / jsonファイルを落としてね',
      attachTitle: 'txt / md / csv / jsonファイル（または.cpack）を添付',
      docLoaded: (name, meta) => name + 'を読み込んだよ（' + meta + '）。「要約して」「○○について書いてある？」「合計を出して」みたいに聞いてね。',
      docTooBig: (name) => name + 'は大きすぎてここでは読めない（上限2MB）。分割するか削ってから試してね。',
      docFailed: (name, why) => name + 'を読めなかった：' + why,
      docCleared: '読み込んだファイルを外したよ。',
      docTruncated: '一部切り詰め', linesWord: '行', charsWord: '文字',
      patternsWord: '生成パターン', diagnosticsWord: '診断',
      warningsWord: '警告',
      settings: '設定',
      settingsSub: 'このブラウザに保存され、すぐに反映される。',
      coreOnly: 'Coreのみ', allPacks: '全パック', entries: '件',
      generators: '生成器', packsWord: 'パック',
      coreMeta: 'PrismCore · 会話と記憶',
      noPackMatch: '合うパックがない。検索を消すか、下から取り込んでね。',
      noPacksYet: 'まだパックがない。下から.cpackを取り込むか、このページのどこかに落としてね。',
      removeQ: '外す？', removeTitle: 'このブラウザからパックを削除',
      source: '出どころ', generatedWith: '生成パック',
      reasoning: '推論', followMore: 'もっと教えて', followWhy: 'なぜ？',
      followExample: '例をちょうだい',
      insertAsk: (name) => name + 'を差し込んで聞き直す',
      memory: '記憶', memoryTag: '教えてもらったこと',
      memoryDesc: '会話で教えてもらった事実。1件ずつ編集・削除できる。パックとCoreの知識はここでは変わらない。',
      memoryEmpty: 'まだ何も覚えていない。「好きな色は青だよ」みたいに教えてくれたら、ここに出る。',
      edit: '編集', del: '削除', delQ: '消す？', save: '保存',
      cancel: 'やめる', addFact: '事実を追加',
      titlePh: '題名（例：好きな色）', factPh: '内容（例：青）',
      myPack: 'My Packとして書き出す (.cpack)',
      myPackNote: '覚えた事実がカートリッジになる。保存したり、渡したり、別のブラウザで取り込んだりできる。',
      missTitle: '答えられなかった質問', missTag: 'Prismを育てる',
      missDesc: '答えられなかった質問を、このブラウザの中だけに集めている。答えを教えてくれたら、その場で覚える。',
      missEmpty: 'まだ何もない。答えられない質問が出たら、ここに溜まる。',
      teach: '教える', teachPh: '答えを書いて…',
      missExport: 'リストを書き出す', missClear: 'リストを消す',
      backup: 'データとバックアップ', dev: '開発者', devTag: '上級者向け',
      loading: '読み込み中', loadingWait: 'パックの索引を読み込んでる。ちょっと待ってね。',
      taught: '覚えたよ。もう一度聞いてくれたら答える。',
      factAdded: '記憶に追加したよ。',
      myPackDone: (n) => n + '件の事実でMy Packを書き出した。取り込めば自分のカートリッジになる。',
      myPackEmpty: 'まだ何も覚えていない。先に事実を教えてから書き出してね。',
      missCleared: '答えられなかった質問リストを消した。',
      removedPack: (name) => name + 'をこのブラウザから削除した。',
      updated: '更新した', imported: '取り込んだ', failedWord: '失敗',
      keptBrowser: 'このブラウザの中だけに保存される。',
      memoryUpdated: '記憶を更新した。',
      forgot: (title) => '「' + title + '」を忘れた。',
      copy: 'コピー', copied: 'コピーした', copyFailed: 'コピー失敗',
      preview: 'プレビュー', hidePreview: 'プレビューを閉じる',
      downloadHtml: '.htmlを保存',
      historyEmpty: 'まだチャットがない。下から始めよう。',
      coreNoteShelf: 'Coreのみ：会話と記憶。事実は下からパックを差し込んでね。',
      coreNoteEmpty: 'Coreのみ：会話と記憶。.cpackをどこかに落とすか、下から取り込むと事実知識が増える。',
      inserted: '差し込み中', packsInserted: (n) => n + 'パック差し込み中',
      sideFoot: 'Core + パックの知識<br>この1ファイルでオフライン動作',
      exportPrism: '.prismを書き出す', importPrism: '.prismを取り込む',
      replaceAll: '全部置き換える', mergeData: '今のデータと合体',
      importPacks: 'パックを取り込む', exportAll: '全知識を書き出す',
      exportLearned: '覚えた分だけ書き出す',
      clearLearned: '覚えた知識を消す',
      clearChats: 'チャット履歴を全部消す', resetSettings: '設定を初期化',
      confirmAgain: 'もう一度押して確定',
    },
  };
  const SETTING_LABELS = {
    theme: { name: ['Theme', 'テーマ'],
      desc: ['System follows your device appearance.', 'システムは端末の見た目に合わせる。'] },
    answerLength: { name: ['Answer length', '答えの長さ'],
      desc: ['How much detail answers include.', '答えにどれくらい詳しく書くか。'] },
    tone: { name: ['Tone', '口調'],
      desc: ['Auto starts polite and softens if you keep it casual.', '自動は丁寧から始めて、くだけた話し方に合わせて柔らかくなる。'] },
    streaming: { name: ['Streaming', 'ストリーミング'],
      desc: ['Reveal answers gradually, as if typing.', '打っているみたいに少しずつ答えを出す。'] },
    streamingSpeed: { name: ['Streaming speed', 'ストリーミング速度'],
      desc: ['How fast streamed answers appear.', '答えが出る速さ。'] },
    showReasoning: { name: ['Show reasoning', '推論を表示'],
      desc: ['Default for the reasoning panel under each answer. The switch at the top changes the same setting.', '答えの下の推論パネルの初期表示。上のスイッチと同じ設定。'] },
    language: { name: ['Language', '言語'],
      desc: ['Auto follows the language of your message.', '自動はメッセージの言語に合わせる。画面の文字もここで切り替わる。'] },
    enterToSend: { name: ['Enter to send', 'Enterで送信'],
      desc: ['Off means Enter adds a new line and Ctrl+Enter sends.', 'オフだとEnterは改行で、Ctrl+Enterで送信。'] },
    fontSize: { name: ['Font size', '文字サイズ'],
      desc: ['Size of messages and the input box.', 'メッセージと入力欄の大きさ。'] },
  };
  const VALUE_LABELS = {
    light: ['Light', 'ライト'], dark: ['Dark', 'ダーク'],
    system: ['System', 'システム'], short: ['Short', '短め'],
    balanced: ['Balanced', '標準'], detailed: ['Detailed', '詳しく'],
    auto: ['Auto', '自動'], polite: ['Polite', '丁寧'],
    friendly: ['Friendly', 'フレンドリー'], casual: ['Casual', 'タメ口'],
    true: ['On', 'オン'], false: ['Off', 'オフ'],
    slow: ['Slow', 'ゆっくり'], normal: ['Normal', '標準'],
    fast: ['Fast', '速い'], en: ['English', 'English'],
    ja: ['Japanese', '日本語'], small: ['Small', '小さめ'],
    medium: ['Medium', '標準'], large: ['Large', '大きめ'],
  };
  function t(key) {
    const dict = STRINGS[uiLang()] || STRINGS.en;
    return dict[key] !== undefined ? dict[key] : STRINGS.en[key];
  }
  function setTextNode(el, text) {
    if (!el) return;
    for (const node of el.childNodes) {
      if (node.nodeType === 3 && node.textContent.trim()) {
        node.textContent = text;
        return;
      }
    }
    el.appendChild(document.createTextNode(text));
  }
  function applyI18n() {
    const ja = uiLang() === 'ja';
    const set = (id, key) => { const el = $(id); if (el) el.textContent = t(key); };
    setTextNode($('new-chat'), t('newChat'));
    set('side-label', 'chats');
    const foot = document.querySelector('.side-foot');
    if (foot) {
      const b = $('stat-entries');
      foot.innerHTML = '';
      if (b) foot.appendChild(b);
      foot.insertAdjacentHTML('beforeend', ' ' + t('sideFoot'));
    }
    const model = document.querySelector('.topbar-title .model');
    if (model) model.textContent = t('model');
    set('toggle-label', 'showReasoning');
    set('empty-title', 'emptyTitle');
    if (input) input.placeholder = t('inputPlaceholder');
    set('pack-panel-title', 'selectPack');
    const search = $('pack-search');
    if (search) search.placeholder = t('searchPacks');
    setTextNode($('pack-import-btn'), t('importPack'));
    set('pack-foot-note', 'dropNote');
    const dropBox = document.querySelector('.drop-box');
    if (dropBox) dropBox.textContent = t('dropBox');
    set('settings-title', 'settings');
    set('settings-sub', 'settingsSub');
    set('memory-title', 'memory');
    set('memory-tag', 'memoryTag');
    set('memory-desc', 'memoryDesc');
    set('memory-add-btn', 'addFact');
    const addTitle = $('memory-add-title');
    if (addTitle) addTitle.placeholder = t('titlePh');
    const addFact = $('memory-add-fact');
    if (addFact) addFact.placeholder = t('factPh');
    set('mypack-export-btn', 'myPack');
    set('mypack-note', 'myPackNote');
    set('miss-title', 'missTitle');
    set('miss-tag', 'missTag');
    set('miss-desc', 'missDesc');
    set('miss-export-btn', 'missExport');
    set('miss-clear-btn', 'missClear');
    set('backup-title', 'backup');
    set('dev-title', 'dev');
    set('dev-tag', 'devTag');
    setTextNode($('backup-export-btn'), t('exportPrism'));
    setTextNode($('backup-import-btn'), t('importPrism'));
    set('backup-replace-btn', 'replaceAll');
    set('backup-merge-btn', 'mergeData');
    set('backup-cancel-btn', 'cancel');
    setTextNode($('dev-import-btn'), t('importPacks'));
    setTextNode($('dev-export-all'), t('exportAll'));
    set('dev-export-learned', 'exportLearned');
    set('dev-clear-learned', 'clearLearned');
    set('dev-clear-chats', 'clearChats');
    set('dev-reset-settings', 'resetSettings');
    document.querySelectorAll('.segmented[data-setting]').forEach((seg) => {
      const key = seg.getAttribute('data-setting');
      const labels = SETTING_LABELS[key];
      const row = seg.closest('.setting-row');
      if (labels && row) {
        const name = row.querySelector('.name');
        const desc = row.querySelector('.desc');
        if (name) name.textContent = labels.name[ja ? 1 : 0];
        if (desc) desc.textContent = labels.desc[ja ? 1 : 0];
      }
      seg.querySelectorAll('button[data-value]').forEach((btn) => {
        const v = VALUE_LABELS[btn.getAttribute('data-value')];
        if (v) btn.textContent = v[ja ? 1 : 0];
      });
    });
    document.documentElement.lang = ja ? 'ja' : 'en';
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
      ? t('hintEnter') : t('hintCtrl');
    applyI18n();
    document.querySelectorAll('.segmented[data-setting]').forEach((seg) => {
      const key = seg.getAttribute('data-setting');
      seg.querySelectorAll('button[data-value]').forEach((btn) => {
        btn.setAttribute('aria-pressed',
          String(settings[key]) === btn.getAttribute('data-value') ? 'true' : 'false');
      });
    });
    const speedSeg = $('streaming-speed-seg');
    if (speedSeg) speedSeg.classList.toggle('disabled', !settings.streaming);
    try { renderPackButton(); } catch (e) { /* not booted yet */ }
    try { renderExamples(); } catch (e) { /* not booted yet */ }
    try { renderHistory(); } catch (e) { /* not booted yet */ }
    try { renderMemory(); } catch (e) { /* not booted yet */ }
    try { renderMisses(); } catch (e) { /* not booted yet */ }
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
        const req = indexedDB.open('comfyprism', 2);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('cache'))
            db.createObjectStore('cache');
          if (!db.objectStoreNames.contains('packs'))
            db.createObjectStore('packs', { autoIncrement: true });
          // v1.1: pack shelf metadata lives apart from pack bodies, so
          // boot reads the shelf list only and loads the inserted
          // cartridge, not every pack ever imported.
          if (!db.objectStoreNames.contains('meta'))
            db.createObjectStore('meta');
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
    del(store, key) {
      return new Promise((resolve) => {
        if (!idb.db) return resolve(false);
        const tx = idb.db.transaction(store, 'readwrite');
        tx.objectStore(store).delete(key);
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

  // ---------- pack shelf (v1.1 cartridge model) ----------
  // The shelf holds metadata for every imported pack; pack bodies stay in
  // IndexedDB until inserted. Boot and switching load only the selected
  // cartridge (or every pack, when All packs is explicitly chosen), and
  // each selection has its own fingerprint-keyed index cache, so swapping
  // back to a pack skips the index rebuild.
  await idb.open();
  const packIdentity = (pack) => {
    const id = pack && pack.manifest && pack.manifest.id;
    return id ? 'id:' + id
      : 'file:' + String((pack && (pack.fileName || pack.name)) || 'pack')
          .toLowerCase();
  };
  function packGeneratorCountOf(pack) {
    const eng = (pack && pack.engine) || {};
    const patterns = Array.isArray(eng.patterns) ? eng.patterns.length : 0;
    const ops = (Array.isArray(eng.pipelines) ? eng.pipelines : [])
      .reduce((n, pipe) => n + ((pipe && pipe.ops) || []).length, 0);
    return patterns + ops;
  }
  function packMetaOf(pack) {
    return {
      key: packIdentity(pack),
      manifest: pack.manifest || null,
      name: pack.name || null,
      fileName: pack.fileName || null,
      importedAt: pack.importedAt || null,
      entryCount: (pack.entries || []).length,
      generatorCount: packGeneratorCountOf(pack),
      fp: ComfyEngine.indexFingerprint([pack.entries || []]),
    };
  }
  let shelf = await idb.get('meta', 'shelf');
  if (!Array.isArray(shelf)) {
    // First v1.1 boot: migrate v1.0 storage once. Read every stored pack,
    // dedupe by identity (newest import wins, which also cleans up the
    // duplicates v1.0 accumulated), rewrite bodies under identity keys,
    // and keep only metadata on the shelf from then on.
    let stored = await idb.all('packs');
    if (!stored.length && window.indexedDB) {
      stored = await new Promise((resolve) => {
        const req = indexedDB.open('comfymind', 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('cache');
          req.result.createObjectStore('packs', { autoIncrement: true });
        };
        req.onsuccess = () => {
          try {
            const get = req.result.transaction('packs')
              .objectStore('packs').getAll();
            get.onsuccess = () => { req.result.close(); resolve(get.result || []); };
            get.onerror = () => { req.result.close(); resolve([]); };
          } catch (e) { resolve([]); }
        };
        req.onerror = () => resolve([]);
      });
    }
    const byKey = new Map();
    for (const pack of stored) {
      if (!pack || typeof pack !== 'object') continue;
      const key = packIdentity(pack);
      const prev = byKey.get(key);
      if (!prev || (pack.importedAt || 0) >= (prev.importedAt || 0))
        byKey.set(key, pack);
    }
    shelf = [...byKey.values()].map(packMetaOf);
    await idb.clear('packs');
    for (const pack of byKey.values())
      await idb.put('packs', pack, packIdentity(pack));
    await idb.put('meta', shelf, 'shelf');
  }
  const saveShelf = () => idb.put('meta', shelf, 'shelf');
  const loadedPacks = new Map(); // key -> full pack, inserted cartridges only
  async function loadPack(key) {
    if (loadedPacks.has(key)) return loadedPacks.get(key);
    const pack = await idb.get('packs', key);
    if (pack) loadedPacks.set(key, pack);
    return pack || null;
  }
  let activePackKey = storage.get('comfyprism.activePack');
  if (activePackKey && activePackKey !== '__none__' &&
      activePackKey !== '__all__' &&
      !shelf.some((meta) => meta.key === activePackKey)) {
    // v1.0 stored a name|time|count key; fall back to a sane selection.
    activePackKey = shelf.length === 1 ? shelf[0].key
      : shelf.length ? '__all__' : null;
  }
  function selectionKeys() {
    if (activePackKey === '__none__') return [];
    if (activePackKey && activePackKey !== '__all__' &&
        shelf.some((meta) => meta.key === activePackKey))
      return [activePackKey];
    return shelf.map((meta) => meta.key);
  }
  async function loadSelection() {
    const packs = [];
    for (const key of selectionKeys()) {
      const pack = await loadPack(key);
      if (pack) packs.push(pack);
    }
    return packs;
  }
  let favoritePacks = new Set();
  try {
    favoritePacks = new Set(JSON.parse(storage.get('comfyprism.favoritePacks') || '[]')
      .filter((key) => shelf.some((meta) => meta.key === key)));
  } catch (e) { favoritePacks = new Set(); }

  // Index cache, one entry per selection fingerprint (Core + learned +
  // inserted pack fingerprints). Learned facts are small, so hashing them
  // per selection is cheap; pack fingerprints are stored on the shelf.
  const builtinFp = BUILTIN_FINGERPRINT.startsWith('__')
    ? ComfyEngine.indexFingerprint([entries]) : BUILTIN_FINGERPRINT;
  function selectionFingerprint() {
    let learnedFp = '';
    try {
      learnedFp = ComfyEngine.indexFingerprint(
        [JSON.parse(storage.get('comfyprism.learned') || '[]')]);
    } catch (e) { learnedFp = 'unparsed'; }
    const packFps = selectionKeys()
      .map((key) => (shelf.find((meta) => meta.key === key) || {}).fp || key)
      .join(',');
    return builtinFp + '|' + packFps + '|' + learnedFp;
  }
  let fingerprint = selectionFingerprint();
  let indexCacheStatus = 'not checked yet';
  function cacheIndexSoon(fp) {
    if (!idb.db) return;
    const generation = engine.indexGeneration();
    const save = async () => {
      if (engine.indexGeneration() !== generation) return;
      try {
        await idb.put('cache',
          { fingerprint: fp, index: engine.exportIndex(), builtAt: Date.now() },
          'index:' + fp);
        const keys = (await idb.get('meta', 'indexKeys')) || [];
        const next = [fp, ...keys.filter((k) => k !== fp)];
        for (const old of next.splice(6)) await idb.del('cache', 'index:' + old);
        await idb.put('meta', next, 'indexKeys');
      } catch (e) { /* cache is disposable; next launch rebuilds */ }
    };
    if (window.requestIdleCallback) requestIdleCallback(save, { timeout: 3000 });
    else setTimeout(save, 0);
  }
  const bootPacks = await loadSelection();
  const bootCached = idb.db
    ? await idb.get('cache', 'index:' + fingerprint) : null;
  // With no cached index, boot Core-only and load the cartridge through
  // the async path below, so a big pack never freezes first paint.
  const bootNeedsAsync = bootPacks.length &&
    !(bootCached && bootCached.index);
  const engine = ComfyEngine.createEngine({ entries, storage,
    settings: comfySettings.get(),
    packs: bootNeedsAsync ? [] : bootPacks,
    prebuiltIndex: bootCached && bootCached.index ? bootCached.index : null });
  let importedEntryCount = engine.stats().packEntries;
  if (!idb.db) {
    indexCacheStatus = 'IndexedDB unavailable; index rebuilt in memory';
  } else if (bootCached && engine.indexGeneration() === 0) {
    indexCacheStatus = 'restored from per-selection IndexedDB cache; rebuild skipped';
  } else {
    indexCacheStatus = 'rebuilt in memory; caching index for this selection';
    cacheIndexSoon(fingerprint);
  }
  let applySeq = 0;
  let loadingSelection = false;
  // Index rebuilds must never run concurrently: two chunked rebuilds
  // interleaving would corrupt each other's index structures. Switches
  // requested mid-load queue up and run once, with the latest selection.
  let applyRunning = null;
  let applyAgain = false;
  async function applySelection() {
    if (applyRunning) {
      applyAgain = true;
      return applyRunning;
    }
    loadingSelection = true;
    applyRunning = (async () => {
      do {
        applyAgain = false;
        await applySelectionOnce();
      } while (applyAgain);
    })();
    try { await applyRunning; }
    finally { applyRunning = null; loadingSelection = false; }
  }
  async function applySelectionOnce() {
    const seq = ++applySeq;
    const packs = await loadSelection();
    if (seq !== applySeq) return; // a newer switch superseded this one
    const keep = new Set(selectionKeys());
    for (const key of [...loadedPacks.keys()])
      if (!keep.has(key)) loadedPacks.delete(key);
    fingerprint = selectionFingerprint();
    const cached = idb.db
      ? await idb.get('cache', 'index:' + fingerprint) : null;
    if (seq !== applySeq) return;
    const generation = engine.indexGeneration();
    const label = $('pack-btn-label');
    importedEntryCount = await engine.setPacksAsync(packs,
      cached && cached.index ? cached.index : null,
      (done, total) => {
        if (seq !== applySeq || !label || !total) return;
        label.textContent = t('loading') + ' ' +
          Math.min(100, Math.round(done / total * 100)) + '%';
      });
    if (seq !== applySeq) return;
    renderPackButton();
    if (cached && engine.indexGeneration() === generation) {
      indexCacheStatus = 'restored from per-selection IndexedDB cache; rebuild skipped';
    } else {
      indexCacheStatus = 'rebuilt in memory; caching index for this selection';
      cacheIndexSoon(fingerprint);
    }
    refreshStats();
    renderExamples();
  }
  if (bootNeedsAsync) await applySelection();

  function refreshStats() {
    $('stat-entries').textContent = engine.stats().total.toLocaleString('en-US');
  }
  refreshStats();

  // ---------- pack selector (model-selector style) ----------
  const packBtn = $('pack-btn'), packPanel = $('pack-panel'),
    packList = $('pack-list'), packSearch = $('pack-search');
  let packFilter = 'all';
  function packDisplayName(meta) {
    const m = meta && meta.manifest;
    if (m && m.name && (m.name.en || m.name.ja))
      return m.name.en || m.name.ja;
    return String((meta && (meta.name || meta.fileName)) || 'Untitled pack')
      .replace(/\.(jsonl|cpack)$/i, '');
  }
  // Starter questions and topic words for the official packs. Newer packs
  // can carry their own in manifest.examples / manifest.topics; these
  // fallbacks make the v1.0 packs behave the same without a reissue.
  const PACK_HINTS = {
    coding: {
      examples: {
        ja: ['ReactでTodoアプリ作って', 'TypeScriptで日付を整形する関数を書いて',
          'PeerJSでチャットアプリ作って'],
        en: ['Build a React todo app', 'Write a TypeScript date formatter',
          'Make a PeerJS chat app'],
      },
      topics: ['コード', 'プログラミング', 'バグ', 'エラー', 'アプリ', '関数',
        'code', 'bug', 'error', 'function', 'react', 'python', 'javascript',
        'typescript'],
    },
    writing: {
      examples: {
        ja: ['退職届の書き方を教えて', 'お礼メールの文面を作って',
          '議事録のテンプレートを作って'],
        en: ['How do I write a resignation letter?',
          'Draft a thank-you email', 'Make meeting notes template'],
      },
      topics: ['メール', '文章', '退職', '議事録', '手紙', 'email', 'letter',
        'writing', 'resume'],
    },
    english: {
      examples: {
        ja: ['現在完了形を教えて', '「お疲れ様です」を英語で言うと？',
          '英語で自己紹介の例文を作って'],
        en: ['Explain the present perfect', 'How do you say otsukaresama in English?',
          'Write a self-introduction in English'],
      },
      topics: ['英語', '英文', '翻訳', 'english', 'grammar', 'translate'],
    },
    music: {
      examples: {
        ja: ['ハウスのキックの作り方を教えて', 'BPMとキーの合わせ方を教えて',
          'サイドチェインの使い方を教えて'],
        en: ['How do I make a house kick?', 'How do BPM and key matching work?',
          'How do I use sidechain compression?'],
      },
      topics: ['音楽', '曲', 'dtm', 'dj', 'シンセ', 'ミックス', 'music',
        'song', 'synth', 'bpm'],
    },
    study: {
      examples: {
        ja: ['フランスの首都は？', '光合成とは何？', '日本の歴史クイズを作って'],
        en: ['What is the capital of France?', 'What is photosynthesis?',
          'Make a history quiz'],
      },
      topics: ['首都', '歴史', '科学', '地理', '動物', '映画', 'capital',
        'history', 'science', 'geography', 'animal'],
    },
  };
  const CORE_EXAMPLES = {
    ja: ['こんにちは', 'あなたは何ができる？', '好きな色は青だよ', '何を覚えてる？'],
    en: ['Hello', 'What can you do?', 'My favorite color is blue',
      'What do you remember?'],
  };
  function uiLang() {
    if (settings.language === 'ja' || settings.language === 'en')
      return settings.language;
    return (navigator.language || '').toLowerCase().startsWith('ja')
      ? 'ja' : 'en';
  }
  function packExamples(meta) {
    const lang = uiLang();
    const own = meta && meta.manifest && meta.manifest.examples;
    if (own && Array.isArray(own[lang]) && own[lang].length) return own[lang];
    const hint = meta && meta.manifest && PACK_HINTS[meta.manifest.id];
    return hint ? hint.examples[lang] : [];
  }
  function packTopics(meta) {
    const own = meta && meta.manifest && meta.manifest.topics;
    if (Array.isArray(own) && own.length) return own;
    const hint = meta && meta.manifest && PACK_HINTS[meta.manifest.id];
    return hint ? hint.topics : [];
  }
  let toastTimer = null;
  function showToast(message) {
    const toast = $('toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 4600);
  }
  // Empty-state starter chips follow the inserted cartridge, so the first
  // screen teaches what this selection can actually do.
  function renderExamples() {
    const wrap = $('empty-examples'), note = $('empty-note');
    if (!wrap || !note) return;
    wrap.textContent = '';
    const keys = selectionKeys();
    let examples = [];
    if (!keys.length) {
      examples = CORE_EXAMPLES[uiLang()];
      note.textContent = shelf.length ? t('coreNoteShelf') : t('coreNoteEmpty');
    } else if (keys.length === 1) {
      const meta = shelf.find((m) => m.key === keys[0]);
      examples = packExamples(meta);
      note.textContent = meta
        ? packDisplayName(meta) + ' ' + t('inserted') + ' · ' +
          meta.entryCount.toLocaleString('en-US') + ' ' + t('entries')
        : '';
    } else {
      examples = keys
        .map((key) => packExamples(shelf.find((m) => m.key === key))[0])
        .filter(Boolean).slice(0, 4);
      note.textContent = t('packsInserted')(keys.length);
    }
    for (const q of examples.slice(0, 4)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'example-chip';
      chip.textContent = q;
      chip.onclick = () => { if (!busy) send(q); };
      wrap.appendChild(chip);
    }
  }
  function activePackLabel() {
    if (activePackKey === '__none__') return t('coreOnly');
    if (activePackKey && activePackKey !== '__all__') {
      const found = shelf.find((meta) => meta.key === activePackKey);
      if (found) return packDisplayName(found);
    }
    if (!shelf.length) return t('selectPack');
    return shelf.length === 1 ? packDisplayName(shelf[0]) : t('allPacks');
  }
  function renderPackButton() {
    $('pack-btn-label').textContent = activePackLabel();
  }
  function selectPack(key) {
    activePackKey = key;
    storage.set('comfyprism.activePack', key);
    renderPackButton();
    renderPackList();
    renderExamples();
    return applySelection();
  }
  async function deletePack(meta) {
    shelf = shelf.filter((m) => m.key !== meta.key);
    loadedPacks.delete(meta.key);
    favoritePacks.delete(meta.key);
    storage.set('comfyprism.favoritePacks', JSON.stringify([...favoritePacks]));
    await idb.del('packs', meta.key);
    await saveShelf();
    if (activePackKey === meta.key) {
      activePackKey = '__none__';
      storage.set('comfyprism.activePack', activePackKey);
      await applySelection();
    }
    renderPackButton();
    renderPackList();
    renderExamples();
    showToast(t('removedPack')(packDisplayName(meta)));
  }
  function packRow({ key, name, meta, active, favKey, packMeta }) {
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
    if (packMeta) {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'pack-delete';
      del.setAttribute('aria-label', 'Remove ' + name);
      del.title = t('removeTitle');
      del.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m3 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7"/></svg>';
      let armed = false, armTimer = null;
      del.onclick = (ev) => {
        ev.stopPropagation();
        if (!armed) {
          armed = true;
          del.classList.add('confirming');
          del.textContent = t('removeQ');
          armTimer = setTimeout(() => renderPackList(), 3000);
          return;
        }
        clearTimeout(armTimer);
        deletePack(packMeta);
      };
      row.appendChild(del);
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
      key: '__none__', name: t('coreOnly'),
      meta: t('coreMeta'),
      active: activePackKey === '__none__' || (!shelf.length && !activePackKey),
    }];
    if (shelf.length > 1) rows.push({
      key: '__all__', name: t('allPacks'),
      meta: shelf.length + ' ' + t('packsWord') + ' · ' +
        shelf.reduce((n, m) => n + m.entryCount, 0)
          .toLocaleString('en-US') + ' ' + t('entries') +
        (shelf.reduce((n, m) => n + m.generatorCount, 0)
          ? ' · ' + shelf.reduce((n, m) => n + m.generatorCount, 0) +
            ' ' + t('generators') : ''),
      active: !activePackKey || activePackKey === '__all__',
    });
    for (const meta of shelf) {
      const version = meta.manifest && meta.manifest.version;
      rows.push({
        key: meta.key, name: packDisplayName(meta),
        meta: meta.entryCount.toLocaleString('en-US') + ' ' + t('entries') +
          (meta.generatorCount ? ' · ' + meta.generatorCount + ' ' + t('generators') : '') +
          (version ? ' · v' + version : '') +
          ' · ' + (meta.fileName || 'imported pack'),
        active: activePackKey === meta.key ||
          (!activePackKey && shelf.length === 1),
        favKey: meta.key,
        packMeta: meta,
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
      empty.textContent = shelf.length ? t('noPackMatch') : t('noPacksYet');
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

  // Import one or many pack files. A pack whose identity is already on
  // the shelf replaces the old copy (that is how pack updates land);
  // duplicates never accumulate.
  async function importPackFiles(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    const done = [], failed = [];
    for (const file of files) {
      try {
        const text = await file.text();
        const trimmed = text.trim();
        let newPack, summary = null;
        if (/\.cpack$/i.test(file.name) ||
            (trimmed.startsWith('{') && trimmed.includes('comfyprism.cpack'))) {
          const parsed = ComfyEngine.parseCpack(text);
          if (!parsed.ok) throw new Error(parsed.error);
          newPack = { ...parsed.pack, importedAt: Date.now(), fileName: file.name };
          summary = parsed.summary;
        } else if (/\.(jsonl|json|txt)$/i.test(file.name)) {
          let list;
          if (trimmed.startsWith('[')) list = JSON.parse(trimmed);
          else list = trimmed.split(/\r?\n/).filter((l) => l.trim())
            .map((l) => JSON.parse(l));
          if (!Array.isArray(list)) throw new Error('not a list of entries');
          const valid = list.filter((e) => e && e.title && e.body);
          if (!valid.length)
            throw new Error('no valid entries (each needs a title and a body)');
          newPack = { entries: valid, importedAt: Date.now(),
            name: file.name, fileName: file.name };
        } else {
          throw new Error('not a .cpack or JSONL pack file');
        }
        const key = packIdentity(newPack);
        const existing = shelf.find((m) => m.key === key);
        const meta = packMetaOf(newPack);
        shelf = existing
          ? shelf.map((m) => (m.key === key ? meta : m))
          : [...shelf, meta];
        loadedPacks.set(key, newPack);
        await idb.put('packs', newPack, key);
        done.push({ key, name: packDisplayName(meta), updated: !!existing,
          oldVersion: existing && existing.manifest
            ? existing.manifest.version : null,
          newVersion: meta.manifest ? meta.manifest.version : null,
          entries: meta.entryCount, summary });
      } catch (e) {
        failed.push(file.name + ': ' + e.message);
      }
    }
    if (done.length) {
      await saveShelf();
      selectPack(done.length === 1 ? done[0].key : '__all__');
    } else {
      renderPackList();
    }
    const parts = done.map((d) => {
      let line = (d.updated
        ? t('updated') + ' ' + d.name +
          (d.oldVersion && d.newVersion && d.oldVersion !== d.newVersion
            ? ' v' + d.oldVersion + ' to v' + d.newVersion : '')
        : t('imported') + ' ' + d.name +
          (d.newVersion ? ' v' + d.newVersion : '')) +
        ' (' + d.entries.toLocaleString('en-US') + ' ' + t('entries');
      if (d.summary && (d.summary.patterns || d.summary.diagnostics))
        line += ', ' + d.summary.patterns + ' ' + t('patternsWord') +
          ', ' + d.summary.diagnostics + ' ' + t('diagnosticsWord');
      line += ')';
      // v1.2: surface manifest validation warnings at import time.
      if (d.summary && d.summary.warnings && d.summary.warnings.length)
        line += ' ' + t('warningsWord') + ': ' +
          d.summary.warnings.join('; ');
      return line;
    });
    if (failed.length) parts.push(t('failedWord') + ': ' + failed.join('; '));
    const message = parts.join('. ') + (parts.length ? '.' : '');
    showToast(message);
    const status = $('dev-pack-status');
    if (status) status.textContent = message + ' ' + t('keptBrowser');
    try { renderDeveloper(); } catch (e) { /* settings not open yet */ }
  }
  // Drop pack files anywhere on the page.
  const dropOverlay = $('drop-overlay');
  let dragDepth = 0;
  window.addEventListener('dragenter', (ev) => {
    if (!ev.dataTransfer || ![...ev.dataTransfer.types].includes('Files'))
      return;
    ev.preventDefault();
    dragDepth++;
    if (dropOverlay) dropOverlay.classList.add('show');
  });
  window.addEventListener('dragover', (ev) => ev.preventDefault());
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth && dropOverlay) dropOverlay.classList.remove('show');
  });
  window.addEventListener('drop', (ev) => {
    ev.preventDefault();
    dragDepth = 0;
    if (dropOverlay) dropOverlay.classList.remove('show');
    if (ev.dataTransfer && ev.dataTransfer.files.length)
      routeFiles(ev.dataTransfer.files);
  });
  renderPackButton();

  // ---------- v1.2: document files (txt/md/csv/json) ----------
  // Packs (.cpack / .jsonl / JSON carrying the cpack marker) go to the
  // shelf; plain documents are loaded into the engine for summary,
  // keyword search, and CSV totals. Everything stays in this browser.
  const DOC_MAX_BYTES = 2 * 1024 * 1024;
  function renderDocChip() {
    const chip = $('doc-chip');
    if (!chip) return;
    const info = typeof engine.documentInfo === 'function'
      ? engine.documentInfo() : null;
    if (!info) { chip.classList.remove('show'); return; }
    $('doc-chip-name').textContent = info.name;
    $('doc-chip-meta').textContent =
      info.lines.toLocaleString('en-US') + ' ' + t('linesWord') + ' · ' +
      info.chars.toLocaleString('en-US') + ' ' + t('charsWord') +
      (info.truncated ? ' · ' + t('docTruncated') : '');
    chip.classList.add('show');
  }
  async function loadDocumentFile(file) {
    if (file.size > DOC_MAX_BYTES) {
      showToast(t('docTooBig')(file.name));
      return;
    }
    try {
      const text = await file.text();
      if (!text.trim()) throw new Error('empty file');
      const info = engine.setDocument({ name: file.name, text });
      renderDocChip();
      const meta = info.lines.toLocaleString('en-US') + ' ' + t('linesWord') +
        ', ' + info.chars.toLocaleString('en-US') + ' ' + t('charsWord') +
        (info.truncated ? ', ' + t('docTruncated') : '');
      showToast(t('docLoaded')(file.name, meta));
      input.focus();
    } catch (e) {
      showToast(t('docFailed')(file.name, e.message));
    }
  }
  async function routeFiles(fileList) {
    const files = [...(fileList || [])];
    const packs = [], docs = [];
    for (const file of files) {
      if (/\.(cpack|jsonl)$/i.test(file.name)) packs.push(file);
      else if (/\.(txt|md|markdown|csv)$/i.test(file.name)) docs.push(file);
      else if (/\.json$/i.test(file.name)) {
        // A .json carrying the cpack marker is a pack; any other JSON
        // is a document to read.
        let head = '';
        try { head = (await file.slice(0, 65536).text()); } catch (e) { /* read below */ }
        if (head.includes('comfyprism.cpack')) packs.push(file);
        else docs.push(file);
      } else {
        showToast(t('docFailed')(file.name,
          'txt / md / csv / json / .cpack only'));
      }
    }
    if (packs.length) await importPackFiles(packs);
    for (const file of docs) await loadDocumentFile(file);
  }
  const attachBtn = $('attach-btn'), attachFile = $('attach-file');
  if (attachBtn && attachFile) {
    attachBtn.title = t('attachTitle');
    attachBtn.setAttribute('aria-label', t('attachTitle'));
    attachBtn.onclick = () => attachFile.click();
    attachFile.addEventListener('change', async () => {
      const files = [...attachFile.files];
      attachFile.value = '';
      if (files.length) await routeFiles(files);
    });
  }
  const docChipClear = $('doc-chip-clear');
  if (docChipClear) docChipClear.onclick = () => {
    if (typeof engine.clearDocument === 'function') engine.clearDocument();
    renderDocChip();
    showToast(t('docCleared'));
    input.focus();
  };
  renderDocChip();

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
      d.textContent = t('historyEmpty');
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
    // v1.2: a loaded document belongs to its chat; a fresh chat
    // starts without it so answers never leak across conversations.
    if (typeof engine.clearDocument === 'function') engine.clearDocument();
    if (typeof renderDocChip === 'function') renderDocChip();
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
        btn.innerHTML = copyIcon + '<span>' + t('copy') + '</span>';
        const codeText = seg.text.replace(/\n$/, '');
        btn.onclick = async () => {
          const label = btn.querySelector('span');
          try {
            await navigator.clipboard.writeText(codeText);
            label.textContent = t('copied');
          } catch (e) { label.textContent = t('copyFailed'); }
          setTimeout(() => { label.textContent = t('copy'); }, 1500);
        };
        const actions = document.createElement('span');
        actions.className = 'code-actions';
        actions.appendChild(btn);
        head.appendChild(langEl);
        head.appendChild(actions);
        // Generated single-file apps can be tried and kept without
        // leaving the chat: sandboxed preview plus a real .html download.
        if (/^html?$/i.test(seg.lang) && /<html|<!doctype/i.test(codeText)) {
          const previewBtn = document.createElement('button');
          previewBtn.className = 'copy-btn';
          previewBtn.innerHTML = '<span>' + t('preview') + '</span>';
          const downloadBtn = document.createElement('button');
          downloadBtn.className = 'copy-btn';
          downloadBtn.innerHTML = '<span>' + t('downloadHtml') + '</span>';
          actions.append(previewBtn, downloadBtn);
          let frame = null;
          previewBtn.onclick = () => {
            if (frame) {
              frame.remove(); frame = null;
              previewBtn.querySelector('span').textContent = t('preview');
              return;
            }
            frame = document.createElement('iframe');
            frame.className = 'html-preview';
            frame.setAttribute('sandbox', 'allow-scripts');
            frame.title = 'Generated app preview';
            frame.srcdoc = codeText;
            block.appendChild(frame);
            previewBtn.querySelector('span').textContent = t('hidePreview');
          };
          downloadBtn.onclick = () => {
            const title = (codeText.match(/<title>([^<]{1,60})<\/title>/i) || [])[1];
            const name = (title || 'comfyprism-app').trim()
              .replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').toLowerCase() ||
              'comfyprism-app';
            const url = URL.createObjectURL(
              new Blob([codeText], { type: 'text/html' }));
            const a = document.createElement('a');
            a.href = url; a.download = name + '.html';
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          };
        }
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
    if (['definition', 'fact', 'why', 'how', 'compare', 'followup'].includes(m.intent)) {
      const ja = uiLang() === 'ja';
      return [
        { label: t('followMore'), query: ja ? 'もっと教えて' : 'Tell me more' },
        { label: t('followWhy'), query: ja ? 'なぜ？' : 'Why?' },
        { label: t('followExample'),
          query: ja ? '例をちょうだい' : 'Give me an example' },
      ];
    }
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
      if (m.source && m.source.pack &&
          ['definition', 'fact', 'why', 'how', 'compare', 'followup',
           'recall', 'code', 'generate', 'diagnose', 'code-review']
            .includes(m.intent)) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'source-chip';
        chip.textContent = m.source.title
          ? t('source') + ': ' + m.source.pack + ' · ' + m.source.title
          : t('generatedWith') + ': ' + m.source.pack;
        if (m.source.title) {
          chip.title = uiLang() === 'ja'
            ? '押すと知識の中身が見える' : 'Tap to see the entry';
          chip.onclick = () => {
            const existing = body.querySelector('.source-detail');
            if (existing) { existing.remove(); return; }
            const detail = typeof engine.entryDetail === 'function'
              ? engine.entryDetail(m.source.title, m.source.pack) : null;
            const box = document.createElement('div');
            box.className = 'source-detail';
            if (!detail) {
              box.textContent = uiLang() === 'ja'
                ? 'この知識は今の選択には入っていない。パックを差し戻すと見える。'
                : 'That entry is not in the current selection. Insert its pack to see it.';
            } else {
              const meta = document.createElement('div');
              meta.className = 'sd-meta';
              meta.textContent = [detail.pack || m.source.pack,
                detail.category,
                detail.keywords.length
                  ? detail.keywords.join(' · ') : '']
                .filter(Boolean).join('  |  ');
              box.appendChild(meta);
              box.appendChild(document.createTextNode(
                uiLang() === 'en' && detail.enBody
                  ? detail.enBody : detail.body));
              if (detail.triples.length) {
                const tr = document.createElement('div');
                tr.className = 'sd-meta';
                tr.style.marginTop = '6px';
                tr.textContent = detail.triples
                  .map((x) => x.join(' — ')).join('  /  ');
                box.appendChild(tr);
              }
            }
            chip.after(box);
          };
        }
        body.appendChild(chip);
      }
      if (m.intent === 'unknown' && m.query && !opts.noChips) {
        const inserted = new Set(selectionKeys());
        const query = m.query.toLowerCase();
        const candidate = shelf.find((meta) => !inserted.has(meta.key) &&
          packTopics(meta).some((topic) =>
            query.includes(String(topic).toLowerCase())));
        if (candidate) {
          const wrap = document.createElement('div');
          wrap.className = 'followups';
          const b = document.createElement('button');
          b.className = 'followup';
          b.textContent = t('insertAsk')(packDisplayName(candidate));
          b.onclick = async () => {
            if (busy) return;
            await selectPack(candidate.key);
            send(m.query);
          };
          wrap.appendChild(b);
          body.appendChild(wrap);
        }
      }
      const rText = reasoningText(m);
      if (rText) {
        const r = document.createElement('div');
        r.className = 'reasoning';
        const head = document.createElement('div');
        head.className = 'r-head';
        head.textContent = t('reasoning');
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
          b.textContent = q.label;
          b.onclick = () => { if (!busy) send(q.query); };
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
        head.textContent = t('reasoning');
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
    if (loadingSelection) { showToast(t('loadingWait')); return; }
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
      source: r.source || null,
      query: text,
    };
    if (r.intent === 'unknown' ||
        /対応するパターンはまだ持っていない/.test(r.text || ''))
      recordMiss(text);
    if (['teach', 'forget'].includes(r.intent)) {
      fingerprint = selectionFingerprint();
      cacheIndexSoon(fingerprint);
    }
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
    try { renderMemory(); } catch (e) { /* memory list is optional */ }
    try { renderMisses(); } catch (e) { /* miss list is optional */ }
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
  async function currentData() {
    // Backup carries full pack bodies, so load the whole shelf for the
    // export, then evict everything that is not inserted.
    const packs = [];
    for (const meta of shelf) {
      const pack = await loadPack(meta.key);
      if (pack) packs.push(pack);
    }
    const keep = new Set(selectionKeys());
    for (const key of [...loadedPacks.keys()])
      if (!keep.has(key)) loadedPacks.delete(key);
    return {
      settings: comfySettings.get(),
      chats,
      learned: typeof engine.learnedList === 'function' ? engine.learnedList() : [],
      profile: typeof engine.getProfile === 'function' ? engine.getProfile() : {},
      packs,
      localStorage: collectLocalStorage(),
    };
  }
  async function exportPrismBackup() {
    const status = $('backup-status');
    try {
      const backup = ComfyPrismBackup.createBackup(await currentData());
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
    const restored = new Map();
    for (const pack of Array.isArray(data.packs) ? data.packs : []) {
      if (!pack || typeof pack !== 'object') continue;
      restored.set(packIdentity(pack), pack);
    }
    shelf = [...restored.values()].map(packMetaOf);
    loadedPacks.clear();
    await idb.clear('packs');
    for (const pack of restored.values())
      await idb.put('packs', pack, packIdentity(pack));
    await saveShelf();
    activePackKey = shelf.length ? '__all__' : '__none__';
    storage.set('comfyprism.activePack', activePackKey);
    renderPackButton();
    renderPackList();
    await applySelection();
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
    const merged = ComfyPrismBackup.mergeData(await currentData(), pendingBackup.data);
    pendingBackup = null;
    $('backup-confirm').hidden = true;
    await applyBackupData(merged);
    $('backup-status').textContent = 'Restored from backup (merge). Current and backup data were combined.';
  };

  // ---------- memory manager (Settings) ----------
  // Learned facts are the Core's selling point, so they are visible and
  // editable one by one instead of only exportable or clearable wholesale.
  function renderMemory() {
    const list = $('memory-list');
    if (!list) return;
    const learned = typeof engine.learnedList === 'function'
      ? engine.learnedList() : [];
    list.textContent = '';
    if (!learned.length) {
      const empty = document.createElement('p');
      empty.className = 'memory-empty';
      empty.textContent = t('memoryEmpty');
      list.appendChild(empty);
      return;
    }
    learned.forEach((entry, index) => {
      const fact = (entry.triples && entry.triples[0] &&
        entry.triples[0][2]) || entry.body || '';
      const row = document.createElement('div');
      row.className = 'memory-row';
      const text = document.createElement('div');
      text.className = 'memory-text';
      const title = document.createElement('b');
      title.textContent = entry.title;
      text.append(title, document.createTextNode(' — ' + fact));
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'dev-btn memory-btn';
      editBtn.textContent = t('edit');
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'dev-btn danger memory-btn';
      delBtn.textContent = t('del');
      let armed = false, armTimer = null;
      delBtn.onclick = () => {
        if (!armed) {
          armed = true;
          delBtn.classList.add('confirming');
          delBtn.textContent = t('delQ');
          armTimer = setTimeout(() => renderMemory(), 3000);
          return;
        }
        clearTimeout(armTimer);
        const next = learned.filter((_, i) => i !== index);
        engine.setLearned(next);
        fingerprint = selectionFingerprint();
        cacheIndexSoon(fingerprint);
        refreshStats();
        renderMemory();
        showToast(t('forgot')(entry.title));
      };
      editBtn.onclick = () => {
        row.textContent = '';
        const titleInput = document.createElement('input');
        titleInput.className = 'memory-input';
        titleInput.value = entry.title;
        titleInput.setAttribute('aria-label', 'Memory title');
        const factInput = document.createElement('input');
        factInput.className = 'memory-input';
        factInput.value = fact;
        factInput.setAttribute('aria-label', 'Memory fact');
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'dev-btn memory-btn';
        saveBtn.textContent = t('save');
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'dev-btn memory-btn';
        cancelBtn.textContent = t('cancel');
        cancelBtn.onclick = renderMemory;
        saveBtn.onclick = () => {
          const subject = titleInput.value.trim();
          const predicate = factInput.value.trim();
          if (!subject || !predicate) return;
          const next = learned.map((e, i) => i !== index ? e : {
            ...e,
            title: subject,
            keywords: [subject],
            body: subject + 'は' + predicate +
              'である。これは会話の中で教えてもらって覚えた知識である。',
            triples: [[subject, 'である', predicate]],
            en: { t: subject,
              b: subject.charAt(0).toUpperCase() + subject.slice(1) +
                ' is ' + predicate +
                '. This is something you taught me during our conversation.',
              a: [subject] },
          });
          engine.setLearned(next);
          fingerprint = selectionFingerprint();
          cacheIndexSoon(fingerprint);
          refreshStats();
          renderMemory();
          showToast(t('memoryUpdated'));
        };
        row.append(titleInput, factInput, saveBtn, cancelBtn);
        factInput.focus();
      };
      row.append(text, editBtn, delBtn);
      list.appendChild(row);
    });
  }

  // ---------- unanswered questions: the grow-Prism loop ----------
  // Unknown answers are collected locally; teaching one turns it into
  // learned memory immediately, and learned facts export as My Pack.
  const MISSES_KEY = 'comfyprism.misses.v1';
  function loadMisses() {
    try {
      const list = JSON.parse(storage.get(MISSES_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }
  function saveMisses(list) {
    storage.set(MISSES_KEY, JSON.stringify(list.slice(0, 100)));
  }
  function recordMiss(question) {
    const q = String(question || '').trim();
    if (!q || q.length > 300) return;
    const list = loadMisses().filter((m) => m.q !== q);
    list.unshift({ q, at: Date.now(), pack: activePackLabel() });
    saveMisses(list);
  }
  function teachAnswer(question, answer) {
    const title = question.replace(/[？?。.\s]+$/, '').slice(0, 80);
    const learned = typeof engine.learnedList === 'function'
      ? engine.learnedList() : [];
    const entry = {
      id: 'learned-' + Date.now() + '-' + learned.length,
      title,
      keywords: [title],
      body: answer.endsWith('。') || answer.endsWith('.')
        ? answer : answer + '。',
      triples: [[title, '答え', answer]],
      category: '学習',
      attrs: {},
      en: { t: title, b: answer, a: [title] },
    };
    const next = [...learned.filter((e) => e.title !== title), entry];
    engine.setLearned(next);
    fingerprint = selectionFingerprint();
    cacheIndexSoon(fingerprint);
    refreshStats();
  }
  function renderMisses() {
    const list = $('miss-list');
    if (!list) return;
    const misses = loadMisses();
    list.textContent = '';
    if (!misses.length) {
      const empty = document.createElement('p');
      empty.className = 'memory-empty';
      empty.textContent = t('missEmpty');
      list.appendChild(empty);
      return;
    }
    misses.forEach((miss) => {
      const row = document.createElement('div');
      row.className = 'miss-row';
      const text = document.createElement('div');
      text.className = 'miss-text';
      text.textContent = miss.q;
      const meta = document.createElement('div');
      meta.className = 'miss-meta';
      meta.textContent = new Date(miss.at).toLocaleDateString() +
        (miss.pack ? ' · ' + miss.pack : '');
      text.appendChild(meta);
      const teachBtn = document.createElement('button');
      teachBtn.type = 'button';
      teachBtn.className = 'dev-btn memory-btn';
      teachBtn.textContent = t('teach');
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'dev-btn danger memory-btn';
      delBtn.textContent = t('del');
      delBtn.onclick = () => {
        saveMisses(loadMisses().filter((m) => m.q !== miss.q));
        renderMisses();
      };
      teachBtn.onclick = () => {
        row.textContent = '';
        const inputEl = document.createElement('input');
        inputEl.className = 'memory-input';
        inputEl.placeholder = t('teachPh');
        inputEl.setAttribute('aria-label', miss.q);
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'dev-btn memory-btn';
        saveBtn.textContent = t('save');
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'dev-btn memory-btn';
        cancelBtn.textContent = t('cancel');
        cancelBtn.onclick = renderMisses;
        saveBtn.onclick = () => {
          const answer = inputEl.value.trim();
          if (!answer) return;
          teachAnswer(miss.q, answer);
          saveMisses(loadMisses().filter((m) => m.q !== miss.q));
          renderMisses();
          renderMemory();
          showToast(t('taught'));
        };
        inputEl.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') saveBtn.click();
        });
        const q = document.createElement('div');
        q.className = 'miss-text';
        q.textContent = miss.q;
        row.append(q, inputEl, saveBtn, cancelBtn);
        inputEl.focus();
      };
      row.append(text, teachBtn, delBtn);
      list.appendChild(row);
    });
  }
  $('miss-export-btn').onclick = () => {
    const misses = loadMisses();
    downloadText('comfyprism-unanswered.txt',
      misses.map((m) => m.q).join('\n') + (misses.length ? '\n' : ''));
  };
  $('miss-clear-btn').onclick = () => {
    saveMisses([]);
    renderMisses();
    showToast(t('missCleared'));
  };
  // Manual fact entry joins the same learned memory as chat teaching.
  $('memory-add-btn').onclick = () => {
    const title = $('memory-add-title').value.trim();
    const fact = $('memory-add-fact').value.trim();
    if (!title || !fact) return;
    teachAnswer(title, fact);
    $('memory-add-title').value = '';
    $('memory-add-fact').value = '';
    renderMemory();
    showToast(t('factAdded'));
  };
  // Learned facts as a shareable cartridge.
  $('mypack-export-btn').onclick = () => {
    const learned = typeof engine.learnedList === 'function'
      ? engine.learnedList() : [];
    if (!learned.length) { showToast(t('myPackEmpty')); return; }
    const today = new Date().toISOString().slice(0, 10);
    const pack = {
      format: 'comfyprism.cpack',
      version: 2,
      manifest: {
        id: 'mypack',
        name: { ja: 'My Pack（自分の知識）', en: 'My Pack — Personal' },
        version: '1.0.0',
        kind: 'personal',
        languages: ['ja', 'en'],
        core: '>=1.1',
        updated: today,
        knowledgeDate: today,
        description: {
          ja: '会話で教えてもらった事実をまとめた自分用カートリッジ。',
          en: 'A personal cartridge of facts taught in conversation.',
        },
        examples: {
          ja: learned.slice(0, 3).map((e) => e.title + 'について教えて'),
          en: learned.slice(0, 3).map((e) => 'Tell me about ' + e.title),
        },
        topics: learned.slice(0, 12).map((e) => e.title),
      },
      lexicon: {},
      knowledge: learned.map((e) => ({
        title: e.title,
        keywords: e.keywords || [e.title],
        body: e.body,
        triples: e.triples || [],
        category: e.category || '学習',
        attrs: e.attrs || {},
        ...(e.en ? { en: e.en } : {}),
      })),
      engine: { patterns: [], pipelines: [], diagnostics: [] },
    };
    downloadText('MyPack.cpack', JSON.stringify(pack, null, 2) + '\n');
    showToast(t('myPackDone')(learned.length));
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
      ['Packs on shelf (this browser)', shelf.length],
      ['Inserted selection', activePackLabel()],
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
    const files = [...importFile.files];
    importFile.value = '';
    await importPackFiles(files);
  });

  // two-step confirm for destructive actions (no native dialogs)
  function armConfirm(btn, action) {
    const original = btn.textContent;
    let timer = null;
    btn.onclick = () => {
      if (!btn.classList.contains('confirming')) {
        btn.classList.add('confirming');
        btn.textContent = t('confirmAgain');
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
    fingerprint = selectionFingerprint();
    cacheIndexSoon(fingerprint);
    refreshStats();
    renderDeveloper();
    renderMemory();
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
  renderExamples();
  autoResize();
  input.focus();
})();
