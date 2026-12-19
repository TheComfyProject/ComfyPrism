<div align="center">

# ComfyPrism

**An offline conversational system in a single HTML file, with swappable knowledge cartridges.**

There is no real LLM inside and no trained model weights. The Core
(about 2.3 MB) handles conversation, English and Japanese understanding,
memory, and self-knowledge. Factual knowledge and domain engines live in
optional cartridge packs (`.cpack`) that you import and swap in, like
changing a cassette. No account, no install, no network. New in v2.1,
generation candidates are compared against the conditions in your
request before Prism answers, and conditions you hand over across turns
are kept together and fed to the generators as one design. Ask in
Japanese and it answers in Japanese.

[English](README.md) · [日本語](README.ja.md)

[![Version](https://img.shields.io/badge/version-v2.1-blue)](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v2.1)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/demo-GitHub%20Pages-orange)](https://thecomfyproject.github.io/ComfyPrism/)

### [TRY IT ONLINE](https://thecomfyproject.github.io/ComfyPrism/) &nbsp;·&nbsp; [DOWNLOAD THE RELEASE](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v2.1)

![ComfyPrism](docs/screenshots/comfyprism.png)

</div>

## Highlights

- **Single-file Core**: the whole app is one self-contained HTML file (about 2.3 MB) with no CDN dependencies; it runs fully offline from a local file
- **Cartridge shelf**: imported pack metadata lives on a shelf apart from pack bodies, and only the inserted cartridge is loaded. Each selection keeps its own index cache, so swapping back skips the index rebuild. Run one pack, or **Core only**
- **Easy pack management**: import many `.cpack` files at once or drop them anywhere on the page. Re-importing the same pack replaces the old copy instead of accumulating duplicates, and packs can be removed individually
- **Five free packs**: Workbench, Inkwell, Passport, Groovebox, and Atlas, downloaded together with the Core (see the table below). Every pack carries its own starter-question examples and topic hints in its manifest
- **Candidates compared, not first-answer-wins**: when several generation paths can answer a request, Prism builds the candidates and compares them against the conditions extracted from your wording, instead of letting whichever layer answers first win by default
- **Conditions woven back in**: reasons, alternatives, dates, amounts, names, tone, item counts, length, format, and the things you banned are extracted as typed conditions. After a candidate is assembled, missing conditions are woven into the result where they belong, and banned parts are replaced with alternatives rather than just deleted. Values Prism does not have are left as fill-in slots, never invented
- **Build across turns, honestly bounded**: name the thing first, add fields and conditions later, and finish with a short reply, and the accumulated conditions are assembled into the result. This still fails often: see the measured comparison and Known Limitations below
- **Everyday math, exactly**: discounts, consumption tax, bill splitting, dates, and unit conversion computed deterministically in the Core, no pack needed; BPM and delay-time math in Groovebox
- **Drop a file, ask about it**: txt / md / csv / json files can be dropped on the page for an extractive summary, a search, or a CSV total, fully offline
- **Make your own cartridge**: a template pack and an authoring guide (English and Japanese) ship with the release; packs are declarative JSON and pack code is never executed
- **Guided first questions**: the empty state shows starter questions for the inserted cartridge. When a question cannot be answered, Prism suggests the shelf pack that covers it and offers to insert it and ask again
- **Provenance**: factual answers show a Source chip naming the pack and entry, and tapping it opens the actual knowledge entry. Generated code shows which pack generated it
- **Generated app preview**: HTML code blocks gain a sandboxed Preview and a Download .html button, so Workbench apps can be tried and kept without leaving the chat. Follow-ups like "add dark mode" or "remove search" edit the same assembled app spec and reassemble it
- **A Prism that grows**: questions it cannot answer collect in Settings, where you can teach the answer and have it remembered immediately. Learned and hand-added facts can be edited or deleted one by one, and exported as your own My Pack `.cpack` cartridge
- **Conversation and memory in the Core**: English and Japanese understanding, everyday conversation, and memory of facts you teach it, plus self-knowledge entries so it can talk about itself, how it works, and what it cannot do. The whole interface follows the Language setting, Japanese included
- **Honest by design**: in Core only mode it does not answer factual questions, and when the loaded pack does not contain the knowledge, it says so instead of guessing
- **Show reasoning**: turn it on and each reply shows its intent classification, search hits with scores, and reasoning steps. Nothing is faked: the panel prints the actual trace
- **Non-freezing index builds**: large cartridges build their index in chunks with a loading percentage, and switching mid-load queues safely instead of corrupting the index
- **Safe packs**: a `.cpack` is declarative JSON. JavaScript inside a pack is never executed
- **Persistent**: imported packs are stored in IndexedDB and restored after reload, and they are included in `.prism` backups
- **Private**: no accounts, no tracking, no external requests. Everything you type stays in your browser

### The five packs

All five packs are free: Workbench (Coding), Inkwell (Writing),
Passport (English), Groovebox (Music), and Atlas (Study), at v1.6.0.
The release has two downloads: [ComfyPrism-v2.1-Complete.zip](https://github.com/TheComfyProject/ComfyPrism/releases/download/v2.1/ComfyPrism-v2.1-Complete.zip)
with the Core and all five packs together, and
[ComfyPrism-v2.1-Packs-Only.zip](https://github.com/TheComfyProject/ComfyPrism/releases/download/v2.1/ComfyPrism-v2.1-Packs-Only.zip) with the five packs
alone. Individual pack files also live in `packs/` in this repository.

| Pack | What it does | Knowledge · Generators · Diagnostics | Download |
| --- | --- | --- | --- |
| **Workbench** (Coding) v1.6.0 | Bug fixing, code generation, and single-HTML app assembly, PeerJS apps included | 2,983 · 399 · 199 | [Download](https://raw.githubusercontent.com/TheComfyProject/ComfyPrism/main/packs/Workbench.cpack) |
| **Inkwell** (Writing) v1.6.0 | Writing templates such as business email, plus keigo correction | 2,153 · 77 · 72 | [Download](https://raw.githubusercontent.com/TheComfyProject/ComfyPrism/main/packs/Inkwell.cpack) |
| **Passport** (English) v1.6.0 | Words, idioms, grammar, and conversation, with common-mistake diagnostics | 3,545 · 47 · 72 | [Download](https://raw.githubusercontent.com/TheComfyProject/ComfyPrism/main/packs/Passport.cpack) |
| **Groovebox** (Music) v1.6.0 | DTM and DJ know-how, chord progressions, set plans, BPM and Camelot tables | 1,661 · 45 · 53 | [Download](https://raw.githubusercontent.com/TheComfyProject/ComfyPrism/main/packs/Groovebox.cpack) |
| **Atlas** (Study) v1.6.0 | General knowledge, quizzes, memorization sheets, and study plans | 15,946 · 44 · 47 | [Download](https://raw.githubusercontent.com/TheComfyProject/ComfyPrism/main/packs/Atlas.cpack) |

Workbench additionally carries 59 composition operations used when
assembling generated code and apps. The five packs hold 26,288
knowledge entries in total.

## What is new in v2.1

The visible change is small; the change underneath is how an answer
gets chosen and how conditions survive across turns. Until v2.0,
generation layers answered in a fixed order and the first one to speak
won, and each layer mostly saw only your latest message. In v2.1,
candidates from the generation paths are compared against the
conditions in your request before Prism answers, missing conditions
are woven into the assembled result, parts you banned are blocked or
replaced with alternatives, and conditions handed over little by
little — including ones you asked it to remember — accumulate in one
design state that is fed to the generators as a whole. This is a
mechanism release, not a capability jump: on unseen multi-turn
requests the useful rate is still low, and the comparison below prints
the measured numbers as they are, including the parts that got worse.

- **Arbitration between generation candidates**: app assembly, writing, English, music, and study generation paths now produce candidates that are inspected against typed conditions extracted from your wording, and the winner is picked by condition coverage rather than by layer order
- **Finishing pass**: after assembly, each condition is checked against the actual text or app. Missing conditions are woven in where they belong, forbidden parts are replaced with alternatives, and a completion that would thin out the existing text is rolled back
- **One design state for split and remembered conditions**: conditions given across turns, and conditions you explicitly asked Prism to remember, accumulate in a single design state. The generators receive the whole design, not just your last message, and earlier conditions are kept through follow-up edits
- **Packs**: Workbench, Inkwell, Passport, Groovebox, and Atlas are at v1.6.0 in this release; download ComfyPrism-v2.1-Complete.zip for the Core and all five packs together, or ComfyPrism-v2.1-Packs-Only.zip for the packs alone
- **Size**: the Core grew from about 1.6 MB in v2.0 to about 2.3 MB in v2.1, still a single HTML file that runs offline with no account and no server, with the same pack-swapping cartridge design

### Head-to-head against v2.0, measured on unseen requests

120 multi-turn requests that the implementation had never seen were
given to both versions under identical conditions — the same prompts
and the same five pack files on both sides — and each answer was
judged by how many of the conditions in the request it actually met.
"Useful" means the result was usable as it came back, "partial" means
some conditions were met and some were not, and "unknown" means no
usable result came back at all. This is not a third-party benchmark;
the requests were written during development. One condition is worth
stating plainly: both versions ran with the same five pack files used
for this measurement, which are not the pack files originally shipped
with v2.0, so the comparison isolates the Core change under identical
pack conditions rather than reproducing v2.0 exactly as it was
downloaded.

| 120 unseen requests (330 conditions, 120 forbidden checks) | v2.0 | v2.1 |
| --- | --- | --- |
| Conditions met | 51 / 330 (15.5%) | 69 / 330 (20.9%) |
| Forbidden-condition violations | 17 / 120 | 21 / 120 |
| Useful | 2 / 120 | 3 / 120 |
| Partial | 38 / 120 | 58 / 120 |
| Unknown | 80 / 120 | 59 / 120 |

Read that table whole: more conditions are met and fewer requests
come back unknown, but useful answers are still rare (2 to 3 of 120),
and forbidden-condition violations went up, from 17 to 21. Things you
said to leave out can still slip in, slightly more often than in v2.0
on this set.

By pack, conditions met (v2.0 → v2.1) and forbidden violations
(v2.0 → v2.1):

| Pack | Conditions met | Forbidden violations |
| --- | --- | --- |
| Workbench (coding) | 19 → 19 / 75 | 2 → 2 |
| Inkwell (writing) | 14 → 19 / 63 | 7 → 6 |
| Passport (English) | 9 → 11 / 64 | 0 → 3 |
| Groovebox (music) | 5 → 10 / 66 | 5 → 5 |
| Atlas (study) | 4 → 10 / 62 | 3 → 5 |

By request type, conditions met (v2.0 → v2.1):

| Request type | Conditions met |
| --- | --- |
| Many conditions at once | 16 → 20 / 88 |
| Details given little by little (split) | 8 → 7 / 63 |
| Follow-up edits (revise) | 7 → 10 / 37 |
| Things to leave out (negation) | 7 → 12 / 38 |
| Remember an earlier condition (retention) | 3 → 7 / 36 |
| Out-of-scope requests | 3 → 10 / 30 |
| Requests on a strong dedicated path | 7 → 3 / 38 |

Two of those rows went down. Split requests — handing over the
details little by little and finishing with a short go-ahead — are
still a weak spot (8 → 7 of 63 conditions), and requests that v2.0
already handled through a strong dedicated path got worse (7 → 3 of
38). English also stays weak: Passport met only 11 of 64 conditions,
and its forbidden violations rose from 0 to 3. Retention is the row
that moved most clearly in v2.1's favour on this set (3 → 7 of 36),
which matches what the design-state change was built for, but 7 of 36
is still low in absolute terms.

See Known Limitations for what this means in practice.

## Getting Started

### Option 1: Use it online

Open the [live demo](https://thecomfyproject.github.io/ComfyPrism/) in a modern browser. The app itself is at [ComfyPrism.html](https://thecomfyproject.github.io/ComfyPrism/ComfyPrism.html).

### Option 2: Download and run locally

Download [ComfyPrism-v2.1-Complete.zip](https://github.com/TheComfyProject/ComfyPrism/releases/download/v2.1/ComfyPrism-v2.1-Complete.zip) from the [v2.1 release](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v2.1), unzip it, and open `ComfyPrism-v2.1-Core.html` in a modern browser. That is the whole install: no server, no account, no API key, no network.

### Add a pack

1. The five `.cpack` files (v1.6.0) are in the Complete zip next to the Core. To update packs alone, download ComfyPrism-v2.1-Packs-Only.zip, or take an individual pack from the table above or `packs/` in this repository.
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
- Build across turns (Workbench): "I want a household budget app" → "Fields: category, amount, and memo" → "Monthly totals, and no login" → "go ahead"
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
4. **Generation.** When a pack carries generation patterns, diagnostics, or composition operations, the Core routes your request to them. For app requests, NeuroCore decomposes the request into a design blueprint, picks fields and feature parts for it, assembles a single-file HTML app from those parts rather than a finished template, and checks the result against your conditions, including negated parts. In v2.1, candidates from the generation paths are compared against the conditions extracted from your wording before Prism answers, and conditions handed over across turns accumulate in one design state that is fed to the generators as a whole. Workbench also execution-verifies generated pure-function JavaScript.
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

Verification: the head-to-head comparison against v2.0 above is the current measurement, printed with the parts that got worse included.

## Known Limitations

ComfyPrism is not an LLM, and v2.1 does not change that. It has no
trained model weights and never connects to the internet. Please
expect:

- Most multi-condition requests still do not come back fully useful. On the 120 unseen multi-turn requests in the comparison above, v2.1 scored useful on 3, partial on 58, and unknown on 59. Partial means some of your conditions were met and some were not; unknown means it could not produce a usable result at all. Expect to rephrase, split the request, or finish the result by hand
- Split requests are a known weak spot. If you hand over the details little by little and finish with a short go-ahead, the final confirmation can still fail to assemble the finished thing and return a plan, a question back, or an honest unknown instead (8 → 7 of 63 conditions against v2.0 on the set above, i.e. no improvement)
- Remembering conditions across turns improved but is still weak. When you state a condition early and expect it to hold later, it is often dropped (7 of 36 retention conditions met on the set above)
- English requests are weaker than Japanese ones, and free-form translation in Passport is weak. Set phrases, vocabulary, grammar, and scene expressions are covered, but translating an arbitrary Japanese passage into natural English, or the reverse, often comes back partial or not at all (11 of 64 English conditions met on the set above)
- Things you said to leave out can still slip in, and on the set above this got slightly worse than v2.0 (forbidden violations 17 → 21 of 120 checks). Always check the result for the parts you banned
- Requests that v2.0 handled through a strong dedicated path can come back worse in v2.1 (7 → 3 of 38 conditions on the set above). If a simple, standard request regresses, that is a known cost of the new candidate comparison, not your mistake
- Long-form writing in Inkwell is weak. Short templates such as business email are its home ground; long structured pieces can lose conditions you specified, come back thinner than asked, or miss the requested length and tone
- In Atlas, one blueprint move (`material.select`) is kept when a pack is imported but is not interpreted by the Core yet, so pack material that relies on it has no effect. Importing such a pack shows a warning; the rest of the pack still loads
- The Core is about 2.3 MB as a single HTML file, up from about 1.6 MB in v2.0, and the five packs are separate downloads on top of that. There is no smaller edition
- There is no update check. The app never tells you a newer version exists, and an old copy keeps behaving like an old copy until you download the new file yourself
- Saved data lives in your browser and has a capacity ceiling. Chats, settings, learned facts, and imported packs are stored locally; long chats with generated apps can fill the browser storage, and history is trimmed to a size budget with a warning when trimming or a save failure happens, but trimmed history is still lost after reload. Export a `.prism` backup if the data matters, and expect data loss if you clear browser data without one
- Generated app previews run generated code. The preview is sandboxed away from the Prism page itself, but that protection ends when you download the .html and open it yourself, and it is not a guarantee about what the generated code does. Treat generated HTML like code from an untrusted source: read it before you keep, share, or run it elsewhere
- Pack knowledge has a freshness date and then stops. Facts come from the loaded pack as it was when the pack was made; current events, prices, and anything that changed since are out of reach, and in Core only mode factual questions are not answered at all
- Complex paraphrase and free multi-step reasoning remain weak, code generation is declarative patterns plus assembly rather than free program synthesis, and unknown large specifications are refused as unsupported instead of faked
- Requests that mix in something a single file cannot do, such as bank account sync, can still lose the result on the final turn instead of explaining the limit, and app assembly covers CRUD-shaped apps: the set of feature parts is a closed set on the Core side, so a pack alone cannot add new part types
- An in-progress app blueprint does not survive a reload. Reloading the page mid-request means starting that request again

## License

MIT. See [LICENSE](LICENSE).
