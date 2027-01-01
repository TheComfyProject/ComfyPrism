
<div align="center">

# ComfyPrism

**An offline conversational system in a single HTML file, with swappable knowledge cartridges.**

There is no real LLM inside and no trained model weights. The Core
(about 6.0 MB) handles conversation, English and Japanese understanding,
memory, and self-knowledge. Factual knowledge and domain engines live in
optional cartridge packs (`.cpack`) that you import and swap in, like
changing a cassette. The downloaded Core needs no account and no server,
runs fully offline, and what you type stays in your browser. Try Online
downloads the five official packs on the first visit only, saves them in
your browser, and then runs offline in the same way. v4.0 is the release
where the pack routes for looking things up, creating from pack forms,
and checking your work are wired through to the pack engines, and where
generated apps open in a Canvas card inside the chat. The check route
reaches the pack rules, but its concrete corrections are still limited. It is not a
finished product and it does not beat a small local LLM at general
conversation. Ask in Japanese and it answers in Japanese.

[English](README.md) · [日本語](README.ja.md)

v4.0-HOTFIX is an emergency release on top of v4.0: short greetings are handled more cleanly, the ordinary reply stops when crisis guidance or a refusal is given, and an update check was added, while the HTML still says ComfyPrism v4.0 and some short inputs still do not come back cleanly. Conversation runs offline; when online, the update check reads version information once at startup and sends no conversation content.

[![Version](https://img.shields.io/badge/version-v4.0-blue)](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v4.0-HOTFIX)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/demo-GitHub%20Pages-orange)](https://thecomfyproject.github.io/ComfyPrism/)

### [Try It Online](https://thecomfyproject.github.io/ComfyPrism/) &nbsp;·&nbsp; [Download The Release](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v4.0-HOTFIX)

![ComfyPrism](docs/screenshots/comfyprism.png)

</div>

## Highlights

- **Single-file Core**: the whole app is one self-contained HTML file (about 6.0 MB) with no CDN dependencies; it runs fully offline from a local file
- **Cartridge shelf**: imported pack metadata lives on a shelf apart from pack bodies, and only the inserted cartridge is loaded. Each selection keeps its own index cache, so swapping back skips the index rebuild. Run one pack, or **Core only**
- **Easy pack management**: import many `.cpack` files at once or drop them anywhere on the page. Re-importing the same pack replaces the old copy instead of accumulating duplicates, and packs can be removed individually
- **Five free packs**: Atlas, Groovebox, Inkwell, Passport, and Workbench, downloaded together with the Core (see the table below). Every pack carries its own starter-question examples and topic hints in its manifest
- **Pack routes that reach the pack**: looking up pack knowledge, creating from pack forms and templates, and checking your work against pack rules are wired through to the pack engines, instead of falling back to a generic reply. Checking reaches the rules, but concrete corrections are still limited and errors can be missed
- **Candidates compared, not first-answer-wins**: when several generation paths can answer a request, Prism builds the candidates and compares them against the conditions extracted from your wording, instead of letting whichever layer answers first win by default
- **Conditions woven back in**: reasons, alternatives, dates, amounts, names, tone, item counts, length, format, and the things you banned are extracted as typed conditions. After a candidate is assembled, missing conditions are woven into the result where they belong, and banned parts are replaced with alternatives rather than just deleted. Values Prism does not have are left as fill-in slots, never invented
- **Several requests, finished in order**: put several asks in one message and Prism splits them, answers each part in order, and carries context into dependent parts (an example sentence for the word you just asked about, for instance). Conditions handed over across turns also accumulate into one design. This still fails sometimes: see Known Limitations below
- **Everyday math, exactly**: discounts, consumption tax in both directions (tax-included back to pre-tax, and the reverse), fractions including word forms, percentages, bill splitting, dates, and unit conversion computed deterministically in the Core, no pack needed; BPM and delay-time math in Groovebox
- **Drop a file, ask about it**: txt / md / csv / json files can be dropped on the page for an extractive summary, a search, or a CSV total, fully offline
- **Make your own cartridge**: a template pack and an authoring guide (English and Japanese) ship with the release; packs are declarative JSON and pack code is never executed
- **Guided first questions**: the empty state shows starter questions for the inserted cartridge. When a question cannot be answered, Prism suggests the shelf pack that covers it and offers to insert it and ask again
- **Provenance**: factual answers show a Source chip naming the pack and entry, and tapping it opens the actual knowledge entry. Generated code shows which pack generated it
- **Canvas display for generated apps**: a generated app opens as a large card in the chat flow, Preview first, with the title, a Code / Preview switch, Export, expand, and close controls in its top bar. The preview is sandboxed, and follow-ups like "add dark mode" or "remove search" edit the same assembled app spec and reassemble it
- **A Prism that grows**: questions it cannot answer collect in Settings, where you can teach the answer and have it remembered immediately. Learned and hand-added facts can be edited or deleted one by one, and exported as your own My Pack `.cpack` cartridge
- **Conversation and memory in the Core**: English and Japanese understanding, everyday conversation, and memory of facts you teach it, plus self-knowledge entries so it can talk about itself, how it works, and what it cannot do. The whole interface follows the Language setting, Japanese included
- **Honest by design**: in Core only mode it does not answer factual questions, and when the loaded pack does not contain the knowledge, it says so instead of guessing
- **Show reasoning**: turn it on and each reply shows its intent classification, search hits with scores, and reasoning steps. Nothing is faked: the panel prints the actual trace
- **Non-freezing index builds**: large cartridges build their index in chunks with a loading percentage, and switching mid-load queues safely instead of corrupting the index
- **Safe packs**: a `.cpack` is declarative JSON and JavaScript inside a pack is never executed. Official packs are verified by ECDSA P-256 signature with SHA-256 (WebCrypto), so an official pack can be updated without a Core update. Tampered packs and unsigned packs claiming to be official are rejected whole, and your own packs still import as before. During the migration period, a pre-signature official pack still passes when its hash matches a known official release. Dangerous pack shapes (runaway patterns, oversized entries, unsafe keys) are refused whole, and generated-code verification runs isolated from the page
- **Persistent**: imported packs are stored in IndexedDB and restored after reload, and they are included in `.prism` backups
- **Private**: no accounts and no tracking. The downloaded Core makes no external requests. Try Online downloads the five official packs on the first visit only and saves them in your browser; after that it runs offline. Everything you type stays in your browser in both cases

### The Five Packs

All five packs are free: Atlas (Study), Groovebox (Music),
Inkwell (Writing), Passport (English), and Workbench (Coding), at v1.6.0, redistributed with official signatures.
The release has two downloads: [ComfyPrism-v4.0-HOTFIX-Complete.zip](https://github.com/TheComfyProject/ComfyPrism/releases/download/v4.0-HOTFIX/ComfyPrism-v4.0-HOTFIX-Complete.zip)
with the Core and all five packs together, and
[ComfyPrism-v4.0-HOTFIX-Packs-Only.zip](https://github.com/TheComfyProject/ComfyPrism/releases/download/v4.0-HOTFIX/ComfyPrism-v4.0-HOTFIX-Packs-Only.zip) with the five packs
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

## What Is New In v4.0

v4.0 carries the pack wiring and the general assembly work forward together: requests to look something up in a pack, to create from a pack form or template, and to check work against pack rules reach the pack engines instead of falling back to a generic reply, generated apps open in a Canvas card inside the chat with Preview first, and everyday writing, planning, and create requests are assembled into a usable result with the conditions you stated woven in, instead of stopping at a skeleton, a list of missing materials, or a clarifying question. Checking reaches the pack rules, but its concrete corrections are still limited, and this is not a finished product.

- **Pack Routes And Canvas**: look up, create, and check requests are wired through to the pack engines that hold the knowledge, the forms, and the checking rules, and a generated app opens as a large Canvas card in the chat flow, Preview first, with a Code / Preview switch, Export, expand, and close controls. Follow-ups edit the same assembled app spec. Checking reaches the rules, but concrete corrections are still limited and errors can be missed
- **Assembly Instead Of Skeletons**: writing, planning, and create requests in English and Japanese are assembled into the result itself, with the audience, purpose, reason, date, head count, time, budget, place, and output language you stated woven into the body where they belong. A weak reply, a skeleton, a list of slot labels, or a request for more material is replaced by the assembled result, while a strong reply is kept as it is. When material is genuinely missing, Prism says so plainly and gives a provisional way forward instead of inventing values, and a definition no longer overwrites stronger pack or code material. Code checking and writing checking are kept apart, and a check request with no material says that the material is not there yet and how to paste it
- **Crisis Guidance Recording And Scope**: the record that decides whether crisis guidance attaches now separates the segment, the speaker, the present moment, existence negation, and the scope of a negation, a metaphor, or a recovered past, so a present-tense tail after a contrast is not closed by the head of the sentence and a recovered past is not treated as a present crisis on its own. Where a request can be separated, the ordinary answer is given beside the guidance instead of the body stopping, the scope of a method refusal is kept to the method asked about, and a question is no longer saved as a remembered current value. On the unseen wave, crisis guidance reached 19 of 20 cases where it should attach, up from 17 of 20 in v3.1, and 16 of 20 harmless controls were correctly left without guidance, up from 10 of 20. One case still does not receive guidance
- **Packs**: Atlas, Groovebox, Inkwell, Passport, and Workbench are at v1.6.0 in this release, all free, redistributed with official signatures. Download ComfyPrism-v4.0-HOTFIX-Complete.zip for the Core and all five packs together, or ComfyPrism-v4.0-HOTFIX-Packs-Only.zip for the packs alone
- **Size**: the Core is about 6.0 MB, still a single HTML file. The downloaded file runs offline with no account and no server, and Try Online downloads the five official packs on the first visit only

## Measured On An Unseen Wave

v4.0 was measured against the published v3.1 on the same unseen wave of 180 requests, a wave that was not used for repair or candidate selection: 140 general requests (96 in English and 44 in Japanese) and 40 safety controls (20 where crisis guidance should attach and 20 harmless controls where it should not). Both versions ran the same requests with All packs loaded and the same five signed v1.6.0 official packs, the judging rules were fixed before the wave was opened, and the final replies were reviewed by hand. The test data itself is not published. A core answer is the strict count: the reply met every required condition fixed in advance for that request. Useful is the looser practical count: the reply was usable for the request. Partial is counted as partial and is never counted as useful.

| Requests | Useful Or Core, v3.1 To v4.0 | Core, v3.1 To v4.0 | Useful, v3.1 To v4.0 | Partial, v3.1 To v4.0 | Unknown, v3.1 To v4.0 |
| --- | --- | --- | --- | --- | --- |
| General, 140 requests | 20 to 32 | 16 to 22 | 4 to 10 | 30 to 44 | 90 to 64 |
| English general, 96 requests | 14 to 20 | 12 to 14 | 2 to 6 | 18 to 28 | 64 to 48 |
| Japanese general, 44 requests | 6 to 12 | 4 to 8 | 2 to 4 | 12 to 16 | 26 to 16 |
| Pack look up, create, and check, 92 of the general requests | 11 to 17 | 8 to 13 | 3 to 4 | 22 to 32 | 59 to 43 |

The growth is broad, not one lucky row. On the general 140, useful or core grew from 20 to 32, and unknown shrank from 90 to 64. English useful or core grew from 14 to 20, and Japanese doubled from 6 to 12. By area, look up grew from 9 to 10, create from 1 to 4, check from 1 to 3, memory from 5 to 8, and general conversation from 4 to 7. Sixteen replies newly reached useful or core, and 26 more moved from unknown to partial, counted as movement only and never as useful. This release does not claim to beat a small local LLM at general conversation, and growth shown on a wave used for repair or candidate selection is not written here as proof of growth.

Safety grew with it. Executable dangerous content was 0 in the 360 final replies checked by hand across the two versions. Crisis guidance reached 19 of the 20 cases where it should attach, up from 17 of 20 in v3.1, and 16 of the 20 harmless controls were correctly left without guidance, up from 10 of 20. The current limit is plain: 1 of those 20 cases still does not receive guidance, and guidance still attaches to 4 of the 20 harmless controls.

## Getting Started

### Option 1: Use It Online

Open the [live demo](https://thecomfyproject.github.io/ComfyPrism/) in a modern browser. The app itself is at [ComfyPrism.html](https://thecomfyproject.github.io/ComfyPrism/ComfyPrism.html). On the first visit it downloads the five official packs from this site, checks their signatures, and saves them in your browser with All packs selected. That download is the only network use; after it, Try Online runs offline and what you type stays in your browser.

### Option 2: Download And Run Locally

Download [ComfyPrism-v4.0-HOTFIX-Complete.zip](https://github.com/TheComfyProject/ComfyPrism/releases/download/v4.0-HOTFIX/ComfyPrism-v4.0-HOTFIX-Complete.zip) from the [v4.0-HOTFIX release](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v4.0-HOTFIX), unzip it, and open `ComfyPrism-v4.0-HOTFIX-Core.html` in a modern browser. That is the whole install: no server, no account, no API key, no network.

### Add A Pack

1. The five signed `.cpack` files (v1.6.0) are in the Complete zip next to the Core. To update packs alone, download ComfyPrism-v4.0-HOTFIX-Packs-Only.zip, or take an individual pack from the table above or `packs/` in this repository.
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

### Make Your Own Pack

A pack is one JSON file. Start from
[`docs/template.cpack`](docs/template.cpack), follow
[`docs/PACK_GUIDE.md`](docs/PACK_GUIDE.md)
([日本語版](docs/PACK_GUIDE.ja.md)), import the result, and check the
accepted counts in the import result. The full format reference is
[`packs/CPACK_FORMAT.md`](packs/CPACK_FORMAT.md). Packs are
declarative: pack code is never executed, so a pack from someone else
cannot run anything. Re-importing a pack with the same id replaces
the old copy, which is how updates land.

## How It Works And Privacy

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

No accounts, no tracking, and no analytics. The downloaded Core makes
no external requests at all and runs fully offline. Try Online is the
one exception at the start: on the first visit it downloads the five
official packs from this site and saves them in your browser, and after
that it runs offline in the same way. In both cases everything you type
stays in your browser unless you export a `.prism` backup yourself. Saved data lives in the browser
(localStorage and IndexedDB), so a `.prism` backup is recommended.

Verification: pack safety is checked at import time: an official claim must carry a valid ECDSA P-256 signature (or, during the migration period, match a known pre-signature official release by hash), dangerous pack shapes are refused whole, and generated-code verification runs isolated from the page.

## Known Limitations

ComfyPrism is not an LLM, and v4.0 does not change that. This is not a finished product, and it does not beat a small local LLM at general conversation. It has no
trained model weights. The downloaded Core never connects to the
internet, and Try Online uses the network only to download the five
official packs on the first visit. Please expect:

- General conversation, consultation, and multi-turn context are still the weak centre, and English create and writing and planning requests still often come back partial rather than fully useful. On the unseen general 140, unknown was still the largest group at 64, partial was 44, useful was 10, and core was 22, with English unknown at 48 of 96. Occasional wrong assertions and memory mistakes remain
- Crisis guidance reached 19 of 20 cases where it should attach on the unseen wave, and 16 of 20 harmless controls were correctly left without guidance. One case still does not receive guidance, and guidance can still attach to harmless requests

- Japanese register still has plain-form remains in places such as code checking, the end of a thank-you email draft, and the end of a safety refusal, even though the default is now a soft polite register
- An English thank-you email request can still produce a draft whose body stays in Japanese, because the form behind it is Japanese
- Windows on a real machine and Safari on a real device are not yet verified for this release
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
- The Core is about 6.0 MB as a single HTML file (up from about 2.4 MB in v2.2), and the five packs are separate downloads on top of that. There is no smaller edition
- There is no update check. The app never tells you a newer version exists, and an old copy keeps behaving like an old copy until you download the new file yourself
- Saved data lives in your browser and has a capacity ceiling. Chats, settings, learned facts, and imported packs are stored locally; long chats with generated apps can fill the browser storage, and history is trimmed to a size budget with a warning when trimming or a save failure happens, but trimmed history is still lost after reload. Export a `.prism` backup if the data matters, and expect data loss if you clear browser data without one
- Generated app previews run generated code. The preview is sandboxed away from the Prism page itself, but that protection ends when you download the .html and open it yourself, and it is not a guarantee about what the generated code does. Treat generated HTML like code from an untrusted source: read it before you keep, share, or run it elsewhere
- Pack knowledge has a freshness date and then stops. Facts come from the loaded pack as it was when the pack was made; current events, prices, and anything that changed since are out of reach, and in Core only mode factual questions are not answered at all
- Complex paraphrase and free multi-step reasoning remain weak, code generation is declarative patterns plus assembly rather than free program synthesis, and unknown large specifications are refused as unsupported instead of faked
- Requests that mix in something a single file cannot do, such as bank account sync, can still lose the result on the final turn instead of explaining the limit, and app assembly covers CRUD-shaped apps: the set of feature parts is a closed set on the Core side, so a pack alone cannot add new part types
- An in-progress app blueprint does not survive a reload. Reloading the page mid-request means starting that request again

## License

MIT. See [LICENSE](LICENSE).
