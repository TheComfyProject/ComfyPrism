// Build the ComfyPrism v1.2 HTML: single file, core entries embedded as chunked,
// dictionary-encoded JSON blocks (no Base64). Prints measured sizes.
import { createRequire } from 'module';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { gzipSync } from 'zlib';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const KnowledgeData = require(join(here, 'src/knowledge-core.js'));
const ComfyEngine = require(join(here, 'src/engine.js'));
const entries = KnowledgeData.entries;

// ---- dictionary encoding (dedup of categories / predicates / keywords) ----
const dict = [];
const dictIdx = new Map();
const d = (s) => {
  if (!dictIdx.has(s)) { dictIdx.set(s, dict.length); dict.push(s); }
  return dictIdx.get(s);
};
const encoded = {
  dict,
  entries: entries.map(e => [
    e.title,
    (e.keywords || []).map(d),
    e.body,
    (e.triples || []).map(([s, p, o]) => [s, d(p), o]),
    d(e.category),
    e.attrs && Object.keys(e.attrs).length ? e.attrs : null,
    // English layer: [title, body, aliasDictIdx[], [[factKeyIdx, valueIdxOrRaw]]]
    e.en ? [
      e.en.t || null,
      e.en.b || null,
      (e.en.a || []).map(d),
      e.en.f ? Object.entries(e.en.f).map(([k, v]) => [d(k), d(String(v))]) : null,
    ] : null,
  ]),
};
// dict must be finalized before serialization (d() mutates it during map above)
encoded.dict = dict;

const naiveJson = JSON.stringify(entries.map(({ id, ...rest }) => rest));
const encodedJson = JSON.stringify(encoded);
const rawBodyText = entries.map(e => e.title + '\n' + e.body).join('\n');
const bytes = (s) => Buffer.byteLength(s, 'utf8');
const measures = {
  entries: entries.length,
  enEntries: entries.filter(e => e.en && e.en.b).length,
  categories: entries.reduce((acc, e) => {
    acc[e.category] = (acc[e.category] || 0) + 1; return acc;
  }, {}),
  rawBodyTextBytes: bytes(rawBodyText),
  naiveJsonBytes: bytes(naiveJson),
  encodedJsonBytes: bytes(encodedJson),
  gzipNaiveBytes: gzipSync(naiveJson).length,
  gzipEncodedBytes: gzipSync(encodedJson).length,
  dictSize: dict.length,
  knowledgeFingerprint: ComfyEngine.indexFingerprint([entries]),
};

// ---- chunk the encoded JSON (lazy parse + DOM removal at boot) ----
const CHUNK = 49152;
const escaped = encodedJson.replace(/<\//g, '<\\/');
const chunks = [];
for (let i = 0; i < escaped.length; i += CHUNK) chunks.push(escaped.slice(i, i + CHUNK));
const chunkHtml = chunks.map((c, i) =>
  `<script type="application/vnd.comfyprism+json" data-knowledge-chunk="${i}">${c}</script>`
).join('\n');

const template = readFileSync(join(here, 'src/template.html'), 'utf8');
// logo assets (official logo B: black tile, thin prism, continuous spectrum
// wedge, amber apex dot; hand-drawn SVG + PNG, see tools/make_logo.py).
// In-app marks use the UI variant (same geometry, legible stroke weights at
// 28-56px); the favicon uses the simplified small-size variant.
const logoDir = existsSync(join(here, '..', 'your_files', 'comfyprism-logo'))
  ? join(here, '..', 'your_files', 'comfyprism-logo')
  : join(here, 'assets');
const logoSvg = readFileSync(join(logoDir, 'comfyprism-logo-ui.svg'), 'utf8').trim()
  .replace(' xmlns="http://www.w3.org/2000/svg"', '')
  .replace('<svg ', '<svg aria-hidden="true" focusable="false" ');
const faviconSvg = 'data:image/svg+xml,' +
  encodeURIComponent(readFileSync(join(logoDir, 'comfyprism-favicon.svg'), 'utf8').trim());
const appleIcon = 'data:image/png;base64,' +
  readFileSync(join(logoDir, 'apple-touch-icon.png')).toString('base64');
const faviconPng32 = 'data:image/png;base64,' +
  readFileSync(join(logoDir, 'comfyprism-logo-32.png')).toString('base64');
const faviconPng16 = 'data:image/png;base64,' +
  readFileSync(join(logoDir, 'comfyprism-logo-16.png')).toString('base64');
const engine = readFileSync(join(here, 'src/engine.js'), 'utf8');
const ui = readFileSync(join(here, 'src/ui.js'), 'utf8')
  .replace('__KNOWLEDGE_FINGERPRINT__', measures.knowledgeFingerprint);
const prism = readFileSync(join(here, 'src/prism.js'), 'utf8');

let html = template
  .replaceAll('__LOGO_SVG__', () => logoSvg)
  .replace('__FAVICON_SVG__', () => faviconSvg)
  .replace('__APPLE_ICON__', () => appleIcon)
  .replaceAll('__FAVICON_PNG32__', () => faviconPng32)
  .replace('__FAVICON_PNG16__', () => faviconPng16)
  .replace('__CHUNKS__', () => chunkHtml)
  .replace('__ENGINE__', () => engine)
  .replace('__PRISM__', () => prism)
  .replace('__UI__', () => ui);

const out = process.env.COMFYPRISM_OUT || (existsSync(join(here, '..', 'your_files'))
  ? join(here, '..', 'your_files', 'ComfyPrism_v1.2.html')
  : join(here, 'ComfyPrism_v1.2.html'));
writeFileSync(out, html);
measures.htmlBytes = bytes(html);
measures.chunks = chunks.length;
console.log(JSON.stringify(measures, null, 2));
console.log('written:', out);
