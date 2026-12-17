<div align="center">

<img src="https://raw.githubusercontent.com/TheComfyProject/ComfyPrism/main/docs/screenshots/comfyprism.png" alt="ComfyPrism v1.1" width="860">

[![Version](https://img.shields.io/badge/version-v1.1-blue)](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.1)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](https://github.com/TheComfyProject/ComfyPrism/blob/main/LICENSE)
[![Live Demo](https://img.shields.io/badge/demo-GitHub%20Pages-orange)](https://thecomfyproject.github.io/ComfyPrism/)

</div>

ComfyPrism v1.1 is an offline conversational system in a single HTML file by TheComfyProject: a small Core for conversation, English and Japanese understanding, and memory, plus swappable cartridge packs (`.cpack`) that carry factual knowledge and domain engines. There is no real LLM inside and no trained model weights. No install, no account, and no server. The file is fully self-contained and works offline.

Download `ComfyPrism_v1.1.html` below (about 643 KB) and open it in a modern browser to start talking. Add any of the free `.cpack` packs below from **Select pack** at the bottom of the app, or download `ComfyPrism.zip` for the Core and all five packs together. An online version is at https://thecomfyproject.github.io/ComfyPrism/ .

## What's new in v1.1

The cartridge, properly, and a Prism that grows. v1.1 finishes the pack-swapping experience and adds the loop where use makes it smarter. No new packs, and no knowledge-volume race: all five packs are updated to v1.1.0.

- **Pack shelf**: imported pack metadata lives apart from pack bodies. Boot and switching load only the inserted cartridge, not every pack ever imported. Each selection (Core + learned + inserted packs) keeps its own fingerprint-keyed index cache, so swapping back skips the index rebuild.
- **Pack management**: import many `.cpack` files at once, or drop them anywhere on the page. Re-importing the same pack replaces the old copy (that is how pack updates land; duplicates never accumulate). Packs can be removed individually from the selector. Import results show in the main UI, not only in developer settings.
- **First 30 seconds**: the empty state shows starter questions for the inserted cartridge and says what is inserted. When a question cannot be answered, Prism suggests the shelf pack that covers it and offers to insert it and ask again.
- **Provenance**: factual answers show their source pack and entry, and tapping the Source chip opens the actual knowledge entry, with category, keywords, and graph triples. Generated code shows which pack generated it.
- **Generated apps**: HTML code blocks gain a sandboxed Preview and a Download .html button, so Workbench apps can be tried and kept without leaving the chat.
- **Memory manager**: learned facts are listed in Settings and can be edited or deleted one by one.
- **Manifest hints**: every v1.1.0 pack carries its own `examples` and `topics` in the manifest (see `packs/CPACK_FORMAT.md` in the repository), so starter chips and shelf guidance travel with the cartridge.
- **Migration**: storage from the previous release migrates once on first boot; duplicate imports accumulated there are deduplicated, newest copy wins.
- **Unanswered questions**: questions Prism cannot answer collect in Settings (this browser only). Teach the answer there and it is remembered immediately; the list exports or clears in one tap.
- **My Pack**: learned facts, plus facts added by hand in Settings, export as a personal `.cpack` cartridge to keep, share, or re-import.
- **Iterative app editing**: after Workbench assembles an app, follow-ups like "add dark mode" or "remove search" mutate the same spec and reassemble it. Saved data keeps working.
- **Non-freezing index builds**: large cartridges build their index in chunks with a loading percentage; switching mid-load queues safely instead of corrupting the index.
- **Japanese UI**: the whole interface follows the Language setting, Japanese included, not only the answers.

### The five packs (v1.1.0)

All five packs are free, available both in the repository under `packs/` and as assets of this release. Total knowledge across the five packs: 26,199 entries.

| Pack | What it does | Knowledge · Generators · Diagnostics | Download |
| --- | --- | --- | --- |
| **Workbench** (Coding) v1.1.0 | Bug fixing, code generation, and single-HTML app assembly, PeerJS apps included | 2,980 · 343 · 197 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.1/Workbench.cpack) |
| **Inkwell** (Writing) v1.1.0 | Writing templates such as business email, plus keigo correction | 2,146 · 57 · 72 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.1/Inkwell.cpack) |
| **Passport** (English) v1.1.0 | Words, idioms, grammar, and conversation, with common-mistake diagnostics | 3,508 · 46 · 72 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.1/Passport.cpack) |
| **Groovebox** (Music) v1.1.0 | DTM and DJ know-how, chord progressions, set plans, BPM and Camelot tables | 1,644 · 45 · 48 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.1/Groovebox.cpack) |
| **Atlas** (Study) v1.1.0 | General knowledge, quizzes, memorization sheets, and study plans | 15,921 · 44 · 45 | [Download](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.1/Atlas.cpack) |

Workbench additionally carries 59 composition operations used when assembling generated code and apps.

What changed inside the packs:

- **Groovebox**: practical entries for house kick design, BPM/key matching, muddy-mix cleanup, basslines, and DJ set flow; 12 new generators (kick layer sheet, detailed mix checklist, set flow plan, chord and bassline ideas); 10 new diagnostics.
- **Passport**: scene-by-scene English for otsukaresama and yoroshiku, article guidance that actually surfaces, 14 new phrase entries, 12 new generators, 10 new diagnostics.
- **Workbench**: Git operations covered (undo commit, branches, stash, conflicts, history purge) plus npm/pnpm, .env, and CORS entries; 20 new code patterns (git cheat sheet, pipe, shuffle, async pool, event bus, observers, Python/CSS/shell staples).
- **Inkwell**: 12 new writing entries, 14 new templates (meeting invite, price negotiation, complaint first reply, internal notices), 10 new diagnostics.
- **Atlas**: second editions of all ten quizzes so repeats differ, study-method entries, 12 new misconception diagnostics.
- Core routing fixes the pack probes exposed: music-production phrasing is no longer read as a code request, "how to use X" no longer triggers the capability card, and translation questions are no longer swallowed by smalltalk.

### How to use

1. Download `ComfyPrism_v1.1.html` from this release and open it, or use the online version.
2. Download any `.cpack` files you want from this release, or take `ComfyPrism.zip` for the Core and all five packs together.
3. Open **Select pack** at the bottom of the app, import the `.cpack` files (several at once, or by drag-and-drop), and select one. Choose **Core only** when you want conversation and memory only. To update a pack later, just import the new copy; it replaces the old one.

Release assets: `ComfyPrism.zip` (Core plus all five packs), `ComfyPrism_v1.1.html`, `Workbench.cpack`, `Inkwell.cpack`, `Passport.cpack`, `Groovebox.cpack`, `Atlas.cpack`.

Intent is classified with Naive Bayes plus rules. The loaded pack is searched with BM25, with a coverage check so weak matches produce an honest "I don't know". A knowledge graph supports relational reasoning for explanations and comparisons. Show reasoning displays the actual intent classification, search hits with scores, and reasoning steps under each reply. Packs are declarative JSON; JavaScript inside a pack is never executed. Imported packs are stored in IndexedDB, restored after reload, and included in `.prism` backups. Everything runs locally: no accounts, no tracking, no external requests.

Verification: 126 Core tests, 236 coding-pack battery tests, 25 cross-pack tests across the five packs, 44 coding probes, 20 assembly probes plus 12 DOM simulation tests, real-Chromium end-to-end tests (23 for the cartridge work and 19 for the grow-Prism work, no console errors), and 7 migration and backup round-trip tests all pass. Desktop 1280x720 and phone 390x844 layouts were checked.

## Known limitations

- Not an LLM. It cannot answer facts that are not in the loaded pack, and it has no current information. Core only mode does not answer factual questions at all.
- Complex paraphrase, long-document reading, and free multi-step reasoning are weak points.
- App assembly covers CRUD-shaped apps. Feature parts are a closed set on the Core side, so a pack alone cannot add new part types.
- Unknown large specifications, such as legal-move judging for shogi, are explicitly reported as unsupported instead of being faked.
- Code generation is declarative patterns plus assembly, not free program synthesis.
- Saved data lives in the browser. Export a `.prism` backup, which includes your packs, to survive clearing browser data.

## License

MIT. See LICENSE in the repository.
