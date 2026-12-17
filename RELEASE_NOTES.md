## ComfyPrism v1.0

ComfyPrism, the Offline Cognitive System, reaches its first stable
release with a fundamental redesign. There is still no real LLM inside
and no trained model weights. What changed is where the knowledge lives.

Download `ComfyPrism_v1.0.html` (about 581 KB) and open it in a modern
browser. No install, no server, no account, no network. Or try it online
at https://thecomfyproject.github.io/ComfyPrism/ .

## The redesign: Core plus cartridges

The previous pre-releases embedded all knowledge in one large file. That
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

## The five packs

All five packs are free, available both in the repository under `packs/`
and as assets of this release.

| Pack | Version | Knowledge | Generation patterns | Diagnostics | What it does |
| --- | --- | ---: | ---: | ---: | --- |
| coding | v2.3.0 | 2,972 | 323 | 195 | Bug fixing, code generation, and app generation. Apps are assembled into a single HTML file from 28 field types, 30 feature parts (search, charts, timers, dark mode, CSV import/export, calendar, notifications, printing, sharing, undo, paging, progress bars, streaks, and more), and 18 app types, matched to your request. Unknown app names are assembled as generic CRUD apps by estimating their fields. PeerJS apps (P2P chat, file transfer, video calls), quizzes, and games use templates. Generated pure-function JavaScript is execution-verified. Also includes 59 composition operations |
| writing | v1.0.0 | 2,134 | 43 | 62 | Writing templates such as business email, plus polite-language (keigo) correction diagnostics |
| english | v1.0.0 | 3,494 | 34 | 62 | English words, phrasal verbs, idioms, conversation, grammar, and phrase collections, with diagnostics for mistakes Japanese speakers commonly make |
| music | v1.0.0 | 1,628 | 33 | 38 | Practical DTM and DJ knowledge, chord progressions, arrangement and set plans, checklists, and BPM delay and Camelot tables |
| study | v1.0.0 | 15,909 | 30 | 33 | General knowledge across geography, science, history, animals, film, everyday life, and more, with quiz, memorization-sheet, and study-plan generation and misconception diagnostics |

Total knowledge across the five packs: 26,137 entries.

## How to use

1. Download `ComfyPrism_v1.0.html` from this release and open it, or use
   the online version.
2. Download any `.cpack` files you want from this release.
3. Open **Select pack** at the bottom of the app, import a `.cpack`, and
   select it. Choose **Core only** when you want conversation and memory
   only.

Release assets: `ComfyPrism_v1.0.html`, `coding.cpack`, `writing.cpack`,
`english.cpack`, `music.cpack`, `study.cpack`.

## How it works, briefly

Intent is classified with Naive Bayes plus rules. The loaded pack is
searched with BM25, with a coverage check so weak matches produce an
honest "I don't know". A knowledge graph supports relational reasoning
for explanations and comparisons. Show reasoning displays the actual
intent classification, search hits with scores, and reasoning steps under
each reply. Everything runs locally: no accounts, no tracking, no
external requests.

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

## Verification

116 Core tests, 236 coding-pack battery tests, 25 cross-pack tests
across the five packs, 20 assembly probes, 12 DOM simulation tests, and
44 existing probes all pass.
