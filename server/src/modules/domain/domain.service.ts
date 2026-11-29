import { randomUUID } from "node:crypto";
import { AppError } from "../auth/errors.js";
import { isProvisionalKey, type KeyKind } from "../sync/sync.schemas.js";
import type { RemoteDoc } from "../sync/sync.repository.js";
import {
  contentSha256,
  normalizeCaseData,
  normalizeNewCaseData,
  randomId,
  revisionContent,
  revisionId,
} from "../sync/stable-steps.js";
import { staleWrite, type DomainStore, type DomainTx } from "./domain.store.js";
import {
  CASE_FIELDS_STASH_KEY,
  CASE_TYPES,
  FIELD_TYPES,
  fieldId,
  validateValue,
  validateValues,
  validKey,
  type FieldOption,
  type FieldRule,
} from "./custom-fields.js";
import {
  checkStatus,
  checkTarget,
  DEFECT_DIGITS,
  DEFECT_PREFIX,
  dropLink,
  editable,
  newDefectId,
  putLink,
  linkContext,
  withLinks,
} from "./defects.js";
import { linkId, stampLifecycle } from "../sync/defects.js";
import { afterSave, approverCheck, reviewTransition, statusOnCreate, stripReview } from "./case-review.js";
import { planAfterSave, planOnCreate } from "./plan-review.js";
import { createLibraryService, materializeCase } from "./shared-library.service.js";
import { boundDataset } from "./runs-targets.js";
import type {
  CaseBaselineInput,
  CaseReviewInput,
  CustomFieldInput,
  DefectInput,
  DefectTransition,
  LinkTargetInput,
  PlannerCardInput,
  ProjectInput,
  RequirementImportRow,
  RequirementInput,
  TestCaseInput,
  TestPlanInput,
} from "./domain.schemas.js";

// The web's domain rules (BASE-10, ADR-0004). They are the rules of the
// desktop core (`project.rs`, `test_plan.rs`, `test_case.rs`,
// `requirement.rs`, `planner.rs`) applied to the server's document store; the
// browser holds none of them. Payloads have exactly the shape the desktop
// pushes and reads back (`sync.rs`), so either side can edit what the other
// wrote. Attachments stay on the desktop (SYNC-04b). Test cases carry stable
// step and row ids (DAT-02): what the browser sends and what an older client
// stored are normalized with the desktop's function, and every save also
// stores the case revision document the desktop would (`revisions.rs`).

type Payload = Record<string, unknown>;

const DEFAULT_PREFIX = "ATS_";
const DEFAULT_DIGITS = 3;
const REQUIREMENT_PREFIX = "REQ-";
const REQUIREMENT_DIGITS = 3;
const PRIORITIES = ["low", "medium", "high"];
/** Not a real workspace yet (TEN-01); the desktop ignores it on pull. */
const WORKSPACE = "local";

const notFound = (what: string) => new AppError(404, "not_found", `${what} not found.`);
const str = (p: Payload, key: string) => (typeof p[key] === "string" ? (p[key] as string) : "");

/** An audit event's `changes` (stored as JSON text; null once redacted). */
function parseChanges(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
const num = (p: Payload, key: string) => (typeof p[key] === "number" ? (p[key] as number) : 0);
const byText = (key: string) => (a: Payload, b: Payload) => (str(a, key) < str(b, key) ? -1 : str(a, key) > str(b, key) ? 1 : 0);

/** Timestamps have the desktop's form, `YYYY-MM-DD HH:MM:SS` in UTC (SQLite
 *  `datetime('now')`), on both sides, so they sort as text (BASE-05: the shared
 *  fixture asserts it). Web documents written before this used ISO 8601;
 *  `sortable` reads both alike. */
export const timestamp = (at = new Date()) => at.toISOString().slice(0, 19).replace("T", " ");
export const sortable = (s: string) => s.slice(0, 19).replace("T", " ");
/** Orders documents by a timestamp; within the same second (the form has no
 *  milliseconds), by write order (`seq`). */
const byTime = (key: string) => (a: RemoteDoc, b: RemoteDoc) => {
  const [x, y] = [sortable(str(a.payload, key)), sortable(str(b.payload, key))];
  return x < y ? -1 : x > y ? 1 : a.seq - b.seq;
};
const newestFirst = (a: RemoteDoc, b: RemoteDoc) => byTime("updatedAt")(b, a);

/** A requirement key: letters, digits and `- _ . :` (`requirement.rs`). */
export const isValidKey = (key: string) => /^[A-Za-z0-9_.:-]+$/.test(key);

/** True when an AI-generated field still waits for review (IA-01). */
function aiPending(data: unknown): boolean {
  const prov = (data as { aiProvenance?: Record<string, { reviewedAt?: unknown }> } | null)?.aiProvenance;
  return !!prov && typeof prov === "object" && Object.values(prov).some((p) => p?.reviewedAt == null);
}

/** The requirements a case links, for its list row and the matrix. */
function requirementKeys(data: unknown): string[] {
  const keys = (data as { requirementKeys?: unknown } | null)?.requirementKeys;
  return Array.isArray(keys) ? keys.filter((k): k is string => typeof k === "string") : [];
}

/** `manual::bound_dataset` as a summary field: absent when there is none. */
function withDataset(data: unknown) {
  const d = isObject(data) ? boundDataset(data) : null;
  return d ? { dataset: d } : {};
}

const isObject = (v: unknown): v is Payload => typeof v === "object" && v !== null && !Array.isArray(v);

const pad = (n: number, digits: number) => String(n).padStart(digits, "0");

/** The live version a write is based on. `revision` is the one the client
 *  read: if the item changed since, the write is refused (409, FIX-04). */
function current(doc: RemoteDoc | null, what: string, revision?: number): RemoteDoc {
  if (!doc) throw notFound(what);
  if (doc.deleted) {
    if (revision === undefined) throw notFound(what);
    throw new AppError(409, "deleted_elsewhere", `${what} was deleted elsewhere since you opened it.`);
  }
  if (revision !== undefined && doc.revision !== revision) throw staleWrite(doc);
  return doc;
}

async function liveProject(tx: DomainTx, projectId: string): Promise<Payload> {
  const doc = await tx.get("project", projectId);
  if (!doc || doc.deleted) throw notFound("Project");
  return doc.payload;
}

/** A key typed by hand: valid, never provisional, never used before in the
 *  project, not even by a deleted item (ADR-0010). */
async function checkManualKey(tx: DomainTx, entity: string, projectId: string, key: string, valid: boolean) {
  if (!valid || isProvisionalKey(key)) throw new AppError(400, "invalid_key", `Invalid key: ${key}.`);
  const use = await tx.keyUse(entity, projectId, key);
  if (use === "live") throw new AppError(409, "key_taken", `The key ${key} is already used in this project.`);
  if (use === "deleted") {
    throw new AppError(409, "key_retired", `The key ${key} belonged to a deleted item and is never reused.`);
  }
}

async function nextKey(tx: DomainTx, projectId: string, kind: KeyKind, prefix: string, digits: number) {
  return `${prefix}${pad(await tx.nextNumber(projectId, kind, prefix), digits)}`;
}

const now = () => timestamp();

export function createDomainService(store: DomainStore) {
  const run = store.tx.bind(store);

  /** Deletes a live item (a tombstone keeps its payload, so its key stays
   *  taken). A project delete cascades to its children (FIX-05). */
  const remove = (entity: string, what: string) => (userId: string, id: string, revision?: number) =>
    run(userId, async (tx) => {
      const doc = current(await tx.get(entity, id), what, revision);
      await tx.put(entity, id, doc.payload, doc, true);
    });

  const projects = {
    list: (userId: string) =>
      run(userId, async (tx) =>
        (await tx.list("project"))
          .map((d) => d.payload)
          .sort((a, b) => str(a, "name").localeCompare(str(b, "name"), undefined, { sensitivity: "accent" }))
          .map((p) => ({
            id: p.id,
            name: p.name,
            caseIdPrefix: p.caseIdPrefix,
            caseIdDigits: p.caseIdDigits,
            planExportHistory: p.planExportHistory === "revisions" ? "revisions" : "current",
            riskBandLow: typeof p.riskBandLow === "number" ? p.riskBandLow : 4,
            riskBandMedium: typeof p.riskBandMedium === "number" ? p.riskBandMedium : 12,
            updatedAt: p.updatedAt,
            revision: p.revision,
          })),
      ),
    get: (userId: string, id: string) =>
      run(userId, async (tx) => {
        const doc = await tx.get("project", id);
        return doc && !doc.deleted ? doc.payload : null;
      }),
    create: (userId: string, input: ProjectInput) =>
      run(userId, async (tx) => {
        const id = randomUUID();
        const at = now();
        const doc = await tx.put(
          "project",
          id,
          {
            id,
            // The workspace chosen in the selector (NC-13), else the personal.
            workspaceId: input.workspaceId ?? WORKSPACE,
            ownerId: userId,
            name: input.name,
            caseIdPrefix: input.caseIdPrefix?.trim() || DEFAULT_PREFIX,
            caseIdDigits: input.caseIdDigits ?? DEFAULT_DIGITS,
            planExportHistory: input.planExportHistory ?? "current",
            riskBandLow: input.riskBandLow ?? 4,
            riskBandMedium: input.riskBandMedium ?? 12,
            createdAt: at,
            updatedAt: at,
          },
          null,
        );
        return doc.payload;
      }),
    update: (userId: string, id: string, input: ProjectInput, revision?: number) =>
      run(userId, async (tx) => {
        const doc = current(await tx.get("project", id), "Project", revision);
        const next = await tx.put(
          "project",
          id,
          {
            ...doc.payload,
            name: input.name,
            caseIdPrefix: input.caseIdPrefix?.trim() || DEFAULT_PREFIX,
            caseIdDigits: input.caseIdDigits ?? DEFAULT_DIGITS,
            // A client that does not send it keeps the setting (PLN-02).
            planExportHistory: input.planExportHistory ?? doc.payload.planExportHistory ?? "current",
            // Absent keeps the project's bands (TRZ-04); the schema checks the pair.
            ...(input.riskBandLow !== undefined && input.riskBandMedium !== undefined
              ? { riskBandLow: input.riskBandLow, riskBandMedium: input.riskBandMedium }
              : {}),
            updatedAt: now(),
          },
          doc,
        );
        return next.payload;
      }),
    remove: remove("project", "Project"),
  };

  /** Plans are reachable through their live project only (FIX-08). Newest
   *  first. */
  async function livePlans(tx: DomainTx) {
    const live = new Set((await tx.list("project")).map((d) => d.entityId));
    return (await tx.list("test_plan"))
      .filter((d) => live.has(str(d.payload, "projectId")))
      .sort(newestFirst)
      .map((d) => d.payload);
  }

  /** A plan as a save stores it. The status and the review records come
   *  from the review flow (PLN-08, ADR-0049), never from the input: a new
   *  plan starts as draft, and a save keeps or moves them (`plan-review.ts`). */
  function planPayload(prev: Payload | null, input: TestPlanInput): Payload {
    const flow = prev
      ? planAfterSave(prev, input.title, input.version ?? undefined, input.data)
      : { ...planOnCreate(input.status ?? undefined, input.data), version: input.version ?? "1.0" };
    return {
      ...(prev ?? {}),
      title: input.title,
      version: flow.version,
      planDate: input.planDate ?? null,
      author: input.author,
      status: flow.status,
      data: flow.data,
      updatedAt: now(),
    };
  }

  /** A plan with its author (`createdBy`, PLN-08), or null. */
  async function withAuthor(tx: DomainTx, plan: Payload | undefined): Promise<Payload | null> {
    if (!plan) return null;
    return { ...plan, createdBy: (await planAuthor(tx, plan)) ?? "" };
  }

  /** Who created a plan: the actor of its «create» audit event, the web's
   *  or the desktop's (the plan document does not carry it, as the
   *  desktop's does not). */
  async function planAuthor(tx: DomainTx, plan: Payload): Promise<string | null> {
    const created = (
      await tx.list("audit_event", undefined, { where: { entity: "test_plan", entityId: str(plan, "id") } })
    )
      .map((d) => d.payload)
      .filter((e) => e.action === "create")
      .sort((a, b) => (str(a, "at") < str(b, "at") ? -1 : 1))[0];
    const actor = created ? str(created, "actor") : "";
    return actor ? actor.replace(/^user:/, "") : null;
  }

  const testPlans = {
    list: (userId: string) =>
      run(userId, async (tx) =>
        (await livePlans(tx)).map((p) => ({
          id: p.id,
          title: p.title,
          version: p.version,
          status: p.status,
          updatedAt: p.updatedAt,
          revision: p.revision,
        })),
      ),
    // With `createdBy`, its author in the review flow (PLN-08), as the
    // desktop's plan: the screen says who may approve it.
    get: (userId: string, id: string) =>
      run(userId, async (tx) => withAuthor(tx, (await livePlans(tx)).find((p) => p.id === id))),
    byProject: (userId: string, projectId: string) =>
      run(userId, async (tx) => withAuthor(tx, (await livePlans(tx)).find((p) => p.projectId === projectId))),
    create: (userId: string, input: TestPlanInput) =>
      run(userId, async (tx) => {
        await liveProject(tx, input.projectId);
        const id = randomUUID();
        const at = now();
        const base = { id, workspaceId: WORKSPACE, projectId: input.projectId, createdAt: at };
        const created = await tx.put("test_plan", id, { ...base, ...planPayload(null, input) }, null);
        return { ...created.payload, createdBy: userId };
      }),
    update: (userId: string, id: string, input: TestPlanInput, revision?: number) =>
      run(userId, async (tx) => {
        const doc = current(await tx.get("test_plan", id), "Test plan", revision);
        return withAuthor(tx, (await tx.put("test_plan", id, planPayload(doc.payload, input), doc)).payload);
      }),
    /** A review transition of the plan (PLN-08, ADR-0049), as a case's:
     *  the account is the session's; the name is recorded as sent. */
    review: (userId: string, id: string, input: CaseReviewInput, revision?: number) =>
      run(userId, async (tx) => {
        const doc = current(await tx.get("test_plan", id), "Test plan", revision);
        const project = await liveProject(tx, str(doc.payload, "projectId"));
        const next = await reviewTransition(
          doc.payload,
          { ...input, userId, at: new Date().toISOString(), revision: doc.revision + 1 },
          approverCheck(),
          {
            subject: "plan",
            // Where the plan is stored, not what its payload says.
            workspaceId: (await tx.workspaceOf("test_plan", id)) ?? (str(project, "workspaceId") || WORKSPACE),
            projectId: str(doc.payload, "projectId"),
            caseId: id,
            authorId: (await planAuthor(tx, doc.payload)) ?? userId,
          },
        );
        const stored = await tx.put(
          "test_plan",
          id,
          { ...doc.payload, status: next.status, data: next.data, updatedAt: now() },
          doc,
        );
        return withAuthor(tx, stored.payload);
      }),
    /** What the exported plan's «Historial de revisiones» is built from
     *  (PLN-02), read-only: the create and update audit events of one live
     *  plan of the user (the web's own and those the desktop pushed), oldest
     *  first. The web keeps no revision copies (SYNC-04b), so `revisions` is
     *  always empty and the history starts at the plan's first event. Null
     *  for a plan the user cannot see. */
    history: (userId: string, id: string) =>
      run(userId, async (tx) => {
        const plan = (await livePlans(tx)).find((p) => p.id === id);
        if (!plan) return null;
        const events = (await tx.list("audit_event", undefined, { where: { entity: "test_plan", entityId: id } }))
          .map((d) => d.payload)
          .filter((e) => e.action === "create" || e.action === "update")
          .map((e) => ({
            at: str(e, "at"),
            actor: str(e, "actor"),
            action: str(e, "action"),
            changes: parseChanges(e.changes),
          }))
          .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
        return { createdAt: str(plan, "createdAt"), createdBy: userId, events, revisions: [] };
      }),
    remove: remove("test_plan", "Test plan"),
  };

  /** The rules of a project's fields of `entity`, for a case save (or a
   *  defect save, FLD-03). */
  async function fieldRules(tx: DomainTx, projectId: string, entity = "test_case"): Promise<FieldRule[]> {
    return (await tx.list("custom_field", projectId))
      .map((d) => d.payload)
      .filter((p) => p.entity === entity)
      .map((p) => ({
        fieldKey: str(p, "fieldKey"),
        fieldType: str(p, "fieldType"),
        options: (Array.isArray(p.options) ? p.options : []) as FieldOption[],
        appliesToCaseTypes: Array.isArray(p.appliesToCaseTypes) ? (p.appliesToCaseTypes as string[]) : null,
        archived: typeof p.archivedAt === "string",
      }));
  }

  /** A defect's `data` with its custom values checked against the project's
   *  defect fields, like a case's (FLD-03, `custom_fields.rs::check_defect_values`). */
  async function defectData(tx: DomainTx, projectId: string, data: unknown, previous: unknown): Promise<unknown> {
    const checked = validateValues(await fieldRules(tx, projectId, "defect"), "standard", data, previous);
    if ("error" in checked) throw new AppError(400, "invalid_custom_value", checked.error);
    return checked.data;
  }

  /** A case as the desktop's `update_case` stores it (FLD-01): the case fields
   *  the input leaves out keep the stored values (a new case gets the
   *  defaults), an input `data` without `custom` keeps the stored one, the
   *  stash for read-only clients goes, and the values must fit their fields. */
  async function casePayload(tx: DomainTx, prev: Payload, input: TestCaseInput): Promise<Payload> {
    const isNew = !("revision" in prev);
    const caseType = input.caseType ?? (prev.caseType as string | undefined) ?? (isNew ? "standard" : null);
    const automationStatus =
      input.automationStatus ?? (prev.automationStatus as string | undefined) ?? (isNew ? "manual" : null);
    const data = normalizeNewCaseData(input.data) as Payload;
    delete data[CASE_FIELDS_STASH_KEY];
    // The copies of shared steps and datasets are the library's (CAS-01,
    // ADR-0055): rebuilt on every save, as on the desktop.
    await materializeCase(tx, str(prev, "projectId"), str(prev, "id"), data);
    const prevData = (prev.data ?? {}) as Payload;
    if (!("custom" in data) && prevData.custom !== undefined) data.custom = prevData.custom;
    const checked = validateValues(await fieldRules(tx, str(prev, "projectId")), caseType ?? "standard", data, prevData);
    if ("error" in checked) throw new AppError(400, "invalid_custom_value", checked.error);
    // The review flow (CAS-02, ADR-0047): a new case starts as draft (or
    // obsolete) without review records; a save keeps the stored status and
    // records, and a content change of a case in review or approved sends it
    // back to draft.
    const review = isNew
      ? {
          status: statusOnCreate(input.status),
          version: input.version ?? "1.0",
          data: stripReview(checked.data as Payload),
        }
      : afterSave(
          {
            status: str(prev, "status") || "draft",
            title: str(prev, "title"),
            version: str(prev, "version") || "1.0",
            data: prev.data,
          },
          input.title,
          input.version,
          checked.data as Payload,
        );
    return {
      ...prev,
      title: input.title,
      version: review.version,
      status: review.status,
      priority: input.priority ?? "medium",
      caseType,
      automationStatus,
      author: input.author,
      data: review.data,
      updatedAt: now(),
    };
  }

  /** A stored case as the desktop reads it: an older client's text steps get
   *  the ids every device derives for them (ADR-0011). */
  const withStableSteps = (p: Payload): Payload => ({
    ...p,
    data: normalizeCaseData(str(p, "id"), p.data).data,
  });

  /** Stores the revision document of a case version just written (DAT-02):
   *  the same document, under the same id, as the desktop's `revisions.rs`. */
  async function storeRevision(tx: DomainTx, userId: string, doc: RemoteDoc) {
    const p = doc.payload;
    const fields = {
      scenarioId: str(p, "scenarioId"),
      title: str(p, "title"),
      version: str(p, "version"),
      status: str(p, "status"),
      priority: str(p, "priority"),
      caseType: typeof p.caseType === "string" ? p.caseType : null,
      automationStatus: typeof p.automationStatus === "string" ? p.automationStatus : null,
      data: p.data ?? {},
    };
    const sha = contentSha256(revisionContent(fields));
    const id = revisionId(doc.entityId, doc.revision, sha);
    await tx.append("test_case_revision", id, {
      id,
      testCaseId: doc.entityId,
      projectId: p.projectId ?? null,
      workspaceId: p.workspaceId ?? null,
      revision: doc.revision,
      ...fields,
      contentSha256: sha,
      createdAt: now(),
      createdBy: userId,
      hlc: doc.hlc,
    });
    return id;
  }

  /** Who created each case of a project (CAS-02 with workspaces, TEN-01):
   *  the `createdBy` of its first revision, which the desktop and the web
   *  both write; the case document itself does not say. */
  async function authorsOf(tx: DomainTx, projectId: string, caseId?: string): Promise<Map<string, string>> {
    const revisions = await tx.list("test_case_revision", projectId, caseId ? { where: { testCaseId: caseId } } : {});
    const first = new Map<string, { revision: number; by: string }>();
    for (const r of revisions) {
      const id = str(r.payload, "testCaseId");
      const revision = num(r.payload, "revision");
      const by = str(r.payload, "createdBy");
      const seen = first.get(id);
      if (id && by && (!seen || revision < seen.revision)) first.set(id, { revision, by });
    }
    return new Map([...first].map(([id, v]) => [id, v.by]));
  }

  /** The author of one case (CAS-02): the payload's `createdBy` if it has
   *  one, else who wrote its first revision; `fallback` when neither says. */
  async function caseAuthor(tx: DomainTx, payload: Payload, id: string, fallback: string): Promise<string> {
    return str(payload, "createdBy") || (await authorsOf(tx, str(payload, "projectId"), id)).get(id) || fallback;
  }

  const testCases = {
    list: (userId: string, projectId: string) =>
      run(userId, async (tx) => {
        const project = await tx.get("project", projectId);
        if (!project || project.deleted) return [];
        const authors = await authorsOf(tx, projectId);
        return (await tx.list("test_case", projectId))
          .map((d) => withStableSteps(d.payload))
          .sort(byText("scenarioId"))
          .map((c) => ({
            id: c.id,
            scenarioId: c.scenarioId,
            title: c.title,
            status: c.status,
            priority: c.priority,
            gherkinLevel: str((c.data ?? {}) as Payload, "gherkinLevel") || "basic",
            caseType: typeof c.caseType === "string" ? c.caseType : null,
            automationStatus: typeof c.automationStatus === "string" ? c.automationStatus : null,
            custom: isObject((c.data as Payload | undefined)?.custom) ? (c.data as Payload).custom : {},
            aiPending: aiPending(c.data),
            requirementKeys: requirementKeys(c.data),
            traceability: str((c.data ?? {}) as Payload, "traceability"),
            // The review flow (CAS-02): who sent or approved it, and its author.
            review: (c.data as Payload | undefined)?.review ?? null,
            approval: (c.data as Payload | undefined)?.approval ?? null,
            createdBy: authors.get(str(c, "id")) ?? userId,
            updatedAt: c.updatedAt,
            revision: c.revision,
            // CAS-01: the dataset bound to its Examples, for «Añadir casos».
            ...withDataset(c.data),
          }));
      }),
    get: (userId: string, id: string) =>
      run(userId, async (tx) => {
        const doc = await tx.get("test_case", id);
        if (!doc || doc.deleted) return null;
        const project = await tx.get("project", str(doc.payload, "projectId"));
        // `createdBy`: the case's author in the review flow (CAS-02): who
        // wrote its first revision; the reader when that is unknown.
        if (!project || project.deleted) return null;
        const author = (await authorsOf(tx, str(doc.payload, "projectId"), id)).get(id);
        return { createdBy: author ?? userId, ...withStableSteps(doc.payload) };
      }),
    create: (userId: string, input: TestCaseInput) =>
      run(userId, async (tx) => {
        const project = await liveProject(tx, input.projectId);
        const typed = input.scenarioId?.trim();
        let scenarioId: string;
        if (typed) {
          await checkManualKey(tx, "test_case", input.projectId, typed, true);
          scenarioId = typed;
        } else {
          const prefix = str(project, "caseIdPrefix") || DEFAULT_PREFIX;
          scenarioId = await nextKey(tx, input.projectId, "case", prefix, num(project, "caseIdDigits") || DEFAULT_DIGITS);
        }
        const id = randomUUID();
        const base = {
          id,
          workspaceId: WORKSPACE,
          projectId: input.projectId,
          scenarioId,
          createdAt: now(),
        };
        const doc = await tx.put("test_case", id, await casePayload(tx, base, input), null);
        await storeRevision(tx, userId, doc);
        return { createdBy: userId, ...doc.payload };
      }),
    /** The scenario id is immutable: an update never changes it. */
    update: (userId: string, id: string, input: TestCaseInput, revision?: number) =>
      run(userId, async (tx) => {
        const doc = current(
          await tx.get("test_case", id),
          "Test case",
          revision,
        );
        const author = await caseAuthor(tx, doc.payload, id, userId);
        const next = await tx.put("test_case", id, await casePayload(tx, doc.payload, input), doc);
        await storeRevision(tx, userId, next);
        return { ...next.payload, createdBy: author };
      }),
    remove: remove("test_case", "Test case"),
    /** A review transition (CAS-02, ADR-0047): the account is the session's;
     *  the name is recorded as the client sends it. */
    review: (userId: string, id: string, input: CaseReviewInput, revision?: number) =>
      run(userId, async (tx) => {
        const doc = current(await tx.get("test_case", id), "Test case", revision);
        const project = await liveProject(tx, str(doc.payload, "projectId"));
        // Who wrote its first revision (TEN-01: a shared case has other
        // readers); the reader when that is unknown.
        const author = await caseAuthor(tx, doc.payload, id, userId);
        const next = await reviewTransition(
          doc.payload,
          { ...input, userId, at: new Date().toISOString(), revision: doc.revision + 1 },
          approverCheck(),
          {
            // Where the case is stored, not what its payload says.
            workspaceId: (await tx.workspaceOf("test_case", id)) ?? (str(project, "workspaceId") || WORKSPACE),
            projectId: str(doc.payload, "projectId"),
            caseId: id,
            authorId: author,
          },
        );
        const stored = await tx.put(
          "test_case",
          id,
          { ...doc.payload, status: next.status, data: next.data, updatedAt: now() },
          doc,
        );
        await storeRevision(tx, userId, stored);
        // The case's author, not the reviewer: the client tells the author
        // of «Pedir cambios» and «Aprobar» with it (FIX-41).
        return { ...withStableSteps(stored.payload), createdBy: author };
      }),
    /** The earlier state a reviewer compares the case with: the latest
     *  revision that was approved or sent to review (CAS-02). */
    reviewBase: (userId: string, id: string) =>
      run(userId, async (tx) => {
        const doc = await tx.get("test_case", id);
        if (!doc || doc.deleted) return null;
        const revisions = await tx.list("test_case_revision", undefined, { where: { testCaseId: id } });
        const base = revisions
          .map((d) => d.payload)
          .filter((p) => (p.status === "approved" || p.status === "reviewed") && num(p, "revision") < doc.revision)
          .sort((a, b) => num(b, "revision") - num(a, "revision"))[0];
        return base
          ? {
              id: base.id,
              revision: base.revision,
              title: base.title,
              version: base.version,
              status: base.status,
              priority: base.priority,
              caseType: base.caseType ?? null,
              automationStatus: base.automationStatus ?? null,
              data: normalizeCaseData(id, base.data).data,
              createdAt: base.createdAt,
            }
          : null;
      }),
  };

  // Suite baselines (CAS-02, ADR-0047): append-only documents, as the
  // desktop's `case_baselines` rows. Each item names the immutable revision
  // document of its case; reading a baseline resolves their content.
  type BaselineItem = { caseId: string; revisionId: string; revision: number; scenarioId: string; title: string; status: string };
  const summaryOf = (p: Payload) => ({
    id: str(p, "id"),
    projectId: str(p, "projectId"),
    name: str(p, "name"),
    description: str(p, "description"),
    scopeLabel: str(p, "scopeLabel"),
    approvedOnly: p.approvedOnly === true,
    createdBy: str(p, "createdBy"),
    createdAt: str(p, "createdAt"),
    itemCount: Array.isArray(p.items) ? p.items.length : 0,
  });
  const caseBaselines = {
    list: (userId: string, projectId: string) =>
      run(userId, async (tx) => {
        const project = await tx.get("project", projectId);
        if (!project || project.deleted) return [];
        return (await tx.list("case_baseline", projectId))
          .map((d) => summaryOf(d.payload))
          .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
      }),
    get: (userId: string, id: string) =>
      run(userId, async (tx) => {
        const doc = await tx.get("case_baseline", id);
        if (!doc || doc.deleted) return null;
        const items = (Array.isArray(doc.payload.items) ? doc.payload.items : []) as BaselineItem[];
        const resolved = [];
        for (const item of items) {
          const rev = (await tx.get("test_case_revision", item.revisionId))?.payload ?? {};
          resolved.push({
            ...item,
            version: str(rev, "version"),
            priority: str(rev, "priority"),
            data: normalizeCaseData(item.caseId, rev.data ?? {}).data,
          });
        }
        return { ...summaryOf(doc.payload), items: resolved };
      }),
    /** The project's live cases now, in the shape of a baseline. */
    current: (userId: string, projectId: string) =>
      run(userId, async (tx) => {
        const project = await tx.get("project", projectId);
        if (!project || project.deleted) return null;
        const items = (await tx.list("test_case", projectId))
          .map((d) => ({ doc: d, p: withStableSteps(d.payload) }))
          .sort((a, b) => byText("scenarioId")(a.p, b.p))
          .map(({ doc, p }) => ({
            caseId: doc.entityId,
            revisionId: "",
            revision: doc.revision,
            scenarioId: str(p, "scenarioId"),
            title: str(p, "title"),
            status: str(p, "status"),
            version: str(p, "version"),
            priority: str(p, "priority"),
            data: p.data ?? {},
          }));
        return {
          id: "",
          projectId,
          name: "",
          description: "",
          scopeLabel: "",
          approvedOnly: false,
          createdBy: userId,
          createdAt: "",
          itemCount: items.length,
          items,
        };
      }),
    create: (userId: string, input: CaseBaselineInput) =>
      run(userId, async (tx) => {
        const project = await liveProject(tx, input.projectId);
        const name = input.name.trim();
        if (!name) throw new AppError(400, "baseline_name_required", "A baseline needs a name.");
        const items: BaselineItem[] = [];
        for (const caseId of new Set(input.caseIds)) {
          const doc = await tx.get("test_case", caseId);
          if (!doc || doc.deleted || str(doc.payload, "projectId") !== input.projectId) continue;
          const status = str(doc.payload, "status") || "draft";
          if (input.approvedOnly && status !== "approved") continue;
          const revisionId = await storeRevision(tx, userId, doc);
          items.push({
            caseId,
            revisionId,
            revision: doc.revision,
            scenarioId: str(doc.payload, "scenarioId"),
            title: str(doc.payload, "title"),
            status,
          });
        }
        if (items.length === 0) throw new AppError(400, "baseline_empty", "No case to freeze.");
        items.sort((a, b) => (a.scenarioId < b.scenarioId ? -1 : a.scenarioId > b.scenarioId ? 1 : 0));
        const id = randomUUID();
        const payload = {
          id,
          projectId: input.projectId,
          workspaceId: str(project, "workspaceId") || WORKSPACE,
          name,
          description: input.description.trim(),
          scopeLabel: input.scopeLabel.trim(),
          approvedOnly: input.approvedOnly,
          createdBy: userId,
          createdAt: new Date().toISOString(),
          hlc: tx.stamp(),
          items,
        };
        await tx.append("case_baseline", id, payload);
        await tx.audit("create", "case_baseline", id, { name, cases: items.length });
        return { ...summaryOf(payload) };
      }),
  };

  const priorityOf = (p?: string) => (p && PRIORITIES.includes(p) ? p : "medium");

  /** `audit`: "folded" inside an import, which writes one event. */
  type Audit = { audit?: "event" | "folded" };

  async function insertRequirement(
    tx: DomainTx,
    projectId: string,
    input: Omit<RequirementInput, "projectId">,
    opts: Audit = {},
  ): Promise<RemoteDoc> {
    const typed = input.requirementKey?.trim();
    if (typed) await checkManualKey(tx, "requirement", projectId, typed, isValidKey(typed));
    const requirementKey = typed || (await nextKey(tx, projectId, "requirement", REQUIREMENT_PREFIX, REQUIREMENT_DIGITS));
    const id = randomUUID();
    const at = now();
    const payload = {
      id,
      workspaceId: WORKSPACE,
      projectId,
      requirementKey,
      title: input.title.trim(),
      description: input.description ?? "",
      priority: priorityOf(input.priority),
      // Risk (RUN-00, TRZ-04): not assessed unless the input carries it; an
      // update without it keeps it (`patchRequirement` spreads the payload).
      riskLikelihood: input.riskLikelihood ?? null,
      riskImpact: input.riskImpact ?? null,
      data: input.data ?? {},
      createdAt: at,
      updatedAt: at,
    };
    return tx.put("requirement", id, payload, null, false, opts);
  }

  /** The key is immutable: an update never changes it. */
  async function patchRequirement(
    tx: DomainTx,
    doc: RemoteDoc,
    input: Omit<RequirementInput, "projectId">,
    opts: Audit = {},
  ): Promise<RemoteDoc> {
    const payload = {
      ...doc.payload,
      title: input.title.trim(),
      description: input.description ?? "",
      priority: priorityOf(input.priority),
      ...(input.riskLikelihood !== undefined && { riskLikelihood: input.riskLikelihood }),
      ...(input.riskImpact !== undefined && { riskImpact: input.riskImpact }),
      ...(input.data !== undefined && { data: input.data }),
      updatedAt: now(),
    };
    return tx.put("requirement", doc.entityId, payload, doc, false, opts);
  }

  const FOLDED: Audit = { audit: "folded" };

  const requirements = {
    list: (userId: string, projectId: string) =>
      run(userId, async (tx) => {
        const project = await tx.get("project", projectId);
        if (!project || project.deleted) return [];
        return (await tx.list("requirement", projectId)).map((d) => d.payload).sort(byText("requirementKey"));
      }),
    get: (userId: string, id: string) =>
      run(userId, async (tx) => {
        const doc = await tx.get("requirement", id);
        return doc && !doc.deleted ? doc.payload : null;
      }),
    create: (userId: string, input: RequirementInput) =>
      run(userId, async (tx) => {
        await liveProject(tx, input.projectId);
        return (await insertRequirement(tx, input.projectId, input)).payload;
      }),
    update: (userId: string, id: string, input: RequirementInput, revision?: number) =>
      run(userId, async (tx) =>
        (await patchRequirement(tx, current(await tx.get("requirement", id), "Requirement", revision), input)).payload,
      ),
    remove: remove("requirement", "Requirement"),
    /** Upsert by key (`requirement.rs`): a row whose key a live requirement
     *  has updates it; a key of a deleted one is skipped and reported; the
     *  rest are created. All or nothing. */
    importRows: (userId: string, projectId: string, rows: RequirementImportRow[]) =>
      run(userId, async (tx) => {
        await liveProject(tx, projectId);
        const summary = { created: 0, updated: 0, skipped: [] as string[] };
        // The live requirements by key, read once and kept current as rows
        // update or create them (the import holds the user's write lock).
        const byKey = new Map((await tx.list("requirement", projectId)).map((d) => [str(d.payload, "requirementKey"), d]));
        for (const row of rows) {
          if (!row.title.trim()) continue;
          const key = row.requirementKey?.trim();
          const live = key ? byKey.get(key) : undefined;
          if (live) {
            byKey.set(key!, await patchRequirement(tx, live, row, FOLDED));
            summary.updated++;
          } else if (key && (await tx.keyUse("requirement", projectId, key)) === "deleted") {
            summary.skipped.push(key);
          } else {
            const created = await insertRequirement(tx, projectId, row, FOLDED);
            byKey.set(str(created.payload, "requirementKey"), created);
            summary.created++;
          }
        }
        // One event for the whole import (ADR-0015), with the desktop's counts
        // (`requirement.rs`).
        await tx.audit("import", "project", projectId, {
          entity: "requirement",
          format: "csv",
          rows: rows.length,
          created: summary.created,
          updated: summary.updated,
          skipped: summary.skipped.length,
        });
        return summary;
      }),
  };

  const byPosition = (a: RemoteDoc, b: RemoteDoc) =>
    num(a.payload, "position") - num(b.payload, "position") || byTime("createdAt")(a, b);

  /** Defects left the board for their own module (DEF-01, ADR-0016). */
  const refuseDefect = (kind: string) => {
    if (kind === "defect")
      throw new AppError(400, "defect_moved", "Defects live in the defects module; a card can no longer be one.");
  };

  const plannerCards = {
    list: (userId: string, projectId: string) =>
      run(userId, async (tx) => (await tx.list("planner_card", projectId)).sort(byPosition).map((d) => d.payload)),
    create: (userId: string, input: PlannerCardInput) =>
      run(userId, async (tx) => {
        refuseDefect(input.kind);
        await liveProject(tx, input.projectId);
        const status = input.status ?? "backlog";
        const column = (await tx.list("planner_card", input.projectId)).filter((d) => d.payload.status === status);
        const position = Math.max(-1, ...column.map((d) => num(d.payload, "position"))) + 1;
        const id = randomUUID();
        const at = now();
        const payload = {
          id,
          workspaceId: WORKSPACE,
          projectId: input.projectId,
          ownerId: userId,
          kind: input.kind,
          cardKey: null,
          title: input.title,
          status,
          priority: input.priority ?? "medium",
          position,
          data: input.data,
          createdAt: at,
          updatedAt: at,
        };
        return (await tx.put("planner_card", id, payload, null)).payload;
      }),
    update: (userId: string, id: string, input: PlannerCardInput, revision?: number) =>
      run(userId, async (tx) => {
        refuseDefect(input.kind);
        const doc = current(await tx.get("planner_card", id), "Card", revision);
        const payload = {
          ...doc.payload,
          kind: input.kind,
          title: input.title,
          priority: input.priority ?? "medium",
          data: input.data,
          updatedAt: now(),
        };
        return (await tx.put("planner_card", id, payload, doc)).payload;
      }),
    remove: remove("planner_card", "Card"),
    /** The order of a column after a drag: each card gets its index and the
     *  column's status (moves and reorders). Unknown ids are skipped. */
    reorder: (userId: string, status: string, ids: string[]) =>
      run(userId, async (tx) => {
        for (const [position, id] of ids.entries()) {
          const doc = await tx.get("planner_card", id);
          if (!doc || doc.deleted) continue;
          await tx.put("planner_card", id, { ...doc.payload, status, position, updatedAt: now() }, doc);
        }
      }),
  };

  /** A definition's editable part checked and completed, as
   *  `custom_fields.rs::check_definition`: options get missing ids. */
  function checkDefinition(fieldType: string, entity: string, input: CustomFieldInput): CustomFieldInput {
    const bad = (code: string) => new AppError(400, "invalid_custom_field", `custom_field.${code}`);
    const label = input.label.trim();
    if (!label || label.length > 100) throw bad("label");
    if ((input.description ?? "").length > 500) throw bad("description");
    let options: CustomFieldInput["options"] = [];
    if (fieldType === "select" || fieldType === "multi_select") {
      if (input.options.length === 0 || input.options.length > 100) throw bad("options");
      const used = new Set<string>();
      const labels = new Set<string>();
      options = input.options.map((o) => {
        const optionLabel = o.label.trim();
        if (!optionLabel || optionLabel.length > 100) throw bad("option_label");
        if (labels.has(optionLabel.toLowerCase())) throw bad("option_duplicate");
        labels.add(optionLabel.toLowerCase());
        let id = o.id;
        if (!id || used.has(id)) id = randomId(used);
        else used.add(id);
        return { id, label: optionLabel, archived: o.archived ?? false };
      });
    }
    const applies = input.appliesToCaseTypes ?? null;
    if (applies && (applies.length === 0 || applies.some((t) => !(CASE_TYPES as readonly string[]).includes(t))))
      throw bad("applies_to");
    // Only a test case has a case type (FLD-03, `custom_fields.rs::check_entity_scope`).
    if (applies && entity !== "test_case") throw bad("applies_to");
    const defaultValue = input.defaultValue ?? null;
    if (defaultValue !== null) {
      const code = validateValue(
        { fieldKey: input.fieldKey, fieldType, options, appliesToCaseTypes: null, archived: false },
        defaultValue,
      );
      if (code) throw bad(`default.${code}`);
    }
    return { ...input, label, options, appliesToCaseTypes: applies, defaultValue };
  }

  const fieldPayload = (prev: Payload, input: CustomFieldInput): Payload => ({
    ...prev,
    label: input.label,
    description: input.description ?? "",
    options: input.options,
    required: input.required,
    defaultValue: input.defaultValue ?? null,
    appliesToCaseTypes: input.appliesToCaseTypes ?? null,
    updatedAt: now(),
  });

  const liveField = async (tx: DomainTx, id: string, revision?: number) =>
    current(await tx.get("custom_field", id), "Custom field", revision);

  async function createField(tx: DomainTx, input: CustomFieldInput): Promise<RemoteDoc> {
    await liveProject(tx, input.projectId);
    const fieldKey = input.fieldKey.trim();
    if (!validKey(fieldKey)) throw new AppError(400, "invalid_custom_field", "custom_field.key");
    if (!(FIELD_TYPES as readonly string[]).includes(input.fieldType))
      throw new AppError(400, "invalid_custom_field", "custom_field.field_type");
    const checked = checkDefinition(input.fieldType, input.entity, { ...input, fieldKey });
    const id = fieldId(input.projectId, input.entity, fieldKey);
    // The deterministic id is the uniqueness: any document with it means the
    // key is taken (`custom_fields.rs`).
    if (await tx.get("custom_field", id)) throw new AppError(409, "key_taken", "custom_field.duplicate_key");
    const siblings = (await tx.list("custom_field", input.projectId)).filter((d) => d.payload.entity === input.entity);
    const position = Math.max(-1, ...siblings.map((d) => num(d.payload, "position"))) + 1;
    const at = now();
    const base = {
      id,
      workspaceId: WORKSPACE,
      projectId: input.projectId,
      entity: input.entity,
      fieldKey,
      fieldType: input.fieldType,
      position,
      archivedAt: null,
      createdAt: at,
    };
    return tx.put("custom_field", id, fieldPayload(base, checked), null);
  }

  const customFields = {
    list: (userId: string, projectId: string, entity: string) =>
      run(userId, async (tx) => {
        const project = await tx.get("project", projectId);
        if (!project || project.deleted) return [];
        return (await tx.list("custom_field", projectId))
          .filter((d) => d.payload.entity === entity)
          .sort((a, b) => num(a.payload, "position") - num(b.payload, "position") || byText("fieldKey")(a.payload, b.payload))
          .map((d) => d.payload);
      }),
    create: (userId: string, input: CustomFieldInput) =>
      run(userId, async (tx) => (await createField(tx, input)).payload),
    /** The key and the type never change; options left out stay, archived. */
    update: (userId: string, id: string, input: CustomFieldInput, revision?: number) =>
      run(userId, async (tx) => {
        const doc = await liveField(tx, id, revision);
        const p = doc.payload;
        if (input.fieldType !== p.fieldType) throw new AppError(400, "invalid_custom_field", "custom_field.type_immutable");
        if (input.fieldKey !== p.fieldKey) throw new AppError(400, "invalid_custom_field", "custom_field.key_immutable");
        const old = (Array.isArray(p.options) ? p.options : []) as FieldOption[];
        const options = [
          ...input.options,
          ...old.filter((o) => !input.options.some((n) => n.id === o.id)).map((o) => ({ ...o, archived: true })),
        ];
        const checked = checkDefinition(str(p, "fieldType"), str(p, "entity"), { ...input, options });
        return (await tx.put("custom_field", id, fieldPayload(p, checked), doc)).payload;
      }),
    archive: (userId: string, id: string, archived: boolean) =>
      run(userId, async (tx) => {
        const doc = await liveField(tx, id);
        if ((typeof doc.payload.archivedAt === "string") === archived) return doc.payload;
        const payload = { ...doc.payload, archivedAt: archived ? now() : null, updatedAt: now() };
        return (await tx.put("custom_field", id, payload, doc)).payload;
      }),
    /** The order of `ids`; fields left out keep their relative order after. */
    reorder: (userId: string, projectId: string, entity: string, ids: string[]) =>
      run(userId, async (tx) => {
        await liveProject(tx, projectId);
        const fields = (await tx.list("custom_field", projectId))
          .filter((d) => d.payload.entity === entity)
          .sort((a, b) => num(a.payload, "position") - num(b.payload, "position"));
        const ordered = [
          ...ids.map((id) => fields.find((f) => f.entityId === id)).filter((f): f is RemoteDoc => !!f),
          ...fields.filter((f) => !ids.includes(f.entityId)),
        ];
        for (const [position, f] of ordered.entries()) {
          if (num(f.payload, "position") === position) continue;
          await tx.put("custom_field", f.entityId, { ...f.payload, position, updatedAt: now() }, f);
        }
      }),
    /** «Copiar de otro proyecto» (ADR-0018): live, not archived fields the
     *  target does not have yet. */
    copy: (userId: string, fromProjectId: string, toProjectId: string, entity: string) =>
      run(userId, async (tx) => {
        await liveProject(tx, fromProjectId);
        await liveProject(tx, toProjectId);
        const summary = { copied: 0, skipped: [] as string[] };
        const source = (await tx.list("custom_field", fromProjectId))
          .filter((d) => d.payload.entity === entity && typeof d.payload.archivedAt !== "string")
          .sort((a, b) => num(a.payload, "position") - num(b.payload, "position"));
        for (const { payload: p } of source) {
          const key = str(p, "fieldKey");
          if (await tx.get("custom_field", fieldId(toProjectId, entity, key))) {
            summary.skipped.push(key);
            continue;
          }
          await createField(tx, {
            projectId: toProjectId,
            entity: entity as CustomFieldInput["entity"],
            fieldKey: key,
            label: str(p, "label"),
            description: str(p, "description"),
            fieldType: str(p, "fieldType"),
            options: (Array.isArray(p.options) ? p.options : []) as CustomFieldInput["options"],
            required: p.required === true,
            defaultValue: p.defaultValue ?? null,
            appliesToCaseTypes: Array.isArray(p.appliesToCaseTypes) ? (p.appliesToCaseTypes as string[]) : null,
          });
          summary.copied++;
        }
        return summary;
      }),
  };

  const liveDefect = async (tx: DomainTx, id: string, revision?: number) =>
    current(await tx.get("defect", id), "Defect", revision);

  const defectView = async (tx: DomainTx, doc: RemoteDoc) =>
    withLinks(await linkContext(tx, str(doc.payload, "projectId")), doc);

  /** Defects (DEF-01, `defects.rs`): the project's, newest first, with their
   *  links; created with the next DEF key; the fixed lifecycle on every status
   *  change; links with deterministic ids, folded into one event. */
  const defects = {
    list: (userId: string, projectId: string) =>
      run(userId, async (tx) => {
        await liveProject(tx, projectId);
        const ctx = await linkContext(tx, projectId);
        const docs = (await tx.list("defect", projectId)).sort((a, b) => byTime("createdAt")(b, a));
        return docs.map((d) => withLinks(ctx, d));
      }),
    get: (userId: string, id: string) => run(userId, async (tx) => defectView(tx, await liveDefect(tx, id))),
    create: (userId: string, input: DefectInput) =>
      run(userId, async (tx) => {
        await liveProject(tx, input.projectId);
        const status = input.status ?? "new";
        const resolution = checkStatus(status, status, input.resolution);
        for (const t of input.links ?? []) await checkTarget(tx, input.projectId, t);
        const id = newDefectId();
        const at = now();
        const payload = {
          id,
          workspaceId: WORKSPACE,
          projectId: input.projectId,
          defectKey: await nextKey(tx, input.projectId, "defect", DEFECT_PREFIX, DEFECT_DIGITS),
          ...editable(input),
          data: {
            ...((await defectData(tx, input.projectId, input.data, undefined)) as Payload),
            // Only the core writes the lifecycle (DOC-06).
            lifecycle: stampLifecycle(undefined, status, status, new Date().toISOString()),
          },
          status,
          resolution,
          reporter: userId,
          externalSyncedAt: null,
          createdAt: at,
          updatedAt: at,
        };
        const doc = await tx.put("defect", id, payload, null);
        for (const t of input.links ?? []) await putLink(tx, doc.payload, t, at);
        return defectView(tx, doc);
      }),
    update: (userId: string, id: string, input: DefectInput, revision?: number) =>
      run(userId, async (tx) => {
        const doc = await liveDefect(tx, id, revision);
        const from = str(doc.payload, "status");
        const status = input.status ?? from;
        const prevData = (doc.payload.data ?? {}) as Payload;
        const data = { ...((await defectData(tx, str(doc.payload, "projectId"), input.data, doc.payload.data)) as Payload) };
        // The lifecycle is the core's (DOC-06); `escaped` survives a client that does not know it.
        data.lifecycle = stampLifecycle(prevData.lifecycle, from, status, new Date().toISOString());
        if (data.escaped === undefined && prevData.escaped !== undefined) data.escaped = prevData.escaped;
        const payload = {
          ...doc.payload,
          ...editable(input),
          data,
          status,
          resolution: checkStatus(from, status, input.resolution),
          updatedAt: now(),
        };
        return defectView(tx, await tx.put("defect", id, payload, doc));
      }),
    transition: (userId: string, id: string, t: DefectTransition) =>
      run(userId, async (tx) => {
        const doc = await liveDefect(tx, id, t.revision);
        const from = str(doc.payload, "status");
        const resolution = checkStatus(from, t.status, t.resolution);
        const prevData = (doc.payload.data ?? {}) as Payload;
        const payload = {
          ...doc.payload,
          data: { ...prevData, lifecycle: stampLifecycle(prevData.lifecycle, from, t.status, new Date().toISOString()) },
          status: t.status,
          resolution,
          fixedInBuild: t.fixedInBuild?.trim() || doc.payload.fixedInBuild || null,
          updatedAt: now(),
        };
        return defectView(tx, await tx.put("defect", id, payload, doc));
      }),
    remove: (userId: string, id: string, revision?: number) =>
      run(userId, async (tx) => {
        const doc = await liveDefect(tx, id, revision);
        const links = (await tx.list("defect_link", str(doc.payload, "projectId"))).filter(
          (l) => str(l.payload, "defectId") === id,
        );
        for (const l of links) await dropLink(tx, l.entityId);
        await tx.put("defect", id, doc.payload, doc, true);
      }),
    link: (userId: string, id: string, target: LinkTargetInput, linked: boolean) =>
      run(userId, async (tx) => {
        const doc = await liveDefect(tx, id);
        const fact = { targetKind: target.targetKind, targetId: target.targetId };
        if (linked) {
          await checkTarget(tx, str(doc.payload, "projectId"), target);
          if (await putLink(tx, doc.payload, target, now())) await tx.audit("link", "defect", id, fact);
        } else if (await dropLink(tx, linkId(id, target.targetKind, target.targetId))) {
          await tx.audit("unlink", "defect", id, fact);
        }
        return defectView(tx, doc);
      }),
  };

  // The project library (CAS-01, ADR-0055). A change of an item saves again
  // each case that follows it: a normal case save, with the cause in its
  // audit event.
  const library = createLibraryService({
    run,
    liveProject,
    now,
    refreshCase: async (tx, userId, doc, cause) => {
      const p = doc.payload;
      const input: TestCaseInput = {
        projectId: str(p, "projectId"),
        title: str(p, "title"),
        version: str(p, "version") || undefined,
        priority: str(p, "priority") || undefined,
        author: str(p, "author"),
        data: (p.data ?? {}) as TestCaseInput["data"],
      };
      const next = await casePayload(tx, p, input);
      if (JSON.stringify(next.data) === JSON.stringify(p.data) && next.status === p.status) return false;
      const stored = await tx.put("test_case", doc.entityId, next, doc, false, { summary: cause });
      await storeRevision(tx, userId, stored);
      return true;
    },
  });

  return { projects, testPlans, testCases, caseBaselines, requirements, plannerCards, customFields, defects, library };
}

export type DomainService = ReturnType<typeof createDomainService>;
