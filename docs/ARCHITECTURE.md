# Pharos — Architecture (0.1.x)

Pharos is an offline-first desktop QA test-management suite. This document
records the architecture and the decisions taken, per the spec (source of truth:
`PROMPT_PHAROS_v0.3.md`, amended 2026-10-27). Work proceeds one phase at a time
_per track_ (spec §16); the backlog is `docs/ROADMAP.md`. How to install and
run it: `README.md`. Versioning (SemVer, one version for app, Rust core and
backend; data-compatibility rules for migrations and sync): `docs/VERSIONING.md`.

## Stack

- **Client:** Tauri 2 + React 18 + TypeScript + Vite. Target: Windows 11.
  Tauri 2 is deliberate — its mobile support lets the 0.4.0 mobile build reuse this codebase.
  The Rust side builds with the **MSVC** toolchain (`src-tauri/rust-toolchain.toml`).
- **Rust crates (CORE-01, [ADR-0050](adr/0050-pharos-core-y-sqlite-en-disco-cifrado.md)):**
  `src-tauri/` is a Cargo workspace of three packages; the first two share the
  sources in `src-tauri/src`:
  - **`pharos-core`** (`src-tauri/core/Cargo.toml`, rooted at `src/lib.rs`):
    the whole library: local DB, migrations, repositories, oplog, journal,
    audit, sync, evidence, AI and server client. Tauri is its optional
    feature `tauri`: every `#[tauri::command]` and `use tauri::…` carries
    `#[cfg(feature = "tauri")]`, and `diag` is Tauri only. Without the
    feature it builds with no Tauri (CI: `cargo check -p pharos-core`); the
    CLI (INT-01) uses it that way.
  - **`pharos`** (`src-tauri/Cargo.toml`): the desktop shell, `src/app.rs`
    (`run()`, setup, the cached-session commands and the
    `generate_handler!` list, which imports `pharos_core::*`) and
    `src/main.rs`. It enables the core's `tauri` feature.
  - **`pharos-cli`** (`src-tauri/cli/`, INT-01,
    [ADR-0054](adr/0054-cli-y-plantillas-de-github-actions.md)): the `pharos`
    command line (Cargo bin `pharos-cli`, installed as `bin\pharos.exe` so it
    never collides with the desktop's `Pharos.exe`). Its feature `local`
    (default) brings `pharos-core` without Tauri; without it the binary is
    remote-only. `run()` in `lib.rs` takes argv, environment, output streams
    and a `Local` (how the desktop's data is reached), so its tests drive it
    without a process and open their data folder with their own key (the
    core's `test-support` feature), never the user's `db-key`. Command
    reference: [`docs/cli.md`](cli.md).

  Other processes (the CLI) use `pharos_core::api` (`open`, `import_preview`,
  `import_report`, `import_attach`: the same code as the desktop import
  commands; `signed_in_user`, `list_projects`, `find_run`, `find_cycle`, `close_run`
  and `has_database` for the CLI, each delegating to an existing repository
  function; the CLI writes as the
  account signed in to the app, read from its cached session without the
  tokens, and only opens a folder where `has_database` is true) and `pharos_core::paths::default_data_dir()` (the app's data
  folder without Tauri). Any number of processes open the same folder and
  write (SEC-05b, ADR-0050 §5); `pharos.lock` is held only while one opens it
  (converting or migrating), and another waits up to 10 s for it before
  `db-in-use`.

  `cargo test`, `clippy` and `fmt` in `src-tauri/` cover both
  (`default-members`). A new command is written in its module behind
  `#[cfg(feature = "tauri")]` and registered in `src/app.rs`; a new module
  is a `pub mod` in `lib.rs`.
- **Local DB (Phase 2+):** SQLite (encrypted) as the offline source of truth.
- **Backend (Phase 1+):** Node.js + TypeScript (Fastify) + PostgreSQL — a
  native PostgreSQL service or the `docker-compose.yml` container.
- **AI (Phase 7, IA-08):** provider-agnostic layer. One active online
  provider, chosen by the user with their own key: Gemini, OpenAI, Claude
  (Anthropic), OpenRouter or any OpenAI-compatible endpoint. Calls run in Rust
  (`src-tauri/src/ai.rs`) so each key stays in the OS keychain; three wire
  formats (Gemini, OpenAI chat completions, Anthropic Messages) cover them.
  A key just typed can be tried once without storing it: `ai_key_test` on
  desktop, and straight from the browser to the provider on the web, which
  cannot store keys (`providers/onlineBrowser.ts`,
  [ADR-0033](adr/0033-probar-clave-ia-antes-de-guardarla.md)). The web uses
  the desktop's key through the server (IA-12,
  [ADR-0034](adr/0034-boveda-de-claves-ia-para-la-web.md)): after the user
  agrees, Rust reads the key from the keychain and uploads it
  (`ai_web_access_upload`, over `server_request`'s client); the server keeps
  one copy per account in `ai_vault`, encrypted with AES-256-GCM under
  `AI_VAULT_KEY` (outside the database, bound to user and provider), and the
  web's online provider is `POST /ai/chat` (`server/src/modules/ai/`). It
  calls Gemini, OpenAI, Claude and OpenRouter, never «Compatible»; the key never
  goes into a response, an error or a log line.
  Offline: Ollama, called from the frontend. Structured answers (IA-05 cases
  from a requirement, IA-10 risks and preconditions, IA-13 responsibilities of
  the roles the user wrote, dropping any role it invents, IA-14 exit criteria of
  the plan, dropping any it repeats, IA-16 critical review of a case's lists,
  IA-17 requirements from a project folder) reuse the same chat path
  with a strict prompt and are validated with zod on the client before use
  ([ADR-0023](adr/0023-salida-estructurada-ia.md)); the traceability module
  creates the accepted cases through the test-cases public API.
  IA-17 ([ADR-0036](adr/0036-requisitos-desde-un-proyecto.md)): Rust picks and
  walks a project folder (`project_scan.rs`, crate `ignore`, fixed exclusions,
  secret lines replaced) and hands the webview an inventory, then the numbered
  text of the chosen files; `req-extract@2` runs per batch (two at a time) and
  `req-synthesis@4` compares the candidates with the existing requirements.
  `traceability/proposals` checks the answer against what was sent and is the
  contract shared with IA-18 (images and designs); `requirements.data`
  (migration 0038) keeps the AI provenance, with the prompt version, and the
  sources. Ollama gets a `num_ctx` sized to long requests (`ollamaContext`).

## Modular monolith (spec §2)

One deployable per side, organized into domain modules with **strict
boundaries**. A module is consumed only through its public API (`index.ts`);
deep imports into another module's internals are forbidden and enforced by an
ESLint `no-restricted-imports` rule (`@modules/*/*`).

```
src/
  app/         # shell: layout (sidebar/topbar), router, dashboard, nav config
  modules/     # domain modules (each: domain/ application/ infrastructure/ ui/)
    projects/  test-plan/  test-cases/  planner/  templates/
    integrations/  ai/  sync-offline/  admin/  auth/  traceability/
    custom-fields/  cycles/  defects/
  shared/      # design system (theme tokens), i18n, ui kit, form validation, fonts, diagnostics, version, platform, contracts
  test/        # test utilities (renderWithProviders, axe helper, fake server)
src-tauri/     # Tauri 2 (Rust): encrypted local DB, repositories, oplog, sync, logs
e2e/           # desktop smoke of the real binary (WebdriverIO + tauri-driver)
server/        # backend API (Fastify): auth, sync document store, the web's domain API
docs/          # ARCHITECTURE.md, ROADMAP.md, GLOSARIO.md, adr/, design/, referencias/, spikes/
```

Modules with UI sections expose a `*Page` component. Cross-cutting modules:
`auth` (Phase 1) and `sync-offline` (Phase 8) are implemented; `integrations`
remains a reserved boundary for Jira (backlog INT-05).

Future modules — manual test execution (0.2.0), mobile build (0.4.0) — must
be addable without touching existing modules.

**One platform layer (BASE-10, [ADR-0004](adr/0004-web-cliente-del-servidor.md)).**
`@shared/platform` is the only place that knows whether Pharos runs as the
desktop app or as the web build: `isTauri()`, `invoke()` (Tauri, loaded on
demand) and `capabilities` (what only the desktop has). Each module's `api/`
file sends a call either to the Rust core (`invoke`) or, on the web, to the
server's domain API through `serverApi` (`@modules/sync-offline`). Every
request to the server goes through `serverFetch(path)` in
`@shared/platform/serverUrl` (SEC-10, ADR-0046), the only place that knows
the server's address; callers pass a route (`/auth/login`), never a full
URL. On the web it is the browser's `fetch` to `VITE_API_URL`. On the desktop
the request goes through the Rust core (`server_request`,
`src-tauri/src/server.rs`) to the server picked at sign-in: https except to
this computer, no redirects, routes and Pharos headers only, certificates
checked against the Windows store. The webview's CSP opens no API port at
all, so injected script cannot reach any server. The cached session and each
local account are tied to their server (`server.json`). The browser holds **no domain logic and no domain data**: no localStorage store,
no outbox, no web conflicts. What stays in localStorage is per-browser
preferences only (theme, language, Administration settings, AI non-secret
config, last access, when the recovery key was shown) and, on the web, the
session. Attachments and the user's own templates sync between desktops
since SYNC-04b (their content by hash, `/blobs`), but the web does not show
them yet (EJE-06b), and revision history is desktop-only: the web shows the
built-in templates (held in memory) and no history, and a desktop-only action
says so in a toast. (The
exported plan's «Historial de revisiones», PLN-02, is built from the audit
events, which the web has: there it starts at the plan's first event.)

- **Edits never overwrite blindly (FIX-04).** `serverApi` remembers the
  revision of every item the page read and sends it with each update or
  delete. If the item changed elsewhere meanwhile, the server answers 409
  `stale_write` with its version; the user is told, the form keeps the edit,
  and saving again replaces the newer version knowingly.
- **Expired access token.** A 401 makes `serverApi` renew the session
  (`renewSession`, `@modules/auth`) and repeat the request once. Refresh tokens
  are single-use, so parallel requests, the startup check and other tabs share
  one renewal. If the server refuses the refresh token, the app goes back to
  the sign-in screen, keeping the execution drafts; if it cannot be asked, the
  session stays and the screen reports the failure. The desktop sync and the
  hand-over of old browser data renew the same way (`sessionRequester`,
  `sync-offline/api/sessionRequest.ts`).
- **Failed reads.** With the API down or a 5xx, a screen shows `LoadError`
  (`@shared/ui`) with «Reintentar» instead of «Cargando…» or an empty list. A
  screen that never loaded shows nothing that could pass for "no data"; a failed
  reload keeps what is on screen and adds the error. A `ReportedError` already
  told the user in a toast, so an action that gets one adds no second error.
- **Keys.** On the web the server numbers cases, requirements and defects from
  the same key series as the devices' leased blocks (`key_blocks`), so a web
  key never collides with a device's. A typed key that is taken (`key_taken`),
  belonged to a deleted item (`key_retired`) or is invalid (`invalid_key`) is
  refused at once with a toast, never queued.
- **Deleted elsewhere.** Editing an item another device deleted answers 409
  `deleted_elsewhere`, with its own toast; there is no version to replace.
- **Old browser data.** On the account's first sync with this version,
  `web/legacyWebData.ts` pushes what the old outbox still held and sets aside,
  under `pharos.legacy.unsent:<userId>`, what the server does not take plus the
  attachments, imported templates and revision history that only lived in the
  browser. A topbar notice (`ui/LegacyUnsentNotice.tsx`) downloads it as
  `pharos-web-unsent-<date>.json`; it is removed only when the user confirms
  the file is saved or discards it, since a browser download cannot be
  confirmed. That browser-only data was per browser: an account takes the
  attachments of cards in its outbox, and the rest only if the old caches were
  its own (`pharos.sync.cacheOwner`, or none, as before FIX-07).

**Proyectos (RED-V2).** `ProjectsPage` loads `projectRows` (projects with
plan status, case count and requirement coverage, through the `test-plan`,
`test-cases` and `traceability` public APIs, and the execution progress of
each one through `executionApi.summary` of `runs`, NC-021) and builds the screen from pure
functions in `model/projectTable.ts` (recent, search, sort with nulls last,
pages). The table is the shared `DataTable` + `Pagination` + `FilterChips` +
`SortMenu`. Ajustes del proyecto is `ProjectSettings`: the delete dialog is
`ConfirmDialog variant="destructive"` with `confirmText` set to the prefix
without its separator (`deleteConfirmWord`), and `useProjectExport` holds the
export progress shared with the list. Case-key prefixes never overlap
(NC-030, `model/prefix.ts`): two overlap when, without the trailing
separator and ignoring case, they are equal or one starts with the other
(`PH-` / `PHA-`). The create row suggests a free one from the name
(`suggestPrefix`: three letters of the first word, the initials, two to five
letters, then `<first letter>AA…ZZ`) and refuses an overlapping one; the
settings refuse it only when the prefix changes, so projects that already
shared `ATS_` keep saving. The check is in the UI: the desktop store does not
enforce it, and two devices can still create overlapping prefixes offline.

**Plan wizard (RED-V2).** `TestPlanWizard` composes `ui/wizard/*`:
- `formState.ts`: the form and its pure conversions (from a plan, an import or
  a revision; to the saved input and the export shape);
- `steps.ts`: the 17 step ids, `stepCompletion` (a step is complete when its
  main field has content) and `LEGACY_STEPS` / `stepIndex`: the ids of the
  19-step wizard (`title`, `meta`, `types`, `levels`) land on the step they
  were joined into (UX-31); `?step=<id>` opens a step;
- `StepBody` and one component per large step (`LevelsTypesStep`,
  `DeliverablesStep`, `ToolsStep`, `ScheduleStep`, `FinishStep`); the
  checkbox steps share `CheckColumns` (columns by group with thin lines, a
  grey icon per head and the «Propios» cell with ✕ and the field to add);
- `StepNav`: one navigation is rendered, chosen by the app container's width.
  `StepRail` (sticky, `z-index: 2`, its own scroll) from 1360 px, measured by
  `useWideApp` on `.viewport-root` like `ViewportProvider`; `StepStrip`
  (current step centred) from 600 px; `StepCompact` + a `BottomSheet` below;
- `PlanSidePanels`: «Estado del plan», the latest revisions, the revisions
  dialog and the «Importar / Exportar» menu.

Its header buttons go through `useHeaderActions`. Leaving with unsaved changes asks first (`useUnsavedChangesGuard`; the wizard never navigates by itself after a save, so it needs no `bypass`). Saving reloads the saved
plan in place, so the step stays put, and fires `PLAN_SAVED_EVENT`, which the
project header listens to. Deliverables and tools are catalog keys
(ADR-0030, `model/catalogLabels.ts`).

**Plan schedule, step 14 «Cronograma» (RED-W5).** `ScheduleStep` holds one
calendar (`wizard/schedule/ScheduleCalendar.tsx`, its own month grid, two
months from 640 px of step width) and the rows below
(`wizard/schedule/ScheduleRows.tsx`); both edit `form.sprints` and
`form.milestones`. The calendar is a WAI-ARIA grid with one tab stop
(arrows, Home/End, PageUp/PageDown, Enter/Space, Esc); bands and diamonds are
drawn `aria-hidden` and every day's label says the same in words. Band ends
drag with pointer events only with a fine pointer (`(pointer: fine)`, from
560 px; never a finger, which scrolls); the row dates are the keyboard and
touch way to do it. A row date (dd/mm/aaaa or ISO) is applied on blur or
Enter whatever it says: a real day as ISO, empty clears it, anything else is
kept as typed with its warning, so nothing typed stays unsaved; the focus
stays put when the row re-sorts. Rules live in `model/schedule.ts` and `formState.sprintIssues`: missing
or invalid date, end before start, overlap, and a length other than the step 6
sprint weeks × 7 (agile plans only). All are warnings (ADR-0027): the plan
still saves; an overlap is drawn in error colors but says «es un aviso» with
an icon.

Data: sprints are `{ id, name, start, end }` and milestones
`{ id, name, date }` inside the plan's `data`, dates ISO `YYYY-MM-DD`. Rust
(`test_plan.rs`, `sync.rs`) and the server (`domain.schemas.ts`) keep
`data` as an opaque blob and never read these lists, so there is no
migration: `normalizeSchedule` gives ids on read, in the one TS path both
clients take (`formState.applyRevision` / `fromPlan`). A row without a unique
id gets `crockford32(fmix64(fnv1a64("<planId>:sprints|milestones:<index>")))`
(8 characters, `:<n>` appended while taken), so every device reads an
unsaved legacy plan, or restores a legacy revision, with the same ids; the
first save persists them. New rows (calendar, «Siguiente sprint», an .xlsx
import) get random ids, so a deleted row's id is never reused. Nothing is
dropped: unknown fields stay, a legacy dd/mm/aaaa day (old imports) reads as
ISO, and any other date that is not ISO stays as written (shown as invalid,
not drawn). The wizard's unsaved-changes check compares against this same
normalized form, so reading never marks a plan changed. Exports map sprints to
`{ name, range }`, so ids never reach .xlsx or .pdf. **Old clients:** every
released build gets 426 on push since `stable-steps` (DAT-02), so none can
write a plan back without its ids; on pull they store `data` as received
(`serde_json::Value`), so the ids survive on their disk too. No sync feature
gate is needed (VERSIONING §6.5).

**Home (UX-08, redesign RED-V1, SPEC §8).** `app/dashboard` is the Inicio of
the redesign. `model/loadHome.ts` reads only public read APIs, most recently
updated first: `projectApi.list` (case-id prefix → key) and, per project,
`projectPlanClosure` (`test-plan`: latest sprint end or milestone, and the
closure criteria). Cases, results and defects are not read per project: the
metrics read below carries their counts, totals and queues, so the web makes
one call per project plus one metrics call.
`model/homeData.ts` aggregates it as pure functions (projects closing this
month, the exit-criteria choices and default, the period days and which day
labels show).

**Home board and account preferences (UX-27, ADR-0038).** On the desktop the
Inicio cards are gadgets on a 24 × 24 grid (`react-grid-layout`, MIT): the
row height fills the free height (never under 14 px; compact under 18 px), no gadget ever scrolls (lists fit their rows and end in «+N más», UX-28), and «Personalizar
Inicio» moves, resizes (pointer and keyboard), hides and resets them. The pure
model is `app/dashboard/model/board.ts` (default layout, minimum per gadget,
vertical compaction, `readBoard` migration of the versioned format); the
module README has the details. The layout is an **account preference**:
`user_preferences` (server migration 0017) behind `GET`/`PUT
/api/me/preferences/:key` (`server/src/modules/preferences`), newest change
wins by the client's `updatedAt` (clamped to now + 5 min), with a per-account
copy on each device (`@modules/profile` `savePreference`/`pullPreference`,
pending while offline). Signing in always opens Inicio (`App.tsx`).
Since SYNC-09 the language, theme and appearance travel the same way
(`ui.language`, `ui.theme`, `ui.appearance`; `GET /api/me/preferences`
lists them): `app/layout/usePreferenceSync.ts` takes the account's values at
sign-in, after each sync, on focus, on reconnection and every 5 minutes, and
sends a change made here at once (never one it just took). A background
image of the device's own, the retention, auto-sync and the download folder
stay on the device. The desktop's profile names and the account's
(`/auth/me`) follow the newer change (`profile/api/preferenceSync.ts`).

**Notifications (RED-W2, ADR-0048).** What someone did that concerns
another person travels through the server: `notifications` (server
migration 0023), one row per recipient, pulled by a `seq` cursor that also
moves on read marks (`GET /api/me/notifications?since=`, `POST
/api/me/notifications/read`), 90 days and 500 per person. Server modules
call `emitNotification` inside their transaction; clients call `notify()`
(`@modules/notifications`, `POST /api/notifications`), which never throws
and, on the desktop, goes through an outbox while offline. Who may notify
whom is a `Membership` built from W's `isMember`/`listMembers`
(`workspaceMembership`; until W lands, nobody else); W's `WorkspaceHooks`
plug into `notificationWorkspaceHooks` (invitation, member joined, member
removed), whose emits are `trusted` because those recipients are not members. The
desktop keeps an encrypted copy, local `sync.conflict` notifications, the
outbox and the cursor (local migration 0043, `notifications.rs`); the web
keeps nothing. `NotificationsProvider` (in the shell) pulls every minute,
after each sync and on reconnection; it turns K's `pharos:case-review`
window events and a rise in sync conflicts into notifications. The bell's
panel groups by day, filters unread and runs one direct action per row.

**Trash (RED-W3).** `trash.rs` lists what the account deleted and the
purge (SYNC-06) has not removed, with the purge's scope; rows that went with
a parent (a project's, a run's items, a cycle's items, a defect's links) are
not listed and come back with it. A restore is a new audited change of each
row (`Action::Restore`, op `upsert`, revision + 1), so the push sends it
like any edit and it wins over the server's tombstone by HLC; a row of a
project still in the trash waits for the project, and a defect comes back
without its attachments (their content was released, ADR-0014).
«Eliminar para siempre» and «Vaciar papelera» run `purge::purge_now`: the
same purge with no retention left, for a selection or for everything;
held rows (pending or in conflict) stay. The web keeps no deleted rows, so
the trash is desktop-only.

**Quality gate and cycle trend (DOC-02, DOC-06, ADR-0041).** The same
derivation measures the metric catalog per scope (`ExecutionSummary.metrics`:
defect density, escapes, fix time, reopen rate, flakiness) and resolves exit
criteria through the plan's metrics (`metricId`, `blocking`). Closing a cycle
goes through the gate (`cycle_close` / `POST /api/cycles/:id/close`, pure
rules in `derive.rs::close_record` and its twin), which appends a frozen record
to `test_cycles.data.closures`. The Home read carries each project's trend
(`HomeProject.trend`, `objectives`); a cycle summary carries its closure and
the previous closed cycle for the go/no-go report.

**Home execution metrics (RED-W6).** Every execution number of Inicio comes
from **one read**: the desktop command `home_metrics` (`home_metrics.rs`) or
`GET /api/home/metrics` (`server/src/modules/domain/home-metrics.ts`). Both
are thin entry points: they validate the request (day starts ascending,
windows `id:fromIndex` inside them, at most 200 non-blank project ids, queue
limit 1–50) and call the shared execution derivation of step 10 —
`execution::home_metrics` in Rust, `createExecutionService(store).homeMetrics`
(`server/src/modules/domain/execution.ts`) on the server, which `app.ts`
passes to the route as its `core`; contract v1, shared vectors. The
derivation holds every rule (latest final per case/target, windows by case
with unlinked tests counted apart in `unlinked` (NC-029, ADR-0013 «Enmienda
del contrato v1»), daily buckets of attempts, exit criteria, re-test, queues, owner scope, deleted runs); the
dashboard derives nothing and uses the ts-rs types of
`@shared/contracts/contract`. The **client** builds the request
(`model/metrics.ts::metricsRequest`) at the moment of each read: the local
midnights of the longest period (30 days, or the month on the 31st) as epoch
ms, `now`, and one window per period, so neither Rust nor the server handle
time zones or DST and switching period never refetches.
`model/loadHomeMetrics.ts::useHomeMetrics` owns the local day (`today`): a
timer at the next local midnight, or any reload that finds a new day, moves
it, which changes the cache key and the days. It keeps the last payload per
(user, local day) in memory (stale-while-revalidate), refetches on
`pharos:synced`, ignores responses older than the newest request (a sequence
counter), starts from the new key's own entry when the user or the day
changes, and on failure shows «Reintentar» in each execution widget without
hiding projects and plans. A failed refresh keeps the last payload and the
header says «Datos de las hh:mm»; a refresh in flight says «Actualizando…».
Until the metrics are ready, every execution number and label says «…» /
«—» / «cargando» — never zero — and the mobile bubbles stay off. The rest of
`model/metrics.ts` maps the payload to what each widget draws (series of the
period, stacked bars, KPI sums, the picker's En riesgo / Cumplen, the merged
queue). Period-scoped: «Ejecuciones diarias» and «Tasa de éxito»; everything
else is the state of play.
The widgets — `KpiCards`, `PeriodSelector`, `ExecutionByProject`,
`ExitCriteriaCard`, `DailyExecutionsChart`, `UpcomingTests` — never invent run
data: with no runs they show explicit empty states
([ADR-0028](adr/0028-rediseno-de-la-interfaz.md)).
On mobile the page is three `Tabs`. The chosen period is a per-device
convenience in `localStorage` (`pharos.home.period`). The last access is
device-local metadata kept in `localStorage` per user
(`pharos.projects.lastAccess.<userId>`): project ids and timestamps only,
outside the database and sync on purpose.

**Login and Perfil (RED-V1).** `modules/auth/ui/AuthScreen` is the redesigned
login: from 600 px a form column beside `assets/login-faro.jpg` (the
prototype's 1024 px photo; production should ship a ≥ 2400 px version); below
600 px the photo is a header and the form a sheet sized with `cqh` units on a
`container-type: size` root, so the login never scrolls (the longer sign-up
form scrolls inside the sheet). One scroll at most (RED-V1c): the root is
`100dvh` with `overflow: hidden`, `html.auth-route` locks html and body while
the screen is mounted, and only `.auth-col` (the sheet on mobile) scrolls;
`.auth-col` is `position: relative` so its `sr-only` texts cannot stretch
the page. Sign-up is compact (Nombre and Apellidos in `.auth-form__row`,
46 px inputs) and fits at ~800 px. The Google button is a disabled placeholder
with a monochrome inline mark (Lucide has no brand icons). `modules/profile`
shows identity, name and Preferencias (`SegmentedControl` for language and
theme) and the recovery key; `RecoveryKeySection` is also exported, so that
Administración › Seguridad (RED-V4) can mount it and take it out of Perfil.

**Traceability (0.1.0).** `traceability` owns requirements (`REQ-xxx`, stable
keys) and the requirement ↔ test case ↔ defect matrix. It reads `test-cases`,
`defects` and `test-plan` through their public APIs; none of them imports it.
`projects` is the composition root: it hands requirement options to
`test-cases` and linkable cases and requirements to `defects` as props, so the module graph stays
acyclic. The link itself lives in the case (`data.requirementKeys`) so it is
revisioned and synced with the case, and travels as Gherkin tags (`@REQ-xxx` on
the Feature, `@<case id>` on each Scenario — never the scenario name).
Since EJE-04 (step 10) it also reads `runs` (`executionApi`) and `cycles`
(the filter options); neither imports traceability.

**Execution model (decided for 0.2.0; the tables are built, the UI is not).** Gate C closed on
2026-10-28 with ADR-0011…0019; the design is in
`docs/design/0.2.0-modelo-ejecucion.md`. In short:

- Every execution, manual or imported, is a `run` with its context
  (environment, build, commit, dataset, configuration).
- A run holds four generic kinds: `result` (+ `step_result`), `finding`,
  `metric` and `exploratory_session`. 0.2.0 stores results only; the other
  kinds are fixed in the Pharos Run JSON schema and get their tables in
  0.4.0/0.5.0. Cycles, configurations and custom fields may slip to 0.3.0.
  The run tables, the results and the Pharos Run JSON 1.0.0 schema are
  **built in E3 (step 4, EJE-01)**, see "Runs and results" below; the manual
  execution is **built in E5 (step 7, EJE-02)**, see "Manual execution" below.
- Results are append-only and point to an immutable, synced
  `test_case_revision` and to stable step ids — the revisions and the ids are
  **built in E2 (DAT-02)**, see "Case revisions and stable steps" below.
- Evidence lives encrypted outside the database (`evidence/`, addressed by
  hash) — **built in E2 (DAT-03)**, see "Evidence store" below.
- One write path (`journal::record`) feeds both the oplog and an append-only
  `audit_log` — **built in E1 (AUD-01)**, see "Journal and audit log" below.
- Defects become their own `defects` module — **built in E4 (step 8, DEF-01)**,
  see "Defects" below.
- Sync gains an `append_only` class (**built in E1**: `audit_event` is the
  first entity); from 0.3.0 the server is keyed by workspace (ADR-0019).

**Runs and results (EJE-01, RUN-00, KND-01; ADR-0012, ADR-0013).** Migration
0024 and `src-tauri/src/runs.rs` (the UI is "Manual execution" below):

- **Tables.** `runs` (header with its context: trigger, tool, environment,
  build, commit, branch, CI URL, dataset, `context` JSON; status
  `in_progress | completed | aborted`; key `RUN-001`), `run_items` (case + the
  revision frozen when the item is added + flow + Outline row), `run_shards`,
  `results` (one attempt each, status `passed | failed | blocked | skipped |
  other` + `raw_status`, `test_key` always present), `step_results` (pointing
  at the stable `step_id`), `unlinked_mappings` (`test_key → case`, ING-05) and
  the local `execution_drafts` (step 7). Requirements gain
  `risk_likelihood`/`risk_impact` (1..5).
- **No foreign key to `runs`** from a synced table (only `step_results →
  results`): a pull can bring a result before its run, and the bundled SQLite
  enforces foreign keys. The repository checks the links. No UNIQUE index but
  the live run key.
- **Immutable.** Triggers refuse any change to the content of a shard, a result
  or a step result (only `workspace_id`/`project_id` may move, ADR-0019). The
  purge is the only code that deletes them (a test greps for it): with their
  run, once none of them is still pending for the server, together with their
  journal rows; and stale ones whose run never came and whose project is gone.
  A correction is a new attempt.
- **Ids by kind.** A run item's flow must be a flow of the frozen revision, its
  row a row of that flow (or of the case), and a step result's `step_id` a step
  of that flow (the main flow: preconditions, Background and steps; a flow:
  Background and its own lists). A case with an open key conflict cannot be
  frozen. The server's size limits are checked before writing.
- **Commands.** `run_create`, `run_update` (only while `in_progress`, else
  `run-closed`), `run_get`, `run_list`, `run_items_add` (one oplog row per item
  and one audit event), `run_items_list`, `result_record` (a manual attempt of
  a run item: the result, its steps, the oplog row and one `execute` audit
  event in one transaction; a `step_id`, flow or row that is not in the frozen
  revision is refused), `results_list` and `unlinked_mapping_set`;
  `requirement_risk_set` for the risk.
- **Deleting a run (EJE-07, `runs/delete.rs`).** `run_delete` discards the
  run's drafts and their files, tombstones its live items (one oplog `delete`
  each, folded into the run's event) and the run, with one `delete` audit
  event (`cascade`, `hidden` results/shards/attachments, discarded drafts).
  Its shards, results and step results are never touched: they stay
  append-only here and on the server, and every reader hides them through
  their run — **a run counts iff `runs.deleted_at IS NULL`, and a result or
  shard only through `JOIN runs r ON r.id = x.run_id AND r.deleted_at IS NULL`**
  (the server: `tx.list("run")` without `withDeleted`, skipping any result
  whose `runId` is not in it). Writing into a deleted run (record, draft,
  reopen, edit, items, import) is `run-deleted`; a run of a closed cycle
  cannot be deleted (`cycle-closed`, desktop only, like reopening). A run
  that comes back through a conflict resolution gets its items back
  (`revive_items`, lww upserts). The purge takes it with its results
  past the retention (`CHILDREN["run"]`, `purged_run:`). No server change.
  `run_delete_preview` gives the dialog its counts.
- **Derived, never stored** (`runs/derive.rs`): the final attempt of each
  `(run, test_key, configuration_label)` by
  `coalesce(finished_at, started_at, shard.imported_at)`, then `attempt`, then
  HLC; flaky (the final attempt passed after a failed one, or
  `attributes.flaky` from the tool); the worst status;
  `risk_level = likelihood × impact` and its band (defaults ≤ 4 / ≤ 12 / > 12;
  per-project bands come with TRZ-04).
- **Deterministic ids** (`runs/ids.rs`, TS twin in
  `packages/formats/src/ids.ts`, shared vectors
  `src-tauri/tests/fixtures/run-id-vectors.json`): UUIDv5 over the JCS of
  `[run, sha256]` (shard), `[shard, test_key, label, attempt]` (imported
  result) and `[project, test_key]` (mapping). Manual attempts use random ids:
  two simultaneous attempts are both kept.
- **Sync.** `run`, `run_item` and `unlinked_mapping` are lww (`oplog::SYNCED`);
  `run_shard` and `result` (its steps inside) are append-only (`sync_class.rs`;
  `APPLIED_SET_VERSION` 3). All of them, and `run` key blocks, wait for a
  server that lists `runs` (`sync::server_takes_runs`; the diagnostics count
  them in `heldBackRuns`). A project delete soft-deletes runs, items and
  mappings here and tombstones all five on the server.
- **Pharos Run JSON 1.1.0** (`packages/formats/src/`, the `@pharos/formats`
  package; ADR-0053; 1.1.0 adds the `allure`, `trx` and `xcresult` source formats of
  ING-07, and only their documents say 1.1.0): zod schema,
  `parsePharosRun` and the generated JSON Schema
  `docs/formats/pharos-run-1.schema.json`. `results[]` is a superset of CTRF
  `results.tests[]`. `findings[]` and `metrics[]` are stored since ING-06
  (below); `exploratorySession` is validated only. The importers of step 9
  produce it.
- **Findings and metrics** (ING-06, ADR-0053; migration 0048,
  `runs/findings.rs`): append-only children of a shard like results, written
  by the importer in its transaction (`findings::plan`/`write`; 20,000
  findings and 5,000 metrics per import, long texts cut deterministically).
  Ids are `findingId(shard, fingerprint, n)` and `metricId(shard, name,
  aggregation, scope)` (`runs/ids.rs` and `ids.ts`, shared vectors). They sync
  as `finding` and `metric` only with a server that lists `findings`
  (`sync::server_takes_findings`, `APPLIED_SET_VERSION` 11); the server
  checks their required fields, needs `result.import` to write them and
  tombstones them with their project. Case links stay in `attributes.tags`,
  resolved when read (F5). A finding without a fingerprint gets the derived
  one when its Pharos Run JSON is read (`fingerprintOf`).
- **Project library** (CAS-01, ADR-0055, migration 0049): `shared_step` and
  `dataset` are lww children of a project (`shared_library.rs`), each with
  immutable `append_only` versions (`shared_step_revision`,
  `dataset_revision`, id UUIDv5 of item, version and content hash). A case
  names them in `data.sharedRefs` / `data.datasetRefs` and keeps a
  materialized copy (`shared_library/materialize.rs`): copied steps with
  ids derived from the call and the library step, and the Examples table
  from the dataset with ids derived from its rows, so execution, baselines,
  the matrix, exports and imports read the case revision as before. Every
  local save rebuilds the copy; saving a content change of an item rewrites
  the live cases that follow it in the same transaction (a normal case save:
  revision, audit with the cause, review rule), and `reconcile` does the same
  after each pull page. They sync only with a server that lists
  `shared-steps` (`APPLIED_SET_VERSION` 12) and need `case.edit`. The web
  uses `/api/library` (`server/src/modules/domain/shared-library.service.ts`),
  the twin of the same rules over the same vectors; a web case save rebuilds
  the copy too.
- **Finding triage** (ADR-0053 as amended): `finding_triage`, append-only
  events keyed by fingerprint (same migration, `findings` feature,
  `run.execute` to write). `triage_add` records a decision (a reason unless
  it reopens), `triage_current` derives each fingerprint's state from its
  latest event (HLC, then id) and `triage_history` lists the rest. There
  is no LWW entity and no conflict to resolve.
- **Reading them** (F4): `run_findings_list` (worst first, each with its
  current triage and `isNew`: the fingerprint was not in the previous run of
  the project from the same tool; nothing is new in the first one),
  `run_metrics_list` (failed thresholds first), `finding_triage_set` and
  `finding_triage_history` on the desktop. The web reads the same through
  `server/src/modules/domain/findings.ts`: `/api/runs/:id/findings`,
  `/api/runs/:id/metrics` and `/api/finding-triage`, the twin of the same
  rules; a decision from the web is one more `finding_triage` event.
  `runsApi.findings`, `metrics`, `triage` and `triageHistory` pick the
  side. Findings and metrics of a superseded shard are left out, like
  results.
- **Case links and the matrix** (F5a): a finding or metric links to a case
  by a case tag in `attributes.tags` or by the document's `caseKey`, kept as
  `attributes.caseKey` (`findings::with_case_key`), resolved when read by the
  results' resolver. A metric **with a threshold** linked to a case is an
  attempt of that case in its run, at the run's time (test key
  `metric:<name>|<aggregation>|<scope>`), added by the loaders
  (`execution::load_attempts`, the server's `execution.ts`): a failed
  threshold fails the case and a newer run decides as usual. The derivation
  core and its vectors are untouched.
- **Findings summary** (F5b): `ExecutionSummary.findings` (optional, absent
  without findings or thresholds) is computed after `derive::summarize` by
  `runs/findings/summary.rs` (server twin `findingsSummary.ts`, fed by the
  execution loader's lazy `findingsInput`): from the summary's runs, the
  latest of each tool, its open findings by severity (not triaged, not «A
  revisar»), new ones (not in the tool's previous run), triaged and review
  counts, the open findings of each linked case with the worst severity, and
  the thresholds (total, passed, failed with their case). The matrix reads
  `findings.cases` (badge, note `openFindings`, «Con hallazgos abiertos»
  filter); the status report adds «7.1 Hallazgos y rendimiento» and the
  completion report lists them under residual risks (`findingsSection.ts`).
  `RunCounts` gains open `findings`, `findingsWorst` and
  `thresholdsFailed` (`import::add_finding_counts`, the server's
  `findingCountsOf`); a run with findings or metrics only is listed.
- **Screens** (F4b): the run detail gains underline tabs (`?tab=`) «Casos»,
  «Hallazgos» and «Métricas», shown only when the run has findings or
  metrics. `FindingsPanel` filters by severity, standing (open, «A revisar»,
  triaged) and «Solo nuevos» and groups by rule; `TriageDialog` records a
  decision (a reason unless it reopens) and lists the history;
  `MetricsPanel` puts failed thresholds first, then each metric's summary
  («Ver todas») and the k6 checks. «Importar informe» counts findings by
  severity, metrics and failed thresholds. The derivations are in
  `runs/model/findings.ts`.

**Manual execution (EJE-02; ADR-0013, ADR-0014).** `src-tauri/src/runs/manual.rs`
and `src/modules/runs/` (`RunDetail`, `ExecutionPanel`), no migration:

- **Run screen** `/projects/:id/runs/:runId` (a route of «Ejecuciones»;
  `useActiveProject` maps it to the `runs` section): header, progress over
  every target, items with status filters, close (`completed`/`aborted`)
  and reopen, edit, add cases; `?item=` opens the executor (beside the list
  from 1280 px, in its place below). «Nuevo run manual» creates a run over
  chosen cases. A cycle's runs link here. The web runs it too (EJE-06,
  below), without files.
- **Targets.** An item expands to `(flow, Outline row)` targets
  (`manual::targets_of`); an attempt narrows the item to one
  (`ResultInput.flowId`/`exampleRowId`), so its `test_key`, flow and row
  are the target's and cycle progress counts it exactly.
- **Executor.** The frozen revision step by step (Background, preconditions,
  steps; `<param>` filled from the row); pass / fail / blocked / skipped,
  «obtenido / notas», timer, files and pasted captures per step and per
  result; earlier attempts with «Crear defecto» (`createDefectFromResult`,
  the defect editor takes the panel's place). Keyboard first (P/F/B/S, J/K,
  N, T, Ctrl+Enter, Ctrl+Shift+N, ?), a live region for marks; stable
  `data-testid`s for the MAN-01 tours (`src/modules/runs/README.md`).
- **Draft** (`execution_drafts`, local, no oplog, no audit): the UI's state
  per target plus the draft's files, which are `attachments` rows owned by
  `execution_draft` (the bytes go to `evidence/` at once).
  `execution_record` records the attempt, moves those files to the result or
  step result (one `link` event each) and drops the target's draft, in one
  transaction.
- **Once only.** Each draft target carries a client `attemptId`, which
  becomes the result id: `execution_record` returns a recorded attempt instead
  of writing it twice and refuses one whose draft is gone; a draft save that
  would revive a recorded attempt or replace another window's is refused
  (`draft-stale`). An attempt must be one of the item's targets, and a run
  refuses overlapping items of one case (`item-overlap`).
- **Commands.** `run_create_manual` (run + items in one transaction),
  `run_close` (aborted discards the drafts), `run_overview`, `run_item_detail`, `execution_draft_save`,
  `execution_draft_discard`, `execution_record`, `execution_attach`,
  `execution_attachment_delete` (draft files only), `execution_attachment_save`,
  `execution_attachment_preview`; `run_update` reopens a closed run.
- **Exit criterion of 0.2.0** (editing an executed case changes none of its
  results): `runs::manual::tests::editing_an_executed_case_does_not_change_its_results`.

**Runs on the web (EJE-06; ADR-0013 «Implementación (EJE-06)»).**
`server/src/modules/domain/runs.ts` applies the rules of `runs.rs`,
`runs/manual.rs` and `cycles::execute` to the document store and writes the
documents the desktop syncs (`run`, `run_item` lww; `result` append-only with
its steps; the frozen `test_case_revision`, same id as
`revisions::ensure_current`). No migration, the synced set is unchanged.

- **Twins and vectors.** `domain/runs-targets.ts` mirrors `targets_of`,
  `narrow` and the overlap check (`execution-target-vectors.json`, read by
  both sides). `web-run-interop.json` proves both directions: each side's
  normalized documents equal the fixture's, and each side's run screen reads
  the fixture's documents the same (`runs/web_vectors_tests.rs`,
  `server/tests/runs.test.ts`).
- **Attempts** need an `attemptId` on the web (the only idempotency without a
  server draft); a stored result with that id is returned for the same item
  and target, else `attempt-id-taken`. One `execute` audit event each
  (`DomainTx.audit` takes `changes`; `DomainTx.stamp()` gives the result's
  HLC).
- **Deleted runs** (EJE-07): a deleted run is a tombstone. Every write to it
  is refused with `run-deleted` (`liveRun` / `isLiveRun`, the one
  predicate); reads leave it out, and its results and shards count only while
  their run is live, as in `cycles.ts`. Deleting a run stays desktop only.
  The run screen answers `run-deleted` too. The predicate lives in
  `domain/run-live.ts`; cycle progress reads runs through it too. A defect's
  link to such a result is kept, with its label and case (ADR-0016).
- **Reads** run outside the user's write lock (`DomainStore.readTx`: a
  read-only, repeatable-read transaction, no `FOR UPDATE`) and are scoped to one run
  (`tx.list(entity, project, { where: { runId } })`); only the per-run counts
  read the whole project.
- **Client:** `runsApi` branches to the server on the web; the draft is the
  browser's (`src/modules/runs/model/webDrafts.ts`: `localStorage` per account
  and item, the desktop's stale rules, a shared list of recorded attempts for
  other tabs; cleared on sign-out; dropped when the run reads as cancelled or
  gone; the executor reloads on another tab's `storage` event). Files,
  imports and the «Sin vincular» tray stay on the desktop (the files sync
  between desktops since SYNC-04b, the web shows them in EJE-06b); the UI
  says «Los adjuntos solo están disponibles en el escritorio».
- **Desktop pull:** a `run` pulled as `aborted` drops its local drafts and
  their files, as a local cancel does, and so does a run conflict resolved to
  the remote `aborted` (`sync::drop_drafts_of_remote`); `apply_remote` and
  `sync_conflict_resolve` save with `persist_and_collect`, so the files leave
  the disk.

**Execution derivation (step 10, EJE-04 / EJE-03, contract v1).** One
derivation of what the runs say, read by the matrix, the status report and the
Home metrics (RED-W6). Rules R1–R12 in ADR-0013 «Implementación (paso 10)».

- **Rust:** `src-tauri/src/execution/derive.rs` is pure (`summarize` per
  project and filter, `home` over projects with day starts and windows; no
  SQL, clock or time zone). `src-tauri/src/execution.rs` loads a project in
  one pass (live runs, results outside superseded shards with
  `runs::link::CURRENT_SHARD`, the link of each result — stored if manual,
  `runs::link::Resolver` if imported —, cases with their current revision,
  requirements with risk, `defects::list_defects` with `case_ids`, cycles
  and items, the plan's `closureCriteria`). Command `execution_summary`
  (read); `home_metrics(conn, user, request)` is what RED-W6's command calls.
- **Server:** `server/src/modules/domain/execution-summary.ts` (the pure twin)
  and `execution.ts` (`loadProjects`: one lock-free read per entity kind for
  every project asked for, through `DomainStore.read` — repeatable read, read
  only, no user write lock, no `FOR UPDATE` — grouped in memory, then the
  derivation after the read; `GET /api/execution/summary`,
  `createExecutionService(...).homeMetrics` for `GET /api/home/metrics`).
- **Outdated:** a fingerprint of the case's executable content (steps,
  preconditions, background, flows, examples…, without ids), computed by each
  loader; a status, priority, title or key edit never marks a result outdated.
- **Golden:** `src-tauri/tests/fixtures/execution-vectors.golden.json` holds
  each vector's whole output; both twins compare to it.
- **Shared vectors:** `src-tauri/tests/fixtures/execution-vectors.json`, read by
  `execution::tests::the_shared_vectors_hold` and `server/tests/execution.test.ts`
  (also: the read order never changes the result).
- **Client:** `@modules/runs` exports `executionApi.summary(filter, userId)`
  (invoke on the desktop, the server on the web), `periodOf` / `localDayStart`
  (local days → instants), the generated types and `evaluateExitCriteria`
  (only reads the already evaluated criteria, localizing the defaults).
- **Matrix (EJE-04):** `buildMatrix(…, execution, sort)` takes the summary's
  cases and requirements: status, last result (run, date, flaky, stale),
  re-test, risk order (default bands). Filters (cycle, configuration, build,
  environment) and order live in the URL (`?cycle=&build=&sort=key`). The
  `.xlsx` maps the extra statuses to the template's four words and adds the
  «Resultados» sheet.
- **Status report (EJE-03):** `src/modules/runs/report/` — `statusReport.ts`
  (pure model of the nine 29119-3 sections), `reportXlsx.ts` (ExcelJS, no
  template), `reportPdf.ts` (`pdfDoc` helpers), `StatusReportDialog` and
  `StatusReportButton` (in «Ejecuciones» and, through `CyclesPage.cycleActions`
  from the project page, in a cycle). The summary and recommendations are a
  local draft (`localStorage`, per project and scope), never synced.
- **Exit criterion of 0.2.0** (a manual run and a Playwright run in one
  matrix): `execution::tests::a_manual_and_a_playwright_run_share_the_matrix`
  and its server twin.

**Defects (DEF-01, ADR-0016).** Migration 0029, `src-tauri/src/defects.rs`
(+ `defects/{ids,lifecycle,convert}.rs`) and `src/modules/defects/`:

- **Tables.** `defects` (key `DEF-001` from the project's `defect` key
  counter, which already existed; severity `critical | major | minor |
  trivial` apart from priority; status, resolution; found in run, build and
  environment; fixed in build; reporter, assignee; `external_*` for INT-05;
  `data` with labels and `custom`) and `defect_links` (`result |
  test_case | requirement | finding | session_note`, id
  `UUIDv5(NS_DEFECT_LINK, JCS([defect, kind, target]))`, soft-deleted to
  unlink, revived to link again). No foreign key to `defects`; a partial
  UNIQUE index on the live key, like the other keys (the pull vacates the local
  holder first, ADR-0010 A3). Enums have CHECKs; a pulled value outside them is
  normalised, never failing the pull.
- **Lifecycle** (`lifecycle.rs`, TS twin `model/lifecycle.ts`, server
  `sync/defects.ts`, one table in `tests/fixtures/defect-vectors.json`):
  `new → open → in_progress → fixed → retest → closed`, `retest → open`,
  `new|open → rejected|deferred`, and `closed|rejected|deferred → open`.
  A resolution goes with `closed`/`rejected` only. Open = not closed nor
  rejected (the matrix and the dashboard).
- **Commands.** `defect_list`/`_get` (with live links and the derived
  `caseIds`: direct case links plus the case of each linked result, through
  its mapping), `defect_create` (optional `links` and `fromResult`),
  `defect_update`, `defect_transition`, `defect_delete` (links folded into
  one event; attachments released), `defect_link_set` (`link`/`unlink`
  events), `defect_draft_from_result` (read only: the steps of the executed
  revision, what the step result obtained, the run's build and environment),
  `defect_result_list` (the project's attempts that did not pass) and
  `defect_attachment_add/list/save/delete`. Creating from a result links the
  result and its case and adds a new `attachments` row per attachment of the
  result and its step results with the same sha256 (no bytes copied,
  ADR-0014). Every row belongs to the project's owner, not to a card owner.
- **Conversion of planner defect cards.** The Rust step of 0029
  (`migrate_planner_defects`, same savepoint) and the server's migration 0010
  call one pure function (`convert::from_card` / `fromCard`): same id and
  key, column → status (`done` → `closed` + `fixed`), severity `major`,
  `data.testCaseIds` → links; the server's limits always hold (title and
  description cut, an empty title becomes the key) and `data.fromCard` keeps
  the full text and the card's case ids. Locally the card's base becomes the defect's,
  its unsynced oplog rows become the defect's, never-synced links are
  journaled, key and version conflicts move with it, its attachments become
  the defect's, and the card is soft-deleted without an oplog row; the DEF
  keys of tasks that once were defects go to `retired_keys`. The server keeps
  the card's revision and HLC, so a device that converted on its own pushes
  nothing (or a normal update for an offline edit) and never conflicts. A live
  defect card still pulled from an older server is converted the same way
  (`apply_pulled_card`) and never overwrites a defect at that revision or
  later. When the server's conversion started from another card, the links
  reconcile (`reconcile_pulled`): without a pending edit, a made-up link the
  server lacks goes locally; with one, the server's links the edited card
  dropped are deleted and pushed.
- **Sync.** `defect` and `defect_link` are lww (`oplog::SYNCED`;
  `APPLIED_SET_VERSION` 6) and wait for a server that lists `defects`
  (`heldBackDefects` in the diagnostics, with `defectsByStatus`). A project
  delete soft-deletes both here and tombstones them on the server; the purge
  takes links, defects and their attachments and retires the key.
- **UI.** `DefectsPage` (section `defects` of a project): a `DataTable` list
  and a board by status (dnd-kit; a drop follows the lifecycle, closing,
  rejecting or a drop on «Otros» ask in `TransitionDialog`), `DefectEditor`,
  and «Desde un resultado» (`ResultPickerDialog`, desktop). No screen design
  exists in `docs/rediseno/`: they reuse the list and board primitives.
  `createDefectFromResult` and `DefectEditor` are exported for the execution
  screen (EJE-02). The planner keeps tasks and test data only.

**Result import and the unlinked tray (ING-02..05; ADR-0005, ADR-0012,
ADR-0013; built in E4, step 9).** The section «Ejecuciones»
(`/projects/:id/runs`, `src/modules/runs/`) lists the runs and the tray, and
«Importar informe» runs the pipeline:

- **Parsers in TypeScript** (`packages/formats/src/importers/`, the
  `@pharos/formats` package shared with the server, ADR-0053; aliased in
  `vite.config.ts`, `tsconfig.json` and the server's `tsconfig.json` and
  `vitest.config.ts`): Cucumber Messages (NDJSON, read line by line), CTRF,
  JUnit XML (an injected parser using only the DOM Level 2 subset: the native
  `DOMParser` in the webview, `@xmldom/xmldom` in Node via `configureXml`;
  `server/tests/formats.test.ts` checks Node gives the same snapshots; the
  package's relative imports end in `.js` and `tsc -p packages/formats`, in
  `npm run typecheck`, compiles it as NodeNext ESM; the server image builds
  from the repo root, `server/Dockerfile` with `server/Dockerfile.dockerignore`;
  the server build compiles it into `server/dist/node_modules/@pharos/formats`),
  Playwright JSON and Pharos Run JSON itself.
  The format is detected by content (Cucumber JSON is refused). Each produces a
  Pharos Run JSON document checked by `parsePharosRun`, with a `testKey` per
  result (relative path + title path, `[n]` for a Cucumber Outline row; the
  three Playwright reporters give the same key) and one result per attempt.
  Parsers never link: they keep every tag. Contract tests run the sanitized
  ING-01 samples against committed normalized snapshots
  (`fixtures/ing01/normalized/`), the vectors of a later port (INT-01).
- **One persister in Rust** (`src-tauri/src/runs/import.rs`, a child of
  `runs`): `run_import_preview` (read-only, rolled back), `run_import`
  (raw report upload + one transaction: the run if new, the shard, results
  with steps, one `import` audit event; a new run closes unless kept open,
  and may belong to a cycle that is not closed: CYC-02, `newRun.cycleId`),
  `run_import_attach` (one report attachment to its result or step result,
  idempotent by owner and content), `unlinked_tests_list` (the tray: the keys
  whose latest imported result has no case) and `run_counts_list` (final
  results per run, one read for the list). **The link is never stored** for
  an imported result (its content is the same on every device): the one
  resolver, `runs/link.rs` (`Resolver`, set queries per project), derives it
  for every reader (results list, tray, counts, preview, cycle progress
  and the case of a result a defect links to); the server's twin
  `server/src/modules/domain/resultLink.ts` does the same for the web's
  cycle progress and defects, and both check
  `src-tauri/tests/fixtures/link-vectors.json`. A later link wins; else a
  tag names the live case that wears that key now, and only when none does
  the cases that wore it before (keys of their synced revisions; two cases →
  unlinked, a deleted case → `caseDeleted`); the configuration comes from
  the label (`cycles::match_configuration`) and the cycle item from
  `cycles::pick_item` (exposed for the matrix and the vectors; progress
  places results by case, flow and row); lists skip superseded shards, a
  read by id does not; the revision is the
  run's item for that case/flow/row, else the synced revision current
  at `run.started_at`, else the oldest (a pulled revision takes the
  server's `createdAt`, so this converges); flow by scenario name, Outline
  row by index and step ids only when the texts match the revision. Ids:
  shard and result as above, step `UUIDv5(NS_STEP_RESULT, [result, position])`;
  re-importing a file into its run writes nothing. Texts are cut
  deterministically so no result document exceeds 1 MiB.
- **Evidence.** The raw report is an attachment of the shard (`raw_report`);
  attachments the report embeds (Messages, Playwright `body`) or names by
  path (resolved against a folder the user picks) go to their result or step.
  Purging a run deletes those rows too, and the evidence collection frees the
  files.
  They sync since SYNC-04b, their content by hash (ADR-0042 §7).
- **Sync.** Nothing new: the import writes `run`, `run_shard`, `result` and,
  from the tray, `unlinked_mapping`, all under the `runs` feature.

**Journal and audit log (AUD-01, ADR-0015).** Every audited mutation goes
through `src-tauri/src/journal.rs`:

- `journal::record` writes, in the caller's transaction, the oplog row the
  sync needs (exactly what `oplog::record` wrote before; only the journal calls
  it, a test greps for it) and one event in `audit_log` (migration 0019):
  actor (`user:<id>`, `system:<component>` with `on_behalf_of`), action, entity,
  key and `changes = { field: [before, after] }` (`data` one level down,
  `data.<key>`; a template file as its sha256, an attachment as name, size and
  sha256, never bytes). An update that changes nothing leaves no event. A CSV
  import is one `import` event with counts; a project delete is one `delete`
  event with its cascade counts.
- Mutating commands run in `Db::with_tx`, so the entity write, the oplog row
  and the event commit or roll back together. Commands that already open their
  own transaction (CSV import, purge, key blocks, conflicts, pull) keep it and
  are called through `with_conn`: `with_tx` never nests.
- `audit_log` is append-only for every writer: triggers refuse a DELETE and any
  UPDATE but a redaction (`changes` → NULL and `redacted_at` set, once). The
  purge never touches it.
- **Hash chain** per `(device_id, chain_workspace_id, chain_owner)`, numbered by
  `chain_seq`: `hash = sha256(prev_hash ‖ JCS(header) ‖ changes_sha256)`
  (`audit.rs`). The header leaves out `changes`, the location and the owner
  bucket, so a redaction or a move keeps it valid. `audit::verify_chain`
  reports a gap, a broken link, an edited field or edited content. Until
  0.3.0 the chain is also per owner: every account on a device shares the
  local workspace but only syncs its own events.
- **Owner** fixed when the event is written: the person's account; for a
  `system:` actor, the project's owner, or '' — the event then stays on the
  device and is never pushed. So does the event of a `user:` actor without an id (a change
  made signed out).
- Pulls create no event (they arrive as the other device's events); resolving a
  conflict does (`resolve_conflict`).
- **Read side (Administración › Auditoría, 0.4.0).** Read-only:
  `audit_read.rs` (`audit_list`, `audit_facets`, `audit_verify`) on the
  desktop and `server/src/modules/audit/audit.read.ts`
  (`GET /api/audit-events`, `/facets`, `/verify`; server migration 0018 adds a
  partial index) on the web, with the same response shapes. An account sees
  the events it owns plus the device-only ones (`user_id = ''`) until TEN-01
  applies roles. `audit_verify` runs `verify_chain` over every visible chain
  and names the event at a break.
- **Web edits (AUD-01b)** are audited by the server
  (`server/src/modules/audit/`). `DomainTx.put` writes, in the same
  transaction and under the workspace's write lock, one `audit_event` document
  per domain write with the journal's rules (`audit.diff.ts` ports
  `journal::diff` and `location`): create, update or delete with the diff,
  nothing for a no-diff update or a refused write (409/404), one `import`
  event for a requirement import (its rows are `folded`), one `delete` with
  the cascade counts for a project delete. Since SYNC-07 (ADR-0042 §4) the
  events form one chain per user and workspace,
  `("web", <workspace id>, user)`: `deviceId "web"`, `chainWorkspaceId` and
  `workspaceId` the workspace the event is stored in, `origin "local"` (a new
  origin would fail the desktop's CHECK). The chain `("web", "web", user)`
  written before (empty `workspaceId`) stays, closed, in the personal
  workspace and still verifies. Its head
  lives in `audit_chain_heads` (server migration 0007). `audit.chain.ts` is
  a port of `audit.rs` (JCS subset, `hashOf`, `verifyChain`); the shared
  vectors `src/shared/contracts/fixtures/audit/chain.json` (canonical forms,
  refusals and a web chain as `/sync/pull` returns it) are asserted by both
  `cargo test` and the server tests. Desktops with `append-only` pull the
  events unchanged and `audit::verify_chain(conn, "web", "web", user)`
  verifies them. `/sync/push` is not audited (devices push their own events)
  and refuses an `audit_event` with `deviceId "web"` (`appendRejected`,
  `reserved_chain`), so only the server extends that chain.
- Each event with an owner rides an oplog row `entity = 'audit_event'`,
  outside `oplog::SYNCED`, so it is not in the "pending changes" badge; the
  exported diagnostics carry `pendingAuditEvents` (all accounts) so a server
  that does not take them can be spotted. An event the server refuses (`appendRejected`)
  is marked and never resent; the diagnostics count it as
  `rejectedAuditEvents`. A failed push of events is logged and never fails the
  sync. A pull stores events without checking their hash: `verify_chain` does.
- **Synced oplog rows are compacted (SYNC-10, ADR-0051).** After a sync that
  went through, at most once a day, `oplog::compact` deletes the rows the
  server already has and that are older than a day, except the latest
  `delete` of each entity (the restore of a project's children and of a
  run's items reads it). Nothing later reads a synced row: the base is in
  `sync_base`, the content in the entity and append-only tables. It never
  runs a VACUUM. The diagnostics carry `syncStorage` (oplog rows pending and
  synced by entity, audit events and the bytes of their `changes`, card
  moves): counts only.
- **A copy of the database forks nothing:** a database recovered with the
  recovery key gets a new `device_id`, so its events start a new chain. So
  does a copy put back by hand (AUD-01c, `restored_copy.rs`): each open (and
  each backup) bumps `sync_state.save_seq` and writes the same number to
  `pharos.db.seq` (`pharos.db.enc.seq` before 0.6); a database whose count is
  below that mark is a restored copy and its `device_id` is rotated on open. A
  copy taken after the last open is not told apart (SEC-05). Without the mark nothing is
  rotated. The diagnostics carry `restoredCopyDetectedAt`.
- **Growth.** Every audited change writes two oplog rows (the entity's and its
  event's) and an event with the changed values; a planner reorder writes one
  event per moved card. Nothing is compacted yet: synced oplog rows are kept
  until SYNC-10, and the audit log is never purged in 0.x (ADR-0015).

## Design system — "Faro Nocturno" (spec §12.1)

- No hardcoded colors. All colors come from CSS custom properties in
  `src/shared/theme/tokens.css` (light default + `[data-theme="dark"]`). A test
  (`src/design-tokens.test.ts`) fails the build if any other file hardcodes a
  color. This keeps additional themes swappable later.
- Typography: **Inter** (UI/titles) + **JetBrains Mono** (code/Gherkin/IDs),
  self-hosted via `@fontsource` (OFL, no font CDN — the app is offline).
- Icons: **Lucide** (`lucide-react`, ISC), imported one by one (ADR-0028).
  No Unicode glyphs, CSS masks or inline SVG icons in new code.
- Logo: `@shared/ui/Logo` (`size`, `surface="light" | "navy"`): the full mark
  from 28 px, the compact one below. The favicon (`index.html`) and the native
  icons (`src-tauri/icons/README.md`) are generated from it.
- Type scale and text wrapping (SPEC §3) in `src/shared/theme/typography.css`:
  `.screen-root` (the shell's `<main>`) sets `container-type: inline-size`
  (so `cqi` works), `hyphens: auto` in the `<html lang>` language (kept in
  sync by i18n), `overflow-wrap` and `text-wrap`. Classes `.t-page-title`,
  `.t-card-title`, `.t-group-label`, `.t-kpi`, `.t-id`, `.u-num`
  (tabular numbers) and `.u-truncate` / `TruncatedText` for emails, paths and
  IDs that must never break.
- Motion (SPEC §9): 120–220 ms. Under `prefers-reduced-motion: reduce`,
  `base.css` removes all movement and keeps only ≤ 100 ms opacity fades.

## App shell and navigation (redesign, ADR-0028/0029)

- **Views by container width** (SPEC §2, amended 2026-10-30 by
  `docs/rediseno/cambios/CAMBIO-vista-adaptativa.md`): < 600 px mobile,
  600–1279 px tablet, ≥ 1280 px desktop.
  - The width is the app root's, not the window's. `ViewportProvider`
    (`@shared/ui/ViewportProvider`, above the routes in `main.tsx`, so the
    sign-in screen gets it too) wraps the app in `.viewport-root`.
  - It measures that container synchronously before the first paint, so
    nothing flashes. Then a `ResizeObserver` provides the band through
    `useBreakpoint`, re-rendering only when the band changes and
    disconnecting on unmount.
  - CSS keys on the root's `data-viewport` attribute or on `@container`
    (the root is `container-type: inline-size`; the top bar is its own
    `topbar` container). No window media queries for layout.
  - Only structural differences read the hook (sidebar or bottom bar,
    dropdown or bottom sheet).
  - Tests: `@test/viewport` mocks `ResizeObserver` (`setViewportWidth`,
    `resizeViewport`).
- **Layout** (`src/app/layout/AppShell.tsx`): full window height; the
  navigation stays put and only `<main>` scrolls. Content is centred, up to
  1600 px wide.
  - **Desktop:** `Sidebar` is 248 px, navy 900, and collapses to the 84 px
    strip. The choice is kept in `localStorage` (`pharos.sidebar.collapsed`).
  - **Tablet:** always the strip.
  - **Mobile:** a 56 px navy `MobileTopbar` and a `BottomNav` (Inicio,
    Proyectos, Admin, Perfil).
- **Navigation model:** `src/app/navConfig.ts`.
  - The sidebar shows Inicio and Proyectos, then Administración under
    «Configuración».
  - Plantillas and Motor de IA are tabs of Administración (ADR-0031):
    `/templates` and `/ai` redirect to `/admin?tab=…`.
- **Data router** (RED-V3k, ADR-0028 §9): `main.tsx` creates a
  `createHashRouter` with one splat route that renders `App`, which keeps
  its own `<Routes>` unchanged; `RouterProvider` comes from
  `react-router/dom`. The route's `ErrorBoundary` is `RethrowRouteError`
  (`@shared/ui/RethrowRouteError`), so a crash in the shell still reaches
  `ErrorBoundary variant="app"` around the router (logged, «Exportar
  diagnóstico») instead of React Router's default screen.
  - `useUnsavedChangesGuard(dirty, message | { message, ignore })`
    (`@shared/ui/useUnsavedChangesGuard`) uses `useBlocker` for every
    address change (links, sidebar, pills, `navigate`/`setSearchParams`,
    the system/Android «Atrás») and shows a normal `ConfirmDialog` (Escape = «Seguir editando», NC-014)
    «Descartar cambios» / «Seguir editando»; it also sets `beforeunload`
    while dirty. `ignore: true` lets query-string-only changes through (or
    pass a predicate, evaluated per path or query change, never for hash-only
    changes; keep it stable, module level or `useCallback`); by default they
    ask. Router state reaches React in a transition, so a render can still read
    `blocked` after the router released that navigation, and acting on a
    released blocker throws. So each hold is answered once (by the dialog or
    automatically when the form turns clean), through the router only if it still
    holds it (read through `UNSAFE_DataRouterContext`, because no public API
    gives the router's current state). If another navigation finished and dropped
    the hold while React still shows it, «proceed» goes to its location as a new
    history entry, unless the router is already there. Once React has caught up
    with no answer given, the hold is gone and that click is not replayed.
  - `bypass(go)` lets the next location change through, sync or after an
    `await` (`navigate(-1)` included), for a navigation the screen starts on
    purpose while still dirty (e.g. right after saving). If `go` throws or
    rejects (a failed save) the guard stays armed. Another location change
    during the `await` ends the bypass early.
  - **One per screen:** React Router keeps one blocker per router (the last
    registered wins), so only the component that owns the form calls it; a
    second mounted guard warns in development.
  - Tests render under the same kind of router (`createMemoryRouter` in
    `@test/TestRouter`, used by `renderWithProviders`; with
    `RouterProvider` from `react-router`, because under Vitest
    `react-router/dom` loads a second copy of the router).
- **Administración** (RED-V4, ADR-0031): `AdminPage` reads the tab from
  `?tab=` (`adminTabFrom`, Motor de IA by default) and renders one panel.
  - `AdminTabs`: one `tablist` grouped Recursos · Aplicación · Cuenta y
    datos · Soporte, roving tabindex across groups, a strip that scrolls
    sideways.
  - Panels: `AiEngineTab` (`@modules/ai`), `TemplatesTab`
    (`@modules/templates`), and `GeneralTab`, `SyncTab`, `SecurityTab`
    (reuses `RecoveryKeySection` from `@modules/profile`), `EvidenceTab`,
    `AuditTab` (AUD-01: filters in the URL, `model/audit.ts`; detail,
    integrity and labels in `ui/audit/`; export in `export/auditExport.ts`),
    `DiagnosticsTab` in `modules/admin/ui/tabs/`.
  - Unsaved drafts (Motor de IA, General) report `dirty` to `AdminPage`:
    switching tabs asks with its own confirm; leaving `/admin` or closing
    the window goes through `useUnsavedChangesGuard(dirty, { ignore: true })`.
  - `SyncTab` reads the shell's `SyncStatusProvider` through
    `useSyncStatus()` (`@modules/sync-offline`); it never mounts another
    provider.
  - Shared look: `adm-*` classes in `Admin.css` (cards, rows, fields,
    buttons); choices, switches and state pills are the shared
    `SegmentedControl`, `Switch` and `StatusPill`.
- **AI parameters** (ADR-0031): `ai/model/capabilities.ts` is the one table of
  what each provider/model accepts (`capabilitiesFor`, `sendsTemperature`).
  The Motor de IA tab draws its controls from it and `aiApi` decides from it
  whether `temperature` is sent; Rust takes `temperature: Option<f32>`.
  Reasoning is listed with `sent: false` (locked, "coming soon").
  `visionFor` says whether a model reads images and PDF (IA-18, ADR-0037).
- **Images in AI calls** (IA-18, ADR-0037): `AiMessage.images` (base64, PNG,
  JPEG, WebP, GIF or PDF, user messages only). `ai.rs` checks type and size
  and maps them to each wire format (Gemini `inline_data`, Claude `image` /
  `document` blocks, OpenAI-style data URLs and `file`); `ollama.ts` sends
  `images`. `checkAttachments` in the router stops them for a model without
  vision. Requirements from designs: `traceability/fromDesign/` reads the
  material (images reduced on a canvas, PDF as is, `.excalidraw` texts, a
  Claude Design folder or ZIP as Markdown plus a DOMParser outline per
  `*.dc.html`, nothing executed), `ai/api/designPrompts.ts` is the prompt
  `requirements-from-design@3`, and `fromDesign/candidates.ts` writes each
  candidate's sources from the material for the common review of IA-17.
- **Theme preference:** `ThemeProvider` keeps `preference`
  (`light | dark | system`, stored in `pharos.theme`) and the resolved
  `theme`; «system» follows `prefers-color-scheme` live. The topbar's
  moon/sun sets an explicit mode.
- **Project routes** (ADR-0029): `/projects/:projectId/:section`, built with
  `projectPath()`. `useActiveProject` (`useMatch`) feeds:
  - the «Proyecto activo» sidebar group (switcher + the sections, in the
    order of the test process since UX-21: `PROJECT_SECTIONS` in
    `@modules/projects` and `PROJECT_NAV` in `src/app/navConfig.ts`). Inside a
    project only the section is marked current; «Proyectos» is not (it stays
    current in the mobile bottom bar);
  - the breadcrumbs;
  - the mobile header (back + section + project) and the section pills.
- **Project header** (RED-V2, `@modules/projects`): `ProjectDetail` wraps
  every section in `ProjectHeaderLayout`, which draws `ProjectHeader`:
  - prefix badge, name (`h1`, cut with «…», with a `title` only when it is
    cut), plan status (the shared `StatusPill`; no pill while the status is
    still unknown, so «Sin plan» never flashes) and a meta line (cases,
    requirements);
  - the facts reload when the section changes, after a sync and after the plan
    is saved (`PLAN_SAVED_EVENT` from `@modules/test-plan`); only the newest
    answer is kept and a failed load keeps the last one. The requirements it
    loads are also the cases section's options.

  Section pages draw no header of their own. To put buttons on its right they
  call `useHeaderActions(<…/>)` (`@shared/ui/headerActions`: the section
  modules cannot import `projects`, which composes them):
  - each caller registers with its own token, the last one wins, and a
    caller's cleanup only clears its own node (going from section A to B never
    wipes B's buttons);
  - cost: every render of the calling page hands over a new node and the
    header renders again; the page itself does not, because it is the
    provider's `children` (it re-renders only for its own reasons or when
    `ProjectDetail` does). Keep the node small, and never call the hook from
    inside the header;
  - `.header-action` (shared, `headerActions.css`) is the 40 px secondary
    button (44 px on mobile).

  On mobile the shell's top bar already names the project: the card is not
  drawn and the `h1` stays `.sr-only`. With actions they show as a row (the
  buttons share the width; `data-natural` keeps its own); without them nothing
  else is drawn, so there is no empty row.

  `/projects?open=<id>` redirects there.
- **Top bar** (`Topbar`, 64 px):
  - breadcrumbs;
  - the offline badge;
  - search (Ctrl K / ⌘K);
  - notifications;
  - the light/dark quick switch (`data-testid="theme-toggle"`).

  Search and notifications open "coming soon" panels until RED-W1/W2.
- **Sync status:**
  - `SyncStatusProvider` (in `AppShell`, mounted once) holds the sync state
    and the background work: refresh, auto-sync, purge and the conflict panel.
    Auto-sync runs at sign-in, on reconnect and, while `autoSync` is on
    (off by default), every `autoSyncMinutes` (1 / 5 / 15 / 30, default 5)
    counted from the last sync that ended: a manual or reconnect sync bumps
    `lastSync` and restarts the timer (NC-025: admin settings,
    `saveSyncSettings` fires `SYNC_SETTINGS_EVENT` so the loop re-reads
    them). A `busy` ref keeps it to one sync at a time — a tick, a
    reconnect or «Sincronizar ahora» during a sync does nothing — and a tick
    offline is skipped.
  - `SyncIndicator` only shows it:
    - `full` in the sidebar foot, above the user, and in the mobile user
      sheet;
    - `compact` (a dot that syncs on click) in the strip.
  - Moving it between layouts never runs the work twice.
  - The web-only `LegacyUnsentNotice` is a strip above the content.
- **User menu** (`UserMenu`): Mi perfil, Administración, Idioma and Cerrar
  sesión (`data-testid="user-menu-trigger"`).
  - It opens up from the sidebar foot and to the right from the strip.
  - On mobile it is a bottom sheet that also holds the theme switch and the
    sync status.
  - Menus focus their first item once they are visible (a hidden panel
    cannot take the focus). The project switcher focuses its search field;
    Tab and ↓ enter the list, and Shift+Tab returns.
- **Collapse/expand:** the texts fade out (100 ms) before the width closes and
  fade in after it opens (`data-phase` on the sidebar); immediate under
  reduced motion.
- **Shared primitives** (`src/shared/ui`, SPEC §6/§10):
  - `ProjectPicker` (UX-12): `ProjectMenu` (search by name or prefix, the current
    one checked; the sidebar adds «Ver todos») and `ProjectSelect` (the same menu
    as a form control). Every choice of a project goes through it, never a native
    `<select>`.
  - AI buttons (UX-13): `AssistButton` is the icon alone, with its name for
    assistive technology and in the tooltip, and so is `AiSuggestList` with
    `iconOnly`. The provenance mark goes on the button's line, after it. In the
    case form, `CaseSection` (UX-19) puts both beside the block's title, and what
    the AI proposes opens right under it. Both animate the
    icon (`.assist__spark`, `aria-busy`) while the AI answers.
  - List review (IA-16): `reviewCaseList` asks for `add` / `rewrite` / `remove`
    proposals, each with its reason, about a numbered list. `usableProposals`
    (`ai/model/listReview.ts`) drops what points at no item or repeats a text;
    `applyProposals` applies the accepted ones by row, so a reworded step keeps
    its id (DAT-02) and a row the user edited meanwhile is left alone.
    `ListProposalView` shows them inside `AiSuggestList`; `CaseListReview`
    (test-cases) wires one list, with rewording and removing unticked at first.
    An advanced case keeps its AI marks in `aiProvenance` under `background` and
    `flow.<flowId>.<field>`. A pending mark keeps a case in `ai_pending`, so
    `liveProvenance` drops on saving those whose flow is gone or whose level does
    not store flows. `flowsBrief` and `checklistBrief` send the AI only what that
    view shows.
  - Loading placeholders (UX-17): `Skeleton` (one decorative shape, tokens
    `--color-skeleton` and `--color-skeleton-shine`), `SkeletonRegion` (shapes
    plus one `LoadingStatus`), and the shapes `ListSkeleton`, `CardGridSkeleton`,
    `FormSkeleton` and `TableSkeleton` (in `DataTable.tsx`, from the table's own
    `columns`). A shape takes its space at once and appears after
    `SKELETON_DELAY_MS` (200 ms, CSS only); `LoadingStatus` says «Cargando…» after
    the same delay, outside the hidden shapes and any `aria-busy`. A region that
    mounts within 300 ms of another continues its wait: no second delay and no
    second announcement, for screens that load in steps. Inicio has one
    `LoadingStatus` in its header, and its cards only draw shapes. Tour captures
    wait for `.sk` to go (`waitForSettled`). Dialogs, `ExecutionPanel`, Profile
    and `AppSplash` keep the text.
  - `joinLabels`: "a, b y c" for save bars and notices. A save bar names what is
    pending and the notice what was saved (Motor de IA, General, retention).
  - Appearance (UX-11): `applyAppearance` (`admin/model/settings.ts`) sets the
    background variables and `data-card-shadow` on the root, from what is saved or
    from a draft to preview it. The default background is stored as a marker, not
    its URL, which changes with each build; the cards with a shadow are listed in
    `shared/theme/cardShadow.css`.
  - `Popover` + `usePopover` (`popoverPosition.ts`):
    - rendered in a portal with `position: fixed`;
    - trigger and panel carry `data-pop`;
    - closes on a click outside, a scroll outside and Escape (the focus returns
      to the trigger);
    - flips up when it does not fit below;
    - `max-height` is the visible room (at least 120 px);
    - shifts inwards with an 8 px margin;
    - only one is open at a time;
    - measured while transparent (not `visibility: hidden`, which would
      refuse the focus); the focus moves in once it is placed (a `dialog`
      popover focuses itself), and returns to the trigger after a choice, Tab
      or Escape;
    - re-measured when its content changes size;
    - above dialogs (z-index 110 vs 100).
  - Ctrl K / ⌘K opens search unless a dialog (`aria-modal`) is open or the
    key was already handled.
  - `Menu` / `MenuItem` / `MenuLabel` / `MenuSeparator`: `role="menu"`,
    arrows, Home and End.
  - `BottomSheet` (on top of `Dialog`): handle, title, ✕ and ≥ 46 px options.
  - `ResponsiveMenu`: a `Menu` from 600 px, a `BottomSheet` below, with the
    same items.
  - `Select` (UX-30): the form control for one choice, instead of a native
    `<select>` (WebView2 drew those with the system's grey list). A
    select-only combobox (WAI-ARIA APG): the focus stays on the button and
    `aria-activedescendant` names the option; the `listbox` opens in a
    `Popover` (`matchAnchorWidth`) with the menu's look, or as a
    `BottomSheet` on mobile. Options take an icon, a description, a group
    title and `disabled` + `reason`. It takes `FormField`'s props and a
    `<label htmlFor>` (or wrapping) names it; `data-value` on the button and
    on each option is what tests and tours pick by (`@test/select`,
    `chooseOption` in the tours). Native selects left: «Copiar ajustes de:»
    (`ProjectsPage`) and the key digits (`ProjectSettings`).
  - Dropdown chevrons (UX-30): one rule in `theme/base.css` turns the
    `ChevronDown` of any `button[aria-expanded]` 180° while it is `true`
    (150 ms ease-out, none under reduced motion). The trigger's
    `aria-expanded` is the only source, so a trigger needs no state or class
    of its own; the up-down switcher icon (`ChevronsUpDown`) does not turn.
  - `ConfirmDialog variant="destructive"` closes only with «Cancelar» (not
    Escape or the backdrop). `confirmText` keeps the confirm button disabled
    until that text is typed. The two tiers (normal / critical) and what
    counts as critical are in SPEC §10 (NC-014).
  - `useConfirm()` (`@shared/ui/useConfirm`): `await confirm({ title,
    message, confirmLabel, danger?, variant? })` resolves to the button
    pressed; render its `dialog`. `discardOptions(t)` is the usual
    «¿Descartar los cambios?». It replaces `window.confirm`, which the app
    never uses (NC-017, guarded by `useConfirm.test.tsx`). `Dialog`'s
    `confirmClose` may return its promise.
  - `LoadError` (FIX-16): `role="alert"` with the message and a «Reintentar»
    button, for a read or an action that failed.
  - `SortMenu` (RED-V2): «Orden: <opción>» trigger and a `ResponsiveMenu` with
    the sort keys as radio options (disabled ones keep a `title` with the
    reason) in a «Ordenar por» group, and the direction (Descendente ·
    Ascendente), which is also part of the trigger's accessible name. Choosing a
    key keeps the direction and vice versa.
  - `MenuItem description`: a second line that explains the option (its
    accessible description, not its name). `MenuCheckItem`: a
    `menuitemcheckbox` (a pressed toggle in a sheet) that keeps the menu open,
    for multi-choice filters.
  - `SortMenu` (RED-V2): «Orden: <opción>» trigger and a `ResponsiveMenu` with
    the sort keys as radio options (disabled ones keep a `title` with the
    reason) and the direction (Descendente · Ascendente). Choosing a key keeps
    the direction and vice versa.
- **Tables and filters** (`src/shared/ui`, SPEC §4/§8, RED-V3; also used by
  Proyectos, RED-V2):
  - `DataTable`: a semantic `<table>` laid out as a CSS grid (every row shares
    the column tracks given as `width`). Optional multi-selection (header
    checkbox with «indeterminate»), sortable headers (`aria-sort`; the parent
    sorts), columns hidden below a view (`minView`) and, on mobile, a list of
    cards (`mobileCard`). A row is never a link as a whole: its primary cell
    holds the link or button, so it does not fight the checkbox.
  - `Pagination`: «Mostrando 1–10 de 240», ‹ 1 2 3 … 24 › (`pageWindow`,
    `pageWindow.ts`), an optional «Por página» menu (`pageSizes`), and
    ‹ Página N de M › on mobile. It renders nothing while everything fits in the
    smallest page size; with more, it stays even if a larger size fits them all,
    so that size can still be changed back.
  - `FilterChips`: one-of-N quick filters with counts (`aria-pressed`); an
    option can be disabled with a `title` that says why («Próximamente»).
  - `FilterMenuButton`: «Prioridad ▾» opening `MenuCheckItem`s (a sheet on
    mobile) with a count and «Limpiar filtro»; disabled, it stays focusable
    (`aria-disabled`) with its reason as tooltip.
  - `StatusPill` (`tone`, `dot`, `strike`) and `PriorityFlag` (`tone`,
    `label`, `showLabel`) only know tones; each module maps its own states and
    priorities to them.
  - Their texts live in the `table.*` i18n namespace.
  - `buttons.css` (`ui-btn`, `--primary` amber once per view, `--small`,
    `--ghost`, `--danger`, `ui-iconbtn`) and `.ui-search` (in
    `filters.css`): the action buttons and list search field the screens
    share, so no module styles itself with another module's CSS.
    **Known duplicate:** `.header-action` (`@shared/ui/headerActions.css`, V2)
    draws the same secondary button as `.ui-btn`; ROADMAP RED-V3c unifies
    them.
- **Shell slots** (RED-V3, amendment to ADR-0028): a screen may ask things of
  the shell around it without importing `src/app`. `ShellChromeProvider`
  (`@shared/ui/ShellChrome`, provided once by `AppShell`) and
  `useHideMobileChrome(active)` (`@shared/ui/useShellChrome`) hide the
  mobile top bar, section pills and bottom bar while Gherkin is edited
  full screen (SPEC §7/§8). The project header and its
  actions are V2's slot (`ProjectHeader`; sections add buttons with
  `useHeaderActions`, `@shared/ui/headerActions`).
- **Casos (RED-V3):** `TestCasesPage` owns the filters, order and page
  (`model/caseList.ts`, pure) and keeps the open case in `?case=`
  (`caseLink`), so the editor walks the same ordered list and «Atrás» works.
  The editor keeps a snapshot of the loaded form to tell «Guardado» from
  «Cambios sin guardar» and asks before leaving with changes. «Revisiones»
  lists the case's revisions and «Restaurar» loads one into the form,
  unsaved and with the current key (`test_case_revision_get`, NC-018);
  saving makes it a new revision. The «Ejecución» column and filter show each
  case's latest final result, «—» without one (NC-019): `ProjectDetail`
  passes `loadResults`, built on `executionApi.summary`, so test-cases never
  depends on runs.
- **Cross-module read APIs** used by other screens (each additive, with a
  test):
  - `projectDefects(projectId, userId)` (`@modules/defects`): the live
    defects of a project with their `caseIds`, for the matrix and Inicio;
  - `projectCardCount(projectId, ownerId)` (`@modules/planner`): how many
    cards a board has (Proyectos);
  - `projectTraceFacts(projectId, ownerId)` (`@modules/traceability`): a
    project's case count and the share of covered requirements by the matrix
    rule (`coverage` is `null` without requirements), from one read of its
    cases and one of its requirements (Proyectos);
  - `projectTraceableCases(projectId, userId)` (`@modules/test-cases`): the
    cases with their `requirementKeys` and free-text `traceability`, for the
    matrix, Defectos and Ejecuciones. **One list read (FIX-20):** the case
    summary (`TestCaseSummary`: `GET /api/test-cases?projectId=` on the web,
    `test_case_list` on the desktop) carries both fields from `data`, so no
    screen opens the cases one by one. Proyectos makes three reads per
    project (plan, cases, requirements) plus the project list: 22 for 7
    projects, against 68 before (in development React's StrictMode runs each
    effect twice: 44 against 136). The web client needs a server with the
    fields: deploy the server first;
  - `caseLink(projectId, caseId)` (`@modules/test-cases`): the Casos route
    with `?case=`. It repeats the shape of `projectPath(id, "cases")`
    because projects depends on test-cases, not the other way.
- **Trazabilidad (RED-V3):** `TraceabilityPage` loads requirements, cases and
  defects once for both views (Requisitos, Matriz) and owns their dialogs; the
  views only render (`buildMatrix` stays the single source, also for
  `projectTraceFacts`). Since EJE-04 it also loads the execution summary under
  the URL's filters and the cycle and configuration options.
- **Switches, segmented controls and tabs** (`src/shared/ui`, SPEC §4/§5/§9/§10,
  RED-V1; also used by Casos, RED-V3, and Administración, RED-V4):
  - `Switch`: a `role="switch"` button named by its visible `label` (or
    `ariaLabel`); the knob slides in 150 ms and moves without sliding
    with reduced motion; disabled, it keeps its reason in a `title`. It cannot live inside
    a `role="menu"`: there, draw it on a `MenuItem`.
  - `SegmentedControl<T>`: one choice out of a few as a pill track. A
    `radiogroup` with a roving tabindex: Tab enters on the selected option,
    arrows/Home/End move and select and skip disabled options (a disabled
    option's `title` is also its `aria-describedby`); per option `icon`,
    `disabled` and `title`; `size` sm/md/lg (md and lg are 44 px
    tall on mobile).
  - `Tabs`: the WAI-ARIA tabs pattern with automatic activation, `variant`
    `segmented` (equal pills, e.g. the mobile Home) or `underline` (a strip
    above a list), count bubbles (`badge` with tone `danger`, `navy` or
    `muted`; read once, through its `title` or as «(N)»), and disabled tabs
    (`aria-disabled`: still focusable with the arrows, never selected, so their
    reason is heard). The Tab stop falls back to the first enabled tab. Panels use
    `TabPanel`, or spread `tabPanelProps(id, idPrefix)` from
    `@shared/ui/tabPanel` on your own element; `idPrefix` keeps two tab sets
    on one page apart.
  - Styles in `controls.css`; no i18n of their own (callers pass the texts).
- **Read-only exports for the Home** (RED-V1; no writes):
  - `projectPlanClosure(projectId, userId)` (`@modules/test-plan`) →
    `{ closeDate, criteria } | null`: the latest sprint end or milestone of the
    plan's schedule (only ISO `YYYY-MM-DD` dates count; raw text from an
    imported plan is ignored; null without one) and its filled closure
    criteria; null without a plan.
  - `projectPlanOverview(projectId, userId)` (`@modules/test-plan`) →
    `{ status, closeDate } | null`: the plan's status and the same closing
    date from one read, for Proyectos and the project header («Cierre del
    ciclo», FIX-20).
  - `projectLiveCases(projectId, userId)` (`@modules/test-cases`): the cases
    that are not obsolete.
- WCAG 2.1 AA by tokens (ADR-0027): semantic hues fill and border; text uses
  their `--color-*-text` tone. Field boundaries use `--color-border-input`
  (≥ 3:1). The «Otro» result (skipped and imported non-standard statuses)
  is `--color-status-other`, a violet apart from the success, error and
  warning hues and from the grey of «No ejecutado» (≥ 3:1 on every surface,
  NC-7). Focus is `--color-focus` (navy on light, amber
  on dark and on the navy sidebar). `src/shared/theme/contrast.test.ts` reads
  `tokens.css` and fails the build if a text/background pair drops under
  4.5:1 or the focus under 3:1, in either theme.

## Accessibility and form validation (UX-05, UX-01, ADR-0027)

- **Dialogs:** every modal is a `Dialog` (`@shared/ui/Dialog`): focus moves
  in and returns to the opener, Tab stays inside, Escape and the backdrop close
  it unless it is not `dismissable` (while saving, an export in progress, the
  recovery key on screen). Nested dialogs: only the innermost (deepest in the
  React tree) handles keys. Dialogs are portaled to `<body>`, so a bar or
  container that opens one never clips or styles it; `<html data-viewport>`
  keeps view-specific styles working.
  The opener is read on the first render (an `autoFocus` child would
  otherwise pose as it). A form passes `confirmClose`, so Escape and the
  backdrop ask before discarding typed changes.
- **Shell:** a skip link is the first Tab stop and jumps to
  `<main id="main-content">`; the sidebar (or the mobile bottom bar) is the
  "Main navigation" landmark and the breadcrumbs another `nav`. Icon-only
  buttons have `aria-label` and `title`; menus move with the arrow keys.
- **Forms:** rules are pure functions in `@shared/validation` returning an
  `Issue` (`code`, `severity`). `FormField` / `FieldMessage` render them with
  `aria-invalid` (errors only) and `aria-describedby`. `ListField`,
  `PairListField`, `CheckboxGroup` and `SortableSteps` require a `label` that
  names the group and each row, and warn about repeated rows (not
  `SortableSteps`: a repeated step is a normal test). A `required` error
  shows on the field after the first save attempt.
- **Draft rule:** an `error` (data integrity: a blank title or template name,
  an invalid or repeated requirement key, case-ID digits or retention out of
  range) blocks saving; `useSaveGuard` then shows an `ErrorSummary` that takes
  the focus. Save is never disabled by validation. Anything else is a
  `warning`: it saves and the save toast counts it.
- **Keyboard:** steps and planner cards move with the dnd-kit keyboard
  sensor (Space, arrows, Space; announced in es/en). A planner card takes the
  mouse drag itself and the keyboard drag on its ⠿ handle, so it holds no
  nested controls. The Gherkin editor keeps Tab for indentation and says how
  to leave it (Escape, then Tab). When a dialog's opener is gone after it
  closes, the focus goes to `#main-content`.

## Internationalization (spec §11)

`i18next` + `react-i18next`, one JSON per language (`es` default, `en`). No
hardcoded UI strings. Adding a language = adding a file.

## Conventions (spec §15)

- Code/comments/commits in English; UI text only in i18n files.
- Ubiquitous language enforced via `docs/GLOSARIO.md`.
- Dependencies: permissive licenses only (MIT/Apache-2.0/BSD/ISC/OFL).
  **GPL/AGPL forbidden**, checked by `scripts/check-licenses.mjs`.

## Observability (BASE-08, ADR-0022)

Local only — nothing is sent anywhere.

- **Logs (Rust, `src-tauri/src/diag.rs`):** `tracing` with JSON lines in a
  daily rotating file, `pharos.YYYY-MM-DD.log` (7 kept), under the app log dir
  (`%LOCALAPPDATA%\com.pharos.desktop\logs`). The filter is `info`, or the
  `EnvFilter` directive in `PHAROS_LOG`. `log` records from Tauri/wry are
  bridged in and debug builds also log to stderr. A panic is also appended
  synchronously to `pharos.panic.log`, since the non-blocking writer may not
  flush before the process ends. Without a resolvable or writable log dir the
  app runs without a log file. Today the Rust side logs startup (version, OS,
  WebView2), how long the database took to open or why it failed, the
  diagnostic export and frontend errors; each track adds logging to its own
  modules under the content rule below (ADR-0022).
- **Content rule:** a log line never interpolates user content — only ids,
  command names, counts and error kinds. Text from outside that rule
  (frontend errors, error strings) goes through `redact` (emails, tokens, API
  keys, `key=value` secrets, long opaque strings except UUIDs, the Windows
  user name in paths). Redaction is a safety net: free text such as a name in
  a provider error is not detected, so the content rule comes first.
- **Frontend (`@shared/diagnostics`):** uncaught errors, unhandled rejections
  and errors caught by `ErrorBoundary` go to the desktop log through the
  `diag_log` command (in the web preview, to an in-memory buffer). Only an
  `Error`'s name, message and stack are kept; for any other thrown or
  rejected value only its type. `diag_log` writes at most 20 messages per
  10 s, so an error loop cannot grow the log without bound. Two
  boundaries: one around the whole app (`main.tsx`) and one per page inside
  the shell, reset on navigation.
- **Diagnostic bundle:** `diag_export` builds it and the frontend zips it
  (`diagnostic.json` + `logs/`). It carries the app version (the single
  version source), build profile, Tauri, OS, WebView2, UI language and theme,
  applied migrations and the last 2,000 lines (read from at most the last
  1 MiB) of the 3 newest logs, redacted again. It works without a database:
  when the local database failed to open, the bundle carries no migrations and
  a redacted `openError` instead. It never carries the database or its key,
  keychain entries, the profile, entity content, settings or environment
  variables. The test `diag::tests::bundle_excludes_user_data` and the E2E
  spec `e2e/specs/diagnostics.e2e.ts` (which clicks the button and opens the
  saved ZIP) enforce it.
- **Version in the UI (UX-07):** `APP_VERSION` (`@shared/version`, read from
  the root `package.json`) at the foot of the sidebar and in Administration.

## Exports and the download folder (UX-02, EXP-02)

Every file the app hands to the user (plan and case `.xlsx`/`.pdf`,
`.feature` files, project ZIPs, the matrix, templates and the diagnostic
bundle) goes through `saveFile` (`@shared/export/saveFile`). Planner attachments
go through `saveVia` with the same toasts: Rust streams them from the evidence
store into the same folder (`planner_attachment_save`, `Downloads::save_with`).

- **Desktop:** the bytes travel as a raw IPC body to `download_save`
  (`src-tauri/src/downloads.rs`), with the name in the `x-pharos-filename`
  header. Rust (an `async` command, off the main thread) writes the file into
  the download folder: the one chosen in Administration, or the OS Downloads
  folder. When the chosen one is missing or cannot be written, the file goes to
  Downloads and the result says `fallback`. The name is reduced to one safe
  component (a long one is cut in the stem, keeping the extension). The final
  name is reserved with `create_new` (`name (2).ext`…), so an existing file is
  never overwritten, even by concurrent saves. The content goes to a unique
  temp file, is fsynced and renamed over the reservation. The full path comes
  back for the confirmation message. Planner attachments
  (`x-pharos-untrusted: 1`) get Mark-of-the-Web (`Zone.Identifier`).
- **Errors are never silent:** `saveFile` and `savePdf` show a toast through
  `notify` (`@shared/ui/notify`, a window event the `ToastProvider` listens
  to) for a fallback or a failure, and a failure rejects with `ReportedError`,
  which callers skip with `unlessReported`. `pdfBytes` rejects instead of
  hanging when pdfmake fails asynchronously or exceeds 60 s.
- **Choosing the folder:** only the native picker (`download_dir_pick`, the
  `rfd` crate called from Rust, modal to the main window) can set it, so the
  webview can never name a path; the capability keeps `core:default` only, with
  no dialog or fs permission. It is stored in `downloads.json` under the
  instance's config dir (an E2E profile gets its own, see `instance.rs`). The
  picker is Windows-only (the shipped target); elsewhere it reports that it is
  not available and files go to Downloads. The folder is per installation and
  Windows account, not per Pharos user ([ADR-0025](adr/0025-carpeta-descarga-y-ultimo-acceso.md)).
- **Web preview:** no Rust side, so `saveFile` falls back to the browser's
  own download.
- **ZIPs (spec §5.4):** the project ZIP and the global ZIP carry, per project,
  the plan and every case as `.xlsx` **and** `.pdf`. `projects` builds them
  from `projectPlanFiles` (`test-plan`) and `projectCaseFiles` (`test-cases`);
  a PDF that cannot be rendered is left out and reported (`skipped`).
- **Milestones and cycles (EXP-03):** after the template's content, the plan
  adds the sheets «Hitos» (step 14) and «Ciclos» (the project's cycles with
  the cycle list's own progress summary, the same numbers and percents as the
  «Ciclos» screen), and each case a «Ciclos» sheet with the cycles it is in;
  the PDFs end with the same tables. They are `ExportTable`s
  (`@shared/export/extraTables`: `addTableSheets`, `tableSections`) built by
  `@modules/cycles` (`loadCycleExport`, `cyclesTable`, `caseCyclesTable`)
  and `test-plan/export/planExtras.ts`. A table without rows adds nothing, the
  template's sheets do not change and the importers ignore the new ones. A
  ZIP reads a project's cycles once (`exportAll.ts::addProject`) and hands
  them to its plan and its cases: not at all for a project with neither, and
  the items only when it has cases. Items are read only for the cycles that
  have any, in parallel; a single case export reads them too (there is no
  query by case: a known cost in projects with many cycles, EXP-04). A failure to read them stops the export with one toast
  (`ReportedError`, so the caller adds none) and nothing is saved.
- **Plan revision history (PLN-02):** a project setting,
  `planExportHistory` (`current`, the default, or `revisions`; desktop column
  `projects.plan_export_history`, migration 0037; part of the project's sync
  payload and of the web's project document; an input or a pulled payload
  without it keeps the stored value). With `revisions`, the plan's `.xlsx`
  and `.pdf` (the wizard's exports and the ZIPs) carry a «Historial de
  revisiones» `ExportTable`: in the `.xlsx` the sheet right after the
  template's (which stays as it is; the importer reads only the first sheet),
  in the PDF the section right after the header (`ExportablePlan.history`).
  The source is `test_plan_history` on the desktop and the read-only
  `GET /api/test-plans/:id/history` on the web (owner only, like the plan):
  the plan's creation, its `create`/`update` audit events (ADR-0015, the
  web's and the synced ones) and, on the desktop only, the revision copies
  (`test_plan_revisions`), which cover the saves before 0.2.0: copy N and
  the next copy (or the plan) are the before and after of one save, made at
  copy N's `created_at` by its `created_by`. Copies from the first event's
  second on are left out (that save wrote both). `test-plan/export/planHistory.ts`
  turns this into saves (`planSaves`: changed fields mapped to wizard steps;
  only `user:` actors; the version and status from the events, else the
  event's «before» or the previous save) and groups them (`groupHistory`):
  one row per person and local day of the exporter, the person's last save
  of that day with every step they changed that day, rows by that save's
  time, oldest first. A save that changed only the version (or bookkeeping,
  or AI review marks) is not a revision. Names are the official name of a
  known account (the signed-in user's, the only editor today), else the
  plan's `author`, else «Autor desconocido». Unsaved wizard edits are not in
  the history. On the web there are no copies, so its history starts at the
  plan's first event (0.2.0).

## Testing

The QA tool tests itself at four levels:

- **Client:** Vitest + React Testing Library + jsdom (`npm run verify` also runs
  typecheck, lint with 0 warnings and the license check). Includes the
  no-hardcoded-color guard and a test that filters an exported `.feature` with
  the real Cucumber tag-expression engine.
  Timeouts (BASE-21): Vitest's 5 s default stays; a file whose tests are slow
  by nature (whole pages with axe, real `.xlsx` round trips) imports
  `@test/slow` (20 s for that file only), and a test that waits on purpose
  (retries, backoff) uses fake timers instead of a longer timeout.
- **Rust core:** `cargo test` in `src-tauri/` (repositories, encryption,
  atomic persistence, HLC, sync merge). It runs again since the switch to MSVC.
- **Contracts (BASE-05, [ADR-0026](adr/0026-contratos-generados.md)):** the
  Rust types that cross the Tauri boundary and the sync wire derive
  `ts_rs::TS` in tests only, so `cargo test` writes their TS form to
  `src/shared/contracts/generated/` (`i64` as `number`, `Value` as
  `unknown`, inputs with optional fields). The hand-written models stay; each
  `model/types.ts` (and `server/src/modules/sync/sync.contracts.ts`) asserts
  `Covers<Producer, Consumer>` against them, so `tsc` fails when a field is
  renamed, dropped or retyped. The CI job `rust` empties the folder, runs
  `cargo test` and fails if the result differs from the commit
  (`scripts/contracts.mjs`). Shared sync fixtures
  (`src/shared/contracts/fixtures/sync/`): `hlc.json` runs against `hlc.rs`,
  `sync.hlc.ts` and `hlc.ts`; `documents.json` is stored and read back by
  the desktop and matched by what the web API writes.
- **Backend:** Vitest against a real Postgres database (`pharos_test_db`).
- **Accessibility (UX-05):** axe-core (`src/test/axe.ts`) in one
  `a11y.test.tsx` per module: every dialog, every step of the plan wizard, the
  case editor, admin and the shared form parts, plus direct assertions for
  what axe cannot see (focus order and return, Escape, summary focus, row
  names). jsdom has no layout, so contrast is the token test's job there.
  `e2e/specs/a11y.e2e.ts` runs axe, contrast included, on the real binary in
  both themes. The manual keyboard and screen-reader pass is in
  `docs/accesibilidad/auditoria-wcag-0.1.0.md`.
- **Repository gates** (`scripts/*.mjs`, tested with `node:test`): migration
  numbering, npm audit with expiring exceptions, and `cargo fmt`/clippy with exact
  exceptions.
- **Desktop E2E (BASE-14):** a smoke of the real debug binary with
  WebdriverIO → `tauri-driver` → `msedgedriver` → WebView2 (`e2e/`): start,
  sign in with the seeded test account, create a project, restart, and the
  project and the session are still there. Each run uses an isolated
  instance: `PHAROS_E2E_PROFILE` (honoured only by debug builds,
  `src-tauri/src/instance.rs`) moves the data dir, log dir and every keychain
  account (`instance::account`: the session and the AI keys; only the local
  database key in `db.rs` is shared), and the run deletes its
  credentials at the end. `WEBVIEW2_USER_DATA_FOLDER` moves the WebView2
  storage. Each spec starts signed out and, at the end, deletes every `E2E …`
  project on the test account, syncs and signs out.
- **Guided tours + user manual (MAN-01):** `e2e/tours/` drives the same
  harness through every screen, tab, dialog and main action with realistic
  data; each step is an action, an assertion, a screenshot and a Spanish
  caption. `npm run manual` (`e2e/tours/run-tours.mjs`) runs them fully
  isolated: its own API on `localhost:3100` (3000 is refused), its own
  database `pharos_test_db_tours` (created and dropped), a debug binary built
  with that `VITE_API_URL` and a CSP override (`tauri build --config`) into
  `<target>/tours`, an isolated profile whose `server.json` is pinned to the
  tour API (SEC-10), and downloads redirected to
  `e2e/results/tours/downloads` (the run fails if anything lands in the
  user's Downloads). `scripts/manual-impact.mjs` (`npm run manual:impact`)
  walks the tours' prerequisite tree (`madeBy`, `after`, `uses`, `partOf`)
  from a chapter to every chapter that depends on it, for the entries of
  `docs/manual/PENDIENTES.md`. `scripts/build-manual.mjs` turns the steps into
  `docs/manual/` (Spanish Markdown per chapter, prose from
  `docs/manual/fuentes/`, deterministic PNGs re-encoded with a zlib-only codec
  that keeps a committed image unless > 0.5 % of its pixels changed,
  `pasos.json`) and prints `Pharos-manual-de-usuario.pdf` with headless Edge
  (cover, contents with page numbers from a two-pass print, numbered chapters,
  page numbers via `@page` margin boxes, PDF outline). The PDF is not
  committed. `npm run check:manual` (in `verify:static`, so in the required
  `client` check) fails when a route, project section, admin tab, plan step,
  dialog-opening component or file upload in `src/` has no item in
  `e2e/tours/manifest.ts`, or an item has neither a tour step nor a
  `pending`/`skip` reason. The AI chapter calls a real provider only with the
  user's `PHAROS_TOURS_AI_KEY` (handed to the keychain command, never typed or
  logged; blurred in captures; `check-manual.mjs --secret-scan` fails if the
  key appears in any generated file; without `PHAROS_TOURS_AI_KEY` the runner
  falls back to `ANTHROPIC_API_KEY`/`ANTHROPIC_MODEL` in `.env`). States that
  need something "outside" are produced for real inside the isolated run: a
  sync conflict (a second device pushes through the tour API,
  `e2e/tours/other-device.ts`), an orphan evidence file, a corrupted copy of
  the profile's database (restored afterwards) and a view that throws. Only
  four inventory items stay out (Ollama, the native folder picker, two
  web-only screens), each with its reason and a manual check in
  `docs/manual/REVIEW.md`. Captures are 8-bit palette PNGs (median cut,
  zlib only). CI: the non-required jobs `manual` (pull requests) and
  `manual (main)` (environment `tours-ai`, the `manual` artifact and a drift
  check of the committed Markdown); the installer workflow prints the PDF
  from the committed manual and ships it in the installer artifact.

Coverage (BASE-13) is a report, not a gate: `npm run coverage`
(`@vitest/coverage-v8`) and `npm run coverage:rust` (`cargo llvm-cov`, works
with MSVC), both into `coverage/`. CI publishes the frontend report on every PR
(job summary and artifact of the `client` job); the Rust report stays local.

The client, Rust core, backend and repository-gate suites run in GitHub Actions
on every PR and push to `main` (`.github/workflows/ci.yml`). The same pipeline
also runs `cargo deny` (RustSec, licenses) and `zizmor` on the workflows, and
the Windows installer is built as a CI artifact (`installer.yml`). The desktop
E2E smoke runs in the `e2e` job (BASE-14) and the frontend coverage report in
`client` (BASE-13). The guided tours run in the non-required `manual` jobs
(MAN-01), which publish the regenerated manual as an artifact on `main`.
Policy: [ADR-0021](adr/0021-ci-y-cadena-de-suministro.md).

## Backend (Phase 1+)

`server/` is a Fastify + TypeScript app (run from source via `tsx` in
development and tests; compiled with `tsc` to `dist/` for production by
`npm run build`, DEU-01, ADR-0052 «A5») backed by PostgreSQL —
either a native service or the `db` container of the root `docker-compose.yml`
(`postgres:15-alpine`). Layered per domain module (routes → service/merge →
repository), with a minimal forward-only SQL migration runner (`db/migrate.ts` +
`migrations/`) that the server also runs on start. Before it, `db/ensureDatabase.ts`
(FIX-54) creates the database of `DATABASE_URL` when Postgres answers that it
does not exist (`3D000`): `CREATE DATABASE` from the `postgres` maintenance
database (then `template1`) with the same account, logging that it did. Other
connection errors pass through unchanged. When it cannot create it (no
`CREATEDB` right, no maintenance database), start-up and `npm run migrate`
stop with a `DatabaseSetupError` that prints the `psql` command (as
`postgres`, `OWNER` the account of the URL) and the pgAdmin steps. A
mistyped database name in `DATABASE_URL` therefore gives an empty server
named in the log, not an error. A migration may have a
TypeScript data step (`DATA_STEPS` in `migrate.ts`, the twin of the desktop's
`RUST_STEPS`), run right after its SQL in the same transaction: if it throws,
the SQL is rolled back and the migration is not recorded. The first is
`0010_defects.sql` → `convertPlannerDefects` (DEF-01: UUIDv5 needs SHA-1, which
core Postgres lacks). Modules:

- `auth` — accounts and sessions (below).
- `workspaces` (SYNC-07, ADR-0042) — the store is per workspace, not per
  user. Every account has a `personal` workspace (migration 0019 and a
  trigger on `users`); anyone creates `shared` ones and is their Test
  Manager. One role per workspace (`test_manager`, `test_analyst`,
  `automation_engineer`, `product_owner`, `viewer`); what each may do is the
  capability matrix `src/shared/contracts/workspace-roles.json`, mirrored by
  `roles.ts` (a test holds them equal). Routes: `GET/POST /workspaces`,
  `PATCH/DELETE /workspaces/:id` (delete: a Test Manager, a `shared`
  workspace without live projects, else `409 workspace_not_empty`; the app's
  «Eliminar workspace» in «Miembros y roles», FIX-55), invitations
  (`POST/GET /workspaces/:id/invitations`, `DELETE …/:invitation`,
  `POST /invitations/preview` and `/accept`: one-time `PHX-…` codes of 128
  bits, only their SHA-256 stored), members (`PATCH/DELETE
  /workspaces/:id/members/:user`; never without a Test Manager) and
  `POST /workspaces/:id/move-project`, which moves a project with every
  document under it to a shared workspace (same revision and HLC, a new seq)
  and leaves `{ movedTo }` tombstones in the origin. `documents` has the
  key `(workspace_id, entity, entity_id)`; `author_user_id` says who stored
  the last version (no cascade on account delete). Writers take the
  workspace's advisory lock (`LOCK_WORKSPACE_SQL`); a reader of several
  workspaces takes their shared locks. For other modules: `can(role, cap)`,
  `requireCapability(pool, cap, { from })` (a preHandler that sets
  `req.workspace` or answers 403 `forbidden` / `workspace_revoked`, 404
  `workspace_not_found`), `membership`, `isMember`, `listMembers`,
  `managedMembers` and `workspaceApproverCheck` (CAS-02).
- `api` (INT-02, ADR-0052) — the public API `/api/v1` for CI and scripts,
  authenticated with an API token (`Authorization: Bearer phr_…`), never a
  session. Two kinds:
  - **Project tokens** (`phr_prj_`) are bound to one project. A Test Manager
    creates them (capability `token.manage`).
  - **Personal access tokens** (`phr_pat_`) belong to one person, optionally
    limited to one workspace.

  Storage and life:
  - Table `api_tokens` (migration 0029), holding only the SHA-256 of the
    token. The token is shown once.
  - Expiry is at most a year away and mandatory for project tokens. A
    personal token may have none («Sin caducidad», `expires_at` NULL,
    migration 0032; ADR-0052 amendment A): the dialog warns, the lists say
    «Sin caducidad», and every "live token" query reads
    `expires_at IS NULL OR expires_at > now()`.
  - Rotation can keep the old secret working for up to 24 h.
  - Another Test Manager can reassign a token to themselves.

  Every request checks, in the database, that the token is live, that its
  scope covers the route and that the owner's *current* role has the
  capability (`authorize`): a token never does more than its owner today. A
  former member's tokens answer 401 `token_inactive`.

  Management routes (session only):
  - `/workspaces/:id/tokens` (list, create, rotate, reassign, revoke);
  - `/me/tokens`;
  - for the server administrator, `/admin/users/:id/tokens` and
    `/admin/tokens/:token` (list and revoke, never create).

  The `/api/v1` routes:
  - `/me`, `/projects` and `/projects/{projectId}`, rate-limited per token
    (`API_RATE_LIMIT_MAX`), with no CORS;
  - `/openapi.json`, the contract, built from the zod schemas of
    `v1.schemas.ts` and versioned as `docs/formats/openapi-v1.json` (a test
    holds them equal).

  Every token change is an `api_token` audit event, which never holds the
  secret.

  Report uploads (A2, `v1.runs.ts`):
  - `POST /api/v1/projects/{projectId}/results`: the report file is the
    body, read in its own Fastify scope as raw bytes (gzip allowed).
  - `reportParse.ts` inflates the body within `API_UPLOAD_MAX_BYTES` and
    parses it with `@pharos/formats` in a child process killed after
    `API_PARSE_TIMEOUT_MS`. Tests inject the in-process parser.
  - `runImport.ts` picks the run: `runKey`; `externalId`, a deterministic
    run so a CI matrix converges; or a new run, closed once imported.
  - `importPlan.ts` is the twin of `import.rs::plan`, checked against
    `src-tauri/tests/fixtures/api-import-interop.json`.
  - The upload writes the `run_shard`, the `result` documents and a
    `raw_report` attachment, with its blob in `BLOB_DIR`, in one
    transaction of the token's owner. Links are derived when read.

  Runs: `GET`/`POST …/runs`, `GET …/runs/{runKey}` (with counts) and
  `…/results`, and `POST …/runs/{runKey}/close`, all on the web's run
  service (`insertRun` is shared).

  Reads (A4, `v1.reads.ts`): `GET …/cases`, `…/cycles`, `…/defects` and
  `…/requirements`, each a list and `/{key}` (key or id). A list is
  incremental: `updatedSince` is the documents' global `seq` (the sync
  pull's cursor), oldest change first, `nextCursor` and `hasMore`;
  deletions come as `deleted: true` without `data`. `data` is the stored
  document; a cycle adds the web's progress summary.

  Token notices (A4, `tokenNotices.ts`, migration 0031): a sweep every
  `TOKEN_NOTICE_INTERVAL_MS` (an hour) claims, with `UPDATE … RETURNING`,
  tokens expiring within 7 days (`token.expiring` to the owner, without a
  workspace for a personal token) and project tokens whose owner left or
  was disabled (`token.inactive` to the workspace's Test Managers; the
  claim is cleared when the token works again).
- `webhooks` (INT-03, ADR-0052 §4) — outgoing webhooks of a workspace.
  - **Tables** (migration 0030):
    - `webhooks`: the signing secret encrypted with `WEBHOOK_SECRETS_KEY`,
      and the previous one during a 24 h rotation;
    - `webhook_deliveries`: the outbox.
  - **Events:** `storeDoc` and `storeAppend` call a `DocumentHook`
    (`setDocumentHook`) inside the writer's transaction, so the web, the
    API and `/sync/push` all produce events. The hook only acts for a few
    entities (`EVENT_ENTITIES`). `events.ts` derives them (a pure
    function) and the outbox queues one delivery per subscribed webhook.
  - **Dispatcher** (`dispatcher.ts`): claims due deliveries with
    `SKIP LOCKED` every `WEBHOOK_DISPATCH_INTERVAL_MS`, signs them (Standard
    Webhooks, `signing.ts`) and sends them through the SSRF guard
    (`ssrf.ts`: checked URL, IP pinned through the socket's `lookup`, no
    redirects). It retries 7 times over about 22 h; after 50 failures in a
    row it disables the webhook and sends a `webhook.disabled`
    notification to the Test Managers.
  - **Routes:** `/workspaces/:id/webhooks…`, session only. Members read;
    `token.manage` changes.
- `blobs` (SYNC-04b, ADR-0042 §7) — attachment and template contents by
  hash, outside the oplog. Table `blobs (workspace_id, sha256, …)`
  (migration 0020) over a `BlobStore`; today `diskBlobStore(BLOB_DIR)`,
  one file per hash under `<2 hex>/<sha256>`, written once. Routes, all
  with `?workspace=` (or `workspaceId`) and membership: `POST
  /blobs/missing` (`read`), `PUT /blobs/:sha256` (`attachment.add`;
  the server checks the hash; `BLOB_MAX_BYTES`) and `GET /blobs/:sha256`
  (`read`). A workspace never learns another one's contents. Moving a
  project copies its contents' rows to the destination.
- (`workspaces`, continued) `app.ts` gives the
  notifications (RED-W2) `workspaceMembership(pool, { isMember, listMembers })`
  and plugs `notificationWorkspaceHooks` into the service's `WorkspaceHooks`:
  an invitation to a registered account, a join (to the Test Managers) and
  a removal become notifications inside the same transaction. Isolation has no
  RLS: every query names the workspace, and a test scans the server's SQL
  for any that does not.
- (`workspaces`, invitations to people: NC-11, NC-12, FIX-59, ADR-0042
  amendment) `invitees.ts` adds three things to the service. The first is
  `GET /workspaces/:id/invitees?q=` for «Nombre o correo». It is for
  `members.manage` only, needs 3 characters or more, returns at most 5
  active non-members (by name, or by the start of the e-mail) and is limited
  to 30 per minute per account (`INVITEE_SEARCH_RATE`). The second is
  `POST /workspaces/:id/invitations/batch` (up to 20 people, one role): an
  account gets an invitation tied to it, with no code (`invitee_id`, null
  `token_hash`, migration 0034), and anyone else gets their own code. The
  third is `POST /invitations/:id/accept` and `/decline`, for the invitee
  only (anyone else gets the same 410 `invitation_invalid`). The
  `invitationSettled` hook writes `data.status` into the invitee's
  `invitation.received` and moves its `seq`; the desktop's
  `notifications_apply_pull` now refreshes a known row's `data` too. On the client, `InviteDialog`
  and `PeopleField` (chips, a 300 ms debounce, a listbox, a «Copiar» per
  code) show this, and `NotificationsPanel` answers with «Aceptar» or
  «Rechazar» through the module's `answerInvitation`.
- `sync` — per-workspace document store for the oplog: `POST /sync/push` (one
  batch of up to 500 deltas; last-write-wins by HLC; rejects a desktop delta
  whose base revision the server no longer holds and returns its own version as
  a conflict; a project delete also tombstones its plans, cases, requirements
  and planner cards; refuses an upsert whose key another live document of the
  project has, in `keyConflicts`), `GET /sync/pull?since=<seq>` (pages of up
  to 500 with `hasMore`) and `POST /sync/key-blocks` (blocks of key numbers
  per project and kind, DAT-01: `size` of 1 to 50, 50 when absent, DAT-04). Every sync request must carry
  `x-pharos-version`; the server serves its own MINOR and the previous one and
  answers others with 426 (ADR-0020). Inside one minor the
  `x-pharos-sync-features` header tells builds apart (`key-conflicts`,
  `append-only`, `complete-payload`, `stable-steps`, `runs`, `custom-fields`,
  `cycles`, `defects`, `requirement-data`, `workspaces`). With `workspaces`
  a push and a key lease name their workspace (`workspaceId`; the personal
  one when absent) and a pull pulls one (`?workspace=`, its own cursor). A
  delta is refused, writing nothing, in `rejected`: `forbidden` (the role
  lacks `capabilityFor(entity)`; in a shared workspace a pushed audit event
  must be the user's own), `moved` (the entity lives in another workspace of
  the user, whose id is returned) or `not_found` (in one the user left). A
  client of the earlier minor without `workspaces` is read only (426
  `read_only_client_version` on push) and pulls the union of its workspaces
  with its single cursor, without move tombstones; a build of this minor
  without it works in its personal workspace and gets 426 instead of a
  `rejected` it could not read. The server sets every payload's
  `workspaceId` to the workspace it is stored in, and audit events only reach
  the workspaces where the role reads the audit. A requirement upsert from a
  client without `requirement-data` (IA-17) keeps the stored `data`
  (`FEATURE_KEYS`). Configurations, test cycles and their items (CYC-01)
  only reach clients that send `cycles`, and only those may push them (else
  400 `cycles_unsupported`); `cycleKey` is a key like the others (migration
  0009 rebuilds `documents_key_idx` with it). Without `defects` (DEF-01) a
  client neither pulls defects, their links nor the converted defect cards,
  and its push that touches one is refused with 400 `defects_unsupported`;
  migration 0010 rebuilds the key index with `defectKey` too. A
  test_case upsert from a client without `custom-fields` keeps the stored
  `caseType`, `automationStatus` (`FEATURE_KEYS`) and `data.custom`
  (`FEATURE_DATA_KEYS`); read-only clients pull the first two in
  `data.__caseFields` (FLD-01). A push from a client
  without `stable-steps` (0.1.x, 0.2.0-alpha.1) is refused with 426
  `read_only_client_version` before anything is stored, and its pulls carry
  test cases with text steps (`flattenCaseData`), the stable lists kept in
  `data.__stableSteps` so their upgrade restores the same ids and hash: older
  clients may only read (VERSIONING §6.5, DAT-02). Two sync classes (design 0.2.0 §3.2): `lww` (the above) and
  `append_only` (`APPEND_ONLY_ENTITIES` in `sync.schemas.ts`, today
  `audit_event`, `test_case_revision`, `run_shard` and `result`; for the last
  three `createdAt`/`importedAt`, `createdBy`/`importedBy` and `hlc` are
  outside the compared content): op `append`, inserted if absent, the same content again is a
  no-op, other content under the same id is refused in `appendRejected`
  (`content_changed`) and the stored one stays, and an `audit_event` that claims
  `deviceId "web"` is refused too (`reserved_chain`: only the server writes the
  web chain, AUD-01b); only the location keys (`workspaceId`, `projectId`) may
  change; never a conflict. A project delete tombstones shards and results
  (with runs, run items and mappings), not revisions or audit events
  (SYNC-11); a shard or result first pushed after its project was deleted is
  stored as a tombstone. The execution entities only reach clients that send `runs`, and
  only those may push them (else 400 `runs_unsupported`); a requirement upsert
  from a client without `runs` keeps `riskLikelihood`/`riskImpact`
  (`FEATURE_KEYS`) even with `complete-payload`. The server validates their
  shape (`EXECUTION_PAYLOADS`); it does not interpret them. Only a client
  that sends `append-only` may push them, pulls them and gets `features` in the
  answers; older clients get exactly the previous answers. An upsert from a
  client that does not send `complete-payload` (0.1.x, 0.2.0-alpha.1) keeps
  every payload key it left out, and `data` keys one level deep (`storeDoc`,
  VERSIONING §6.5), so it never resets a field it does not know. Current
  clients and the web's domain writes are stored as sent: they may clear a key
  by leaving it out (sending `null` stays the recommended practice). Tombstones are never removed; at start
  and then daily (`server.ts`) the payload of those older than
  `SYNC_TOMBSTONE_DAYS` is cleared (SYNC-06). See `src/modules/sync-offline/README.md`.
- `domain` — the web's domain API (BASE-10, ADR-0004): `/api/projects`,
  `/api/test-plans`, `/api/test-cases`, `/api/requirements` (+ `/import`;
  `POST /api/projects` takes an optional `workspaceId`, NC-13, checked
  with `project.manage` there; absent, the personal workspace),
  `/api/planner-cards` (+ `/reorder`; a `defect` card is refused with
  `defect_moved`), `/api/custom-fields` (+ `/reorder`, `/copy`,
  `/:id/archive`; FLD-01), `/api/configurations` and `/api/cycles` (items,
  filter, clone, progress, runs; CYC-01, `domain/cycles.ts`), the runs API
  (`/api/runs` + `/counts`, `/:id/items`, `/:id/close`, `/:id/overview`,
  `/:id/results`; `/api/run-items/:id`, `/api/results` (+ `/:id/defect-draft`)
  and `/api/cycles/:id/execute`; EJE-06, `domain/runs.ts`), and `/api/defects` (+ `/:id/transition`,
  `/:id/links`; DEF-01, `domain/defects.ts`). `domain.service.ts` applies the
  desktop core's rules (defaults, immutable keys, keys never reused,
  positions per column, upsert-by-key import) to the same document store, in
  one transaction under the user's sync write lock (`domain.store.ts`). Every
  write is a document with a new revision, a new `seq` and an HLC stamped by
  the server's clock (`sync.hlc.ts`, device id `server`, always newer than the
  version it replaces), so devices pull it like any other change and a
  project delete cascades as on `/sync/push`. Payloads have exactly the shape
  the desktop pushes (`sync.rs::read_payload`). Updates and deletes name the
  revision the client read; a newer one answers 409 `stale_write` with the
  current version, a deleted one 409 `deleted_elsewhere`. Timestamps use the
  desktop's form, `YYYY-MM-DD HH:MM:SS` in UTC (older ISO ones are read
  alike), and ties within a second sort by write order (`seq`). The shared
  documents fixture asserts the form on both sides. Same auth and version check (426) as `/sync/*`.
  `PATCH /auth/me` changes the account's names (not its role).

Auth: registration/login with **Argon2id** (`@node-rs/argon2`), a short-lived
**JWT access token** (`jose`) plus an opaque **refresh token** stored hashed
with rotation + revocation. The desktop client caches the session in the OS
keychain (Windows Credential Manager via a Tauri `keyring` command) and reopens
offline from that cache (spec §4). The session and AI-key commands go through
`src-tauri/src/keychain.rs` (`read` / `write` / `delete`; a missing entry is
`None`, deleting it is not an error), whose tests (CORE-02) run against the
real Credential Manager. Windows caps a secret at 1280 UTF-16 code units; a
session at the server's field limits fits. The module serializes its calls
behind one lock: writes and deletes from several threads of one process make
Credential Manager lose deletes (a deleted entry comes back). Sync Tauri
commands run on the main thread, but the async AI commands (`ai_chat_online`,
`ai_list_models`) read keys from the runtime's threads; `ai_key_test` uses the
key it is given and never touches the keychain. Only `db.rs` still
calls `keyring` directly, once at startup to load the database key.

Hardening (BASE-06): `config/env.ts` validates the environment at start-up.
In production it refuses a default/short JWT secret and `CORS_ORIGIN=*`.
`app.ts` sets per-route policies in one `onRoute` hook:

- a per-IP attempt limit on `/auth/login`, `/auth/register` and the
  account recovery routes (`@fastify/rate-limit`, 429 `rate_limited`);
- a progressive wait after consecutive failures on `/auth/login`,
  `/auth/recover` and `/auth/reset/check|confirm` (NC-4, ADR-0045
  amendment C; `modules/auth/throttle.ts`, table `auth_throttle`, migration
  0032). Per account (SHA-256 of the typed email, known or not) and per IP:
  3 failures wait 30 s, 6 one minute, 9 three, 12 five, 15+ fifteen (the
  cap). A success clears it, a day without failures too; never a permanent
  lock. `AUTH_BACKOFF` turns it off (only the test suite does);
- every 429 `rate_limited` carries `retryAfterSeconds` and `Retry-After`,
  and the sign-in and recovery screens say how long to wait;
- body limits of 1 MiB in general and 8 MiB on `/sync/*` and `/api/*` (413
  `payload_too_large`).

Fastify's own 4xx errors keep their status in the JSON error format.

## Local data (Phase 2+)

The desktop client owns an encrypted local SQLite database (offline source of
truth, spec §9). Since 0.6 (SEC-05,
[ADR-0050](adr/0050-pharos-core-y-sqlite-en-disco-cifrado.md)) it lives **on
disk, encrypted per page**:

- **Files.** `pharos.db`, plus `pharos.db-wal` and `pharos.db-shm` while it
  is open (WAL mode).
- **Encryption.** SQLite3 Multiple Ciphers in the SQLCipher 4 scheme
  (AES-256-CBC + HMAC-SHA512 per page), compiled by
  `src-tauri/sqlite3mc-sys`. The SEC-04 spike
  (`docs/spikes/SEC-04-cifrado-por-pagina.md`) chose it.
  - rusqlite is built with `in_gecko`: libsqlite3-sys uses its bundled
    bindings and links nothing, so that static library is the SQLite of the
    process.
  - The SQLCipher 4 scheme is compiled in as the default, so `PRAGMA key`
    alone always writes it.
- **No plaintext on disk.**
  - Every page is encrypted, the WAL's too.
  - `temp_store` is memory.
  - A test scans the folder for a known marker and for the SQLite header,
    while the database is open and after it closes.
- **Saving is SQLite's commit.** It writes the pages that changed, not the
  whole database.
  - `Db::persist()` does nothing (kept so older branches compile; no call
    is left).
  - `with_tx` keeps entity, oplog and audit rows in one transaction, which
    starts with `BEGIN IMMEDIATE` (`db::begin_immediate`, also used by the
    hand-written transactions): HLC, key counters and oplog are read and
    written under the write lock, so two processes never hand out the same
    value. `busy_timeout` waits for another writer; after it, `BEGIN` is
    retried twice before `db-busy`.
- **Pragmas:**
  - `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`,
    `busy_timeout=5000`;
  - `auto_vacuum=INCREMENTAL`, set on a new file and on a converted one.
    Space is reclaimed incrementally; nothing runs a full `VACUUM` during use
    (agreed with SYNC-10).
- **Key.** The 32-byte `db-key` in the OS keychain stays the only secret.
  - The page key is `HKDF-SHA256(db_key, "pharos-page-v1")`, given raw
    (`PRAGMA key = "x'<64 hex>'"`, no PBKDF). Opening takes about 1 ms.
  - Recovery keys and `evidence/` are unchanged.
  - A wrong key only fails on the first read, so `open_disk` probes
    `sqlite_master` and maps `SQLITE_NOTADB` to a key error.
- **Several processes at once (SEC-05b).** The app and the CLI (INT-01)
  open the same folder and write with each other open.
  - `pharos.lock` is held only while a `Db` opens (conversion, migrations,
    backups); another open waits up to 10 s, then fails with `db-in-use`.
    At startup the app then opens in the background, so the window never
    freezes.
  - **Changes by another process.** A thread of the app reads
    `PRAGMA data_version` every 2 s (it changes only when another
    connection commits) and emits `db://external-change`; the UI turns it
    into `pharos:synced`, so views reload as after a sync and forms keep
    what is typed.
  - **Space.** `PRAGMA incremental_vacuum` gives back free pages at every
    open.
  - Tests: two processes (the test binary started again as a child) write
    150 audited-style rows each with both open, with no lost row and no
    repeated HLC; a small commit on a 20 MB database adds less than 64 KiB
    to the WAL.

**Conversion from 0.5 (`convert_legacy`).** Before 0.6, the database lived in
memory and was saved whole to `pharos.db.enc` as one AES-256-GCM blob. On the
first open of 0.6:

1. **Read without changing anything.** The latest save (a complete
   `pharos.db.enc.new` too) is read, and is refused if it is newer or under
   another key.
2. **Space.** The free space must cover the backup plus twice the image
   (`db-convert-no-space`).
3. **Backup.** The original blob is kept byte for byte as
   `pharos.db.enc.bak-<version>-<last migration>`.
4. **Migrations** run in memory.
5. **Write.** `VACUUM INTO` writes the encrypted `pharos.db.convert`. The
   key travels in the URI, so SQLite's messages are never passed on. The
   backup API cannot copy a plain database into an encrypted one (SEC-04).
6. **Check.** The new file must pass `integrity_check` and have the same
   tables with the same row counts. Its `sync_state.converted_from` keeps the
   sha256 of the source.
7. **Rename** to `pharos.db`.
8. **Witness.** `pharos.db.enc` becomes a witness: an image with only
   `schema_migrations` plus `disk-format-v2`. A Pharos before 0.6 refuses it
   with its usual "newer version" screen instead of starting empty.

Resuming after a crash:
- A leftover `pharos.db.convert` is discarded.
- A `pharos.db` converted from the same file only needs its witness.
- A different `pharos.db.enc` next to a `pharos.db` means the user went back
  to 0.5 and kept working. The old database is put aside as
  `pharos.db.bak-<version>-superseded` and the newer file is converted.
- A witness without `pharos.db` is `db-missing`.

**In the app.**
- A conversion runs on a background thread behind its own screen
  (`db_open_converting`); `db_open_error` waits for the open to finish.
- `db_open_retry` opens again after `db-in-use`, `db-convert-no-space` or
  `db-convert-failed`.
- **Going back to 0.5 is manual:** restore the `.bak`.

Key recovery (SEC-03, [ADR-0024](adr/0024-clave-de-recuperacion.md)):

- **Key store.** `db.rs` reads and writes the key through a `KeyStore` trait:
  `Keychain` (account `db-key`, shared by every instance) in the app, and an
  in-memory store in tests.
- **No silent new key.**
  - A key is generated only when none of `pharos.db`, `pharos.db.enc` and
    `pharos.db.enc.new` exists.
  - A missing key with a saved file fails with `db-key-missing`.
  - A key that does not decrypt it, or a keychain entry that is not a valid
    key, fails with `db-key-mismatch`.
  - Both land in `DbStatus` like any open error. An I/O error while checking
    for saved files fails closed.
- **No silent wipe.**
  - A lone `pharos.db.enc.new` that the key does not decrypt is
    `db-key-mismatch` and stays on disk: AES-GCM cannot tell a torn write
    from another key.
  - A torn `.new` is discarded only next to a `pharos.db.enc` that the same
    key opens.
- **Recovery key** (`src-tauri/src/recovery.rs`): the key itself plus a 3-byte
  `SHA-256("pharos-recovery-v1" || key)` checksum, as 56 Crockford base32
  characters in 14 groups of 4. `recovery_key_export` returns it for the
  Profile dialog.
- **`db_recover`** runs only while `DbStatus` holds a key error. It decodes the
  key (`recovery-key-invalid`), decrypts the latest save before touching
  anything (`recovery-key-wrong`), opens it (converting a `pharos.db.enc` if needed), keeps the replaced key once as
  `db-key.prev`, stores the new one in the keychain, `manage`s the `Db` at runtime and clears
  `DbStatus`, so the UI continues without a restart. A bad key changes no file
  and no keychain entry.
- **Never logged.** No error repeats the typed key; both redactors mask the
  recovery key shape as `<recovery-key>`.

Upgrades follow `docs/VERSIONING.md` §6 (SEC-06):

- **Backup before migrating.** When an existing database has pending
  migrations, it is first copied, encrypted with the same key (SQLite's backup
  API), to `pharos.db.bak-<app version>-<last applied migration>`; a
  `pharos.db.enc` being converted keeps its original blob as
  `pharos.db.enc.bak-…`. The migration part keeps two upgrades within one
  app version apart.
  - The two kinds of backup are pruned apart (by prefix).
  - Only the 3 newest backups are kept (`BACKUPS_KEPT`); pruning is best effort.
  - If the backup cannot be written, or its path holds anything other than the
    same bytes, opening fails with "failed to save the pre-migration backup"
    and nothing is migrated.
- **No silent downgrade.** A database whose `schema_migrations` lists a
  migration this build does not ship was written by a newer Pharos. `Db::open`
  refuses it with an error starting with `db-newer-than-app` before touching any
  file. Startup does not abort: `setup` stores the error in `DbStatus`, and the
  UI asks `db_open_error` and shows a blocking, translated screen.
- **Upgrade test (BASE-04).** `src-tauri/src/upgrade_tests.rs` opens
  `src-tauri/tests/fixtures/0.1.0-alpha.1/pharos.db.enc`, a database written by
  the real 0.1.0-alpha.1 code. It checks that every row and column survives,
  except the audit fields that migration 0015 repairs. The fixture's README
  explains how it was generated. A second fixture,
  `tests/fixtures/0.2.0-alpha.1/`, is the previous published minor: it must open
  with every row unchanged, its pending changes still push, its cursor restarts
  once and its audit log starts empty. Both fixtures (plus outline, advanced
  and odd-shaped cases added to the 0.1 image) must migrate to stable step
  ids without losing a character, with one current revision row per case;
  0020–0021 are also tested after 0022–0023 (a database that took the
  evidence store first).

**Case revisions and stable steps (DAT-02, [ADR-0011](adr/0011-revision-del-caso-y-pasos-estables.md)).**
Steps are `{ id, text, expected? }` (preconditions, background, steps and
those of every flow) and Outline rows `{ id, values }`; ids are unique within
the case and never reused. `src-tauri/src/steps.rs` normalizes anything older
without loss (derived ids, the same on every device), computes the full
RFC 8785 JCS hash of a revision and its UUIDv5 id; the server has the same code
(`stable-steps.ts`) and both check `tests/fixtures/stable-steps-vectors.json`.
Every state a case reaches has one immutable row in `test_case_revisions`
(`src-tauri/src/revisions.rs`, `ensure_current`), synced as the append-only
`test_case_revision`. Migration 0020 rebuilds that table without its foreign
key (a pull may bring revisions before their case); 0021 runs a Rust step
(`db.rs`, `RUST_STEPS`, same savepoint as its SQL) that gives every case its
ids and its current revision. A save gives a new step a random id; the
editor keeps ids through edits, moves and Gherkin re-parses
(`src/modules/test-cases/model/steps.ts`). Test cases and revisions wait
until the account's server lists `stable-steps` (diagnostics:
`heldBackCases`). A case pulled flattened by a read-only build gets its ids
back from the stash on upgrade (`restore_from_stash`, or the stash of its
newest pre-0.2 history row if the old editor saved over it).
`.feature` and `.xlsx` exports are unchanged (`exportGolden.test.ts`).

**Case type, automation status and custom fields (FLD-01, [ADR-0018](adr/0018-campos-personalizados.md)).**
`test_cases.case_type` (`standard | checklist`) and `automation_status`
(`manual | to_automate | automated`) are nullable (0026): NULL = never set,
read as standard / manual, and hashed as stored, so no revision written
before them changes. Definitions live in `custom_fields` (lww entity
`custom_field`, id `UUIDv5(NS_CUSTOM_FIELD, "<project>:<entity>:<key>")`,
no UNIQUE index; key and type immutable; archived, never deleted;
`src-tauri/src/custom_fields.rs`). Values are `data.custom` of each case,
checked on a local save against the project's definitions (unknown keys,
archived fields and fields of another case type are kept as they are;
`required` is enforced by the editor only); the same validator runs on the
server and the client, checked against
`tests/fixtures/custom-field-vectors.json`. Definitions wait until the
account's server lists `custom-fields` (diagnostics: `heldBackFields`). 0027
(Rust step) restores what read-only builds kept in `data.__caseFields` and a
`custom` their old editor dropped. The client module is
`src/modules/custom-fields` (API, validator, settings card, editor section);
`test-cases` and `projects` use it, it uses neither.

**Test cycles and configurations (CYC-01, [ADR-0017](adr/0017-ciclos-y-configuraciones.md)).**
Migration 0028: `configurations` (name, `{browser, os, device, locale}`,
`match_labels`, position; archived, never deleted), `test_cycles` (`CYC-001`
keys, build, environment, dates, plan milestone and sprint as text,
`configuration_ids`, status `planned | active | closed`) and
`test_cycle_items` (case, optional flow or Outline row, assignee). No foreign
key from items to their cycle and no CHECK on the status: a pull may bring
them in any order or with a status this build does not know
(`src-tauri/src/cycles.rs`). Items are static ("add by filter" resolves
once); a case that is not approved is added and reported. A match label is
unique among the project's live configurations; when two devices created the
same one offline, `match_configuration` (the importers' hook, with
`item_for`) takes the smallest id on every device and the settings card flags
both. «Ejecutar» creates one run per live configuration through
`runs::add_items` (revisions frozen then), all or nothing; `run_create`
checks a given cycle and configuration. Progress is derived
(`cycles/progress.rs`, TS twin on the server, shared vectors
`tests/fixtures/cycle-progress-vectors.json`): per item × configuration, the
latest final result among the cycle's runs, the worst across tests, or
`not_run`. Deleting a cycle keeps its runs (their `cycle_id` may dangle after
the purge). All three are lww (`APPLIED_SET_VERSION` 5) and, with `cycle` key
blocks, wait for a server that lists `cycles` (diagnostics: `heldBackCycles`).
The client module is `src/modules/cycles` (API, «Ciclos» section of a
project, «Configuraciones» card of the settings); `projects` composes it and
passes it the cases and requirement keys, so it depends on no other domain
module. «Ejecutar» works on the web too (EJE-06, `/api/cycles/:id/execute`).

**Evidence store (DAT-03, [ADR-0014](adr/0014-evidencias-cifradas-por-hash.md)).**
Attachment contents live outside the database, in `<data dir>/evidence/`
(`src-tauri/src/evidence.rs`), so saving the database never depends on their
size, and a file is never held whole in memory while it is written or read.
(The migration below reads BLOBs that are already part of the in-memory image,
and its `VACUUM` can briefly double that image.)

- **Data folder = `pharos.db` + `evidence/`** (`pharos.db.enc` before 0.6). Backups, recovery and the
  "newer version" check cover both. The store is created only after the
  database decrypts and passes that check, so a wrong key or a newer database
  never touches `evidence/`.
- **Tables (0022).**
  - `blobs` (local, never synced): one row per content by plaintext `sha256`,
    with `local_state` `present | remote_only | missing | damaged | deleting`
    (`missing` and `damaged` are set only by «Verificar evidencias», below;
    `remote_only`: a pulled document names it and the transfer has not
    downloaded it yet, SYNC-04b).
  - `attachments`: one use of a content (`owner_entity`/`owner_id`, `kind`,
    name, mime, size, `blob_purged_at`). An LWW entity since SYNC-04b (below);
    `blob_purged_at` is local retention and does not travel.
  - `templates` (0046): a template's file lives here too, by `sha256`;
    `templates.file` is kept empty. A template keeps its content alive until
    it is purged.
  - `evidence_retention`: per-project overrides of the retention by kind
    (no row = default, `days NULL` = always). **Local to the device, never
    synced** (DAT-03c): `evidence_retention_get` / `_set` (1..3650 days), one
    `update` audit event on `evidence_retention` per change, with no oplog row.
- **Files.** `evidence/<2 hex>/<hmac>.pev`, with
  `hmac = HMAC-SHA256(name key, sha256)`.
  - Keys come from `db_key` by HKDF-SHA256 (`"pharos-evidence-v1"`, then the
    `"name"` and `"file"` subkeys): no keychain entry, and the recovery key
    opens them.
  - `.pev` v1: a 16-byte header (`PEV1`, version, block size, nonce prefix)
    and AES-256-GCM STREAM in 64 KiB blocks, with the header as associated
    data. Reading re-hashes the plaintext and fails on a mismatch. A version
    above 1 is `evidence-newer-than-app`.
- **Writes.** `BlobWriter` encrypts and hashes block by block into
  `evidence/tmp/<uuid>.pev.new`. `seal` writes the last block and fsyncs, off
  the database lock; `commit` renames it under the lock. It drops the new copy
  only when an intact one is already stored (expected length
  `16 + size + 16 × max(1, ⌈size / 64 KiB⌉)` and a valid header); a truncated or
  foreign copy is replaced, also when a migration resumes. `commit` reports
  whether it wrote, so a failed attach removes only a file it wrote. `tmp/` is
  emptied at open.
- **Ordering with `Db::persist`.** A file is written before the database that
  references it is saved, and removed only after the database that no longer
  references it is saved.
  - Releasing a content marks it `deleting` in the same transaction.
    `Db::persist_and_collect` saves and then, under the same lock, removes the
    files and rows of those contents and saves again: every `deleting` row it
    sees is in the image just written, and a failed save removes nothing. At
    open it finishes deletions an earlier run saved. A content referenced again
    meanwhile goes back to `present`.
  - `.pev` files no row knows are only **counted** (diagnostic bundle), never
    swept: they may belong to a database the user moved aside.
- **«Verificar evidencias» (DAT-03b, `evidence/check.rs`).** A manual check in
  Administración → Evidencias, desktop only.
  - Three phases, so it never races a save or `collect` and never decrypts
    under the database lock:
    1. a snapshot of `blobs` under the lock;
    2. on a blocking thread (`spawn_blocking`) and **without** the lock, the
       scan of `evidence/<2 hex>/` (never `tmp/`, where open uploads write;
       only names the store writes, `<2 hex>/<64 hex>.pev`) and the streamed
       decryption of every content, with the file's fingerprint (length,
       modification and creation times) taken before and after; a file that
       changed while it was read is read once more;
    3. a reconciliation under the lock that only compares: a finding stands
       if its row has the state the snapshot had and its file the same
       fingerprint; otherwise it is reported as «could not be checked». A file
       an attach committed meanwhile has its row by then (the store commit and
       the row share one lock); a content collected meanwhile has no row.
  - It reports orphans (files no row knows), `missing` and `damaged`
    contents with their live uses (owner kind, label, project), and files of a
    newer format or that could not be checked, which are not marked. Marks go
    `present → missing | damaged` and back to `present`, in one transaction;
    `deleting` and `remote_only` are never touched. The marks are rows, so
    their counts show in the usage section after a restart; the last report
    itself stays in memory for the session.
  - It can be cancelled between files (`evidence_check_cancel`): what was
    read is judged and marked, and the report says `cancelled` with how many
    of how many. Its progress is polled (`evidence_check_progress`), and the
    tab follows a check that is still running when it opens.
  - **Repair is by hand.** Orphans are deleted only when the user picks and
    confirms them (`evidence_orphans_delete`), under the lock, each still
    without a row, created or modified more than 24 hours ago (the later of
    both times: a copy or a restore keeps the source's modification time but
    gets a new creation time) and not open by another process (detected on
    Windows only: an open without sharing fails). Every process on the folder
    shares one database (SEC-05b), so a file another one linked is referenced
    by a committed row and is not an orphan. For each file its
    audit event is written in a savepoint first and the file removed after;
    a failed removal rolls the savepoint back. The result is always partial
    (skipped files with their reason), and a failed save after deleting still
    reports the deleted files (`saved: false`; the events go with the next
    save).
  - Missing and damaged contents are repaired by attaching the same file
    again: `commit` never deduplicates against a content marked `damaged`
    (its cheap length-and-header check cannot see a copy damaged inside its
    blocks; the marks are loaded into `EvidenceStore` at open), and
    `record_blob` clears the mark. A damaged content released and referenced
    again before `collect` goes back to `damaged`, not `present`, and
    `persist_and_collect` saves whatever `collect` changed.
  - One check or repair at a time (managed `EvidenceCheck`); uploads and
    `MAX_OPEN_UPLOADS` are untouched. `evidence_usage` gives the size of what
    is on this disk (`present` and `damaged`), contents by state, attachments
    by owner and the raw report retention.
  - Audit: each deleted orphan (`evidence_file`, `delete`) and each check
    that changed a mark (`evidence_check`, `update`, with the counts) leave
    an event through `journal::record_event_in` as `system:evidence` on
    behalf of the user and with no project: in the device's local hash chain,
    with no oplog row (nothing of the store syncs).
- **UI path.** Uploads go in raw 4 MiB chunks (`evidence_upload_begin`,
  `_chunk`, `_cancel`, held in the managed `Uploads`); `planner_attachment_add`
  then attaches the upload. At most 8 are open; one idle for 10 minutes (a
  webview reload mid-upload) is dropped to make room, a chunk always gets its
  slot back, and a second chunk of an upload that is being written is refused. `planner_attachment_save` decrypts straight into
  the download folder (`Downloads::save_with`, Mark-of-the-Web). The bytes
  never cross the webview as base64. Limit: 200 MB per file (`MAX_FILE_BYTES`).
- **Retention and purge.** `purge_deleted` also:
  - purges soft-deleted planner attachments past the retention;
  - runs `evidence::expire`: per-kind days (defaults in `DEFAULT_RETENTION`,
    per project in `evidence_retention`, set in Administración → Evidencias,
    DAT-03c). Only imported evidence can expire: a raw report (`run_shard`)
    and the evidence of an imported result or step result, except
    (`evidence/retention.rs`, `exempt`) a manual result (`shard_id IS NULL`),
    the final attempt of its test when it failed or was blocked (`final_attempts`
    over the run's `CURRENT_SHARD` results) and a result a live, open defect
    links to. Planner, defect and draft attachments never expire. The
    exceptions are evaluated at each pass (a retry that passes or a closed
    defect ends them; a link whose defect has not arrived counts as open).
    Result and step evidence ages from `max(created_at, dat03c_enabled_at)`
    (grace after the upgrade); a pass's clock moves at most 7 days past the
    last pass and the last HLC; at most 500 per pass. Expiry sets
    `blob_purged_at` and writes a `redact` audit event; it never touches a
    result;
  - releases every content no live attachment needs.

  Deleting an attachment is a soft delete plus an immediate release. Deleting
  a card releases nothing, because the card may come back.
- **Migration (0022 → Rust → 0023).** `run_migrations_with` calls
  `evidence::migrate_planner_attachments` before 0023 drops
  `planner_attachments`. Each BLOB is read with SQLite incremental BLOB I/O,
  stored, and becomes an `attachments` row with the same id; the image is then
  vacuumed. Nothing but `.pev` files reaches disk before the final save, which
  comes after the SEC-06 backup, so a cut run repeats to the same end state:
  rows already moved are skipped and stored contents are not rewritten. Rows
  whose card is gone are dropped (the backup keeps them).
- **Never synced, never logged.** No `attachments` row reaches the oplog:
  `journal::record_event` writes the `link`/`unlink` audit event with
  `{id, name, mime, size, sha256}`. Logs carry counts and error kinds only.

Every business entity is multi-user ready (spec §3): `workspace_id` + audit
fields (`created_by`, `updated_by`, `created_at`, `updated_at`, `deleted_at`,
`revision`), filled automatically by the repository.

- **Audit fields (FIX-06):** `created_by` and `updated_by` hold the signed-in
  user's id.
- **Deletes are soft, then purged (SYNC-06):** a delete sets `deleted_at`;
  `src-tauri/src/purge.rs` removes the row for good after the Administration
  retention, once the server has its tombstone (rules in
  `src/modules/sync-offline/README.md`).
- **Owner checks (FIX-08):** every command that reads or changes a test plan,
  test case, requirement or planner attachment takes the signed-in user
  (`userId`, or `ownerId` in the planner). It only touches rows of projects that
  user owns (`projects.owner_id`). A foreign or unknown id reads as nothing and
  fails to change, without writing an oplog row.
  - A plan without a project is shown to nobody: the owner comes from the
    project, and the UI only reaches a plan through its project.
  - Templates (FIX-08b): a user template belongs to the account that imported
    it (`templates.owner_id`, migration 0018) and only that account edits or
    deletes it. Built-in templates and shared legacy ones (imported before
    accounts, `owner_id` NULL) are visible to every account and read-only.
    Sync conflicts, oplog and cursor are per account since FIX-07.
  - The user id comes from the UI. This separates the accounts of one
    installation; it does not defend against a tampered frontend.
- **Workspaces on the desktop (SYNC-07, ADR-0042 §6, «Implementación del
  escritorio»):** `src-tauri/src/workspaces.rs` and local migration 0040.
  - `workspaces.kind` is `local` (the device's own, `ensure_workspace`),
    `personal` or `shared`. `workspace_members` mirrors `GET /workspaces`
    per account of the device (`workspaces_apply`).
  - `owner_id` keeps meaning the account of the device that holds a row: a
    pulled row of a synced workspace belongs to the member that pulled it.
    The server's `ownerId` (the creator) lives in `creator_id` and goes
    back unchanged.
  - Every change of a person passes `check_write` in `journal::record`:
    the role in the entity's workspace must have `capability_for(entity)`
    (the shared matrix `workspace-roles.json`), or the write fails with
    `forbidden:<capability>` and is rolled back. A project marked
    «Sin acceso» (`projects.access_lost_at`) refuses writes with
    `access_lost`.
  - A row under a project takes its project's workspace on insert (0040
    triggers). Each oplog row is stamped with its workspace, and a pending
    delta carries it (`Delta.workspaceId`).
  - `workspaces_apply` moves the account's rows from the local workspace
    to the personal one (backup `pharos.db.bak-<version>-workspaces`
    first), on every sync.
  - A new project goes to the workspace chosen in the sidebar (NC-13,
    ADR-0042 «Enmienda NC-13»): `ProjectInput.workspaceId` names a shared
    workspace, `workspace_for_new_project` stamps it if the mirrored role
    has `project.manage` (else `forbidden:project.manage`), and the remap
    never touches it because it only moves rows of the local workspace.
    Personal (or none) keeps the local path. It works offline: the push
    later goes to that workspace, and a role lost meanwhile ends in
    `sync_rejections`.
  - Pulls are per workspace, with one cursor each
    (`cursor:<user>:<workspace>`). A move tombstone deletes nothing, and a
    project that arrives in another workspace takes its rows along
    (`follow_project`).
  - Refusals (`sync_refused_record`): `moved` relocates the row;
    `forbidden` and `not_found` wait in `sync_rejections` until discarded.
  - A lost workspace is announced (`pharos:workspaces-revoked`) and its
    copy is deleted only on confirmation (`workspace_drop`).
  - `WorkspaceApprover` is the case approver check (CAS-02).
  - UI (`src/modules/workspaces`, W2b): `WorkspaceProvider` (the
    workspace in use, remembered per account and device; `useWorkspace`,
    `useWorkspaceRole` with the shared matrix), the sidebar
    `WorkspaceSwitcher`, `/workspaces/members` and `/workspaces/join`,
    the create, invite and share-project dialogs, and the shell notices
    («Solo lectura» for a Viewer, the lost-workspace card). «Proyectos»
    filters by the workspace in use; its «Nuevo proyecto» creates there,
    and in a shared workspace without `project.manage` it is disabled with
    the reason shown under it (NC-13). «Compartir con un workspace…» is in
    a personal project's «⋯» and in its «Ajustes» («Workspace» card); a
    project the server does not have yet is synced first
    (`useSyncStatus().syncNow`) and the move retried once. The conflict
    panel lists the open refusals (`RejectedList`).
- **Attachments and templates in sync (SYNC-04b, ADR-0042 §7, «Implementación
  de SYNC-04b»):** `src-tauri/src/blob_sync.rs` and local migration 0046.
  - `attachment` and `template` are LWW (`oplog::SYNCED`), held back until
    the server lists `blobs`. Their documents name a content by `sha256`;
    the bytes never enter the oplog.
  - Every writer of an attachment queues it (`queue_attachment`, through
    `journal::record` with `Audit::Folded`: the owner's change leaves the
    event). A manual execution draft's attachments wait until the draft is a
    result.
  - 0046 moves each template file into the evidence store (its Rust step,
    with the store) and empties `templates.file`; it also queues the
    attachments written before.
  - A pulled document whose content is not here gets a `blobs` row in
    `remote_only`. The transfer (`blobs_transfer`, Rust only, via
    `server::send_bytes`) uploads the contents the workspace lacks
    (`POST /blobs/missing`, `PUT /blobs/:sha`) before each push, and
    downloads the `remote_only` ones after the pull, checking each hash.
    A failure is logged and retried next sync.
- **Human-readable keys (DAT-01, ADR-0010):** case, requirement, defect and run keys
  come from `key_counters` (`src-tauri/src/keys.rs`):
  - the counter only moves forward, so a key is never reused;
  - a case's `scenario_id` is immutable;
  - a hand-typed or imported key already used by any row, live or deleted, is
    refused (the requirement CSV import skips and reports it).
  - numbers come from blocks the server leases per project and kind
    (`key_sync.rs`), so two devices never hand out the same key; offline
    without a block the key is provisional (`ATS_?KQZD`) until the next sync;
  - with a connection, the desktop leases exactly the numbers it is about to
    use right before creating (`reserveKeys` → `key_lease_for`, DAT-04), so
    keys stay contiguous across devices; at a sync it keeps an offline reserve
    of 10, only for the kinds it numbers and only once used up;
  - live keys are unique per project (local unique indexes, migration 0017);
    a key another document already has becomes a key conflict for the user,
    never a silent rename (rules in `src/modules/sync-offline/README.md`).

The profile (`display_name`
alias + mandatory `first_name`/`last_name`) is exposed to the client through
typed Tauri commands (`profile_get`, `profile_upsert`); the web edits the
account's names on the server (`PATCH /auth/me`, BASE-10).

## Distribution (BASE-09, UX-06)

- **Installer:** `npm run build:installer` (`scripts/build-installer.mjs`)
  picks the Tauri bundle formats from the version: NSIS only for alpha, beta
  and rc (WiX rejects non-numeric pre-releases), NSIS + MSI for stable
  versions (VERSIONING §5). The Installer workflow runs it on every push to
  `main` and on `v*` tags and uploads `pharos-<version>-<sha7>-windows` (30
  days). The NSIS bundle installs for the current user and downloads WebView2
  only if it is missing.
- **GitHub Actions (INT-04, ADR-0054 §5):** `.github/actions/pharos-report`
  is a composite action (`action.yml` + `upload.sh`, bash and curl, jq or
  node for JSON) that uploads each report to the API v1 with a project token
  (stdin to curl, masked). Templates for users are in
  `docs/integraciones/github-actions/`. `scripts/actions-pinned.test.mjs`
  checks that every `uses:` there and in `.github/` is a full SHA. The
  `pharos-selftest.yml` workflow (PRs touching the action, the API upload or
  the parsers) starts Postgres and the API inside the runner with
  `scripts/int04-smoke.mjs serve`, runs the action on JUnit, SARIF, k6 and axe,
  and checks the run with `verify`.
  In the app, «Workspace › Integraciones › Conectar CI»
  (`integrations/ui/ConnectCiSection.tsx`) builds that step with
  `buildCiSnippet()` (`integrations/model/ciSnippet.ts`, never a token). The
  action is pinned by `APP_BUILD.actionSha`, which `vite.config.ts` sets to the
  full commit only when it is on GitHub (main, a release tag or an ancestor of
  `origin/main`); otherwise the snippet shows a placeholder.
- **The CLI in the installer (INT-01 L5, ADR-0054 §4):** `build:installer`
  first builds `pharos-cli` (release) and stages it as
  `src-tauri/bin/pharos.exe` (ignored by git), then runs `tauri build --config
  src-tauri/tauri.installer.conf.json`. That config adds the resource
  `bin/pharos.exe` and the NSIS hooks `src-tauri/windows/installer-hooks.nsh`.
  The resource is not in `tauri.conf.json` because tauri-build copies
  resources on every cargo build, which would fail without a staged CLI. The
  hooks call `pharos setup-path add|remove <install>\bin`, which edits
  `HKCU\Environment\Path` in Rust: the NSIS strings top out at 1024
  characters. The MSI (stable versions) ships the file without touching the
  PATH. The workflow also uploads `pharos-cli-<version>-windows-x64`
  (zip + SHA256SUMS) and, from an `ubuntu-latest` job, the remote-only
  `pharos-cli-<version>-linux-x64`.
- **Uninstalling with «delete the application data» (FIX-53):** Tauri's NSIS
  template only removes `%APPDATA%com.pharos.desktop` and
  `%LOCALAPPDATA%com.pharos.desktop`, and skips even that when the
  uninstaller runs with `/UPDATE`. The secrets are in Windows Credential
  Manager (ADR-0006), so they survived. The hooks now: (1) in
  `NSIS_HOOK_PREUNINSTALL`, before anything is removed, ask for confirmation
  (a text of its own when another version's installer launched the
  uninstaller, which then runs in place: `$EXEDIR == $INSTDIR`); «No» quits
  with exit code 1, which that installer reads as cancelled; passive mode
  does not ask (`/DELETEAPPDATA` is the answer); (2) keep a copy of the CLI in
  `$PLUGINSDIR`; (3) in `NSIS_HOOK_POSTUNINSTALL`, once the app is closed,
  run `pharos setup-purge` (`cli/src/uninstall.rs`: deletes the generic
  credentials whose target is `<user name>.<service>` for the services
  `pharos`, `pharos-ai`, `Pharos CLI` and `pharos-test`) and remove the two
  data folders and `%APPDATA%Pharoscli`, whatever the mode. The install
  folder is never removed recursively. An installed uninstaller is the one of
  its own version, so this applies when uninstalling a version that has it.
- **Not code-signed:** no certificate is configured, so SmartScreen warns on
  install. Signing is out of scope for 0.1.0 and listed as a known limitation.
- **API address:** the desktop starts with the build's `VITE_API_URL`
  (`http://localhost:3000` when unset, as in the CI installer) and the user
  picks another server at sign-in (SEC-10, ADR-0046). Its CSP
  (`tauri.conf.json`) opens no API port, only Ollama on 11434: requests go
  through Rust. A shared server needs https through a reverse proxy
  (SEC-07, [`docs/despliegue.md`](despliegue.md)).
- **Version compatibility:** the server accepts its own MINOR and the previous
  one (`server/src/modules/sync/sync.version.ts`, SYNC-08), and the local
  upgrade from the previous published version is tested against a fixture
  (BASE-04, "Local data" above).

## Phase status

- **Phase 0 — Foundations:** complete. Scaffold, modular structure, i18n
  (es/en), Faro Nocturno theme, native Tauri window (GNU toolchain at the time; the
  Rust build is pinned to MSVC since 2026-10-27).
- **Phase 1 — Backend & auth:** docker-compose + Fastify API, Postgres schema,
  register/login/refresh/logout, client auth UI + offline session.
- **Phase 2 — Local data & profile:** encrypted SQLite (pure-Rust AES-256-GCM),
  migrations, multi-user schema (workspaces + profiles with audit fields),
  profile CRUD via Tauri commands + client Profile page.
- **Phase 3 — Test plan:** `test_plans` (+ `test_plan_revisions`) with promoted
  columns + a JSON `data` blob for the 21-field content (spec §5.1); Rust repo +
  Tauri commands (list/get/create/update/delete/revisions); client test-plan
  module — plan CRUD, a stepped wizard, a schedule calendar (react-day-picker
  then; its own grid since RED-W5), and a revision-history panel. (The `cargo test` launch failure
  noted at the time was specific to the GNU toolchain and is gone with MSVC.)
- **Phases 4–8 and 9A:** implemented — test cases, planner, templates/export,
  AI, oplog + push/pull sync with HLC and the conflict panel (8C), admin hub.
- **Phase 9:** the WCAG 2.1 AA audit and shared form validation (UX-05, UX-01),
  the CI installer (BASE-09) and the final docs (UX-06, with the beta guide
  `docs/guia-beta.md`) are done. `0.1.0-beta.1` is the first beta; the native
  checks of `docs/ROADMAP.md` §6 remain before `0.1.0`.
- **Wave 4 — interface redesign (`0.2.0-alpha.1`, 2026-10-30):** the redesign
  package in `docs/rediseno/` applied in full (ADR-0028…0031): new shell and
  shared UI primitives (F1), Login/Inicio/Perfil (V1), Proyectos/Ajustes/Plan
  (V2), Casos/Planificador/Trazabilidad (V3), Administración by tabs (V4), and
  the data router with the shared unsaved-changes guard (RED-V3k). Released as
  `0.2.0-alpha.1`.
- **Execution wave (`0.2.0`, 2026-11-05):** gate C closed (ADR-0011…0019): the
  CTRF-inspired Run/Shard/Result/StepResult model, step-by-step manual execution
  with encrypted evidence, local import of JUnit, Cucumber Messages, CTRF and
  Playwright JSON with the "unlinked" tray, cycles and configurations, defects
  as an entity, custom fields, the matrix extended to results and defects, the
  ISO 29119-3 status report, the append-only audit log and the Inicio metrics
  from the shared execution derivation.
- **After `0.2.0` (unreleased, baseline of 2026-11-11):** AI-assisted design
  (requirements proposed from a project folder or from designs, IA-17..19,
  ADR-0036/0037; AI help across the plan and a critical review of a case's
  lists, IA-11, IA-13..16), «Requisitos» as its own project section and the
  project opening on its Tablero (UX-21/22), the «Nuevo proyecto» wizard with
  copied settings (UX-25/29), the Inicio gadget board saved with the account
  (UX-27/28/32, ADR-0038), the 17-step plan (UX-31), the shared `Select`,
  `TextArea` and scrollbar (UX-30/33), contiguous keys across devices (DAT-04)
  and manual v2 (MAN-03/04). Part of it is in `main`; most of it still lives on
  the integration branch `local/app-completa` — see `docs/ROADMAP.md` §2.1 for
  where each piece is and §2.2 for the approved course (ADR-0039): autonomous execution as the axis up to 1.0.
- **Known gaps (2026-11-18):** the `pharos` CLI imports Pharos Run JSON and
  JUnit into the local database (INT-01 L1, L4) and uploads any report to a server's API v1
  (INT-01 L2), but has no `watch` or installer yet, and no other process can write while the app is open (SEC-05); no shared
  workspaces or roles (SYNC-07); exit criteria are recognised from free text and
  never gate closing a cycle; no SARIF/k6/axe/Allure ingest, CLI, public API or
  mobile app yet.
- **Traceability (former milestone v0.0.2):** requirements, the requirement ↔ case ↔ defect
  matrix with XLSX export, `@REQ-xxx`/case-ID tags in `.feature` files, and
  visible AI provenance. Requirements and planner cards sync since SYNC-04a;
  templates and attachments since SYNC-04b.
- **Roadmap and backlog:** `docs/ROADMAP.md` (replanned 2026-10-26 from the
  state-of-the-art study). Its target direction: Pharos as a local-first
  _control plane_ that orchestrates external frameworks (Playwright, Karate,
  Appium, k6…), ingests their results (JUnit, Cucumber Messages, CTRF, SARIF)
  into a CTRF-inspired Run/Result model, and shares a Tauri-free `pharos-core`
  crate between desktop, CLI and agent.
