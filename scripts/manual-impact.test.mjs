import { test } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { impactedChapters, specFor } from "./manual-impact.mjs";

const ids = (list) => list.map((c) => c.id);

// A small tree: A makes x, y is built on x, B reads y, C reads nothing of
// theirs, D is the second part of B.
const chapters = [
  { id: "a", number: 1, title: "A", file: "01-a.tour.ts" },
  { id: "b", number: 2, title: "B", file: "02-b.tour.ts", uses: ["y"] },
  { id: "c", number: 3, title: "C", file: "03-c.tour.ts", uses: ["z"] },
  { id: "d", number: 2, title: "B (2)", file: "02-b-2.tour.ts", partOf: "b", inManual: false },
];
const prerequisites = [
  { id: "x", madeBy: "a", after: [] },
  { id: "y", after: ["x"] },
  { id: "z", madeBy: "c", after: [] },
];

test("a chapter reaches the chapters that read what it makes, also through data built on it", () => {
  assert.deepEqual(ids(impactedChapters(["1"], chapters, prerequisites)), ["a", "b", "d"]);
});

test("a chapter nobody depends on reaches only itself", () => {
  assert.deepEqual(ids(impactedChapters(["c"], chapters, prerequisites)), ["c"]);
});

test("the second part of a chapter brings its chapter, and the other way round", () => {
  assert.deepEqual(ids(impactedChapters(["d"], chapters, prerequisites)), ["b", "d"]);
  assert.deepEqual(ids(impactedChapters(["b"], chapters, prerequisites)), ["b", "d"]);
});

test("an unknown chapter is an error", () => {
  assert.throws(() => impactedChapters(["99"], chapters, prerequisites), /unknown chapter/);
});

test("the --spec expression names each tour file exactly", () => {
  const spec = new RegExp(specFor(chapters.slice(0, 2)));
  assert.ok(spec.test("01-a.tour.ts"));
  assert.ok(spec.test("02-b.tour.ts"));
  assert.ok(!spec.test("02-b-2.tour.ts"));
});

test("on the real manual, chapter 20 reaches 21 (Integraciones uses «Equipo QA»)", async () => {
  const repoDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  const { CHAPTERS, PREREQUISITES } = await import(pathToFileURL(join(repoDir, "e2e", "tours", "manifest.ts")).href);
  assert.deepEqual(ids(impactedChapters(["20"], CHAPTERS, PREREQUISITES)), ["equipo", "integraciones"]);
  assert.deepEqual(ids(impactedChapters(["errores"], CHAPTERS, PREREQUISITES)), ["errores"]);
});
