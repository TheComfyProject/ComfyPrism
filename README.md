<div align="center">

# ComfyPrism

**An offline conversational system in a single HTML file, with swappable knowledge cartridges.**

There is no real LLM inside and no trained model weights. The Core
(about 581 KB) handles conversation, English and Japanese understanding,
memory, and self-knowledge. Factual knowledge and domain engines live in
optional cartridge packs (`.cpack`) that you import and swap in, like
changing a cassette. No account, no install, no network. Ask in Japanese
and it answers in Japanese.

[English](README.md) · [日本語](README.ja.md)

[![Version](https://img.shields.io/badge/version-v1.0-blue)](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.0)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/demo-GitHub%20Pages-orange)](https://thecomfyproject.github.io/ComfyPrism/)

### [TRY IT ONLINE](https://thecomfyproject.github.io/ComfyPrism/) &nbsp;·&nbsp; [DOWNLOAD THE RELEASE](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.0)

![ComfyPrism](docs/screenshots/comfyprism.png)

</div>

## Highlights

- **Single-file Core**: the whole app is one self-contained HTML file (about 581 KB) with no CDN dependencies; it runs fully offline from a local file
- **Cartridge packs**: factual knowledge and domain engines are not baked in. Import a `.cpack` file from **Select pack**, pick one pack, or run **Core only**. Swap packs to swap what it knows and what it can generate
- **Five free packs** with 26,137 knowledge entries in total: Workbench, Inkwell, Passport, Groovebox, and Atlas (see the table below)
- **Conversation and memory in the Core**: English and Japanese understanding, everyday conversation, and memory of facts you teach it, plus 40 self-knowledge entries so it can talk about itself, how it works, and what it cannot do
- **Honest by design**: in Core only mode it does not answer factual questions, and when the loaded pack does not contain the knowledge, it says so instead of guessing
- **Show reasoning**: turn it on and each reply shows its intent classification, search hits with scores, and reasoning steps. Nothing is faked: the panel prints the actual trace
- **Safe packs**: a `.cpack` is declarative JSON. JavaScript inside a pack is never executed
- **Persistent**: imported packs are stored in IndexedDB and restored after reload, and they are included in `.prism` backups
- **Private**: no accounts, no tracking, no external requests. Everything you type stays in your browser

### The five packs

All packs are free. Download them one by one below, get
[ComfyPrism.zip](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.0/ComfyPrism.zip) with the Core and all five packs
together, or browse `packs/` in this repository.

| Pack | What it does | Knowledge · Generators · Diagnostics | Download |
| --- | --- | --- | --- |
| **Workbench** (Coding) v1.0.0 | Bug fixing, code generation, and single-HTML app assembly, PeerJS apps included | 2,972 · 323 · 195 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.0/Workbench.cpack) |
| **Inkwell** (Writing) v1.0.0 | Writing templates such as business email, plus keigo correction | 2,134 · 43 · 62 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.0/Inkwell.cpack) |
| **Passport** (English) v1.0.0 | Words, idioms, grammar, and conversation, with common-mistake diagnostics | 3,494 · 34 · 62 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.0/Passport.cpack) |
| **Groovebox** (Music) v1.0.0 | DTM and DJ know-how, chord progressions, set plans, BPM and Camelot tables | 1,628 · 33 · 38 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.0/Groovebox.cpack) |
| **Atlas** (Study) v1.0.0 | General knowledge, quizzes, memorization sheets, and study plans | 15,909 · 30 · 33 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.0/Atlas.cpack) |

Workbench additionally carries 59 composition operations used when
assembling generated code and apps.

## What is new in v1.0

v1.0 is a fundamental redesign, and the previous pre-release versions have been
removed.

- **Knowledge moved out of the Core**: the old design embedded all knowledge in one large file. That design is gone. The Core is now about 581 KB and specializes in conversation, English and Japanese understanding, memory, and 40 self-knowledge entries
- **Cartridge `.cpack` packs**: factual knowledge and domain engines are supplied by optional packs that you import from **Select pack** and swap as needed. One pack is active at a time, or none in Core only mode. Packs are declarative JSON; pack JavaScript is never executed. Imported packs persist in IndexedDB across reloads and are included in `.prism` backups
- **Five packs at launch, all free**: Workbench, Inkwell, Passport, Groovebox, and Atlas, each at v1.0.0, with 26,137 knowledge entries in total
- **Workbench app assembly**: apps are assembled to your specification from 28 field types, 30 feature parts, and 18 app types into a single HTML file, instead of only filling fixed templates. Unknown app names are estimated into a generic CRUD app. PeerJS, quiz, and game apps remain template-based special cases
- **Honest Core only mode**: with no pack loaded, ComfyPrism converses and remembers, but does not pretend to know facts

## Getting Started

### Option 1: Use it online

Open the [live demo](https://thecomfyproject.github.io/ComfyPrism/) in a modern browser. The app itself is at [ComfyPrism.html](https://thecomfyproject.github.io/ComfyPrism/ComfyPrism.html).

### Option 2: Download and run locally

Download `ComfyPrism_v1.0.html` from the [v1.0 release](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.0) and open it in a modern browser. That is the whole install: no server, no account, no API key, no network.

### Add a pack

1. Download a `.cpack` file from the table above, from `packs/` in this repository, or from the v1.0 release assets.
2. In the app, open **Select pack** at the bottom and import the `.cpack` file.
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

Verification: 116 Core tests, 236 coding-pack battery tests, 25
cross-pack tests across the five packs, 20 assembly probes, 12 DOM
simulation tests, and 44 existing probes all pass.

## Known Limitations

ComfyPrism is not an LLM, and v1.0 does not change that. Please expect:

- It cannot answer facts that are not in the loaded pack, and it never connects to the internet, so current information is out of reach. In Core only mode it does not answer factual questions at all
- Complex paraphrase, long-document reading, and free multi-step reasoning are weak points
- App assembly covers CRUD-shaped apps. The set of feature parts is a closed set on the Core side, so a pack alone cannot add new part types
- Unknown large specifications, such as legal-move judging for shogi, are beyond it. It explicitly says they are unsupported rather than faking an implementation
- Code generation is declarative patterns plus assembly, not free program synthesis
- Saved data lives in the browser. Without a `.prism` backup, clearing browser data loses chats, settings, learned facts, and imported packs

## License

MIT. See [LICENSE](LICENSE).
