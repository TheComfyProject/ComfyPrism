<div align="center">

# ComfyPrism

**An offline conversational system in a single HTML file, with swappable knowledge cartridges.**

There is no real LLM inside and no trained model weights. The Core
(about 643 KB) handles conversation, English and Japanese understanding,
memory, and self-knowledge. Factual knowledge and domain engines live in
optional cartridge packs (`.cpack`) that you import and swap in, like
changing a cassette. No account, no install, no network. Ask in Japanese
and it answers in Japanese.

[English](README.md) · [日本語](README.ja.md)

[![Version](https://img.shields.io/badge/version-v1.1-blue)](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.1)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/demo-GitHub%20Pages-orange)](https://thecomfyproject.github.io/ComfyPrism/)

### [TRY IT ONLINE](https://thecomfyproject.github.io/ComfyPrism/) &nbsp;·&nbsp; [DOWNLOAD THE RELEASE](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.1)

![ComfyPrism](docs/screenshots/comfyprism.png)

</div>

## Highlights

- **Single-file Core**: the whole app is one self-contained HTML file (about 643 KB) with no CDN dependencies; it runs fully offline from a local file
- **Cartridge shelf**: imported pack metadata lives on a shelf apart from pack bodies, and only the inserted cartridge is loaded. Each selection keeps its own index cache, so swapping back skips the index rebuild. Run one pack, or **Core only**
- **Easy pack management**: import many `.cpack` files at once or drop them anywhere on the page. Re-importing the same pack replaces the old copy instead of accumulating duplicates, and packs can be removed individually
- **Five free packs, now v1.1.0**, with 26,199 knowledge entries in total: Workbench, Inkwell, Passport, Groovebox, and Atlas (see the table below). Every pack carries its own starter-question examples and topic hints in its manifest
- **Guided first questions**: the empty state shows starter questions for the inserted cartridge. When a question cannot be answered, Prism suggests the shelf pack that covers it and offers to insert it and ask again
- **Provenance**: factual answers show a Source chip naming the pack and entry, and tapping it opens the actual knowledge entry. Generated code shows which pack generated it
- **Generated app preview**: HTML code blocks gain a sandboxed Preview and a Download .html button, so Workbench apps can be tried and kept without leaving the chat. Follow-ups like "add dark mode" or "remove search" edit the same assembled app spec and reassemble it
- **A Prism that grows**: questions it cannot answer collect in Settings, where you can teach the answer and have it remembered immediately. Learned and hand-added facts can be edited or deleted one by one, and exported as your own My Pack `.cpack` cartridge
- **Conversation and memory in the Core**: English and Japanese understanding, everyday conversation, and memory of facts you teach it, plus 40 self-knowledge entries so it can talk about itself, how it works, and what it cannot do. The whole interface follows the Language setting, Japanese included
- **Honest by design**: in Core only mode it does not answer factual questions, and when the loaded pack does not contain the knowledge, it says so instead of guessing
- **Show reasoning**: turn it on and each reply shows its intent classification, search hits with scores, and reasoning steps. Nothing is faked: the panel prints the actual trace
- **Non-freezing index builds**: large cartridges build their index in chunks with a loading percentage, and switching mid-load queues safely instead of corrupting the index
- **Safe packs**: a `.cpack` is declarative JSON. JavaScript inside a pack is never executed
- **Persistent**: imported packs are stored in IndexedDB and restored after reload, and they are included in `.prism` backups
- **Private**: no accounts, no tracking, no external requests. Everything you type stays in your browser

### The five packs

All packs are free. Download them one by one below, get
[ComfyPrism.zip](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.1/ComfyPrism.zip) with the Core and all five packs
together, or browse `packs/` in this repository.

| Pack | What it does | Knowledge · Generators · Diagnostics | Download |
| --- | --- | --- | --- |
| **Workbench** (Coding) v1.1.0 | Bug fixing, code generation, and single-HTML app assembly, PeerJS apps included | 2,980 · 343 · 197 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.1/Workbench.cpack) |
| **Inkwell** (Writing) v1.1.0 | Writing templates such as business email, plus keigo correction | 2,146 · 57 · 72 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.1/Inkwell.cpack) |
| **Passport** (English) v1.1.0 | Words, idioms, grammar, and conversation, with common-mistake diagnostics | 3,508 · 46 · 72 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.1/Passport.cpack) |
| **Groovebox** (Music) v1.1.0 | DTM and DJ know-how, chord progressions, set plans, BPM and Camelot tables | 1,644 · 45 · 48 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.1/Groovebox.cpack) |
| **Atlas** (Study) v1.1.0 | General knowledge, quizzes, memorization sheets, and study plans | 15,921 · 44 · 45 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.1/Atlas.cpack) |

Workbench additionally carries 59 composition operations used when
assembling generated code and apps.

## What is new in v1.1

The cartridge, properly, and a Prism that grows: v1.1 finishes the
pack-swapping experience and adds the loop where use makes it smarter.

- **Pack shelf**: pack metadata and pack bodies are stored separately, and only the inserted cartridge is loaded at boot and on switching. Each selection keeps a fingerprint-keyed index cache, so swapping back is fast. Existing stored packs migrate automatically on first boot, with duplicates deduplicated
- **Pack management**: bulk import and drag-and-drop import, update-by-reimport with no duplicates, and individual pack deletion from the selector. Import results show in the main UI
- **Starter questions and shelf guidance**: the empty state shows example questions for the inserted cartridge, and unanswered questions point to the shelf pack that covers them, with insert-and-ask-again
- **Source display and detail**: answers carry a Source chip, and tapping it opens the knowledge entry with its category, keywords, and graph triples
- **Generated HTML preview and download**: sandboxed in-chat preview plus a Download .html button for generated apps
- **Memory management**: learned facts are listed in Settings and can be edited or deleted individually
- **Unanswered questions and teaching**: questions Prism cannot answer collect in Settings. Teach the answer there and it is remembered immediately; the list can be exported or cleared
- **My Pack export**: learned facts plus facts added by hand export as a personal `.cpack` cartridge to keep, share, or re-import
- **Iterative Workbench editing**: after an app is assembled, follow-ups like "add dark mode" or "remove search" mutate the same spec and reassemble it, keeping saved data working
- **Non-freezing index builds**: chunked index building with a loading percentage; switching mid-load queues safely
- **Japanese UI**: the whole interface follows the Language setting, not only the answers
- **All five packs updated to v1.1.0**: manifest examples and topics in every pack, plus expanded knowledge, generators, and diagnostics (26,199 knowledge entries in total). Groovebox gains practical house/DJ entries and generators, Passport gains scene-by-scene English and article guidance, Workbench gains Git operations and 20 new code patterns, Inkwell gains new writing templates, and Atlas gains second-edition quizzes and study-method entries

## Getting Started

### Option 1: Use it online

Open the [live demo](https://thecomfyproject.github.io/ComfyPrism/) in a modern browser. The app itself is at [ComfyPrism.html](https://thecomfyproject.github.io/ComfyPrism/ComfyPrism.html).

### Option 2: Download and run locally

Download `ComfyPrism_v1.1.html` from the [v1.1 release](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.1) and open it in a modern browser. That is the whole install: no server, no account, no API key, no network.

### Add a pack

1. Download a `.cpack` file from the table above, from `packs/` in this repository, or from the v1.1 release assets.
2. In the app, open **Select pack** at the bottom and import the `.cpack` file. You can import several at once, or drop `.cpack` files anywhere on the page. Re-importing a pack you already have replaces it with the new copy.
3. Select the pack to use it, or choose **Core only** for conversation and memory without factual answers.

Imported packs are stored in IndexedDB, so they are still there after a
reload. A `.prism` backup includes your packs, so export one if you want
your data to survive clearing browser data or moving to another machine.

Try asking, with the matching pack loaded:

- "Who are you, and how do you work?" (Core only is fine)
- "Write a function that reverses a string" (Workbench)
- "Make a household budget app with monthly charts" (Workbench)
- 「富士山の高さはどれくらい？」 (Atlas)
- 「ビジネスメールの書き出しを教えて」 (Inkwell)

## How It Works and Privacy

Like a prism splitting white light into a spectrum, ComfyPrism decomposes
a question into intent, knowledge, and relations before composing an
answer:

1. **Intent classification.** Naive Bayes plus rules decide whether you are greeting, asking a fact, asking why/how, chatting, teaching, asking for code, and so on.
2. **Retrieval.** BM25 search over the loaded pack, with a coverage check: weak or unrelated hits produce an honest "I don't know" instead of a confident wrong answer.
3. **Relational reasoning.** Knowledge entries carry relations; classification and causal chains in the knowledge graph are traversed for explanations and comparisons.
4. **Generation.** When a pack carries generation patterns, diagnostics, or composition operations, the Core routes your request to them. Workbench assembles apps from declared field types and feature parts, and execution-verifies generated pure-function JavaScript.
5. **Composition.** Templates and knowledge sentences are composed into the reply, in the language you asked in.

The Core contains no factual knowledge base beyond its 40 self-knowledge
entries. What it knows at any moment is exactly the pack you selected.
Packs are declarative JSON data: importing a pack never runs code from
the pack.

No accounts, no tracking, no analytics, no external requests. Everything
runs locally, and everything you type stays in your browser unless you
export a `.prism` backup yourself. Saved data lives in the browser
(localStorage and IndexedDB), so a `.prism` backup is recommended.

Verification: 126 Core tests, 236 coding-pack battery tests, 25
cross-pack tests across the five packs, 44 coding probes, 20 assembly
probes plus 12 DOM simulation tests, real-Chromium end-to-end tests
(23 + 19), and 7 migration and backup round-trip tests all pass.

## Known Limitations

ComfyPrism is not an LLM, and v1.1 does not change that. Please expect:

- It cannot answer facts that are not in the loaded pack, and it never connects to the internet, so current information is out of reach. In Core only mode it does not answer factual questions at all
- Complex paraphrase, long-document reading, and free multi-step reasoning are weak points
- App assembly covers CRUD-shaped apps. The set of feature parts is a closed set on the Core side, so a pack alone cannot add new part types
- Unknown large specifications, such as legal-move judging for shogi, are beyond it. It explicitly says they are unsupported rather than faking an implementation
- Code generation is declarative patterns plus assembly, not free program synthesis
- Saved data lives in the browser. Without a `.prism` backup, clearing browser data loses chats, settings, learned facts, and imported packs

## License

MIT. See [LICENSE](LICENSE).
