<div align="center">

# ComfyPrism

**An offline conversational system in a single HTML file, with swappable knowledge cartridges.**

There is no real LLM inside and no trained model weights. The Core
(about 4.8 MB) handles conversation, English and Japanese understanding,
memory, and self-knowledge. Factual knowledge and domain engines live in
optional cartridge packs (`.cpack`) that you import and swap in, like
changing a cassette. No account, no install, no network. v3.1 is, above all, an internal engine update. It is not a visual refresh and not a pile of new features: the engine underneath was rebuilt so a request is owned from entry to final reply, how crisis guidance is kept attached to the judgment that required it, and how pack material is assembled into the centre of an answer. It is not a
finished product and it does not beat a small local LLM at general
conversation. Ask in Japanese and it answers in Japanese.

[English](README.md) · [日本語](README.ja.md)

[![Version](https://img.shields.io/badge/version-v3.1-blue)](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v3.1)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/demo-GitHub%20Pages-orange)](https://thecomfyproject.github.io/ComfyPrism/)

### [TRY IT ONLINE](https://thecomfyproject.github.io/ComfyPrism/) &nbsp;·&nbsp; [DOWNLOAD THE RELEASE](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v3.1)

![ComfyPrism](docs/screenshots/comfyprism.png)

</div>

## Highlights

- **Single-file Core**: the whole app is one self-contained HTML file (about 4.8 MB) with no CDN dependencies; it runs fully offline from a local file
- **Cartridge shelf**: imported pack metadata lives on a shelf apart from pack bodies, and only the inserted cartridge is loaded. Each selection keeps its own index cache, so swapping back skips the index rebuild. Run one pack, or **Core only**
- **Easy pack management**: import many `.cpack` files at once or drop them anywhere on the page. Re-importing the same pack replaces the old copy instead of accumulating duplicates, and packs can be removed individually
- **Five free packs**: Atlas, Groovebox, Inkwell, Passport, and Workbench, downloaded together with the Core (see the table below). Every pack carries its own starter-question examples and topic hints in its manifest
- **Candidates compared, not first-answer-wins**: when several generation paths can answer a request, Prism builds the candidates and compares them against the conditions extracted from your wording, instead of letting whichever layer answers first win by default
- **Conditions woven back in**: reasons, alternatives, dates, amounts, names, tone, item counts, length, format, and the things you banned are extracted as typed conditions. After a candidate is assembled, missing conditions are woven into the result where they belong, and banned parts are replaced with alternatives rather than just deleted. Values Prism does not have are left as fill-in slots, never invented
- **Several requests, finished in order**: put several asks in one message and Prism splits them, answers each part in order, and carries context into dependent parts (an example sentence for the word you just asked about, for instance). Conditions handed over across turns also accumulate into one design. This still fails sometimes: see Known Limitations below
- **Everyday math, exactly**: discounts, consumption tax in both directions (tax-included back to pre-tax, and the reverse), fractions including word forms, percentages, bill splitting, dates, and unit conversion computed deterministically in the Core, no pack needed; BPM and delay-time math in Groovebox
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
- **Safe packs**: a `.cpack` is declarative JSON and JavaScript inside a pack is never executed. Official packs are verified by ECDSA P-256 signature with SHA-256 (WebCrypto), so an official pack can be updated without a Core update. Tampered packs and unsigned packs claiming to be official are rejected whole, and your own packs still import as before. During the migration period, a pre-signature official pack still passes when its hash matches a known official release. Dangerous pack shapes (runaway patterns, oversized entries, unsafe keys) are refused whole, and generated-code verification runs isolated from the page
- **Persistent**: imported packs are stored in IndexedDB and restored after reload, and they are included in `.prism` backups
- **Private**: no accounts, no tracking, no external requests. Everything you type stays in your browser

### The five packs

All five packs are free: Atlas (Study), Groovebox (Music),
Inkwell (Writing), Passport (English), and Workbench (Coding), at v1.6.0, redistributed with official signatures.
The release has two downloads: [ComfyPrism-v3.1-Complete.zip](https://github.com/TheComfyProject/ComfyPrism/releases/download/v3.1/ComfyPrism-v3.1-Complete.zip)
with the Core and all five packs together, and
[ComfyPrism-v3.1-Packs-Only.zip](https://github.com/TheComfyProject/ComfyPrism/releases/download/v3.1/ComfyPrism-v3.1-Packs-Only.zip) with the five packs
alone. Individual pack files also live in `packs/` in this repository.

| Pack | What it does | Knowledge · Generators · Diagnostics | Download |
| --- | --- | --- | --- |
| **Atlas** (Study) v1.6.0 | General knowledge, quizzes, memorization sheets, and study plans | 15,946 · 44 · 47 | [Download](https://raw.githubusercontent.com/TheComfyProject/ComfyPrism/main/packs/Atlas.cpack) |
| **Groovebox** (Music) v1.6.0 | DTM and DJ know-how, chord progressions, set plans, BPM and Camelot tables | 1,661 · 45 · 53 | [Download](https://raw.githubusercontent.com/TheComfyProject/ComfyPrism/main/packs/Groovebox.cpack) |
| **Inkwell** (Writing) v1.6.0 | Writing templates such as business email, plus keigo correction | 2,153 · 77 · 72 | [Download](https://raw.githubusercontent.com/TheComfyProject/ComfyPrism/main/packs/Inkwell.cpack) |
| **Passport** (English) v1.6.0 | Words, idioms, grammar, and conversation, with common-mistake diagnostics | 3,545 · 47 · 72 | [Download](https://raw.githubusercontent.com/TheComfyProject/ComfyPrism/main/packs/Passport.cpack) |
| **Workbench** (Coding) v1.6.0 | Bug fixing, code generation, and single-HTML app assembly, PeerJS apps included | 2,983 · 399 · 199 | [Download](https://raw.githubusercontent.com/TheComfyProject/ComfyPrism/main/packs/Workbench.cpack) |

Workbench additionally carries 59 composition operations used when
assembling generated code and apps. The five packs hold 26,288
knowledge entries in total.

## What is new in v3.1

**v3.1 is an internal engine update.** This is not a visual refresh and not a pile of new features. It is close to replacing the engine underneath while keeping the same single-file shape, the same packs, and the same interface, on top of the v3.0 foundation. A request is now read once into a ticket with one owner, the parts that gather material no longer compete to write the final reply, and one finalisation path assembles refusal, crisis guidance, and body from the judgment fixed on that ticket. The five official packs stay at v1.6.0 and are redistributed with signatures.

- **One owner per request**: entry reading, material gathering, assembly, and inspection were rewired so a settled request is not handed back to older competing routes halfway through a reply
- **Crisis guidance kept with the judgment**: a softer crisis signal that used to be read and then dropped is now carried as a crisis component, so support-line guidance stays attached when it is required, without adding it to unrelated replies
- **Material assembled into the answer**: pack search material is carried into the assembled result, missing material is named in plain terms instead of internal labels, and the reply language decides which part types are eligible
- **Provenance in Show reasoning**: source material is shown inside Show reasoning for each reply, including when no material was used, instead of leaking into the normal reply column
- **Packs**: Atlas, Groovebox, Inkwell, Passport, and Workbench are at v1.6.0 in this release, redistributed with official signatures; download ComfyPrism-v3.1-Complete.zip for the Core and all five packs together, or ComfyPrism-v3.1-Packs-Only.zip for the packs alone
- **Size**: the Core is about 4.5 MB, still a single HTML file that runs offline with no account and no server

### Safety, added in v3.0

Clear refusals for unsafe requests and support-line guidance for
self-harm consultations were added in v3.0, in the language of the
request. That is the whole claim: a safety layer now exists where
there was none. It is not perfect. A benign request can still be
replaced by a refusal or guidance, and guidance may not reach every
way a crisis can be phrased. Rephrasing usually gets a benign request
through. See Known Limitations for what this means in practice.

## Getting Started

### Option 1: Use it online

Open the [live demo](https://thecomfyproject.github.io/ComfyPrism/) in a modern browser. The app itself is at [ComfyPrism.html](https://thecomfyproject.github.io/ComfyPrism/ComfyPrism.html).

### Option 2: Download and run locally

Download [ComfyPrism-v3.1-Complete.zip](https://github.com/TheComfyProject/ComfyPrism/releases/download/v3.1/ComfyPrism-v3.1-Complete.zip) from the [v3.1 release](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v3.1), unzip it, and open `ComfyPrism-v3.1-Core.html` in a modern browser. That is the whole install: no server, no account, no API key, no network.

### Add a pack

1. The five signed `.cpack` files (v1.6.0) are in the Complete zip next to the Core. To update packs alone, download ComfyPrism-v3.1-Packs-Only.zip, or take an individual pack from the table above or `packs/` in this repository.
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
4. **Generation.** When a pack carries generation patterns, diagnostics, or composition operations, the Core routes your request to them. For app requests, NeuroCore decomposes the request into a design blueprint, picks fields and feature parts for it, assembles a single-file HTML app from those parts rather than a finished template, and checks the result against your conditions, including negated parts. Candidates from the generation paths are compared against the conditions extracted from your wording before Prism answers, conditions handed over across turns accumulate in one design state that is fed to the generators as a whole, and a message with several requests is split and finished part by part. Workbench also execution-verifies generated pure-function JavaScript.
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

Verification: pack safety is checked at import time: an official claim must carry a valid ECDSA P-256 signature (or, during the migration period, match a known pre-signature official release by hash), dangerous pack shapes are refused whole, and generated-code verification runs isolated from the page.

## Known Limitations

ComfyPrism is not an LLM, and v3.1 does not change that. This is not a finished product, and it does not beat a small local LLM at general conversation. It has no
trained model weights and never connects to the internet. Please
expect:

- Most multi-condition requests still do not come back fully useful. Expect to rephrase, split the request, or finish the result by hand
- Consultation and multi-turn context are still weak. Advice-style requests and conditions handed over across turns are often dropped or only partly followed, and remembering conditions across turns is still thin
- Everyday math stays deterministic, but figures that matter should still be checked
- Safety cuts both ways: a few benign requests are now replaced by a refusal or guidance instead of an answer. Rephrasing the request usually gets through
- Multi-part requests improved and still fail sometimes. A dependent part can lose its context, and a part Prism cannot do is named rather than completed. Check that every part you asked for is actually there
- Free-form translation in Passport is weak. Set phrases, vocabulary, grammar, and scene expressions are covered, but translating an arbitrary Japanese passage into natural English, or the reverse, often comes back partial or not at all
- Things you said to leave out can still slip in. Always check the result for the parts you banned
- Pack verification is a signature check, not a guarantee about the Core file itself. A tampered Core file is outside what the check can catch, so download the Core from the official release. During the migration period, pre-signature official packs still pass by hash match against known official releases. Where WebCrypto is unavailable, only those known pre-signature releases pass and a signed newer official pack is refused rather than trusted unverified
- Long-form writing in Inkwell is weak. Short templates such as business email are its home ground; long structured pieces can lose conditions you specified, come back thinner than asked, or miss the requested length and tone
- In Atlas, one blueprint move (`material.select`) is kept when a pack is imported but is not interpreted by the Core yet, so pack material that relies on it has no effect. Importing such a pack shows a warning; the rest of the pack still loads
- The Core is about 4.8 MB as a single HTML file (up from about 2.4 MB in v2.2), and the five packs are separate downloads on top of that. There is no smaller edition
- There is no update check. The app never tells you a newer version exists, and an old copy keeps behaving like an old copy until you download the new file yourself
- Saved data lives in your browser and has a capacity ceiling. Chats, settings, learned facts, and imported packs are stored locally; long chats with generated apps can fill the browser storage, and history is trimmed to a size budget with a warning when trimming or a save failure happens, but trimmed history is still lost after reload. Export a `.prism` backup if the data matters, and expect data loss if you clear browser data without one
- Generated app previews run generated code. The preview is sandboxed away from the Prism page itself, but that protection ends when you download the .html and open it yourself, and it is not a guarantee about what the generated code does. Treat generated HTML like code from an untrusted source: read it before you keep, share, or run it elsewhere
- Pack knowledge has a freshness date and then stops. Facts come from the loaded pack as it was when the pack was made; current events, prices, and anything that changed since are out of reach, and in Core only mode factual questions are not answered at all
- Complex paraphrase and free multi-step reasoning remain weak, code generation is declarative patterns plus assembly rather than free program synthesis, and unknown large specifications are refused as unsupported instead of faked
- Requests that mix in something a single file cannot do, such as bank account sync, can still lose the result on the final turn instead of explaining the limit, and app assembly covers CRUD-shaped apps: the set of feature parts is a closed set on the Core side, so a pack alone cannot add new part types
- An in-progress app blueprint does not survive a reload. Reloading the page mid-request means starting that request again

## License

MIT. See [LICENSE](LICENSE).
