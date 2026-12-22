# .cpack format v2

A `.cpack` file is a ComfyPrism cartridge: one UTF-8 JSON document, readable
with a single `JSON.parse`. No compression, no binary sections, no executable
code. A pack carries domain knowledge and declarative generation rules; the
Core carries the language machinery.

## Design split (ja/en)

- **Core** owns: language detection, normalization, request understanding,
  slot extraction (function name, numbers, target language), explanation
  framing, the declarative interpreter, pipeline composition, and verify
  expectation computation.
- **Pack** owns: domain vocabulary (`lexicon`), facts (`knowledge`),
  explanation text per pattern, and generation rules (`engine`).

A pack never re-implements Japanese or English grammar. It only declares
which domain words mean what, in both languages.

## Top level

```json
{
  "format": "comfyprism.cpack",
  "version": 2,
  "manifest": { ... },
  "lexicon": { ... },
  "knowledge": [ ... ],
  "engine": { "patterns": [ ... ], "pipelines": [ ... ] },
  "signature": { "alg": "ECDSA-P256-SHA256", "keyId": "official-...", "value": "..." }
}
```

- `format` (required): exactly `"comfyprism.cpack"`.
- `version` (required): format version, currently `2`. A Core rejects packs
  with a newer version than it understands. Format 1 packs still load in a
  v2 Core; v2 features (more languages, slots, parameterized operations,
  diagnostics) need a v2 Core, so a v2 pack is rejected by a v1 Core with a
  clear message instead of silently losing rules.
- `manifest` (required in practice): see below.
- `lexicon`, `knowledge`, `engine`: optional sections; a pack must contain
  at least one usable knowledge entry or generation rule.

### signature (official packs)

Official packs carry a top-level `signature` object. User packs do not
need one and keep loading without it. A pack that claims an official
identity (an official `manifest.id`, or a name starting with an official
proper name) must either carry a valid official signature or, during
the migration period only, match a known pre-signature official release
hash embedded in the Core. Anything else claiming an official identity
is refused whole at import, at shelf reload, at backup restore and in
the Try Online seed.

- `alg`: exactly `ECDSA-P256-SHA256` (ECDSA on the P-256 curve with
  SHA-256, verified in the browser with WebCrypto `crypto.subtle.verify`).
- `keyId`: identifies the official signing key. The Core embeds only the
  public key and its keyId. The private key never ships in a pack, in
  the Core, or in this document.
- `value`: the raw ECDSA signature (r and s concatenated, 64 bytes),
  base64url without padding.

Signed payload: the normalized pack content after the Core validation
path (`parseCpack` for a file, `validateStoredPack` for a stored body),
namely `format`, `version`, `manifest`, `lexicon`, `entries` and
`engine`, with the `signature` field itself excluded. Object keys are
sorted at every level, the text is UTF-8, and a fixed prefix naming the
payload type is prepended. Whitespace changes and fields that validation
drops do not affect the signature. Any change to the content that is
actually used does.

The stored pack shape keeps the `signature` object next to `manifest`,
`lexicon`, `entries` and `engine`, so shelf reloads and backup restores
re-verify the same payload. Signing is done with the official signing
tool, which parses and validates the pack through the Core engine,
signs the canonical payload, and self-checks through the same
verification path before writing the signed file.

Fallback: where `crypto.subtle` is unavailable, only known
pre-signature official releases pass, by the legacy hash lists. A signed
newer official pack is refused with the existing error display in that
environment rather than trusted unverified.

### manifest

```json
{
  "id": "coding",
  "name": { "ja": "Workbench（コーディング）", "en": "Workbench - Coding" },
  "version": "1.0.0",
  "kind": "coding",
  "languages": ["ja", "en"],
  "core": ">=1.0",
  "updated": "2026-12-17",
  "knowledgeDate": "2026-12-17",
  "description": { "ja": "...", "en": "..." }
}
```

`name` is what the Select pack list shows (English first, Japanese fallback).
Since Core v1.1 the manifest may also carry `examples`
(`{"ja": [...], "en": [...]}` starter questions shown on the empty state
while the pack is inserted) and `topics` (words that make the Core suggest
inserting this pack when another cartridge cannot answer). Both are
optional; the official packs have built-in fallbacks.
`core` is an informational compatibility note; the hard gate is the format
`version`. `updated` / `knowledgeDate` record when the pack content was
last refreshed, so stale knowledge is visible instead of silent.

### lexicon

Concept vocabulary. Keys are concept ids; each concept lists trigger words
per language. Pipeline operations (and optionally patterns) reference a
concept, and Core merges these triggers into the operation.

```json
"lexicon": {
  "filter-even": { "ja": ["偶数"], "en": [{ "re": "\\beven\\b" }] },
  "sort-desc":   { "ja": [{ "t": "降順", "strong": true }],
                   "en": [{ "re": "\\bdescending\\b", "strong": true }] }
}
```

Trigger forms (used in lexicon, patterns, and operations):

- `"偶数"` - literal substring, case-insensitive, matched on
  whitespace-normalized text.
- `{ "t": "降順", "strong": true }` - literal, marked *strong*.
- `{ "re": "\\beven\\b" }` - regular expression source (case-insensitive).
- `{ "re": "\\bdescending\\b", "strong": true }` - regex, marked strong.

*Strong* means direction-specific wording. When a request seems to mention
both sort directions (「降順に並べる」 contains a generic sort word and an
explicit descending word), a strong mention beats a generic one.

Regex guards (Core-enforced, invalid triggers are dropped): length ≤ 120
chars, no backreferences, no lookaround, no nested quantifiers such as
`(a+)+`, no repeated `.*` / `.+`.

Both languages' triggers are always matched, regardless of reply language,
so mixed requests (「Pythonで重複を除いて降順に…」) work.

### knowledge

Array of entries in the existing entry shape:

```json
{ "title": "Python", "keywords": ["Python", "プログラミング言語"],
  "body": "Pythonは1991年ごろに登場した。…",
  "triples": [["Python", "is-a", "プログラミング言語"]],
  "category": "プログラミング", "attrs": { "年": 1991 },
  "en": { "t": "Python", "b": "Python appeared around 1991. …" } }
```

`title` and `body` are required; the rest is optional. `en` carries the
English title/body/aliases/facts. Entries join the Core index when the pack
is inserted and leave when it is removed (Core only).

### engine.patterns (declarative templates)

```json
{
  "id": "debounce", "lang": "javascript",
  "triggers": { "ja": ["デバウンス"], "en": [{ "re": "\\bdebounce\\b" }] },
  "template": "function {{name}}(fn, wait = {{n}}) { ... }",
  "defaultName": "debounce", "defaultN": 300,
  "explain": { "ja": "…", "en": "…" },
  "verify": { "call": "{{name}}([1, 2, 3])", "expect": [2] }
}
```

- `lang`: `javascript` | `typescript` | `tsx` | `python` | `html` | `css` |
  `sql` | `bash` | `yaml` | `json` | `rust` | `go` | `vue` | `svelte` |
  `dockerfile` | `markdown`.
- `template`: code text with slots `{{name}}` (function name from the
  request, else `defaultName`), `{{n}}` / `{{m}}` (numbers from the
  request, else `defaultN` / `defaultM`), `{{text}}` (quoted text from the
  request, else `defaultText`, with quotes/backticks stripped), and
  `{{namePascal}}` / `{{nameSnake}}` / `{{nameKebab}}` (name transforms
  for components, Python, and CSS classes). Max 20000 chars.
- `priority` (optional, -20..30): pattern scoring weight. Specific
  triggers already beat generic ones; priority >= 15 marks a scaffold
  (app/component) that also beats pipeline composition.
- `exclude` (optional): triggers that veto the pattern when present.
- `tags` (optional): free-form labels for tooling.
- `verifyCases` (optional): extra `{call, expect}` cases, run together
  with `verify` in the UI Worker and reported as passed/total.
- `files` (optional, alternative to `template`): multi-file app scaffold,
  up to 8 entries of `{path, lang, template}`. Paths are restricted to
  `[\w./-]` with no `..`. Each file renders as its own headed code block;
  slots fill in every file. Verify applies to single-template patterns.
- `explain.ja` / `explain.en`: shown under the code, in the reply language.
- `verify` (optional): `{ call, expect }`. `call` must be exactly one plain
  function call whose arguments are literals only (numbers, strings,
  booleans, null, arrays/objects of literals). Anything else - extra
  statements, arrows, `fetch`, property access, template literals - is
  rejected and the pattern ships without verification. For JavaScript the
  UI runs `template + call` in a throwaway Worker and reports the real
  result; the filled call is re-checked after slot substitution.

Pack patterns take priority over the Core's built-in pattern library when a
pack is inserted. The built-ins remain as a fallback for Core-only mode;
the long-term direction is to move them into packs and slim the Core down
to conversation, language, memory, and this interpreter.

### engine.pipelines (compositional generation)

A pipeline declares operations the Core can chain **in the order they
appear in the request**, in either language:

```json
{ "id": "array-pipeline", "ops": [
  { "id": "filter-even", "kind": "filter", "concept": "filter-even",
    "semantics": "even",
    "expr": { "js": "n % 2 === 0", "py": "n % 2 == 0" },
    "label": { "ja": "偶数だけ残す", "en": "keep even numbers" } },
  { "id": "sort-desc", "kind": "sort", "concept": "sort-desc",
    "direction": "desc",
    "label": { "ja": "降順に並べる", "en": "sort descending" } },
  { "id": "terminal-sum", "kind": "terminal", "concept": "terminal-sum",
    "terminal": "sum",
    "label": { "ja": "合計する", "en": "return the sum" } }
] }
```

Operation kinds:

- `filter` / `map`: need `expr.js` and `expr.py`, restricted expressions
  over the single variable `n`: only `n`, numeric literals, parentheses,
  arithmetic/comparison operators, a whitelist of math helpers
  (`Math.sqrt/abs/floor/ceil/round/trunc/sign/pow` in JS,
  `abs/round/math.sqrt/floor/ceil/trunc` in Python), and the `{{k}}`
  numeric parameter slot. No other calls, no property access, no other
  identifiers, ≤ 90 chars. This is what keeps a pack from smuggling
  arbitrary code into generated snippets.
- `sort`: `direction` is `asc` or `desc`; `by: "length"` sorts strings by
  length instead of numeric value.
- `chunk`: split into groups of `k` (`param: "k"`, `defaultK` allowed).
- `flatten`: flatten one level of nesting.
- `unique`: order-preserving deduplication.
- `reverse`: reverse the order without mutating the input.
- `take` / `drop`: keep or skip the first `k` elements (`param: "k"`).
- `terminal`: `terminal` is `sum` | `product` | `average` | `median` |
  `max` | `min` | `range` | `count` | `first` | `last` | `join`
  (comma-join into one string). A terminal always
  closes the pipeline; if two are mentioned, the later mention wins.
- Parameterized operations declare `"param": "k"` (and optionally
  `defaultK`). Core reads the number next to the trigger phrase
  (「10より大きい」「5を足して」「最初の3個」「over 10」「add 5」),
  fills `{{k}}` in the expression and label, and computes the verify
  expectation with that value. A specific operation beats a generic
  parameterized one at the same spot (「2倍」 is double, not mul-k).

`semantics` names the operation (`even`, `odd`, `positive`, `negative`,
`nonzero`, `multiple3`, `multiple5`, `double`, `triple`, `square`, `cube`,
`sqrt`, `abs`, `round`, `floor`, `ceil`, `increment`, `decrement`,
`halve`, `negate`, `tostring`, and the parameterized `gt`, `lt`, `gte`,
`lte`, `eqk`, `nek`, `multiple`, `addk`, `subk`, `mulk`, `divk`, `powk`,
`modk`, `roundk` (round to k decimal places), `lengt` (string length
over k)) so the
Core can compute the expected verify result on a sample input itself,
without executing pack data. Unknown semantics simply means no verify
spec is attached.

Composition rules in Core:

- At least two operations must be mentioned; a single operation is served
  by the pattern library.
- Operations apply in request order. Sort-direction conflicts resolve by
  strong triggers first, then later mention.
- Target language comes from the request (`Pythonで…`, `in Python`);
  default is JavaScript. HTML/CSS requests never compose.
- Generated functions never mutate their input.
- In Core-only mode no pack operations exist, so composition is disabled.

Examples that compose with Workbench:

- 「偶数だけ取り出して2倍にして合計する関数を書いて」
- "write a function that keeps even numbers, doubles them, and returns the sum"
- 「Pythonで重複を除いて降順に並べるコードを書いて」
- 「10より大きいものだけ残して5を足して合計する関数を書いて」
- "keep numbers over 10, add 5 to each, and return the sum"
- 「降順に並べて最初の3個だけ取って中央値を求める関数を書いて」

### engine.diagnostics (code review / error diagnosis)

Declarative rules matched against pasted code or an error message. The
Core never runs pasted code; it guesses the language, counts structure,
and reports matching rules.

```json
{ "id": "innerhtml", "detect": ["innerhtml"], "severity": "warn",
  "title": { "ja": "innerHTMLへの代入", "en": "Assigning to innerHTML" },
  "advice": { "ja": "…", "en": "…" },
  "fix": "el.textContent = userText;" }
```

`detect` uses the same trigger forms as patterns, matched on lowercased,
whitespace-collapsed text. `severity` is `error` | `warn` | `info` and
orders the report. `fix` is an optional short snippet shown as-is.
`bad` + `good` (optional) render as a before/after pair instead of `fix`.
`langs` (optional) restricts the rule to guessed languages
(`JavaScript`, `TypeScript`, `Python`, `SQL`, `Bash`, `Rust`, `Go`,
`HTML`, `CSS`). Stack traces and Python tracebacks are summarized
(error line + innermost location) above the rule report.

### engine.appBuilder (app assembly from parts, Core >= 1.0)

Apps are assembled from declarative parts instead of selected from
finished templates. The pack declares the parts and the ja/en vocabulary
that asks for them; the Core parses the request, picks the parts, and
emits a single HTML file containing only the selected parts' markup,
styles, and logic. No pack code is executed: feature ids are a closed
set the Core assembler knows how to emit, and unknown ids are dropped
at import time.

```json
{ "appBuilder": {
  "fields": [
    { "id": "rating", "type": "rating",
      "label": { "ja": "評価", "en": "Rating" },
      "triggers": { "ja": ["星評価", "評価欄"],
                    "en": [{ "re": "\\bstar rating\\b" }] } }
  ],
  "features": [
    { "id": "search", "label": { "ja": "検索", "en": "search" },
      "triggers": { "ja": ["検索付き", "検索と"],
                    "en": [{ "re": "\\bsearch\\b" }] } }
  ],
  "appTypes": [
    { "id": "reading", "title": { "ja": "読書記録", "en": "Reading Log" },
      "storageKey": "assembled-reading",
      "triggers": { "ja": ["読書記録"], "en": [{ "re": "\\breading log\\b" }] },
      "fields": [{ "id": "title", "label": { "ja": "本のタイトル" } },
                 "author", "rating", "date"],
      "features": ["search", "sort", "stats"] }
  ],
  "hints": [
    { "match": ["睡眠", "sleep"], "fields": ["date", "minutes", "rating"],
      "features": ["chartMonthly", "stats", "streak"] }
  ]
} }
```

- `fields`: data-model parts. `type` is `text` | `textarea` | `number` |
  `date` | `select` (with `options`) | `checkbox` | `rating` | `url` |
  `email` | `tel` | `image` (FileReader data URL). Optional `unit`,
  `required`, and ja/en `triggers` so a request can add the field by
  naming it (「星評価を付けて」).
- `features`: UI/logic parts. Known ids: `list`, `form`, `edit`,
  `delete`, `storage`, `emptyState`, `responsive`, `countDisplay`,
  `confirmDelete`, `keyboard` (these are `base: true` in the Coding
  pack and always assembled), plus `search`, `searchHighlight`,
  `categoryFilter`, `sort`, `stats`, `chartMonthly`, `chartCategory`,
  `timer`, `darkMode`, `csvExport`, `csvImport`, `jsonBackup`,
  `calendar`, `reminder`, `print`, `share`, `undo`, `pagination`,
  `progressBar`, `streak`. Parts imply fields where needed (a monthly
  chart implies a date field, a progress bar implies a done checkbox);
  a category chart with nothing to group by becomes a monthly chart.
  Explicit negation (「検索なしで」) removes even default parts. A
  requested feature with no part (auth, billing...) is admitted in the
  reply, not faked.
- `appTypes`: named bundles of field refs (ids, or `{id, label}` for a
  per-type label override) plus default features and a `storageKey`.
  A request adds fields/features on top of the bundle, so combinations
  that were never prepared still assemble.
- `hints`: unknown app names (「○○記録/管理/リストアプリ」,
  "build a ○○ tracker/manager/log") fall back to generic CRUD; a hint
  whose `match` words appear in the noun picks better fields/features.
- Special-purpose scaffolds that do not decompose into CRUD parts
  (PeerJS chat/file transfer/calls, quiz, games, drum machine...) stay
  as `engine.patterns` templates and keep winning for those requests.
  Framework requests (React/Vue/Python...) never assemble.
- In Core-only mode no parts exist, so app assembly is disabled.

## Safety model

- Pack data is never executed by the Core: no `eval`, no `new Function` on
  pack strings, anywhere.
- Templates are text spliced with two slots; expressions and verify calls
  pass the restricted-shape checks above, at import time and again after
  slot filling.
- Invalid items are dropped individually; a pack with nothing usable is
  rejected with a reason. A newer format version is rejected whole.
- Imported packs (manifest, lexicon, knowledge, engine) are stored in
  IndexedDB and re-validated on every load and after backup restore.
  Since Core v1.1, pack metadata lives on a shelf separate from pack
  bodies: only the inserted cartridge is loaded, re-importing the same
  `manifest.id` replaces the old copy, and each selection keeps its own
  fingerprint-keyed index cache.

## Limits (v1, Core-enforced)

800 patterns, 300 pipeline ops, 400 diagnostics, 20000 knowledge entries,
2000 lexicon concepts, 40 triggers per item, trigger ≤ 160 chars,
template ≤ 20000 chars, explanation ≤ 1200 chars, verify call ≤ 300
chars, expression ≤ 90 chars, 80 app fields / 80 app features /
80 app types / 60 app hints.

## Workbench (coding) pack build

`packs/coding/pack-source.mjs` is the source definition (manifest, lexicon,
pipeline, diagnostics) and merges `patterns-extra.mjs`,
`patterns-more.mjs`, `patterns-apps.mjs`, `patterns-v22.mjs`,
`patterns-v23.mjs`, `diagnostics-extra.mjs`, and the app-assembly parts
in `app-builder.mjs`.
Knowledge merges four sources in order: the archived programming
knowledge (`packs/archive-2026-12-16/jsonl/プログラミング.jsonl`), then
`packs/coding/knowledge-web.mjs`, then
`packs/coding/knowledge-systems.mjs`, then
`packs/coding/knowledge-actionable.mjs`; a later entry with the same title
replaces the older one and the override count is reported.
`node tools/build_coding_pack.mjs` checks duplicate ids/titles, validates
through the Core's `parseCpack` (failing if anything is dropped), and
writes minified `packs/coding/Workbench.cpack` plus
`~/workspace/your_files/Workbench.cpack`. Same inputs, same bytes.

## Non-code packs (generic routing, Core >= 1.0)

Markdown patterns are document templates (emails, phrase sheets, chord
progressions, quizzes). The Core fires them on a generation request
(書いて/作って/考えて/教えて, write/draft/make...) plus a specific trigger
hit, and renders the template as a document, not a code fence. Explicit
code wording (アプリ/コード/関数, app/code/function...) routes to code
generation instead; 「コード進行」 is excluded from that check so music
requests still generate. Diagnostics without a `langs` restriction are
prose/domain rules (keigo, English mistakes, mix problems, common
misconceptions) and fire on an explicit check request (直して/添削/診断,
proofread/check this...). Request wording is matched bilingually, so mixed
requests like 「I am agree with you. を直して」 work either way language
detection falls. Templates are single-language; `explain` carries ja/en.

## Pack lineup and builds

Official packs, listed alphabetically: Atlas (`study`), Groovebox
(`music`), Inkwell (`writing`), Passport (`english`), Workbench
(`coding`), at v1.6.0 in ComfyPrism v3.0 and redistributed with official
signatures (see the `signature` section above). Pack files are named
after the proper name (`Atlas.cpack`, `Groovebox.cpack`,
`Inkwell.cpack`, `Passport.cpack`, `Workbench.cpack`); `manifest.id`
stays the stable
internal id. The archived knowledge
base (`packs/archive-2026-12-16/`, 25,125 entries) is fully distributed:
programming into coding, language/proverbs/literature/work/events into
writing, English into english, music into music, and the remaining 23
categories into study. Each pack adds curated `extraKnowledge` on top.

`node tools/build_pack.mjs <id>` builds a non-coding pack from
`packs/<id>/pack-source.mjs` (manifest, lexicon, engine,
`knowledgeCategories`, `extraKnowledge`), validates through `parseCpack`
failing if anything is dropped, and writes `packs/<id>/<File>.cpack` plus
`~/workspace/your_files/<File>.cpack`, where `<File>` is the pack's
proper name (Atlas, Groovebox, Inkwell, Passport). Workbench keeps
its own builder.
`node tools/test_packs.mjs` runs the cross-pack smoke battery.
