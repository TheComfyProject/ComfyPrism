<div align="center">

# ComfyPrism

**An offline conversational system in a single HTML file, with swappable knowledge cartridges.**

There is no real LLM inside and no trained model weights. The Core
(about 757 KB) handles conversation, English and Japanese understanding,
memory, and self-knowledge. Factual knowledge and domain engines live in
optional cartridge packs (`.cpack`) that you import and swap in, like
changing a cassette. No account, no install, no network. Ask in Japanese
and it answers in Japanese.

[English](README.md) · [日本語](README.ja.md)

[![Version](https://img.shields.io/badge/version-v1.2-blue)](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.2)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/demo-GitHub%20Pages-orange)](https://thecomfyproject.github.io/ComfyPrism/)

### [TRY IT ONLINE](https://thecomfyproject.github.io/ComfyPrism/) &nbsp;·&nbsp; [DOWNLOAD THE RELEASE](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.2)

![ComfyPrism](docs/screenshots/comfyprism.png)

</div>

## Highlights

- **Single-file Core**: the whole app is one self-contained HTML file (about 757 KB) with no CDN dependencies; it runs fully offline from a local file
- **Cartridge shelf**: imported pack metadata lives on a shelf apart from pack bodies, and only the inserted cartridge is loaded. Each selection keeps its own index cache, so swapping back skips the index rebuild. Run one pack, or **Core only**
- **Easy pack management**: import many `.cpack` files at once or drop them anywhere on the page. Re-importing the same pack replaces the old copy instead of accumulating duplicates, and packs can be removed individually
- **Five free packs, now v1.2.0**, with 26,288 knowledge entries in total: Workbench, Inkwell, Passport, Groovebox, and Atlas (see the table below). Every pack carries its own starter-question examples and topic hints in its manifest
- **First-contact accuracy**: a 200-question battery of phrasings no existing test uses, scored as correct / honest unknown / wrong with wrong counted worst, went from 38.0% correct, 42.0% unknown, 20.0% wrong on v1.1 to 99.5% correct, 0.5% unknown, 0% wrong on v1.2 — after the failures that battery exposed were fixed, so that second number is not held-out. A first held-out round on 60 fresh questions scored 50.0% correct, 36.7% unknown, 13.3% wrong; the standard classes it exposed were fixed, and a second held-out round is reported in the measurement section below
- **Everyday math, exactly**: discounts, consumption tax, bill splitting, dates, and unit conversion computed deterministically in the Core, no pack needed; BPM and delay-time math in Groovebox
- **Drop a file, ask about it**: txt / md / csv / json files can be dropped on the page for an extractive summary, a search, or a CSV total, fully offline
- **Make your own cartridge**: a template pack and an authoring guide (English and Japanese) ship with the release; packs are declarative JSON and pack code is never executed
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

### Measured on questions it has never seen

Existing test suites only prove Prism answers phrasings it was built
for, so v1.2 was gated on a first-contact battery: 200 questions that
appear in no existing test, scored as correct, honest "I don't know",
or wrong — with a confident wrong answer counted as the worst outcome.
v1.1 scored 38.0% correct, 42.0% unknown, 20.0% wrong. The failures
that battery exposed were then fixed, and v1.2 scores 99.5% correct,
0.5% unknown, 0% wrong on the same battery. That second number is
**not** held-out, because the battery items themselves drove the
fixes. So the next measurement was held out for real: a first
held-out round of 60 fresh questions, written after those fixes,
scored 50.0% correct, 36.7% unknown, 13.3% wrong. That is the
honest first-contact number, and it exposed standard classes of
phrasing that were then fixed in turn. A second held-out round on
another fresh set of 60 scored 45.0% correct, 38.3% unknown, 16.7%
wrong. Across both held-out rounds combined (120 fresh questions in
total), the honest first-contact score is 47.5% correct, 37.5%
unknown, 15.0% wrong; the standard classes the second round exposed
were fixed after that measurement. The battery lives in
[`tools/probe_firstlook.mjs`](tools/probe_firstlook.mjs) and can be
re-run; counterexample phrasings are welcome as issues.

### The five packs

All packs are free. Download them one by one below, get
[ComfyPrism.zip](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.2/ComfyPrism.zip) with the Core and all five packs
together, or browse `packs/` in this repository.

| Pack | What it does | Knowledge · Generators · Diagnostics | Download |
| --- | --- | --- | --- |
| **Workbench** (Coding) v1.2.0 | Bug fixing, code generation, and single-HTML app assembly, PeerJS apps included | 2,983 · 399 · 199 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.2/Workbench.cpack) |
| **Inkwell** (Writing) v1.2.0 | Writing templates such as business email, plus keigo correction | 2,153 · 77 · 72 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.2/Inkwell.cpack) |
| **Passport** (English) v1.2.0 | Words, idioms, grammar, and conversation, with common-mistake diagnostics | 3,545 · 47 · 72 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.2/Passport.cpack) |
| **Groovebox** (Music) v1.2.0 | DTM and DJ know-how, chord progressions, set plans, BPM and Camelot tables | 1,661 · 45 · 53 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.2/Groovebox.cpack) |
| **Atlas** (Study) v1.2.0 | General knowledge, quizzes, memorization sheets, and study plans | 15,946 · 44 · 47 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.2/Atlas.cpack) |

Workbench additionally carries 59 composition operations used when
assembling generated code and apps.

## What is new in v1.2

The first question you ask it, phrased your way: v1.2 goes after
unseen phrasings, the confident wrong answers they used to produce,
and the everyday questions a small offline system should simply get
right.

- **First-contact probe battery**: a new battery of 200 questions that appear in no existing test measures correct answers, honest unknowns, and wrong answers separately, with a confident wrong answer counted as the worst outcome. v1.1 scored 38.0% correct, 42.0% unknown, and 20.0% wrong; after the failures it exposed were fixed, v1.2 scores 99.5% correct, 0.5% unknown, and 0% wrong on the same battery, which is therefore not a held-out number. A first held-out round on 60 fresh questions scored 50.0% correct, 36.7% unknown, and 13.3% wrong; the standard classes it exposed were fixed, and the second held-out round is reported in the measurement section above
- **Fewer confident wrong answers**: intent routing absorbs question forms such as 「には？」「ちょうだい」「何のため」「どうすればいい？」 and 「コツは？」, domain synonym expansion covers pairs like 重複/ユニーク and つなぎ/ミックス, and generation patterns check slot consistency before answering, so a request that specifies POST no longer returns GET code; when the specified slots do not match, Prism says it does not know or asks back instead of emitting the wrong thing
- **Practical calculation in the Core**: percentages, discounts, consumption tax, and bill splitting (「1000円の3割引」「3人で割ると」), dates (「来週の月曜は何日」「30日後」「今年あと何日」), and unit conversion (km/mile, kg/lb, ℃/℉, MB/GB) are computed deterministically with tests, no pack required. Groovebox adds music calculation: seconds from BPM and bar count, and delay times including dotted eighths
- **Conversation context**: 「さっき何の話してたっけ」 answers with a summary of the recent topic, follow-ups such as 「もっと詳しく」「例ちょうだい」 and 「それの反対は？」 continue from the previous exchange, everyday updates such as 「明日テストなんだよね」 are received as conversation rather than misread as a question, and tone stays consistent within a reply
- **Pack staples filled in**: the five cartridges gain the standard questions people ask first, including array deduplication, fetch POST, CSS centering, SQL counts, and phone-number regular expressions in Workbench; scene expressions such as 「承知しました」「お先に失礼します」 and the present perfect in Passport; kick/bass overlap, track transitions, and what sidechain is for in Groovebox; and request templates such as deadline-extension email in Inkwell. All five packs are now v1.2.0, with 26,288 knowledge entries in total
- **File reading**: drop a txt, md, csv, or json file on Prism and ask it to summarize the file, find what it says about a topic, or total a CSV column. Summaries are extractive, search runs over the dropped file, and everything stays offline in the browser; the file is not uploaded anywhere
- **Pack authoring kit**: a template `.cpack` and a step-by-step guide (English and Japanese) now ship with the release, so anyone can build a cartridge for their own domain and share it as one file. Packs remain declarative JSON and pack code is never executed, and the import result shows how many entries, patterns, and diagnostics were accepted

## Getting Started

### Option 1: Use it online

Open the [live demo](https://thecomfyproject.github.io/ComfyPrism/) in a modern browser. The app itself is at [ComfyPrism.html](https://thecomfyproject.github.io/ComfyPrism/ComfyPrism.html).

### Option 2: Download and run locally

Download `ComfyPrism_v1.2.html` from the [v1.2 release](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.2) and open it in a modern browser. That is the whole install: no server, no account, no API key, no network.

### Add a pack

1. Download a `.cpack` file from the table above, from `packs/` in this repository, or from the v1.2 release assets.
2. In the app, open **Select pack** at the bottom and import the `.cpack` file. You can import several at once, or drop `.cpack` files anywhere on the page. Re-importing a pack you already have replaces it with the new copy.
3. Select the pack to use it, or choose **Core only** for conversation and memory without factual answers.

Imported packs are stored in IndexedDB, so they are still there after a
reload. A `.prism` backup includes your packs, so export one if you want
your data to survive clearing browser data or moving to another machine.

Try asking, with the matching pack loaded:

- "Who are you, and how do you work?" (Core only is fine)
- 「1000円の3割引はいくら？」 (Core only)
- 「来週の月曜は何日？」 (Core only)
- "Write a function that reverses a string" (Workbench)
- "Make a household budget app with monthly charts" (Workbench)
- 「富士山の高さはどれくらい？」 (Atlas)
- 「ビジネスメールの書き出しを教えて」 (Inkwell)

### Make your own pack

A pack is one JSON file. Start from
[`docs/template.cpack`](docs/template.cpack), follow
[`docs/PACK_GUIDE.md`](docs/PACK_GUIDE.md)
([日本語版](docs/PACK_GUIDE.ja.md)), import the result, and check the
accepted counts in the import result. The full format reference is
[`packs/CPACK_FORMAT.md`](packs/CPACK_FORMAT.md). Packs are
declarative: pack code is never executed, so a pack from someone else
cannot run anything. Re-importing a pack with the same id replaces
the old copy, which is how updates land.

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
the pack. The same goes for files you drop on the page: extractive
summaries, search, and CSV totals over a dropped txt / md / csv / json
file all run inside the browser, and the file is not uploaded.

No accounts, no tracking, no analytics, no external requests. Everything
runs locally, and everything you type stays in your browser unless you
export a `.prism` backup yourself. Saved data lives in the browser
(localStorage and IndexedDB), so a `.prism` backup is recommended.

Verification: 126 Core tests, 240 coding-pack battery tests, 25
cross-pack tests across the five packs, 44 coding probes, 20 assembly
probes plus 12 DOM simulation tests, and 14 of 14 real-Chromium
end-to-end tests all pass, alongside the 200-question first-contact
battery described above.

## Known Limitations

ComfyPrism is not an LLM, and v1.2 does not change that. Please expect:

- It cannot answer facts that are not in the loaded pack, and it never connects to the internet, so current information is out of reach. In Core only mode it does not answer factual questions at all
- Complex paraphrase and free multi-step reasoning are weak points. A dropped document can be summarized extractively and searched, but long-document reading and reasoning over it remain weak
- First-contact phrasing is measured, not solved: in the first held-out round, 13.3% of questions still got a wrong answer instead of an honest unknown, which is why the standard classes it exposed were fixed and re-measured (see above)
- Pack content quality is the pack author's responsibility; answers cite the pack and entry they came from
- App assembly covers CRUD-shaped apps. The set of feature parts is a closed set on the Core side, so a pack alone cannot add new part types
- Unknown large specifications, such as legal-move judging for shogi, are beyond it. It explicitly says they are unsupported rather than faking an implementation
- Code generation is declarative patterns plus assembly, not free program synthesis
- Saved data lives in the browser. Without a `.prism` backup, clearing browser data loses chats, settings, learned facts, and imported packs

## License

MIT. See [LICENSE](LICENSE).
