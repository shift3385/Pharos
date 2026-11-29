#!/usr/bin/env node
// Which chapters of the user manual a change reaches (docs/manual/PENDIENTES.md).
//
//   npm run manual:impact -- 20            chapter 20 and every chapter that depends on it
//   npm run manual:impact -- equipo 8      several, by number or id
//
// The dependency tree is the tours' own (e2e/tours/manifest.ts): a chapter
// makes named data (PREREQUISITES, `madeBy`), other data is built on it
// (`after`), and later chapters read it (`uses`). A chapter that changes may
// change what those later chapters find, so they are updated and run again
// with it, in the same story (Liomar, Jorge, «Pharos»). A second part of a
// chapter (`partOf`) goes with its chapter both ways.

import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoDir = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The chapters `start` reaches: themselves, then every chapter that reads
 *  data they (or a chapter they reach) make, in the tours' run order. */
export function impactedChapters(start, chapters, prerequisites) {
  const chapter = (key) => {
    const c = chapters.find((x) => x.id === key || String(x.number) === String(Number(key)));
    if (!c) throw new Error(`unknown chapter «${key}» (use its number or id)`);
    return c;
  };
  const hit = new Set(start.map((k) => chapter(k).id));
  let grew = true;
  while (grew) {
    grew = false;
    // Data made by a hit chapter, and everything built on it.
    const data = new Set(prerequisites.filter((p) => p.madeBy && hit.has(p.madeBy)).map((p) => p.id));
    let more = true;
    while (more) {
      more = false;
      for (const p of prerequisites) {
        if (!data.has(p.id) && p.after.some((a) => data.has(a))) {
          data.add(p.id);
          more = true;
        }
      }
    }
    for (const c of chapters) {
      if (hit.has(c.id)) continue;
      const reads = (c.uses ?? []).some((u) => data.has(u));
      const sameChapter = (c.partOf && hit.has(c.partOf)) || chapters.some((o) => o.partOf === c.id && hit.has(o.id));
      if (reads || sameChapter) {
        hit.add(c.id);
        grew = true;
      }
    }
  }
  return chapters.filter((c) => hit.has(c.id));
}

/** `--spec` for run-tours: the tour files of `list`, as one expression. */
export const specFor = (list) =>
  `^(${list
    .filter((c) => c.file)
    .map((c) => c.file.replace(/\.tour\.ts$/, "").replace(/[.]/g, "\\."))
    .join("|")})\\.tour`;

async function main() {
  const keys = process.argv.slice(2);
  if (keys.length === 0) {
    console.error("usage: npm run manual:impact -- <chapter number or id> [...]");
    process.exit(2);
  }
  const { CHAPTERS, PREREQUISITES } = await import(pathToFileURL(join(repoDir, "e2e", "tours", "manifest.ts")).href);
  const list = impactedChapters(keys, CHAPTERS, PREREQUISITES);
  const asked = new Set(keys.map((k) => CHAPTERS.find((c) => c.id === k || String(c.number) === String(Number(k)))?.id));
  console.log("Capítulos que hay que revisar, actualizar y volver a probar (en el orden de los tours):");
  for (const c of list) {
    const why = asked.has(c.id) ? "el cambio" : c.partOf ? `segunda parte del capítulo ${c.number}` : "usa datos que el cambio puede alterar";
    console.log(`  ${String(c.number).padStart(2)} · ${c.title}${c.inManual === false && !c.partOf ? " (preparación)" : ""} — ${why}`);
  }
  console.log(`\nTours: npm run manual -- --spec "${specFor(list)}"`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
