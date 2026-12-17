// ComfyPrism Core knowledge: self-knowledge + conversation topics only.
//
// Factual / encyclopedic knowledge no longer lives in the Core. The former
// built-in tables (25,125 entries, including the unverified v06 expansion)
// were archived as pack material under packs/archive-2026-12-16/ on
// 2026-12-16, to return later as swappable knowledge cartridges. The Core
// keeps what every cartridge needs: Japanese/English understanding,
// dialogue state, memory, reasoning, and the search machinery packs plug
// into. What remains embedded here is only what the system must know about
// itself, plus light conversation topics so small talk has somewhere to go.
//
// Entry: {id,title,keywords[],body,triples[[s,p,o]],category,attrs{},
//         en?:{t:English title, b:English body, a:[aliases], f:{factKey:value}}}
const KnowledgeData = (() => {
  const entries = [];
  let seq = 0;
  const add = (title, keywords, body, triples, category, attrs, en) => {
    const e = { id: 'core' + (++seq), title, keywords: keywords || [], body,
      triples: triples || [], category: category || '一般', attrs: attrs || {} };
    if (en) e.en = en;
    entries.push(e);
    return e;
  };
  const H = (category) => (title, keywords, body, triples, attrs, en) =>
    add(title, keywords, body, triples, category, attrs, en);

  if (typeof require !== 'undefined') {
    require('./knowledge-self.js')({ entries, add, H });
  }

  return { entries, add, H };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = KnowledgeData;
