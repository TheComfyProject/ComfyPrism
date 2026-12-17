# Making a ComfyPrism pack (.cpack)

A pack is a cartridge for ComfyPrism: domain knowledge and declarative
generation rules that the Core loads when the pack is inserted and drops
when it is removed. This guide takes you from zero to a pack you can hand
to someone else. The full format reference is [`../packs/CPACK_FORMAT.md`](../packs/CPACK_FORMAT.md); the
smallest working example is `template.cpack` next to this guide. Copy it,
rename it, replace the contents.

## The safety model first

A `.cpack` is one UTF-8 JSON document. It is declarative data only:
JavaScript inside a pack is never executed by the Core — no `eval`, no
`new Function` on pack strings, anywhere. Templates are text with slots;
expressions and verify calls pass restricted-shape checks at import time
and again after slot filling. Invalid items are dropped individually, a
pack with nothing usable is rejected with a reason, and a pack written
for a newer format version is rejected whole instead of silently losing
rules. That is why a pack from a stranger is safe to import: the worst it
can do is contain wrong facts, and factual answers show which pack and
entry they came from.

## Anatomy

```json
{
  "format": "comfyprism.cpack",
  "version": 2,
  "manifest": { ... },
  "lexicon": { ... },
  "knowledge": [ ... ],
  "engine": { "patterns": [ ... ], "pipelines": [ ... ], "diagnostics": [ ... ] }
}
```

- `format` (required): exactly `"comfyprism.cpack"`.
- `version` (required): format version, currently `2`. Format 1 packs
  still load in a v2 Core; a v2 pack is rejected by a v1 Core with a
  clear message.
- `manifest` (required in practice): identity and display metadata.
- `lexicon`, `knowledge`, `engine`: optional sections, but a pack must
  contain at least one usable knowledge entry or generation rule, or it
  is rejected at import.

### manifest

```json
{
  "id": "template-sample",
  "name": { "ja": "Template（サンプル）", "en": "Template — Sample Pack" },
  "version": "0.1.0",
  "kind": "sample",
  "languages": ["ja", "en"],
  "core": ">=1.1",
  "updated": "2026-12-17",
  "knowledgeDate": "2026-12-17",
  "examples": { "ja": ["トマトの育て方を教えて"], "en": ["How do I grow tomatoes?"] },
  "topics": ["トマト", "水やり", "tomato", "watering"],
  "description": { "ja": "...", "en": "..." }
}
```

- `id`: stable internal id. Re-importing a pack with the same `id`
  replaces the old copy — that is how updates land, and duplicates never
  accumulate. Pick something unlikely to collide (`yourname-gardening`,
  not `gardening`) and never change it after publishing.
- `name`: what the Select pack list shows (English first, Japanese
  fallback). The official packs use "ProperName — Purpose" in English
  and "ProperName（用途）" in Japanese.
- `version`: your pack's own version, bumped on every release.
- `kind`: free-form category label.
- `languages`, `core`: informational. `core` is a compatibility note;
  the hard gate is the format `version`.
- `updated` / `knowledgeDate`: when the content was last refreshed, so
  stale knowledge is visible instead of silent. Keep them honest.
- `examples`: starter questions shown on the empty state while your pack
  is inserted (up to 6 per language). Write questions your pack actually
  answers well — they are the first thing a new user taps, and each one
  is a promise.
- `topics`: words that make the Core suggest inserting your pack when
  another cartridge cannot answer (up to 40). Use the words people
  actually type when they need your domain, in both languages. Too
  generic (`水`, `code`) means false suggestions; too specific means
  never suggested.

### knowledge

An array of entries. `title` and `body` are required; the rest is
optional.

```json
{ "title": "トマトの育て方",
  "keywords": ["トマト", "育て方", "家庭菜園", "栽培"],
  "body": "トマトは日当たりと風通しのよい場所で育てる。…",
  "triples": [["トマト", "is-a", "ナス科の野菜"]],
  "category": "家庭菜園", "attrs": {},
  "en": { "t": "Growing tomatoes", "b": "Grow tomatoes where…",
          "a": ["tomato", "growing tomatoes"] } }
```

Writing entries that actually get found:

- One topic per entry. Retrieval is BM25 over the entry text plus a
  coverage check; a long entry covering five topics matches weakly on
  all five and may be declined as unrelated. Five short entries beat one
  long one.
- Put the words people ask with in `title` and `keywords`, including
  synonyms and common misphrasings. If users say 「被る」 and your entry
  only says 「重なる」, add both. Keywords are cheap; missing ones are
  invisible entries.
- Answer in the first sentence. `body` is composed into the reply, so
  lead with the fact, then the detail, then the caveat.
- Keep numbers and dates in the body as plain text, and set
  `knowledgeDate` in the manifest so readers can judge freshness.
- `triples` are `[subject, relation, object]` relations used for
  explanation and comparison answers (`is-a`, `caused-by`,
  `depends-on`…). Optional, but a few per entry help "why" and
  "what is the difference" questions.
- `en` carries the English title (`t`), body (`b`), and aliases (`a`).
  A pack can be Japanese-only or English-only; entries without `en`
  simply do not answer in English. Both languages' triggers are always
  matched regardless of reply language, so mixed requests work.

### engine.patterns (generation templates)

A pattern fires on a generation request (書いて/作って/考えて/教えて,
write/draft/make…) plus a specific trigger hit.

```json
{ "id": "watering-schedule", "lang": "markdown",
  "triggers": { "ja": ["水やりのスケジュール", "水やり表"],
                "en": ["watering schedule", "watering plan"] },
  "template": "# 水やりスケジュール（目安）\n\n| 時期 | … |",
  "explain": { "ja": "…", "en": "…" },
  "priority": 6 }
```

- `lang`: `markdown` renders as a document (emails, checklists, tables,
  quizzes). Code languages (`javascript`, `python`, `css`, …) render as
  a code block; HTML blocks gain a sandboxed Preview and Download.
- `triggers`: literal substrings, case-insensitive, per language.
  `{ "t": "お礼メール", "strong": true }` marks direction-specific
  wording that beats a generic trigger. `{ "re": "\\bdebounce\\b" }` is
  a regex source, with guards: ≤ 120 chars, no backreferences, no
  lookaround, no nested quantifiers, no repeated `.*` / `.+`.
- Make triggers specific. A pattern that fires on a vague word will
  produce confident wrong output, which is worse than saying "I don't
  know". Add `exclude` triggers to veto a pattern when a neighbouring
  topic is mentioned.
- `template` slots for code patterns: `{{name}}` (function name from the
  request, else `defaultName`), `{{n}}` / `{{m}}` (numbers, else
  `defaultN` / `defaultM`), `{{text}}` (quoted text), and
  `{{namePascal}}` / `{{nameSnake}}` / `{{nameKebab}}`. Max 20,000
  chars. `files` (up to 8 `{path, lang, template}` entries) makes a
  multi-file scaffold instead.
- `explain.ja` / `explain.en`: shown under the output, in the reply
  language. Say what to replace or check, not just what it is.
- `verify` (optional, code patterns): `{ "call": "{{name}}(2, 3)",
  "expect": 5 }`. The call must be exactly one plain function call with
  literal arguments only; anything else is rejected and the pattern
  ships without verification. For JavaScript the UI runs it in a
  throwaway Worker and reports the real result.
- `priority` (optional, −20..30): scoring weight. Specific triggers
  already beat generic ones; priority ≥ 15 marks a scaffold that also
  beats pipeline composition.

### engine.diagnostics (check rules)

Rules matched against pasted text or an error message. The Core never
runs pasted code. Without a `langs` restriction, a diagnostic is a
prose/domain rule and fires on an explicit check request (直して/添削/
診断, proofread/check this…).

```json
{ "id": "overwatering",
  "detect": ["水をあげすぎ", "毎日水をあげている", "overwatering"],
  "severity": "warn",
  "title": { "ja": "水の与えすぎ", "en": "Overwatering" },
  "advice": { "ja": "…", "en": "…" },
  "bad": "土が湿っていても毎日決まった時間に水を与える。",
  "good": "土の表面が乾いたのを確認してから与える。" }
```

`severity` is `error` | `warn` | `info` and orders the report. `fix` is
an optional short snippet shown as-is; `bad` + `good` render as a
before/after pair instead. `langs` restricts the rule to guessed
languages (`JavaScript`, `Python`, `SQL`, …).

### lexicon, pipelines, appBuilder (advanced)

`lexicon` declares concept vocabulary that pipeline operations and
patterns reference; `engine.pipelines` declares composable operations
(filter/map/sort/unique/terminal…) the Core chains in request order;
`engine.appBuilder` declares fields, features, and app types for
single-HTML app assembly from parts. Most packs need none of these.
If yours does, [`../packs/CPACK_FORMAT.md`](../packs/CPACK_FORMAT.md) is the reference, and the Workbench
pack is the worked example.

## Limits (Core-enforced)

800 patterns, 300 pipeline ops, 400 diagnostics, 20,000 knowledge
entries, 2,000 lexicon concepts, 40 triggers per item, trigger ≤ 160
chars, template ≤ 20,000 chars, explanation ≤ 1,200 chars, verify call
≤ 300 chars, expression ≤ 90 chars, 80 app fields / 80 app features /
80 app types / 60 app hints. Items over a limit are dropped or
truncated at import, so stay well under them.

## Build it

1. Copy `template.cpack` and rename the file after your pack's proper
   name (`Gardening.cpack`). The file name is for humans; `manifest.id`
   is the identity.
2. Edit the manifest first: `id`, `name`, `version`, `examples`,
   `topics`, `description`, dates.
3. Replace the knowledge entries, pattern, and diagnostic with your
   domain. Any text editor works; keep the file valid JSON (watch
   trailing commas and unescaped quotes inside templates — `\n` for
   newlines in template strings).
4. For anything beyond a handful of entries, generate the JSON with a
   script instead of hand-editing. The official packs are built that
   way: a source definition merged by a build script that validates
   through the Core's `parseCpack` and fails if anything is dropped.

## Test it

1. Validate the JSON: `python3 -m json.tool YourPack.cpack > /dev/null`
   or any JSON validator. A syntax error is the most common failure.
2. Import it into ComfyPrism (Select pack → import, or drop the file on
   the page). The import result shows how many entries, patterns, and
   diagnostics were accepted. If the counts are lower than what you
   wrote, something was dropped as invalid — check trigger shapes,
   template length, and required fields.
3. Insert the pack and tap every `examples` question. Each one must
   answer well; fix the entry or change the example.
4. Ask the same things in different words, including slang and
   half-finished phrasing. Where it misses, add keywords or triggers —
   not more entries. Where it answers confidently with the wrong entry,
   narrow the triggers or add `exclude` words; a wrong answer is worse
   than "I don't know".
5. Switch to Core only and confirm your facts are gone, then re-import
   the same file and confirm it replaces instead of duplicating.

## Share it

A pack is one file. Put it anywhere a file can go: a GitHub repository
or release, your own site, a chat attachment. Tell people the pack name,
what it covers, its version, and that importing is safe because pack
code is never executed. When you update it, bump `manifest.version` and
`updated`, keep the same `manifest.id`, and users who re-import get the
new copy in place of the old one.

Content quality is the pack author's responsibility. Date your
knowledge, prefer facts you can stand behind, and remember that answers
show your pack's name as their source.
