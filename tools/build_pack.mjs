// Build a non-coding .cpack from packs/<id>/pack-source.mjs plus archived
// knowledge categories. Usage: node tools/build_pack.mjs <pack-id>
// The pack source exports: manifest, lexicon, engine, knowledgeCategories
// (archive category names), and optionally extraKnowledge (curated entries
// merged last, replacing same-title archive entries).
// Writes packs/<id>/<file>.cpack and ~/workspace/your_files/<file>.cpack
// (<file> is the pack's proper name, e.g. english -> Passport; manifest.id
// stays the stable internal id),
// validates through the Core's parseCpack, and fails if anything the
// source declared was dropped by sanitization.
import { createRequire } from 'module';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { gzipSync } from 'zlib';
import { dirname, join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const require = createRequire(import.meta.url);
const ComfyEngine = require(join(root, 'src/engine.js'));

const id = process.argv[2];
if (!id || !/^[a-z][a-z0-9-]*$/.test(id)) {
  console.error('usage: node tools/build_pack.mjs <pack-id>');
  process.exit(1);
}
const src = await import(pathToFileURL(join(root, 'packs', id, 'pack-source.mjs')).href);
const { manifest, lexicon = {}, engine, knowledgeCategories = [],
  extraKnowledge = [] } = src;
if (!manifest || manifest.id !== id)
  throw new Error(`manifest.id must be "${id}"`);
if (!engine || !Array.isArray(engine.patterns))
  throw new Error('pack source must export engine.patterns');

// Knowledge: archived categories first, curated extras last (same title wins).
const byTitle = new Map();
let overridden = 0;
const sourceCounts = {};
const addEntries = (name, list) => {
  sourceCounts[name] = list.length;
  const seenHere = new Set();
  for (const e of list) {
    if (!e.title || !e.body)
      throw new Error(`${name}: knowledge entry without title/body`);
    if (!e.en || !e.en.b)
      throw new Error(`${name}: knowledge entry without English layer: ${e.title}`);
    if (seenHere.has(e.title))
      throw new Error(`${name}: duplicate knowledge title: ${e.title}`);
    seenHere.add(e.title);
    if (byTitle.has(e.title)) overridden++;
    byTitle.set(e.title, {
      title: e.title, keywords: e.keywords || [], body: e.body,
      triples: e.triples || [], category: e.category || manifest.kind || id,
      attrs: e.attrs || {}, en: e.en,
    });
  }
};
for (const cat of knowledgeCategories) {
  const p = join(root, 'packs/archive-2026-12-16/jsonl', `${cat}.jsonl`);
  const list = readFileSync(p, 'utf8').split('\n').filter(l => l.trim())
    .map(l => JSON.parse(l));
  addEntries(`archive:${cat}`, list);
}
if (extraKnowledge.length) addEntries('extra', extraKnowledge);
const knowledge = [...byTitle.values()];

// Declarative ids must be unique; a collision would shadow rules silently.
for (const [name, ids] of [
  ['patterns', engine.patterns.map(p => p.id)],
  ['diagnostics', (engine.diagnostics || []).map(d => d.id)],
]) {
  const seen = new Set();
  for (const x of ids) {
    if (seen.has(x)) throw new Error(`duplicate ${name} id: ${x}`);
    seen.add(x);
  }
}

const pack = {
  format: 'comfyprism.cpack',
  version: 2,
  manifest,
  lexicon,
  knowledge,
  engine: {
    patterns: engine.patterns,
    pipelines: engine.pipelines || [],
    diagnostics: engine.diagnostics || [],
  },
};
const text = JSON.stringify(pack);
const t0 = performance.now();
const parsed = ComfyEngine.parseCpack(text);
const parseMs = performance.now() - t0;
if (!parsed.ok) throw new Error(`parseCpack rejected pack: ${parsed.error}`);
const want = {
  entries: knowledge.length,
  patterns: engine.patterns.length,
  diagnostics: (engine.diagnostics || []).length,
};
for (const k of Object.keys(want)) {
  if (parsed.summary[k] !== want[k])
    throw new Error(`sanitization dropped ${k}: declared ${want[k]}, kept ${parsed.summary[k]}`);
}

mkdirSync(join(root, 'packs', id), { recursive: true });
const FILE = { writing: 'Inkwell', english: 'Passport', music: 'Groovebox', study: 'Atlas' };
const file = FILE[id] || id;
const out1 = join(root, 'packs', id, `${file}.cpack`);
writeFileSync(out1, text);
const yourFiles = join(root, '..', 'your_files');
let out2 = null;
if (existsSync(yourFiles)) {
  out2 = join(yourFiles, `${file}.cpack`);
  writeFileSync(out2, text);
}
console.log(JSON.stringify({
  id, version: manifest.version, sources: sourceCounts, overridden,
  summary: parsed.summary,
  bytes: Buffer.byteLength(text, 'utf8'),
  gzipBytes: gzipSync(text).length,
  parseMs: Math.round(parseMs * 10) / 10,
  written: [out1, out2].filter(Boolean),
}, null, 2));
