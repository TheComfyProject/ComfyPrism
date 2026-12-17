// Cross-pack smoke battery for the formal-release pack lineup.
// Run after building packs: node tools/test_packs.mjs
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const require = createRequire(import.meta.url);
const KnowledgeData = require(join(root, 'src/knowledge-core.js'));
const ComfyEngine = require(join(root, 'src/engine.js'));

let pass = 0, fail = 0;
const failures = [];
const check = (name, cond, detail) => {
  if (cond) pass++;
  else { fail++; failures.push(`${name}: ${detail || ''}`); }
};
const load = (id) => {
  const FILE = { coding: 'Workbench', writing: 'Inkwell', english: 'Passport', music: 'Groovebox', study: 'Atlas' };
  const text = readFileSync(join(root, 'packs', id, `${FILE[id] || id}.cpack`), 'utf8');
  const parsed = ComfyEngine.parseCpack(text);
  check(`parse-${id}`, parsed.ok, parsed.error);
  console.log(id, JSON.stringify(parsed.summary),
    'bytes', Buffer.byteLength(text, 'utf8'));
  return parsed.pack;
};
const packs = {};
for (const id of ['coding', 'writing', 'english', 'music', 'study'])
  packs[id] = load(id);

function ask(packId, q, { intent, includes = [], excludes = [] } = {}) {
  const eng = ComfyEngine.createEngine({
    entries: KnowledgeData.entries,
    packs: packId ? [packs[packId]] : [],
  });
  const r = eng.reply(q);
  let ok = true;
  const probs = [];
  if (intent && r.intent !== intent) { ok = false; probs.push(`intent=${r.intent}`); }
  for (const s of includes)
    if (!r.text.includes(s)) { ok = false; probs.push(`missing「${s}」`); }
  for (const s of excludes)
    if (r.text.includes(s)) { ok = false; probs.push(`has「${s}」`); }
  check(`${packId || 'core'}:${q}`, ok,
    `A=${r.text.slice(0, 300)} ${probs.join(',')}`);
  return r;
}

// Core only: no factual knowledge, honest unknown.
ask(null, 'フランスの首都は？', { excludes: ['パリです'] });
ask(null, 'こんにちは', { intent: 'greeting' });

// Writing: generation, diagnosis, archive knowledge, self-intro routing.
ask('writing', '納期遅れの謝罪メール書いて', { intent: 'generate' });
ask('writing', '自己紹介文を書いて', { intent: 'generate', excludes: ['ComfyPrismと申します'] });
ask('writing', '「まず最初に確認することができます」を直して',
  { intent: 'diagnose', includes: ['まず最初に'] });
ask('writing', '石の上にも三年ってどういう意味？', { intent: 'fact' });

// English: phrases, mixed-language diagnosis, grammar knowledge.
ask('english', 'ホテルで使う英語フレーズを教えて', { intent: 'generate' });
ask('english', 'I am agree with you. を直して', { intent: 'diagnose' });
ask('english', '自己紹介の英文を書いて', { intent: 'generate' });
ask('english', '仮定法過去について教えて', { intent: 'definition' });

// Music: chord progression (コード進行 must not read as code), diagnosis.
ask('music', 'ハウスっぽいコード進行を考えて', { intent: 'generate' });
ask('music', '低音が濁るのを診断して', { intent: 'diagnose' });
ask('music', 'Camelotホイールって何？', { intent: 'definition' });
ask('music', '90分のDJセットの構成を考えて',
  { intent: 'generate', includes: ['90'] });

// Study: archive knowledge at scale, quiz as document, misconception fix.
ask('study', 'フランスの首都は？', { intent: 'fact', includes: ['パリ'] });
ask('study', '地理クイズを作って', { intent: 'generate', excludes: ['```markdown'] });
ask('study', '夏は太陽に近いから暑いって書いたけど、直して', { intent: 'diagnose' });
ask('study', 'What is the capital of France?',
  { intent: 'fact', includes: ['Paris'] });

// Coding still routes code requests, not document templates.
ask('coding', '偶数だけ取り出して2倍にして合計する関数を書いて',
  { intent: 'code', includes: ['filter'] });
ask('coding', 'README雛形を作って', { intent: 'generate' });

console.log(`pass=${pass} fail=${fail}`);
for (const f of failures) console.log('FAIL', f);
process.exit(fail ? 1 : 0);
