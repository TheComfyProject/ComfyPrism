ComfyPrism v1.0 is an offline conversational system in a single HTML
file by TheComfyProject: a small Core for conversation, English and
Japanese understanding, and memory, plus swappable cartridge packs
(`.cpack`) that carry factual knowledge and domain engines. There is no
real LLM inside and no trained model weights. No install, no account,
and no server. The file is fully self-contained and works offline.

Download `ComfyPrism_v1.0.html` below (about 581 KB) and open it in a
modern browser to start talking. Add any of the free `.cpack` packs
below from **Select pack** at the bottom of the app, or download
`ComfyPrism.zip` for the Core and all five packs together. An online
version is at https://thecomfyproject.github.io/ComfyPrism/ .

## What's new in v1.0

First stable release of ComfyPrism, with a fundamental redesign. The
previous pre-releases embedded all knowledge in one large file. That
design has been retired, and those pre-releases have been removed.

- **Core**: a single HTML file of about 581 KB, specialized in
  conversation, English and Japanese understanding, memory, and 40
  self-knowledge entries. It carries no factual knowledge base.
- **Cartridge packs (`.cpack`)**: factual knowledge and domain engines
  live in optional packs. Import a pack from **Select pack** at the
  bottom of the app, select one pack to use, or run **Core only** for
  conversation and memory with no factual answers. Swap the pack to swap
  what it knows.
- **Packs are data, not code**: a `.cpack` is declarative JSON, and
  JavaScript inside a pack is never executed.
- **Persistence**: imported packs are stored in IndexedDB and restored
  after reload. `.prism` backups include your packs.
- **Empty state**: the logo and "What can I help with?" now sit at the
  vertical centre of the chat area.

### The five packs

All five packs are free, available both in the repository under `packs/`
and as assets of this release.

| Pack | What it does | Knowledge · Generators · Diagnostics |
| --- | --- | --- |
| **Workbench** (Coding) v1.0.0 | Bug fixing, code generation, and single-HTML app assembly, PeerJS apps included | 2,972 · 323 · 195 |
| **Inkwell** (Writing) v1.0.0 | Writing templates such as business email, plus keigo correction | 2,134 · 43 · 62 |
| **Passport** (English) v1.0.0 | Words, idioms, grammar, and conversation, with common-mistake diagnostics | 3,494 · 34 · 62 |
| **Groovebox** (Music) v1.0.0 | DTM and DJ know-how, chord progressions, set plans, BPM and Camelot tables | 1,628 · 33 · 38 |
| **Atlas** (Study) v1.0.0 | General knowledge, quizzes, memorization sheets, and study plans | 15,909 · 30 · 33 |

Workbench additionally carries 59 composition operations. Total
knowledge across the five packs: 26,137 entries.

### How to use

1. Download `ComfyPrism_v1.0.html` from this release and open it, or use
   the online version.
2. Download any `.cpack` files you want from this release.
3. Open **Select pack** at the bottom of the app, import a `.cpack`, and
   select it. Choose **Core only** when you want conversation and memory
   only.

Release assets: `ComfyPrism.zip` (Core plus all five packs),
`ComfyPrism_v1.0.html`, `Workbench.cpack`, `Inkwell.cpack`,
`Passport.cpack`, `Groovebox.cpack`, `Atlas.cpack`.

Intent is classified with Naive Bayes plus rules. The loaded pack is
searched with BM25, with a coverage check so weak matches produce an
honest "I don't know". A knowledge graph supports relational reasoning
for explanations and comparisons. Show reasoning displays the actual
intent classification, search hits with scores, and reasoning steps under
each reply. Everything runs locally: no accounts, no tracking, no
external requests.

Verification: 116 Core tests, 236 coding-pack battery tests, 25
cross-pack tests across the five packs, 20 assembly probes, 12 DOM
simulation tests, and 44 existing probes all pass.

## Known limitations

- Not an LLM. It cannot answer facts that are not in the loaded pack,
  and it has no current information. Core only mode does not answer
  factual questions at all.
- Complex paraphrase, long-document reading, and free multi-step
  reasoning are weak points.
- App assembly covers CRUD-shaped apps. Feature parts are a closed set
  on the Core side, so a pack alone cannot add new part types.
- Unknown large specifications, such as legal-move judging for shogi,
  are explicitly reported as unsupported instead of being faked.
- Code generation is declarative patterns plus assembly, not free
  program synthesis.
- Saved data lives in the browser. Export a `.prism` backup, which
  includes your packs, to survive clearing browser data.

## License

MIT. See LICENSE in the repository.
