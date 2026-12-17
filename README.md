<div align="center">

# ComfyPrism

**An offline conversational system in a single HTML file.**

There is no real LLM inside and no trained model weights. Structured
knowledge, BM25 search, intent classification, and a small knowledge
graph do the work, and the reasoning behind every reply can be shown.
No account, no install, no network. Ask in Japanese and it answers
in Japanese.

[![Version](https://img.shields.io/badge/version-v1.1.1--alpha-blue)](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.1.1-alpha)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/demo-GitHub%20Pages-orange)](https://thecomfyproject.github.io/ComfyPrism/)

### [TRY IT ONLINE](https://thecomfyproject.github.io/ComfyPrism/) &nbsp;·&nbsp; [DOWNLOAD THE RELEASE](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.1.1-alpha)

![ComfyPrism](docs/screenshots/comfyprism.png)

</div>

## Highlights

- **Single file**: the whole app is one self-contained HTML file (about 6.11 MB) with no CDN dependencies; it runs fully offline from a local file
- **Knowledge questions** from 14,965 built-in entries across 33 categories (science, geography, history, programming, music, food, film, games, animals, sports, everyday life, and more), every entry with an English layer. Broad and shallow by design
- **Why / how explanations** that follow causal and classification chains in the knowledge graph, plus comparisons and arithmetic
- **Everyday conversation** in English and Japanese: greetings, moods, small talk, jokes, riddles, recommendations, follow-ups such as "and then?", "why?", and "give me an example"
- **Polite by default, adaptive tone**: replies start polite. If you keep speaking casually, the tone softens to friendly, then casual. A Tone setting (Auto / Polite / Friendly / Casual) can fix it, and chat commands like "be casual" or 「タメ口で話して」 work too
- **Slang understanding**: casual spellings fold to standard forms before intent classification and search: `how are u`, `sup`, `yo`, `thx`, `idk`, `gonna`, やっほー, おっす, あざす, まじか, ねむ, はらへった, 草, `w`, emoji-only reactions, and more
- **Self-knowledge**: ComfyPrism can talk about itself: its name and logo, how it works, how it differs from an LLM or ChatGPT, what it can and cannot do, privacy, and live values such as its knowledge count and current settings
- **Memory**: teach it facts ("remember that my favorite color is blue", 「私の好きな色は青です」) and self-introductions (name, likes, where you live, job, hobby). Ask "what do you remember?" or say "forget X"
- **Code generation** from 43 patterns (JavaScript, Python, HTML/CSS) with parameters reflected from your request. Pure-function JavaScript patterns are executed in a Worker and honestly reported as verified or mismatched
- **Show reasoning**: turn it on in the top bar and each reply shows its intent classification, search hits with scores, reasoning steps, and code-verification result. Nothing is faked: the panel prints the actual trace
- **Settings**: theme (Light / Dark / System, applied before first paint; the dark theme is neutral charcoal gray), answer length, tone, language (Auto / English / Japanese), font size, streaming on/off and speed, Enter-to-send, and the Show reasoning default. A Developer section holds knowledge statistics, last-reply debug info, and knowledge-pack import/export
- **Knowledge packs**: import JSONL knowledge packs (one JSON object per line; see `sample-pack.jsonl`) from Settings → Developer to grow what it knows. Imported packs live in IndexedDB and are included in backups
- **Honest by design**: when the knowledge is not there, it says so instead of guessing

## What is new in v1.1.1-alpha

- **Hotfix: replies work again.** v1.1-alpha shipped with a missing variable declaration in the UI script: the reply was computed, then the send handler threw before rendering it, leaving the composer locked and Settings unopenable. v1.1.1-alpha declares the variable, adds a guard so a reply failure can never lock the composer again, opens Settings even if the developer stats fail to render, and adds a regression test
- **Knowledge: 5,885 to 14,965 entries** across 33 categories, every entry with an English layer, covering geography and travel, science, nature, animals, plants and health, history, literature, film, art and music, English words and idioms, world languages, proverbs, everyday life, programming, technology and games
- **Much faster answers** via candidate indexes; median answer about 0.6 ms in Node at 14,965 entries, replies verified identical to the previous engine on a 190-question comparison set
- **Faster startup** via a compact IndexedDB index cache with fingerprint invalidation: about 1.5 s cold, about 0.17 s warm in Node
- **Better everyday conversation**: backchannels, small talk, complaints and intentions in context, preference questions, less repetition, returning to an earlier topic
- **Rebalanced logo**: prism centred, beam and spectrum reaching the tile frame, amber apex dot seated with a separation ring

## Getting Started

### Option 1: Use it online

Open the [live demo](https://thecomfyproject.github.io/ComfyPrism/) in a modern browser.

### Option 2: Download and run locally

Download `ComfyPrism_v1.1.1-alpha.html` from the [v1.1.1-alpha release](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.1.1-alpha) and open it in a modern browser. That is the whole install: no server, no account, no API key, no network. Everything runs locally; chat history, settings, learned facts, and your profile are stored only in your browser (localStorage and IndexedDB) and are never sent anywhere.

Try asking:

- "Who are you, and how do you work?"
- "What is the capital of Australia?"
- "Explain how photosynthesis works"
- "Write a function that reverses a string"
- 「富士山の高さはどれくらい？」

## Backup and restore (.prism)

Browser storage does not travel with the file, and clearing browser data deletes it. Settings → **Data & backup** exports a `.prism` file (`comfyprism-backup-YYYYMMDD-HHMM.prism`) containing settings, all chats, learned facts, your profile, imported knowledge packs, and every `comfyprism.*` localStorage key, with a format marker, schema version, app version, timestamp, and checksum.

Importing a `.prism` file validates the format, schema, and checksum, shows a summary (export date, chat and message counts, learned facts, packs), and restores with a **Replace** or **Merge** choice. Nothing changes before you confirm, and broken or future-version files are rejected without touching current data. Restore applies immediately, no reload needed. Saying "export backup" or 「バックアップして」 in chat also starts an export.

The checksum is for corruption detection, not a signature against tampering.

## How It Works and Privacy

Like a prism splitting white light into a spectrum, ComfyPrism decomposes a question into intent, knowledge, and relations before composing an answer:

1. **Segmentation.** Input is split with dictionary longest-match and character n-grams, after slang normalization. English matching respects word boundaries, so `hello` never matches helium.
2. **Intent classification.** Naive Bayes plus rules decide whether you are greeting, asking a fact, asking why/how, chatting, teaching, asking for code, and so on. Dialogue state resolves pronouns and follow-ups against the current topic.
3. **Retrieval.** BM25 search over the embedded knowledge, with a coverage check: weak or unrelated hits produce an honest "I don't know" instead of a confident wrong answer.
4. **Relational reasoning.** Knowledge entries carry triples (subject, predicate, object); classification and causal chains are traversed for explanations and comparisons.
5. **Composition.** Templates and knowledge sentences are composed with anti-repetition, so the same greeting does not get the same canned reply every time, and with the current tone applied.

The master copy of the knowledge is structured data embedded in the HTML as chunked, dictionary-encoded JSON blocks (no Base64 inflation), parsed one chunk at a time at boot and removed from the DOM. IndexedDB is only a rebuildable cache for imported packs; the file itself is the source of truth. Carry the file anywhere and it just works.

No accounts, no tracking, no analytics, no external requests. The HTML file contains no external URLs, fonts, or CDN references. Everything you type stays in your browser unless you export a `.prism` file yourself.

## Known Limitations

This is an alpha, and it is not an LLM. Please expect:

- It cannot answer what is not in its knowledge, and it never connects to the internet, so current information is out of reach
- Complex paraphrase, long-document reading, ambiguous expressions, and free multi-step reasoning are weak points
- Code generation is pattern-based (43 patterns), not free program synthesis. Only pure-function JavaScript patterns are execution-verified; fetch, DOM, timer, Python, and HTML/CSS patterns are not
- Health entries are general knowledge only, with no treatment claims or medical advice. Classical literature dates are approximate. Animal diet classifications are simplified. Film, literature, and game entries carry factual fields (creator, year, genre) without plot summaries
- Present-tense descriptions inside knowledge entries can go stale
- Saved data lives in the browser. Without a `.prism` backup, clearing browser data loses chats, settings, and learned facts

## Development

The single-file app is built from the sources in this repository:

- `src/knowledge.js`, `src/knowledge-extra.js`, `src/knowledge-v04.js`, `src/knowledge-v05-*.js`, `src/knowledge-self.js`: structured knowledge (14,965 entries, 33 categories, all with an English layer)
- `src/engine.js`: intent classification, retrieval, reasoning, conversation, code patterns
- `src/prism.js`: `.prism` backup data layer
- `src/ui.js`, `src/template.html`: interface
- `assets/`: official logo set (black tile, thin cream prism, white beam in, continuous spectrum out, amber dot at the apex; SVG and PNG sizes, favicon, lockups). Regenerate with `python3 tools/make_logo.py`

```sh
node build.mjs   # builds ComfyPrism.html (or the release file) + measurements
node test.mjs    # headless conversation + UI static tests
```

Measured in Node at 14,965 entries: cold start about 1.5 s, warm start about 0.17 s with the cached index, median answer about 0.6 ms. The built single HTML is about 6.11 MB, fully offline. 548 headless tests pass.

## Version

- v1.1.1-alpha (current)

## License

MIT. See [LICENSE](LICENSE).
