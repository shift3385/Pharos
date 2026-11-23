// Builds the user manual (MAN-01) from the guided tours.
//
//   node scripts/build-manual.mjs --from-run   take e2e/results/tours/ (after `npm run manual`)
//   node scripts/build-manual.mjs              rebuild from docs/manual/pasos.json (no app run)
//   … --no-pdf                                 Markdown only
//   … --allow-failed                           build even if some tour steps failed
//   … --from-run <dir>                         take a tour run kept elsewhere (a frozen copy)
//   … --out <dir>                              write the manual there instead of docs/manual/
//                                              (prose still from docs/manual/fuentes/; a
//                                              previous pasos.json and images there, if any,
//                                              else docs/manual/'s, are the baseline)
//
// Output, all in docs/manual/ (or --out):
//   README.md, NN-<capitulo>.md   Spanish chapters (generated: edit fuentes/)
//   img/<capitulo>/<paso>.png     screenshots, re-encoded deterministically
//   pasos.json                    the step data, so the manual rebuilds offline
//   Pharos-manual-de-usuario.pdf  printed by headless Microsoft Edge (gitignored)
//
// Small diffs: a new capture replaces the committed one only when more than
// MANUAL_DIFF_THRESHOLD (default 0.5 %) of its pixels changed.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { changedShare, decodePng, drawFocus, encodePng } from "./manual/png.mjs";
import { escapeHtml, leftoverTable, markdownToHtml } from "./manual/markdown.mjs";
import { AFTER_STEPS, keyboardAppendix, parseSource, pdfNamedDests, pdfPageCount } from "./manual/sources.mjs";
import { printWithEdge, sweepProfiles } from "./manual/edge-print.mjs";
import { cutoutSvg, focusCuts, focusLayout, FOCUS_COLOR, FOCUS_RADIUS, FOCUS_STROKE, groupInset, outlineZones, sameFocusPixels } from "./manual/focus.mjs";
import { foreignNames } from "./manual/persona.mjs";
import { byLetter, glossaryEntries, indexEntries } from "./manual/index.mjs";

const repoDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const args = new Set(argv);
/** The value after `flag`, when it is not another flag. */
const argValue = (flag) => {
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? resolve(argv[i + 1]) : null;
};
/** The committed manual: prose sources and the links the PDF points at. */
const repoManualDir = join(repoDir, "docs", "manual");
const manualDir = argValue("--out") ?? repoManualDir;
const sourcesDir = join(repoManualDir, "fuentes");
const imgDir = join(manualDir, "img");
const buildDir = join(manualDir, ".build");
const runDir = argValue("--from-run") ?? join(repoDir, "e2e", "results", "tours");
export const PDF_NAME = "Pharos-manual-de-usuario.pdf";
const REPO_URL = "https://github.com/shift3385/Pharos/blob/main";
const THRESHOLD = Number(process.env.MANUAL_DIFF_THRESHOLD ?? 0.005);

const { CHAPTERS, MANUAL_ORDER } = await import(pathToFileURL(join(repoDir, "e2e", "tours", "manifest.ts")).href);
const pkg = JSON.parse(readFileSync(join(repoDir, "package.json"), "utf8"));
// Printed in menu order (`number`), not in the order the tours run (MAN-03).
const MANUAL_CHAPTERS = MANUAL_ORDER;


function fail(message) {
  console.error(`✖ build-manual: ${message}`);
  process.exit(1);
}

// ---- Steps: from a tour run or from pasos.json -------------------------------------

function readRun() {
  const file = join(runDir, "steps.jsonl");
  if (!existsSync(file)) fail("no tour run found (e2e/results/tours/steps.jsonl). Run `npm run manual`.");
  const steps = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const failed = steps.filter((s) => s.status === "failed");
  if (failed.length > 0 && !args.has("--allow-failed")) {
    fail(
      `${failed.length} tour step(s) failed (${failed.map((s) => `${s.chapter}/${s.id}`).join(", ")}); the manual is not built from a broken run.`,
    );
  }
  return steps;
}

/** Copies the run's captures into docs/manual/img, keeping a committed image
 *  byte for byte when it barely changed. */
function importImages(steps) {
  let replaced = 0;
  let kept = 0;
  for (const s of steps) {
    // A step kept from the previous manual (skipped in this run) has no new capture.
    if (!s.image) continue;
    if (s.keptFromBefore) {
      // Into a fresh --out folder: the committed capture comes along.
      const target = join(imgDir, s.image);
      const committed = join(repoManualDir, "img", s.image);
      if (!existsSync(target) && existsSync(committed)) {
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(committed, target);
      }
      continue;
    }
    // Compared as it would be committed (palette PNG), so the quantisation
    // itself never counts as a change.
    // A step about one control gets its cut-out pieces (focus.mjs: each
    // element at its own edge, or with quiet air) and one outline round them
    // drawn into the capture (MAN-02), in one exact colour the palette keeps
    // as it is. The pieces are kept in the step for the PDF's cut-out.
    const pixels = decodePng(readFileSync(join(runDir, "img", s.image)));
    if (s.focus) {
      s.cuts = focusCuts(pixels.width, pixels.height, s.focus, s.focusParts, pixels);
      drawFocus(pixels, outlineZones(s.cuts), { color: FOCUS_COLOR, stroke: FOCUS_STROKE, pad: 0, radius: FOCUS_RADIUS });
    }
    const encoded = encodePng(pixels, { reserve: [FOCUS_COLOR] });
    const fresh = decodePng(encoded);
    const target = join(imgDir, s.image);
    if (existsSync(target)) {
      const old = decodePng(readFileSync(target));
      // An outline is below the threshold: the committed image must have it
      // exactly where this run draws it (and nowhere else).
      if (sameFocusPixels(old, fresh) && changedShare(old, fresh) <= THRESHOLD) {
        kept++;
        continue;
      }
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, encoded);
    replaced++;
  }
  // Images no step uses any more (a renamed or removed step).
  const used = new Set(steps.filter((s) => s.image).map((s) => s.image.replaceAll("\\", "/")));
  let removed = 0;
  if (existsSync(imgDir)) {
    for (const dir of readdirSync(imgDir)) {
      for (const file of readdirSync(join(imgDir, dir))) {
        if (!used.has(`${dir}/${file}`)) {
          rmSync(join(imgDir, dir, file));
          removed++;
        }
      }
      if (readdirSync(join(imgDir, dir)).length === 0) rmSync(join(imgDir, dir), { recursive: true });
    }
  }
  console.log(`› Images: ${replaced} updated, ${kept} unchanged, ${removed} removed`);
}

function loadSteps() {
  const pasosFile = join(manualDir, "pasos.json");
  if (!args.has("--from-run")) {
    if (!existsSync(pasosFile)) fail("docs/manual/pasos.json not found: run `npm run manual` first.");
    return JSON.parse(readFileSync(pasosFile, "utf8"));
  }
  // A step this run skipped (the AI chapter without a key) keeps what the
  // committed manual had for it, capture included, instead of losing it.
  const baseline = existsSync(pasosFile) ? pasosFile : join(repoManualDir, "pasos.json");
  const previous = existsSync(baseline) ? JSON.parse(readFileSync(baseline, "utf8")).steps : [];
  const before = new Map(previous.map((s) => [`${s.chapter}/${s.id}`, s]));
  const steps = readRun().map((s) => {
    const old = before.get(`${s.chapter}/${s.id}`);
    return s.status === "skipped" && old?.status === "passed" ? { ...old, n: s.n, keptFromBefore: true } : s;
  });
  importImages(steps);
  const unfocused = steps.filter((s) => s.focusMissing).map((s) => `${s.chapter}/${s.id}`);
  if (unfocused.length > 0) console.warn(`! Focus not displayed at capture time (fix the selector): ${unfocused.join(", ")}`);
  const order = new Map(CHAPTERS.map((c) => [c.id, c.number]));
  const clean = steps
    .filter((s) => s.status !== "failed")
    .map(({ chapter, n, id, title, caption, covers, image, viewport, status, reason, focus, cuts, group }) => ({
      chapter,
      n,
      id,
      title,
      caption,
      covers,
      image: image ? image.replaceAll("\\", "/") : null,
      viewport,
      status,
      ...(reason ? { reason } : {}),
      ...(focus ? { focus } : {}),
      ...(cuts?.length ? { cuts } : {}),
      ...(group ? { group } : {}),
    }))
    .sort((a, b) => order.get(a.chapter) - order.get(b.chapter) || a.n - b.n);
  // Keep the previous date when nothing else changed, so a rerun of an
  // unchanged app leaves the manual untouched.
  let date = new Date().toISOString().slice(0, 10);
  if (existsSync(pasosFile)) {
    const old = JSON.parse(readFileSync(pasosFile, "utf8"));
    if (JSON.stringify(old.steps) === JSON.stringify(clean) && old.version === pkg.version) date = old.date;
  }
  const data = { version: pkg.version, date, steps: clean };
  writeFileSync(pasosFile, `${JSON.stringify(data, null, 2)}\n`);
  return data;
}

// ---- Prose sources -----------------------------------------------------------------

function source(chapter) {
  const file = join(sourcesDir, `${chapter.id}.md`);
  return existsSync(file) ? parseSource(readFileSync(file, "utf8")) : parseSource("");
}

// ---- Front matter: «Autor», «Control de versiones», «Aviso legal» and the
// unnumbered «Introducción» (fuentes/preliminares.md and fuentes/introduccion.md).

/** The «## …» sections of a front source, in order: [{ heading, body }]. */
function frontSections(id) {
  const file = join(sourcesDir, `${id}.md`);
  if (!existsSync(file)) fail(`docs/manual/fuentes/${id}.md not found`);
  return parseSource(readFileSync(file, "utf8")).extra;
}

const PRELIMS = frontSections("preliminares");
const prelim = (heading) => PRELIMS.find((s) => s.heading === heading)?.body ?? "";
const OWNER = prelim("Autor").split("\n")[0].trim();
if (!OWNER) fail("docs/manual/fuentes/preliminares.md has no «## Autor»");
/** The pages after the cover, before the contents. */
const FRONT_PAGES = PRELIMS.filter((s) => s.heading !== "Autor");
/** «[[7]]» in a front source: a link to chapter 7 whose hover text is its
 *  number and title, so the source never repeats (or misspells) a title. */
function chapterRefs(md, where) {
  return md.replace(/\[\[(\d+)\]\]/g, (_, n) => {
    const c = MANUAL_CHAPTERS.find((ch) => ch.number === Number(n));
    if (!c) fail(`${where}: [[${n}]] is not a chapter of the manual`);
    return `[${c.number}](${String(c.number).padStart(2, "0")}-${c.id}.md "${c.number}. ${c.title}")`;
  });
}

/** An unnumbered part of the book, written as «##» sections in fuentes/<id>.md. */
const bookPart = (id, file, title) => ({
  id,
  file,
  title,
  sections: frontSections(id).map((s) => ({ ...s, body: chapterRefs(s.body, `fuentes/${id}.md`) })),
});
/** Before chapter 1 (MAN-06). */
const INTRO = bookPart("introduccion", "introduccion.md", "Introducción");
/** After the last chapter, before the appendices (MAN-06). */
const SUPPORT = bookPart("soporte", "soporte.md", "Soporte y contacto");
/** The reader's glossary, the last appendix (MAN-06). */
const GLOSSARY = bookPart("glosario", "B-glosario.md", "Apéndice B. Glosario");
/** The alphabetical index, after the glossary and built from its terms (MAN-06). */
const INDEX = { id: "indice", file: "indice-alfabetico.md", title: "Índice alfabético" };

// ---- Keyboard appendix (MAN-03) ---------------------------------------------------------

const APPENDIX = { id: "atajos", file: "A-atajos-de-teclado.md", title: "Apéndice A. Atajos de teclado" };
const APPENDIX_INTRO =
  "Todos los atajos del manual, capítulo a capítulo. Las letras de una pantalla (por ejemplo, P, F, B y S del ejecutor) solo actúan cuando no estás escribiendo en un campo.";

/** Each chapter's «Atajos de teclado» section, in manual order. */
const appendixEntries = () => MANUAL_CHAPTERS.map((c) => ({ number: c.number, title: c.title, keys: source(c).keys }));

/** The appendix body in Markdown (the .md file). */
function appendixBody() {
  return keyboardAppendix(appendixEntries());
}

// ---- Markdown ----------------------------------------------------------------------

const docName = (c) => `${String(c.number).padStart(2, "0")}-${c.id}.md`;
const longDate = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function chapterMarkdown(c, steps) {
  const src = source(c);
  const lines = [
    `<!-- Generado por \`npm run manual\` desde e2e/tours/${c.file ?? "(pendiente)"} y docs/manual/fuentes/${c.id}.md. No lo edites a mano: edita la fuente. -->`,
    "",
    `# ${c.number}. ${c.title}`,
    "",
  ];
  if (c.status === "pending") {
    lines.push(`> **Capítulo pendiente.** ${c.pending}`, "");
  }
  // The chapter opens with its lead (fuentes «## Para qué sirve»), without a heading (ESTILO.md).
  if (src.purpose) lines.push(src.purpose, "");
  if (steps.length > 0) {
    lines.push("## Paso a paso", "");
    for (const s of steps) {
      if (src.before[s.id]) lines.push(...src.before[s.id].split("\n").map((l) => (l ? `> ${l}` : ">")), "");
      lines.push(`### ${c.number}.${s.n}. ${s.title}`, "", s.caption, "");
      if (s.status === "skipped") lines.push(`> **Pendiente:** ${s.reason ?? "sin captura en esta versión"}.`, "");
      if (s.image) {
        const width = s.viewport?.width && s.viewport.width < 768 ? ' width="280"' : "";
        lines.push(width ? `<img src="img/${s.image}" alt="${escapeHtml(s.title)}"${width}>` : `![${s.title}](img/${s.image})`, "");
      }
      if (src.notes[s.id]) lines.push(src.notes[s.id], "");
    }
  }
  for (const { heading, body } of src.extra) lines.push(`## ${heading}`, "", body, "");
  for (const [key, heading] of AFTER_STEPS) if (src[key]) lines.push(`## ${heading}`, "", src[key], "");
  if (src.tips) lines.push("## Consejos", "", src.tips, "");
  if (src.seeAlso) lines.push("## Véase también", "", src.seeAlso, "");
  const i = MANUAL_CHAPTERS.indexOf(c);
  const nav = [
    i > 0 ? `← [${MANUAL_CHAPTERS[i - 1].title}](${docName(MANUAL_CHAPTERS[i - 1])})` : `← [${INTRO.title}](${INTRO.file})`,
    "[Índice](README.md)",
    i < MANUAL_CHAPTERS.length - 1 ? `[${MANUAL_CHAPTERS[i + 1].title}](${docName(MANUAL_CHAPTERS[i + 1])}) →` : `[${SUPPORT.title}](${SUPPORT.file}) →`,
  ].filter(Boolean);
  lines.push("---", "", nav.join(" · "), "");
  return lines.join("\n");
}

function indexMarkdown(data, byChapter) {
  const lines = [
    "<!-- Generado por `npm run manual`. No lo edites a mano: edita docs/manual/fuentes/ o los tours (e2e/tours/). -->",
    "",
    "# Manual de usuario de Pharos",
    "",
    `Versión **${data.version}** · generado el ${longDate(data.date)} a partir de las pruebas guiadas (\`e2e/tours/\`).`,
    "",
    `**Autor:** ${OWNER}`,
    "",
    "Este manual explica, pantalla a pantalla, cómo se usa Pharos. Cada paso es también una prueba automática: si la aplicación cambia, `npm run manual` vuelve a recorrerla, rehace las capturas y regenera el manual (Markdown y PDF).",
    "",
    "**El ejemplo.** Liomar Rodríguez, responsable de QA, prueba la propia aplicación Pharos: su proyecto «Pharos» recorre todo el manual, desde el plan de pruebas hasta los defectos. En los capítulos de equipo aparece su compañero de QA Jorge L. Meneses Yero y, en la administración del servidor, la cuenta «Administrador». Las tres cuentas (`liomar.qa@pharos.test`, `jorge.meneses@pharos.test` y `admin@pharos.test`) son de prueba.",
    "",
    `- **PDF:** \`docs/manual/${PDF_NAME}\` tras \`npm run manual\` o \`npm run manual:build\` (no se versiona); en el CI, el artefacto \`manual\` de \`main\` y, en cada versión, el artefacto del instalador (flujo «Installer»), que lo incluye.`,
    "- **Guía de pruebas de la beta:** [guia-beta.md](../guia-beta.md) · **Glosario:** [Apéndice B](B-glosario.md) · **Línea de comandos:** [cli.md](../cli.md) · **API:** [api-v1.md](../api-v1.md)",
    "- **Revisión de cada regeneración:** [REVIEW.md](REVIEW.md) · **Guía de estilo:** [ESTILO.md](ESTILO.md)",
    "",
    ...FRONT_PAGES.flatMap(({ heading, body }) => [`## ${heading}`, "", body, ""]),
    "## Contenido",
    "",
    `- [${INTRO.title}](${INTRO.file})`,
    "",
  ];
  for (const c of MANUAL_CHAPTERS) {
    const steps = byChapter.get(c.id) ?? [];
    const pending = c.status === "pending" ? " — *pendiente*" : "";
    lines.push(`${c.number}. [${c.title}](${docName(c)})${pending} (${steps.length} pasos)`);
  }
  lines.push("", ...[SUPPORT, APPENDIX, GLOSSARY, INDEX].map((p) => `- [${p.title}](${p.file})`), "");
  return lines.join("\n");
}

/** A book part's .md, with links to what comes before and after it
 *  (`prev`, `next`: { title, file } or null). */
function partMarkdown(part, prev, next) {
  const nav = [prev ? `← [${prev.title}](${prev.file})` : null, "[Índice](README.md)", next ? `[${next.title}](${next.file}) →` : null];
  return [
    `<!-- Generado por \`npm run manual\` desde docs/manual/fuentes/${part.id}.md. No lo edites a mano: edita la fuente. -->`,
    "",
    `# ${part.title}`,
    "",
    ...part.sections.flatMap(({ heading, body }) => [`## ${heading}`, "", body, ""]),
    "---",
    "",
    nav.filter(Boolean).join(" · "),
    "",
  ].join("\n");
}

function appendixMarkdown() {
  return [
    "<!-- Generado por `npm run manual` desde las secciones «Atajos de teclado» de docs/manual/fuentes/. No lo edites a mano. -->",
    "",
    `# ${APPENDIX.title}`,
    "",
    APPENDIX_INTRO,
    "",
    appendixBody(),
    "---",
    "",
    `← [${SUPPORT.title}](${SUPPORT.file}) · [Índice](README.md) · [${GLOSSARY.title}](${GLOSSARY.file}) →`,
    "",
  ].join("\n");
}

// ---- HTML + PDF ----------------------------------------------------------------------

const fileUrl = (p) => pathToFileURL(p).href;

function fontFaces() {
  const font = (pkgName, file, family, weight) => {
    const p = join(repoDir, "node_modules", "@fontsource", pkgName, "files", file);
    return existsSync(p)
      ? `@font-face{font-family:"${family}";font-weight:${weight};font-style:normal;src:url("${fileUrl(p)}") format("woff2")}`
      : "";
  };
  return [
    font("inter", "inter-latin-400-normal.woff2", "Inter", 400),
    font("inter", "inter-latin-600-normal.woff2", "Inter", 600),
    font("inter", "inter-latin-700-normal.woff2", "Inter", 700),
    font("jetbrains-mono", "jetbrains-mono-latin-400-normal.woff2", "JetBrains Mono", 400),
  ].join("\n");
}

/** The light Faro Nocturno tokens (the :root block of the app's tokens.css). */
function tokens() {
  const css = readFileSync(join(repoDir, "src", "shared", "theme", "tokens.css"), "utf8");
  const m = /:root\s*\{[\s\S]*?\n\}/.exec(css);
  return m ? m[0] : "";
}

const STYLE = `
@page { size: A4; margin: 18mm 16mm 20mm 16mm;
  @bottom-left { content: "Pharos · Manual de usuario"; font: 8.5pt Inter, sans-serif; color: #5f6b7a; }
  @bottom-right { content: counter(page); font: 600 9pt Inter, sans-serif; color: #1f4e79; } }
@page cover { margin: 0; @bottom-left { content: none } @bottom-right { content: none } }
html { font-family: var(--font-sans); color: var(--color-text-primary); font-size: 10.5pt; line-height: 1.5; }
body { margin: 0; }
a { color: var(--color-navy-500); text-decoration: none; }
code { font-family: var(--font-mono); font-size: 0.9em; background: var(--color-surface-2); padding: 0 3px; border-radius: 3px; }
.cover { page: cover; height: 297mm; background: var(--color-navy-900); color: var(--color-on-navy);
  display: flex; flex-direction: column; justify-content: center; padding: 0 24mm; box-sizing: border-box; break-after: page; }
.cover img { width: 30mm; height: 30mm; }
.cover .brand { font-size: 40pt; font-weight: 700; margin: 8mm 0 0; letter-spacing: -0.5pt; }
.cover .kind { font-size: 20pt; color: var(--color-accent); margin: 2mm 0 14mm; font-weight: 600; }
.cover .meta { color: var(--color-on-navy-muted); font-size: 11pt; }
.cover .beam { height: 2mm; width: 40mm; background: var(--color-accent); border-radius: 1mm; margin-bottom: 8mm; }
.toc { break-after: page; }
/* «Control de versiones» and «Aviso legal»: a page each, between the cover and the contents. */
.front section { break-after: page; }
/* A section of the «Introducción» is never split between two pages. */
.intro-part { break-inside: avoid; }
/* Apéndice B: each entry stays whole; a letter never ends a page alone. */
.glossary p { break-inside: avoid; margin: 0 0 2.2mm; }
.glossary h2 { margin-top: 4mm; }
/* Índice alfabético: two columns, each entry whole. */
.index { columns: 2; column-gap: 9mm; font-size: 9.5pt; }
.index h1 { column-span: all; }
.index h2 { font-size: 11pt; margin: 3mm 0 1mm; break-after: avoid; }
.index p { margin: 0 0 1mm; break-inside: avoid; }
.front h1 { font-size: 16pt; color: var(--color-navy-900); margin: 0 0 3mm; padding-bottom: 2mm; border-bottom: 1mm solid var(--color-accent); }
.front p { margin: 0 0 2.5mm; }
.toc h1, .chapter h1 { font-size: 22pt; color: var(--color-navy-900); margin: 0 0 6mm; padding-bottom: 3mm; border-bottom: 1.5mm solid var(--color-accent); }
.toc ol { list-style: none; padding: 0; margin: 0; }
.toc li { padding: 0; break-inside: avoid; }
.toc li a { display: flex; align-items: baseline; gap: 2mm; color: inherit; padding: 1.6mm 0; border-bottom: 0.2mm dotted var(--color-border-input); }
.toc li a .t { flex: 1; } .toc li a .p { font-weight: 600; color: var(--color-navy-500); font-variant-numeric: tabular-nums; }
.toc li.chap a { font-weight: 600; color: var(--color-navy-900); }
.toc li.chap { break-after: avoid; }
.toc li.sub a { padding: 0.4mm 0 0.4mm 8mm; font-size: 9.5pt; color: var(--color-text-secondary); border-bottom: none; }
.toc li.sub a .p { font-weight: 400; }
.chapter { break-before: page; }
.keys-block { break-inside: avoid; }
.chapter .num { color: var(--color-accent); margin-right: 2mm; }
h2 { font-size: 13.5pt; color: var(--color-navy-700); margin: 6mm 0 2mm; break-after: avoid; }
h3 { break-after: avoid; }
p, li { orphans: 3; widows: 3; }
.step { break-inside: avoid; margin: 0 0 7mm; }
.step h3 { font-size: 11.5pt; margin: 0 0 1.5mm; color: var(--color-navy-900); }
.step h3 .n { display: inline-block; min-width: 10mm; margin-right: 1.5mm; color: var(--color-navy-500); }
.step p { margin: 0 0 2mm; }
/* Desktop captures at 76 % of the text width: two ordinary steps fit on an A4
   page (MAN-02). Element captures keep their proportion; nothing outgrows a page. */
.shot { display: block; width: auto; height: auto; max-width: 76%; max-height: 92mm; margin: 0 auto;
  border: 0.3mm solid var(--color-border); border-radius: 2mm; box-shadow: 0 1mm 2mm rgba(16,24,40,.08); }
.shot.mobile { max-width: 62mm; }
.focus { display: flex; gap: 3mm; align-items: flex-start; justify-content: center; }
.focus.below { flex-direction: column; align-items: center; gap: 2.5mm; }
.focus .shot { max-width: none; margin: 0; }
/* The «Detalle» cut-out: an SVG with its one frame inside (focus.mjs); no
   CSS border or shadow, which would not follow a cut-out of two pieces. */
.cutout-box { flex: none; line-height: 0; }
.cutout { display: block; }
.inset-wrap { flex: none; display: flex; flex-direction: column; gap: 1mm; align-items: flex-start; }
.inset-label { font-size: 8pt; line-height: 3.5mm; height: 3.5mm; font-weight: 600; color: var(--color-navy-500); text-transform: uppercase; letter-spacing: 0.4pt; }
.group { display: grid; grid-template-columns: 1fr 1fr; gap: 5mm; break-inside: avoid; margin: 0 0 7mm; }
.group .step { margin: 0; }
.group .shot { max-width: 100%; }
.group .focus.below { gap: 1.5mm; }
.group .focus .shot { width: 100% !important; box-sizing: border-box; }
.group .inset-wrap { align-self: center; }
.endblock { break-inside: avoid; }
.note { background: var(--color-navy-100); border-left: 1.2mm solid var(--color-navy-500); padding: 2mm 3mm; border-radius: 1mm; margin: 2mm 0; }
/* A lead-in (fuentes «### Antes del paso <id>») stays with its step. */
.note.lead { break-inside: avoid; break-after: avoid; margin: 0 0 4mm; }
.pending { background: #fdf3e2; border-left: 1.2mm solid var(--color-accent); padding: 2mm 3mm; border-radius: 1mm; margin: 2mm 0; }
/* A chapter's lead: no heading, a little larger, a rule before «Paso a paso» (ESTILO.md). */
.lead { font-size: 11.5pt; color: var(--color-navy-900); padding-bottom: 3mm; margin-bottom: 2mm; border-bottom: 0.3mm solid var(--color-border); }
.lead ul { margin-bottom: 0; }
.tips { background: var(--color-surface-2); padding: 1mm 4mm; border-radius: 2mm; }
.md-table { width: 100%; border-collapse: collapse; margin: 2mm 0 3mm; font-size: 9.5pt; break-inside: avoid; }
.md-table th, .md-table td { text-align: left; vertical-align: top; padding: 1.2mm 2mm; border-bottom: 0.2mm solid var(--color-border); }
.md-table th { background: var(--color-surface-2); font-weight: 600; }
blockquote { margin: 2mm 0; padding: 2mm 3mm; border-left: 1.2mm solid var(--color-accent); background: #fdf3e2; }
ul, ol { padding-left: 6mm; }
`;

function htmlDocument(body) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Pharos — Manual de usuario</title>
<style>${fontFaces()}\n${tokens()}\n${STYLE}</style></head><body>${body}</body></html>`;
}

/** Rewrites a relative Markdown link of a source (from docs/manual/) for the
 *  PDF (a `file:` URL is a capture: the cut-outs' SVG `<image href>`). */
function absoluteLinks(html) {
  // A link to a chapter or another part of the manual jumps to its page.
  const inBook = new Map([...[INTRO, SUPPORT, APPENDIX, GLOSSARY, INDEX].map((p) => [p.file, p.id]), ...MANUAL_CHAPTERS.map((c) => [docName(c), c.id])]);
  return html.replace(/href="(?!https?:|#|mailto:|file:)([^"]+)"/g, (_, href) => {
    if (inBook.has(href)) return `href="#cap-${inBook.get(href)}"`;
    const target = relative(repoDir, join(repoManualDir, href)).replaceAll("\\", "/");
    return `href="${REPO_URL}/${target}"`;
  });
}

/** Width and height of a PNG (its IHDR). */
function pngSize(file) {
  const buf = readFileSync(file);
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

const stepAnchor = (c, s) => `paso-${c.id}-${s.id}`;

/** One column of a `.group`: the text width minus the 5 mm gap, halved, with
 *  a little room to spare. */
const GROUP_COLUMN_MM = 85;

function stepHtml(c, s, src, { grouped = false } = {}) {
  const parts = [`<div class="step" id="${stepAnchor(c, s)}"><h3><span class="n">${c.number}.${s.n}</span>${escapeHtml(s.title)}</h3>${markdownToHtml(s.caption)}`];
  if (s.status === "skipped") parts.push(`<div class="pending"><strong>Pendiente:</strong> ${escapeHtml(s.reason ?? "sin captura")}.</div>`);
  if (s.image) {
    const file = join(imgDir, s.image);
    const mobile = s.viewport?.width && s.viewport.width < 768;
    const { w, h } = pngSize(file);
    const alt = escapeHtml(s.title);
    // A step about one control of a big screen: the capture, with its pieces
    // outlined in the PNG, then the «Detalle» cut-out: the same file seen
    // through those pieces, with one frame (focus.mjs). Only with the pieces
    // the outline was drawn round: without them (an old step) a crop could
    // catch the outline, a second line.
    const layout =
      !mobile && w >= 1440 && s.cuts ? (grouped ? groupInset(w, h, s.cuts, GROUP_COLUMN_MM) : focusLayout(w, h, s.cuts)) : null;
    if (layout) {
      const url = fileUrl(file);
      const svg = cutoutSvg(escapeHtml(url), w, h, layout, { id: `cut-${c.id}-${s.id}`, label: `Detalle: ${alt}` });
      const top = layout.topMm ? ` style="margin-top:${layout.topMm}mm"` : "";
      const inset = `<div class="inset-wrap"${top}><span class="inset-label">Detalle</span><div class="cutout-box">${svg}</div></div>`;
      parts.push(`<div class="focus ${layout.mode}"><img class="shot" style="width:${layout.imageMm}mm" src="${url}" alt="${alt}">${inset}</div>`);
    } else {
      // An element capture (a dialog) keeps its proportion to the 1440 px
      // window instead of being blown up to the text width.
      const style = !mobile && !grouped && w < 1440 ? ` style="max-width:${Math.min(76, Math.max(40, Math.round((w / 1440) * 100 * 1.25)))}%"` : "";
      parts.push(`<img class="shot${mobile ? " mobile" : ""}"${style} src="${fileUrl(file)}" alt="${alt}">`);
    }
  }
  if (src.notes[s.id]) parts.push(`<div class="note">${markdownToHtml(src.notes[s.id])}</div>`);
  parts.push("</div>");
  return parts.join("");
}

function chapterHtml(c, steps) {
  const src = source(c);
  const parts = [`<section class="chapter" id="cap-${c.id}"><h1><span class="num">${c.number}.</span>${escapeHtml(c.title)}</h1>`];
  if (c.status === "pending") parts.push(`<div class="pending"><strong>Capítulo pendiente.</strong> ${escapeHtml(c.pending)}</div>`);
  if (src.purpose) parts.push(`<div class="lead">${markdownToHtml(src.purpose)}</div>`);
  if (steps.length > 0) parts.push("<h2>Paso a paso</h2>");
  // Consecutive steps of one `group` (a before/after pair) print side by side.
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    // A lead-in where the story jumps ahead, right before its step.
    if (src.before[s.id]) parts.push(`<div class="note lead">${markdownToHtml(src.before[s.id])}</div>`);
    if (s.group && steps[i + 1]?.group === s.group) {
      const members = [];
      while (steps[i]?.group === s.group) members.push(steps[i++]);
      i--;
      parts.push(`<div class="group">${members.map((m) => stepHtml(c, m, src, { grouped: true })).join("")}</div>`);
    } else parts.push(stepHtml(c, s, src));
  }
  for (const { heading, body } of src.extra) parts.push(`<h2>${escapeHtml(heading)}</h2>${markdownToHtml(body)}`);
  for (const [key, heading] of AFTER_STEPS) if (src[key]) parts.push(`<h2>${heading}</h2>${markdownToHtml(src[key])}`);
  // One block: «Véase también» never ends up alone on a page of its own.
  const tips = src.tips ? `<h2>Consejos</h2><div class="tips">${markdownToHtml(src.tips)}</div>` : "";
  const seeAlso = src.seeAlso ? `<h2>Véase también</h2>${markdownToHtml(src.seeAlso)}` : "";
  if (tips || seeAlso) parts.push(`<div class="endblock">${tips}${seeAlso}</div>`);
  parts.push("</section>");
  return absoluteLinks(parts.join("\n"));
}

function appendixHtml() {
  return absoluteLinks(
    `<section class="chapter" id="cap-${APPENDIX.id}"><h1>${escapeHtml(APPENDIX.title)}</h1><p>${escapeHtml(APPENDIX_INTRO)}</p>${appendixEntries()
      .filter((e) => e.keys.trim())
      .map((e) => `<div class="keys-block"><h2>${e.number}. ${escapeHtml(e.title)}</h2>${markdownToHtml(e.keys)}</div>`)
      .join("")}</section>`,
  );
}

function coverHtml(data) {
  const logo = join(repoDir, "src-tauri", "icons", "128x128@2x.png");
  return `<section class="cover"><div class="beam"></div><img src="${fileUrl(logo)}" alt="">
<p class="brand">Pharos</p><p class="kind">Manual de usuario</p>
<p class="meta">Versión ${escapeHtml(data.version)}<br>${longDate(data.date)}<br>Autor: ${escapeHtml(OWNER)}</p></section>`;
}

/** The pages after the cover: «Control de versiones», then «Aviso legal». */
function frontHtml() {
  const parts = FRONT_PAGES.map(({ heading, body }) => `<section><h1>${escapeHtml(heading)}</h1>${markdownToHtml(body)}</section>`);
  return absoluteLinks(`<div class="front">${parts.join("")}</div>`);
}

/** The «Introducción»: after the contents, before chapter 1, with no number. */
/** The index entries: the glossary's terms and the steps (or chapters) of the
 *  book that treat them (scripts/manual/index.mjs). */
function bookIndex(byChapter) {
  const book = MANUAL_CHAPTERS.map((c) => {
    const src = source(c);
    const steps = (byChapter.get(c.id) ?? []).map((s) => ({ anchor: stepAnchor(c, s), title: s.title, text: `${s.caption} ${src.notes[s.id] ?? ""}` }));
    return { id: c.id, anchor: `cap-${c.id}`, steps };
  });
  return indexEntries(glossaryEntries(GLOSSARY.sections), book);
}

/** The «Índice alfabético» of the PDF. `pages` (anchor → page) is null in the
 *  draft print: each number is then a placeholder of the same width. */
function indexHtml(index, pages) {
  const entry = ({ term, see, anchors }) => {
    if (see) return `<p>${escapeHtml(term)}, <em>véase</em> ${escapeHtml(see)}</p>`;
    // One number per page: two anchors on the same page are one reference.
    const seen = new Set();
    const refs = anchors.filter((a) => {
      const key = pages ? pages.get(a) : a;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return `<p>${escapeHtml(term)}, ${refs.map((a) => `<a href="#${a}">${pages ? (pages.get(a) ?? "") : "000"}</a>`).join(", ")}</p>`;
  };
  const groups = byLetter(index).map(([letter, entries]) => `<h2>${letter}</h2>${entries.map(entry).join("")}`);
  return `<section class="chapter index" id="cap-${INDEX.id}"><h1>${escapeHtml(INDEX.title)}</h1>${groups.join("\n")}</section>`;
}

/** The index in Markdown: no pages there, so each term links to its chapters. */
function alphaIndexMarkdown() {
  const entries = glossaryEntries(GLOSSARY.sections);
  const chapter = (id) => MANUAL_CHAPTERS.find((c) => c.id === id);
  const line = ({ term, see, chapters }) =>
    see ? `- ${term}, *véase* ${see}` : `- ${term}: ${chapters.map((id) => `[${chapter(id).number}](${docName(chapter(id))} "${chapter(id).number}. ${chapter(id).title}")`).join(", ")}`;
  return [
    "<!-- Generado por `npm run manual` desde los términos de docs/manual/fuentes/glosario.md. No lo edites a mano. -->",
    "",
    `# ${INDEX.title}`,
    "",
    "Los términos del glosario y los capítulos que los tratan. En el PDF, cada término lleva los números de las páginas.",
    "",
    ...byLetter(entries).flatMap(([letter, list]) => [`## ${letter}`, "", ...list.map(line), ""]),
    "---",
    "",
    `← [${GLOSSARY.title}](${GLOSSARY.file}) · [Índice](README.md)`,
    "",
  ].join("\n");
}

/** An unnumbered part as a section of the book. `whole`: each «##» section
 *  stays on one page (short sections); the glossary only keeps each entry whole. */
function partHtml(part, { whole = true, className = "" } = {}) {
  const parts = part.sections.map(({ heading, body }) => {
    const inner = `<h2>${escapeHtml(heading)}</h2>${markdownToHtml(body)}`;
    return whole ? `<div class="intro-part">${inner}</div>` : inner;
  });
  return absoluteLinks(
    `<section class="chapter${className ? ` ${className}` : ""}" id="cap-${part.id}"><h1>${escapeHtml(part.title)}</h1>${parts.join("\n")}</section>`,
  );
}

/** The contents: every chapter and step is a link to its page, with the page
 *  number (`pages`: anchor id → page). The draft print passes null and gets a
 *  placeholder of the same width, so the contents keep their length. */
function tocHtml(byChapter, pages) {
  const num = (anchor) => (pages ? (pages.get(anchor) ?? "") : "000");
  const rows = MANUAL_CHAPTERS.map((c) => {
    const steps = byChapter.get(c.id) ?? [];
    const subs = steps
      .map(
        (s) =>
          `<li class="sub"><a href="#${stepAnchor(c, s)}"><span class="t">${c.number}.${s.n} ${escapeHtml(s.title)}</span><span class="p">${num(stepAnchor(c, s))}</span></a></li>`,
      )
      .join("");
    const pending = c.status === "pending" ? " <em>(pendiente)</em>" : "";
    return `<li class="chap"><a href="#cap-${c.id}"><span class="t">${c.number}. ${escapeHtml(c.title)}${pending}</span><span class="p">${num(`cap-${c.id}`)}</span></a></li>${subs}`;
  }).join("\n");
  const row = (p) => `<li class="chap"><a href="#cap-${p.id}"><span class="t">${escapeHtml(p.title)}</span><span class="p">${num(`cap-${p.id}`)}</span></a></li>`;
  return `<section class="toc"><h1>Contenido</h1><ol>${row(INTRO)}\n${rows}\n${[SUPPORT, APPENDIX, GLOSSARY, INDEX].map(row).join("")}</ol></section>`;
}

function edgePath() {
  const candidates = [
    process.env.PHAROS_EDGE,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) fail("Microsoft Edge not found (set PHAROS_EDGE to msedge.exe).");
  return found;
}

/** Prints an HTML file to PDF with headless Edge, in a throwaway profile. */
/** Edge profiles of this build: one fresh directory per print (edge-print.mjs). */
const profilesDir = join(buildDir, "edge-profiles");

function printPdf(htmlFile, pdfFile) {
  const edge = edgePath();
  try {
    const { attempt } = printWithEdge({
      htmlUrl: fileUrl(htmlFile),
      pdfFile,
      profilesDir,
      exec: (edgeArgs) => execFileSync(edge, edgeArgs, { stdio: ["ignore", "ignore", "pipe"], timeout: 180_000 }),
      waitMs: 180_000,
    });
    if (attempt > 1) console.log(`› Edge printed ${relative(repoDir, pdfFile)} on retry (EPERM the first time)`);
  } catch (err) {
    fail(`Edge could not print ${relative(repoDir, pdfFile)}: ${err.message.split("\n")[0]}`);
  }
}

function buildPdf(data, byChapter) {
  mkdirSync(buildDir, { recursive: true });
  // Profiles an earlier build could not delete (Edge still held them).
  sweepProfiles(profilesDir);
  const front = frontHtml();
  const body = [
    partHtml(INTRO),
    ...MANUAL_CHAPTERS.map((c) => chapterHtml(c, byChapter.get(c.id) ?? [])),
    partHtml(SUPPORT),
    appendixHtml(),
    partHtml(GLOSSARY, { whole: false, className: "glossary" }),
  ].join("\n");
  const index = bookIndex(byChapter);
  const head = (toc) => coverHtml(data) + front + toc;
  // A Markdown table that reached the PDF as text (NC-044): never print it.
  const raw = leftoverTable(body);
  if (raw) fail(`a Markdown table was not converted to HTML: «${raw}»`);
  // NC-052: the printed book names only the manual's person.
  const inHtml = foreignNames((front + body).replace(/<[^>]+>/g, " "));
  if (inHtml.length) fail(`the manual HTML names another person or account: ${[...new Set(inHtml)].join(", ")}`);
  // Pass 1: the whole book with placeholder page numbers. Every contents row
  // links to its anchor, so the PDF's named destinations give each page.
  const draftHtml = join(buildDir, "draft.html");
  const draftPdf = join(buildDir, "draft.pdf");
  writeFileSync(draftHtml, htmlDocument(head(tocHtml(byChapter, null)) + body + indexHtml(index, null)));
  printPdf(draftHtml, draftPdf);
  const pages = new Map([...pdfNamedDests(readFileSync(draftPdf))].map(([id, i]) => [id, i + 1]));
  const missing = [INTRO.id, ...MANUAL_CHAPTERS.map((c) => c.id), SUPPORT.id, APPENDIX.id, GLOSSARY.id, INDEX.id].filter((id) => !pages.has(`cap-${id}`));
  if (missing.length > 0) fail(`no page found for chapter(s) ${missing.join(", ")} in the draft PDF`);
  // Pass 2: the same book with the real numbers (same width, so same pages).
  const html = join(buildDir, "manual.html");
  writeFileSync(html, htmlDocument(head(tocHtml(byChapter, pages)) + body + indexHtml(index, pages)));
  const pdf = join(manualDir, PDF_NAME);
  printPdf(html, pdf);
  const final = pdfNamedDests(readFileSync(pdf));
  const moved = [...pages].filter(([id, p]) => final.get(id) + 1 !== p).map(([id]) => id);
  if (moved.length > 0) fail(`contents page numbers moved between passes: ${moved.slice(0, 5).join(", ")}`);
  const total = pdfPageCount(readFileSync(pdf));
  console.log(`› PDF: ${relative(repoDir, pdf).replaceAll("\\", "/")} (${total} pages, ${Math.round(statSync(pdf).size / 1024)} KB)`);
  for (const f of readdirSync(buildDir)) if (f.endsWith(".pdf")) rmSync(join(buildDir, f));
}

// ---- Main ----------------------------------------------------------------------------

const data = loadSteps();
const byChapter = new Map();
for (const s of data.steps) {
  if (!byChapter.has(s.chapter)) byChapter.set(s.chapter, []);
  byChapter.get(s.chapter).push(s);
}

mkdirSync(manualDir, { recursive: true });
for (const f of readdirSync(manualDir)) {
  if (/^\d\d-.+\.md$/.test(f)) rmSync(join(manualDir, f));
}
// NC-052: one person in the whole manual. A capture that showed another one
// (the tours record it in report mode) or a text that names one stops the build.
const shownOthers = data.steps.filter((s) => s.foreignNames?.length);
if (shownOthers.length) {
  fail(
    `${shownOthers.length} capture(s) show another person or account: ${shownOthers
      .slice(0, 5)
      .map((s) => `${s.chapter}/${s.id} (${s.foreignNames.join(", ")})`)
      .join("; ")}`,
  );
}
for (const c of MANUAL_CHAPTERS) {
  const md = chapterMarkdown(c, byChapter.get(c.id) ?? []);
  const named = foreignNames(md);
  if (named.length) fail(`chapter ${c.id} names another person or account: ${[...new Set(named)].join(", ")}`);
  writeFileSync(join(manualDir, docName(c)), md);
}
const intro = partMarkdown(INTRO, null, { title: MANUAL_CHAPTERS[0].title, file: docName(MANUAL_CHAPTERS[0]) });
const last = MANUAL_CHAPTERS.at(-1);
const support = partMarkdown(SUPPORT, { title: last.title, file: docName(last) }, APPENDIX);
const glossary = partMarkdown(GLOSSARY, APPENDIX, INDEX);
const indexMd = alphaIndexMarkdown();
const index = indexMarkdown(data, byChapter);
for (const [name, md] of [
  [INTRO.file, intro],
  [SUPPORT.file, support],
  [GLOSSARY.file, glossary],
  [INDEX.file, indexMd],
  ["README.md", index],
]) {
  const named = foreignNames(md);
  if (named.length) fail(`${name} names another person or account: ${[...new Set(named)].join(", ")}`);
}
writeFileSync(join(manualDir, INTRO.file), intro);
writeFileSync(join(manualDir, SUPPORT.file), support);
writeFileSync(join(manualDir, GLOSSARY.file), glossary);
writeFileSync(join(manualDir, INDEX.file), indexMd);
writeFileSync(join(manualDir, APPENDIX.file), appendixMarkdown());
writeFileSync(join(manualDir, "README.md"), index);
console.log(`› Markdown: ${relative(repoDir, manualDir).replaceAll("\\", "/")}/ (${MANUAL_CHAPTERS.length} chapters, ${data.steps.length} steps)`);

if (!args.has("--no-pdf")) buildPdf(data, byChapter);
