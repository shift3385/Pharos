// The manual's alphabetical index (MAN-06), apart from build-manual.mjs so
// scripts/manual.test.mjs can test it. Its terms are the glossary's
// (Apéndice B); each points to the pages where the manual treats it.

/** Lower case, without accents: «Revisión» and «revision» match. */
export const fold = (s) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/**
 * The glossary's entries, from its «##» letter sections (with the chapter
 * links already expanded: `[7](07-requisitos.md "…")`).
 * Returns [{ term, see, chapters }]: `see` is the target of a «Véase «X».»
 * entry, `chapters` the ids of the chapters it links to, in order.
 */
export function glossaryEntries(sections) {
  const out = [];
  for (const { body } of sections) {
    for (const entry of body.split(/\n\s*\n/)) {
      const m = /^\*\*(.+?)\.\*\*\s+([\s\S]*)$/.exec(entry.trim());
      if (!m) continue;
      const see = /^Véase «([^»]+)»\.?$/.exec(m[2].trim())?.[1] ?? null;
      const chapters = [...new Set([...m[2].matchAll(/\]\(\d+-([a-z-]+)\.md/g)].map((x) => x[1]))];
      out.push({ term: m[1].replaceAll("`", ""), see, chapters });
    }
  }
  return out;
}

/** The term as a whole word (or its plural), without accents or case. */
function termPattern(term) {
  const t = fold(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${t}(?:s|es)?(?![\\p{L}\\p{N}])`, "u");
}

/**
 * Where each term is treated. `book`: the chapters in book order,
 * [{ id, anchor, steps: [{ anchor, title, text }] }]. In each chapter the
 * glossary links a term to, it points to the steps whose title names it or,
 * if none, the first `perChapter` steps whose text does, or else the chapter
 * itself. Returns [{ term, see, anchors }], anchors in book order.
 */
export function indexEntries(entries, book, perChapter = 3) {
  return entries.map(({ term, see, chapters }) => {
    if (see) return { term, see, anchors: [] };
    const re = termPattern(term);
    const anchors = [];
    for (const c of book) {
      if (!chapters.includes(c.id)) continue;
      const inTitle = c.steps.filter((s) => re.test(fold(s.title)));
      const inText = c.steps.filter((s) => !inTitle.includes(s) && re.test(fold(s.text)));
      const hits = (inTitle.length ? inTitle : inText).slice(0, perChapter);
      anchors.push(...(hits.length ? hits.map((s) => s.anchor) : [c.anchor]));
    }
    return { term, see, anchors };
  });
}

/** The entries grouped by their first letter (accents folded), in order. */
export function byLetter(entries) {
  const groups = new Map();
  for (const e of entries) {
    const letter = fold(e.term)[0].toUpperCase();
    if (!groups.has(letter)) groups.set(letter, []);
    groups.get(letter).push(e);
  }
  return [...groups];
}
