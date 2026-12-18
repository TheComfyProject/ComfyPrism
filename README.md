<div align="center">

# ComfyPrism

**An offline conversational system in a single HTML file, with swappable knowledge cartridges.**

There is no real LLM inside and no trained model weights. The Core
(about 1.6 MB) handles conversation, English and Japanese understanding,
memory, and self-knowledge. Factual knowledge and domain engines live in
optional cartridge packs (`.cpack`) that you import and swap in, like
changing a cassette. No account, no install, no network. New in v2.0,
NeuroCore turns an app request into a design blueprint, assembles the
app from parts, and checks it against your conditions. Ask in Japanese
and it answers in Japanese.

[English](README.md) · [日本語](README.ja.md)

[![Version](https://img.shields.io/badge/version-v2.0-blue)](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v2.0)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/demo-GitHub%20Pages-orange)](https://thecomfyproject.github.io/ComfyPrism/)

### [TRY IT ONLINE](https://thecomfyproject.github.io/ComfyPrism/) &nbsp;·&nbsp; [DOWNLOAD THE RELEASE](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v2.0)

![ComfyPrism](docs/screenshots/comfyprism.png)

</div>

## Highlights

- **Single-file Core**: the whole app is one self-contained HTML file (about 1.6 MB) with no CDN dependencies; it runs fully offline from a local file
- **Cartridge shelf**: imported pack metadata lives on a shelf apart from pack bodies, and only the inserted cartridge is loaded. Each selection keeps its own index cache, so swapping back skips the index rebuild. Run one pack, or **Core only**
- **Easy pack management**: import many `.cpack` files at once or drop them anywhere on the page. Re-importing the same pack replaces the old copy instead of accumulating duplicates, and packs can be removed individually
- **Five free packs, unchanged at v1.2.0**, with 26,288 knowledge entries in total: Workbench, Inkwell, Passport, Groovebox, and Atlas (see the table below). The packs from v1.2 load in v2.0 as they are, so there is no need to download them again. Every pack carries its own starter-question examples and topic hints in its manifest
- **NeuroCore blueprint assembly**: an app request is decomposed into a design blueprint, fields and feature parts are picked for that blueprint, and a working single-file HTML app is assembled from those parts. It is not a finished template pulled off a shelf, and after generation the result is checked against your conditions, including the things you said to leave out
- **Build an app across turns**: name the app first, add fields and conditions later, and finish with a short reply. For example: "I want a household budget app" → "Fields: category, amount, and memo" → "Monthly totals, and no login" → "go ahead" still gets you the app, and follow-up edits keep the conditions you set earlier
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

For v2.0, the public v1.2 and v2.0 releases were measured head-to-head
with identical prompts, the same packs, and blind judging (A/B
randomized per case). On a sealed set of 30 multi-turn app requests
written during v2.0 development and never seen by the implementation,
useful answers went from 2 in v1.2 to 18 in v2.0, unknown from 25 to
5, and condition coverage from 10.3% to 76.1%, with no case getting
worse (22 better, 8 tied). On a second set of 54 mixed requests (app
building, writing, English, knowledge, music, daily planning,
calculation and memory) written after the v2.0 release by someone who
had not seen either version's output, useful went from 1 to 5, partial
from 8 to 37, unknown from 45 to 12, and condition coverage from 8.1%
to 44.7%, again with no case getting worse. These are not third-party
benchmarks: the sealed set was written during v2.0 development, and
the mixed set was written after the v2.0 release.

The earlier first-contact measurement still stands. Existing test
suites only prove Prism answers phrasings it was built for, so v1.2
was gated on a first-contact battery: 200 questions that appear in no
existing test, scored as correct, honest "I don't know", or wrong —
with a confident wrong answer counted as the worst outcome. v1.1
scored 38.0% correct, 42.0% unknown, 20.0% wrong. The failures that
battery exposed were then fixed, and v1.2 scores 99.5% correct, 0.5%
unknown, 0% wrong on the same battery. That second number is **not**
held-out, because the battery items themselves drove the fixes. So the
next measurement was held out for real: a first held-out round of 60
fresh questions, written after those fixes, scored 50.0% correct,
36.7% unknown, 13.3% wrong. That is the honest first-contact number,
and it exposed standard classes of phrasing that were then fixed in
turn. A second held-out round on another fresh set of 60 scored 45.0%
correct, 38.3% unknown, 16.7% wrong. Across both held-out rounds
combined (120 fresh questions in total), the honest first-contact
score is 47.5% correct, 37.5% unknown, 15.0% wrong; the standard
classes the second round exposed were fixed after that measurement.
The battery lives in [`tools/probe_firstlook.mjs`](tools/probe_firstlook.mjs)
and can be re-run; counterexample phrasings are welcome as issues.

### The five packs

All packs are free and unchanged at v1.2.0. The packs from v1.2 are
fully compatible with v2.0 and load as they are, so if you already
have them there is no need to download them again. New here? Download
them one by one below, get
[ComfyPrism.zip](https://github.com/TheComfyProject/ComfyPrism/releases/download/v2.0/ComfyPrism.zip) with the Core and all five packs
together, or browse `packs/` in this repository.

| Pack | What it does | Knowledge · Generators · Diagnostics | Download |
| --- | --- | --- | --- |
| **Workbench** (Coding) v1.2.0 | Bug fixing, code generation, and single-HTML app assembly, PeerJS apps included | 2,983 · 399 · 199 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v2.0/Workbench.cpack) |
| **Inkwell** (Writing) v1.2.0 | Writing templates such as business email, plus keigo correction | 2,153 · 77 · 72 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v2.0/Inkwell.cpack) |
| **Passport** (English) v1.2.0 | Words, idioms, grammar, and conversation, with common-mistake diagnostics | 3,545 · 47 · 72 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v2.0/Passport.cpack) |
| **Groovebox** (Music) v1.2.0 | DTM and DJ know-how, chord progressions, set plans, BPM and Camelot tables | 1,661 · 45 · 53 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v2.0/Groovebox.cpack) |
| **Atlas** (Study) v1.2.0 | General knowledge, quizzes, memorization sheets, and study plans | 15,946 · 44 · 47 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v2.0/Atlas.cpack) |

Workbench additionally carries 59 composition operations used when
assembling generated code and apps.

## What is new in v2.0

NeuroCore: a request becomes a design blueprint, parts are assembled
to match it, and the result is checked against your conditions before
Prism answers. Building an app across several turns is the visible
change; how generation works underneath is the bigger one.

- **NeuroCore blueprint assembly**: a request is decomposed into a design blueprint, fields and feature parts are picked for it, and a working single-file HTML app is assembled from those parts. It is not a finished template pulled off a shelf. After generation, the app is checked against your conditions, and negated parts stay out: asking for no search, no saving, no dark mode, no star ratings, no charts, no CSV, or no login is checked again after generation
- **Build an app across turns**: name the app first, add fields one by one, add conditions later, and finish with a short reply like "go ahead" or 「それで」 and still get the app. For example: "I want a household budget app" → "Fields: category, amount, and memo" → "Monthly totals, and no login" → "go ahead"
- **Follow-up edits keep earlier conditions**: adding a field no longer drops your search, sort order, totals, or the things you said to leave out, and field names stay in your own words instead of falling back to placeholder labels
- **Checked in a real browser**: totals, group totals, filters, search, and sorting in generated apps are verified in a real browser during development, including add, edit, delete, and reload persistence of the generated app's data
- **Understands more phrasings than v1.2**: on the same 2,652 mechanically rephrased requests run identically on both public releases, pattern reach went from 35.2% in v1.2 to 74.5% in v2.0, with false triggers staying at 0 out of 180 in both. The battery measures whether a rephrasing reaches the same generator pattern, not answer quality, and v2.0 often answers through NeuroCore assembly instead of a pattern, which this metric does not count
- **Measured head-to-head against the public v1.2**: on a sealed set of 30 multi-turn app requests written during v2.0 development and never seen by the implementation, run with identical prompts and the same Workbench pack on both public releases and judged blind (A/B randomized per case), useful answers went from 2 to 18, unknown from 25 to 5, and condition coverage from 10.3% to 76.1%, with no case getting worse (22 better, 8 tied). On a second set of 54 mixed requests (app building, writing, English, knowledge, music, daily planning, calculation and memory) written after the v2.0 release by someone who had not seen either version's output, useful went from 1 to 5, partial from 8 to 37, unknown from 45 to 12, and condition coverage from 8.1% to 44.7%, again with no case getting worse. These are not third-party benchmarks: the sealed set was written during v2.0 development, and the mixed set was written after the v2.0 release
- **Packs unchanged and compatible**: Workbench, Inkwell, Passport, Groovebox, and Atlas stay at v1.2.0. The packs from v1.2 load in v2.0 as they are, so there is no need to download them again
- **Size**: the Core grew from about 757 KB in v1.2 to about 1.6 MB in v2.0, and is still a single HTML file that runs offline with no account and no server, with the same pack-swapping cartridge design

## Getting Started

### Option 1: Use it online

Open the [live demo](https://thecomfyproject.github.io/ComfyPrism/) in a modern browser. The app itself is at [ComfyPrism.html](https://thecomfyproject.github.io/ComfyPrism/ComfyPrism.html).

### Option 2: Download and run locally

Download `ComfyPrism_v2.0.html` from the [v2.0 release](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v2.0) and open it in a modern browser. That is the whole install: no server, no account, no API key, no network.

### Add a pack

1. Download a `.cpack` file from the table above, from `packs/` in this repository, or from the v2.0 release assets. Already have the v1.2 packs (v1.2.0)? They are unchanged and compatible, so there is no need to download them again.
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
4. **Generation.** When a pack carries generation patterns, diagnostics, or composition operations, the Core routes your request to them. For app requests, NeuroCore decomposes the request into a design blueprint, picks fields and feature parts for it, assembles a single-file HTML app from those parts rather than a finished template, and checks the result against your conditions, including negated parts. Workbench also execution-verifies generated pure-function JavaScript.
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

Verification: for v2.0, generated-app totals, group totals, filters,
search, and sorting are verified in a real browser during
development, including add, edit, delete, and reload persistence of
the generated app's data, and multi-turn app requests were measured
on the sealed set of 30 described above. The earlier 200-question
first-contact battery remains in the repository and can be re-run.

## Known Limitations

ComfyPrism is not an LLM, and v2.0 does not change that. Please expect:

- It cannot answer facts that are not in the loaded pack, and it never connects to the internet, so current information is out of reach. In Core only mode it does not answer factual questions at all
- Complex paraphrase and free multi-step reasoning are weak points. A dropped document can be summarized extractively and searched, but long-document reading and reasoning over it remain weak
- First-contact phrasing is measured, not solved: in the first held-out round, 13.3% of questions still got a wrong answer instead of an honest unknown, which is why the standard classes it exposed were fixed and re-measured (see above)
- Requests that mix in something a single file cannot do, such as bank account sync or push notifications to everyone's phone, can still lose the app on the final turn instead of explaining the limit
- Some split requests where you hand over the details little by little and finish with "leave the rest to you" still end with a plan instead of an app
- Short English confirmations like "please" after an app request can still be treated as small talk instead of a go-ahead
- A date field is sometimes dropped from a generated app, and field extraction still depends on keywords, so unusual field names may need one follow-up correction
- An in-progress app blueprint does not survive a reload. Reloading the page mid-request means starting that request again
- Pack content quality is the pack author's responsibility; answers cite the pack and entry they came from
- App assembly covers CRUD-shaped apps. The set of feature parts is a closed set on the Core side, so a pack alone cannot add new part types
- Unknown large specifications, such as legal-move judging for shogi, are beyond it. It explicitly says they are unsupported rather than faking an implementation
- Code generation is declarative patterns plus assembly, not free program synthesis
- Saved data lives in the browser. Without a `.prism` backup, clearing browser data loses chats, settings, learned facts, and imported packs

## License

MIT. See [LICENSE](LICENSE).
