// Build the Coding pack (.cpack) from its source definition plus the
// programming knowledge sources. Deterministic: same inputs, same bytes.
// Knowledge merge order: legacy 301 JSONL first, then the curated web /
// systems sources; a later entry with the same title replaces the older
// one (that is how stale entries get updated), and the override count is
// reported so it never happens silently.
// Writes packs/coding/Workbench.cpack and ~/workspace/your_files/Workbench.cpack
// (when that directory exists), then validates the result through the
// Core's own parseCpack and prints measured sizes / parse time.
import { createRequire } from 'module';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { gzipSync } from 'zlib';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { manifest, lexicon, engine } from '../packs/coding/pack-source.mjs';
import { entries as webEntries } from '../packs/coding/knowledge-web.mjs';
import { entries as systemsEntries } from '../packs/coding/knowledge-systems.mjs';
import { entries as actionableEntries } from '../packs/coding/knowledge-actionable.mjs';
import { entries as v27Entries } from '../packs/coding/knowledge-v27.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const require = createRequire(import.meta.url);
const ComfyEngine = require(join(root, 'src/engine.js'));

// Archived programming knowledge (the pre-Core knowledge base) goes in
// first; curated sources override same-title entries with fresher text.
const archivePath = join(root, 'packs/archive-2026-12-16/jsonl/プログラミング.jsonl');
const archive = readFileSync(archivePath, 'utf8').split('\n').filter(l => l.trim())
  .map(l => JSON.parse(l));

const byTitle = new Map();
let overridden = 0;
const sources = [
  ['archive-programming', archive],
  ['knowledge-web', webEntries],
  ['knowledge-systems', systemsEntries],
  ['knowledge-actionable', actionableEntries],
  ['knowledge-v27', v27Entries],
];
const sourceCounts = {};
for (const [name, list] of sources) {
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
      triples: e.triples || [], category: e.category || 'プログラミング',
      attrs: e.attrs || {}, en: e.en,
    });
  }
}
const knowledge = [...byTitle.values()];

// Declarative ids must be unique; a collision would shadow rules silently.
for (const [name, ids] of [
  ['patterns', engine.patterns.map(p => p.id)],
  ['pipeline ops', engine.pipelines.flatMap(p => p.ops.map(o => o.id))],
  ['diagnostics', (engine.diagnostics || []).map(d => d.id)],
  ['app fields', (engine.appBuilder?.fields || []).map(f => f.id)],
  ['app features', (engine.appBuilder?.features || []).map(f => f.id)],
  ['app types', (engine.appBuilder?.appTypes || []).map(t => t.id)],
]) {
  const seen = new Set();
  for (const id of ids) {
    if (seen.has(id)) throw new Error(`duplicate ${name} id: ${id}`);
    seen.add(id);
  }
}

const pack = {
  format: ComfyEngine.CPACK_FORMAT,
  version: ComfyEngine.CPACK_VERSION,
  manifest,
  lexicon,
  knowledge,
  engine,
};
const text = JSON.stringify(pack);

// Validate through the exact code path the app uses at import time, and
// fail the build if any declarative item was dropped as invalid.
const parsed = ComfyEngine.parseCpack(text);
if (!parsed.ok) throw new Error('parseCpack rejected the built pack: ' + parsed.error);
const declaredPatterns = engine.patterns.length;
const declaredOps = engine.pipelines.reduce((n, p) => n + p.ops.length, 0);
const declaredDiagnostics = (engine.diagnostics || []).length;
if (parsed.summary.patterns !== declaredPatterns)
  throw new Error(`patterns dropped: declared=${declaredPatterns} accepted=${parsed.summary.patterns}`);
if (parsed.summary.ops !== declaredOps)
  throw new Error(`pipeline ops dropped: declared=${declaredOps} accepted=${parsed.summary.ops}`);
if (parsed.summary.diagnostics !== declaredDiagnostics)
  throw new Error(`diagnostics dropped: declared=${declaredDiagnostics} accepted=${parsed.summary.diagnostics}`);
const declaredApp = engine.appBuilder || { fields: [], features: [], appTypes: [] };
if (parsed.summary.appFields !== declaredApp.fields.length)
  throw new Error(`app fields dropped: declared=${declaredApp.fields.length} accepted=${parsed.summary.appFields}`);
if (parsed.summary.appFeatures !== declaredApp.features.length)
  throw new Error(`app features dropped: declared=${declaredApp.features.length} accepted=${parsed.summary.appFeatures}`);
if (parsed.summary.appTypes !== declaredApp.appTypes.length)
  throw new Error(`app types dropped: declared=${declaredApp.appTypes.length} accepted=${parsed.summary.appTypes}`);
if (parsed.summary.entries !== knowledge.length)
  throw new Error(`knowledge dropped: declared=${knowledge.length} accepted=${parsed.summary.entries}`);

const outPaths = [join(root, 'packs/coding/Workbench.cpack')];
const yourFiles = join(root, '..', 'your_files');
if (existsSync(yourFiles)) outPaths.push(join(yourFiles, 'Workbench.cpack'));
for (const p of outPaths) writeFileSync(p, text);

// Measured parse time: median of 21 single JSON.parse runs.
const times = [];
for (let i = 0; i < 21; i++) {
  const t0 = performance.now();
  JSON.parse(text);
  times.push(performance.now() - t0);
}
times.sort((a, b) => a - b);
const categories = {};
for (const e of knowledge) categories[e.category] = (categories[e.category] || 0) + 1;
console.log(JSON.stringify({
  manifestVersion: manifest.version,
  formatVersion: ComfyEngine.CPACK_VERSION,
  knowledge: knowledge.length,
  knowledgeSources: sourceCounts,
  knowledgeOverridden: overridden,
  categories,
  patterns: declaredPatterns,
  pipelineOps: declaredOps,
  diagnostics: declaredDiagnostics,
  lexiconConcepts: Object.keys(lexicon).length,
  appFields: declaredApp.fields.length,
  appFeatures: declaredApp.features.length,
  appTypes: declaredApp.appTypes.length,
  bytes: Buffer.byteLength(text, 'utf8'),
  gzipBytes: gzipSync(text).length,
  jsonParseMedianMs: +times[10].toFixed(3),
  written: outPaths,
}, null, 2));
