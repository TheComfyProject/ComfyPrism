# ComfyPrism v1.1.1-alpha

ComfyPrism, the Offline Cognitive System, grows up: a conversational
system that runs entirely inside one HTML file, fully offline, with no
real LLM and no trained weights inside.

Download `ComfyPrism_v1.1.1-alpha.html` (about 6.11 MB) and double-click
it. No install, no server, no account, no network. Or try it in the
browser from the project page.

## What's new in v1.1.1-alpha

- **Hotfix: replies work again.** v1.1-alpha shipped with a missing
  variable declaration in the UI script: the reply was computed, then
  the send handler threw before rendering it, leaving the composer
  locked and Settings unopenable. v1.1.1-alpha declares the variable,
  adds a guard so a reply failure can never lock the composer again,
  opens Settings even if the developer stats fail to render, and adds
  a regression test. Everything below from v1.1-alpha is included.

- **Knowledge: 5,885 to 14,965 entries** across 33 categories, every
  entry with an English layer. The expansion covers geography and
  travel, science, nature, animals, plants and health, history,
  literature, film, art and music (with extra depth on house and
  techno), English words, phrasal verbs and idioms, world languages,
  proverbs and four-character idioms, everyday life, programming,
  technology and games. Broad and shallow by design.
- **Much faster answers.** Lookup no longer scans the whole dictionary
  and every title and keyword per question. Candidate indexes (first
  word for English, first two characters for Japanese) plus indexed
  graph, exact-match, element-symbol and capital lookups keep answers
  fast as knowledge grows: median answer about 0.6 ms in Node at
  14,965 entries, with replies verified identical to the previous
  engine on a 190-question comparison set.
- **Faster startup.** The search index is cached in compact form in
  IndexedDB with a fingerprint, so repeat launches skip rebuilding it:
  about 1.5 s cold and about 0.17 s warm in Node at 14,965 entries.
  The cache is only a rebuildable index; the single HTML file remains
  the source of truth, and changed knowledge, learned facts or packs
  invalidate it automatically.
- **Better everyday conversation.** Backchannels and small talk are
  answered lightly instead of as unknown input, everyday complaints
  and intentions are understood in context, preference questions get
  grounded answers, repetition is reduced, and asking to return to an
  earlier topic works through topic history.
- **Rebalanced logo.** The prism now sits at the centre of the tile,
  the incoming beam and the spectrum both reach the tile frame, all
  six spectrum bands end cleanly at the frame with no corner spill,
  and the amber apex dot is seated with a dark separation ring. The
  whole logo set (SVG, PNG sizes, favicon, lockups, mono and mark
  variants) was regenerated from the same geometry.

## Highlights carried over

- **Honest by design.** Answers come from knowledge packed into the
  file, searched with BM25, with intent classified by Naive Bayes plus
  rules and a knowledge graph for relational reasoning. Weak matches
  produce an honest "I don't know" instead of a confident wrong answer.
- **Show reasoning.** A top-bar toggle reveals the actual intent
  classification, search hits with scores, reasoning steps, and
  code-verification result under each reply.
- **Polite by default, adaptive tone, slang understanding** in English
  and Japanese, with a Tone setting and chat commands such as
  "be casual" or 「タメ口で話して」.
- **Self-knowledge and memory.** Ask who it is, how it works, or how
  many knowledge entries it carries; teach it facts and
  self-introductions and it recalls them later.
- **Code generation** from 43 JavaScript / Python / HTML-CSS patterns,
  with pure-function JavaScript patterns executed in a Worker and
  reported as verified or mismatched.
- **.prism backup/restore** for settings, chats, learned facts,
  profile and imported knowledge packs, with checksum validation and
  Replace or Merge import.

## Privacy

No accounts, no tracking, no analytics, no external requests. The file
contains no external URLs, fonts, or CDN references. Chats, settings,
learned facts, and profile stay in your browser; export a `.prism`
backup if you want them to survive clearing browser data.

## Known limitations

- This is an alpha and not an LLM. It cannot answer outside its
  knowledge, never connects to the internet, and has no current
  information.
- Complex paraphrase, long-document reading, ambiguous expressions, and
  free multi-step reasoning are weak points.
- Code generation is pattern-based, not free program synthesis. Only
  pure-function JavaScript patterns are execution-verified.
- Health entries are general knowledge only. Classical literature dates
  are approximate; animal diet classifications are simplified; film,
  literature, and game entries omit plot summaries. Present-tense
  descriptions can go stale.
- The `.prism` checksum detects corruption; it is not a tamper-proof
  signature.
- Saved data is browser-side storage and does not travel with the HTML
  file. Use `.prism` export/import to move between browsers or machines.

## Verification

548 headless tests pass, covering conversation behavior in both
languages, slang normalization, tone adaptation, self-knowledge, profile
memory, `.prism` export/import round-trips and rejection of broken
files, embedded-knowledge decoding, logo geometry, favicon validity,
and the fixed app shell. The single HTML is 6,110,842 bytes.
