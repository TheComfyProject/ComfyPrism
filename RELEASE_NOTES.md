# ComfyPrism v1.0-alpha

First public alpha of ComfyPrism, the Offline Cognitive System: a
conversational system that runs entirely inside one HTML file, fully
offline, with no real LLM and no trained weights inside.

Download `ComfyPrism_v1.0-alpha.html` (about 2.40 MB) and double-click it.
No install, no server, no account, no network. Or try it in the browser
from the project page.

## Highlights

- **5,885 knowledge entries** across 33 categories (science, geography,
  history, programming, music, food, film, games, animals, sports,
  everyday life, and more), every entry with an English layer. The product
  surface is English-first; ask in Japanese and it answers in Japanese.
- **Honest by design.** Answers come from knowledge packed into the file,
  searched with BM25, with intent classified by Naive Bayes plus rules and
  a knowledge graph for relational reasoning. Weak matches produce an
  honest "I don't know" instead of a confident wrong answer.
- **Show reasoning.** A top-bar toggle reveals the actual intent
  classification, search hits with scores, reasoning steps, and
  code-verification result under each reply.
- **Polite by default, adaptive tone.** Replies start polite in both
  languages and soften as you speak casually. Settings → Tone can fix
  Auto / Polite / Friendly / Casual, and chat commands such as "be casual"
  or 「タメ口で話して」 work.
- **Slang understanding.** `how are u`, `sup`, `yo`, `thx`, `idk`, `gonna`,
  やっほー, おっす, あざす, まじか, ねむ, はらへった, 草, `w`, and emoji-only
  reactions are understood instead of treated as unknown.
- **Self-knowledge.** Ask who it is, how it works, how it differs from an
  LLM or ChatGPT, what its limits are, or how many knowledge entries it
  carries; live values come from real data.
- **Conversation and memory.** Follow-ups ("and then?", "why?", "give me
  an example"), correction repair, jokes, riddles, shiritori,
  recommendations, and question-backs. Teach it facts and
  self-introductions (name, likes, location, job, hobby) and it recalls
  them later.
- **Code generation** from 43 JavaScript / Python / HTML-CSS patterns with
  request parameters reflected. Pure-function JavaScript patterns are
  executed in a Worker and reported as verified or mismatched.
- **.prism backup/restore.** Settings → Data & backup exports settings,
  all chats, learned facts, profile, and imported knowledge packs to one
  `.prism` file with checksum validation. Import shows a summary and
  restores with Replace or Merge; broken files are rejected without
  touching current data.
- **Interface.** Modern AI-chat layout with sidebar history, streaming
  replies, suggestion cards, and follow-up chips. Dark mode is neutral
  charcoal gray (Light / Dark / System). Settings cover answer length,
  tone, language, font size, streaming, and Enter-to-send, plus a
  Developer section with knowledge statistics and knowledge-pack
  import/export. The app shell is fixed to the viewport; only the
  conversation area scrolls.
- **Identity.** Official logo: black tile, thin cream prism, white beam
  in, continuous spectrum out, amber dot at the apex. Favicon and
  apple-touch-icon are embedded as data URIs.

## Privacy

No accounts, no tracking, no analytics, no external requests. The file
contains no external URLs, fonts, or CDN references. Chats, settings,
learned facts, and profile stay in your browser; export a `.prism` backup
if you want them to survive clearing browser data.

## Known limitations

- This is an alpha and not an LLM. It cannot answer outside its
  knowledge, never connects to the internet, and has no current
  information.
- Complex paraphrase, long-document reading, ambiguous expressions, and
  free multi-step reasoning are weak points.
- Code generation is pattern-based, not free program synthesis. Only
  pure-function JavaScript patterns are execution-verified.
- Health entries are general knowledge only. Classical literature dates
  are approximate; animal diet classifications are simplified; film,
  literature, and game entries omit plot summaries. Present-tense
  descriptions can go stale.
- The `.prism` checksum detects corruption; it is not a tamper-proof
  signature.
- Saved data is browser-side storage and does not travel with the HTML
  file. Use `.prism` export/import to move between browsers or machines.

## Verification

520 headless tests pass, covering conversation behavior in both
languages, slang normalization, tone adaptation, self-knowledge, profile
memory, `.prism` export/import round-trips and rejection of broken files,
embedded-knowledge decoding, logo geometry, favicon validity, and the
fixed app shell. Engine build measures about 0.66 s in Node at 5,885
entries; the single HTML is 2,400,513 bytes.
