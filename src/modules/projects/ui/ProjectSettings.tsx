import { useCallback, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { Archive, Check, Download, Share2, Trash2, Users } from "lucide-react";
import { ShareProjectDialog, can, useWorkspace } from "@modules/workspaces";
import { projectCaseCount } from "@modules/test-cases";
import { projectHasPlan } from "@modules/test-plan";
import { projectCardCount } from "@modules/planner";
import { requirementApi } from "@modules/traceability";
import { isTauri } from "@shared/platform";
import { ConfirmDialog } from "@shared/ui/ConfirmDialog";
import { ErrorSummary } from "@shared/ui/FormField";
import { useSaveGuard } from "@shared/ui/fieldProps";
import { required } from "@shared/validation";
import { useToast } from "@shared/ui/Toast";
import { useAuth } from "@modules/auth";
import { CustomFieldsCard } from "@modules/custom-fields";
import { ConfigurationsCard } from "@modules/cycles";
import { projectApi } from "../api/projectApi";
import { deleteConfirmWord } from "../model/projectTable";
import { prefixIssue, type PrefixOwner } from "../model/prefix";
import type { PlanExportHistory, Project } from "../model/types";
import { useProjectExport } from "./useProjectExport";
import { ProjectGeneralFields } from "./ProjectGeneralFields";
import { RiskBandsCard } from "./RiskBandsCard";
import "@shared/ui/headerActions.css";
import "./Projects.css";


const HISTORY_MODES: PlanExportHistory[] = ["current", "revisions"];

/** «Historial en el plan exportado» (PLN-02): what the plan's .xlsx and
 *  .pdf show of its history, from the wizard and in the ZIP. Saved on change,
 *  with the project's saved name and numbering (not the General card's
 *  unsaved edits). */
function PlanHistoryCard({ project, onSaved }: { project: Project; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const id = useId();
  const [mode, setMode] = useState<PlanExportHistory>(project.planExportHistory ?? "current");
  const [saving, setSaving] = useState(false);

  async function choose(next: PlanExportHistory) {
    const previous = mode;
    setMode(next);
    setSaving(true);
    try {
      await projectApi.update(project.id, {
        ownerId: project.ownerId,
        name: project.name,
        caseIdPrefix: project.caseIdPrefix,
        caseIdDigits: project.caseIdDigits,
        planExportHistory: next,
      });
      toast(t("projects.settings.planHistorySaved"));
      onSaved();
    } catch {
      setMode(previous);
      toast(t("projects.settings.planHistoryFailed"), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="pj-card-box" aria-labelledby={`${id}-title`}>
      <div className="pj-card-box__head">
        <h2 id={`${id}-title`} className="pj-section-title">
          {t("projects.settings.planHistory")}
        </h2>
        <p className="pj-card-box__desc">{t("projects.settings.planHistoryDesc")}</p>
      </div>
      <fieldset className="pj-choice" disabled={saving}>
        <legend className="sr-only">{t("projects.settings.planHistory")}</legend>
        {HISTORY_MODES.map((m) => (
          <label key={m} className="pj-choice__option">
            <input
              type="radio"
              name={`${id}-mode`}
              value={m}
              checked={mode === m}
              aria-describedby={`${id}-${m}`}
              onChange={() => void choose(m)}
            />
            <span className="pj-choice__text">
              <span className="pj-choice__label">{t(`testPlan.historyMode.${m}`)}</span>
              <span id={`${id}-${m}`} className="pj-choice__desc">
                {t(`projects.settings.planHistoryDesc_${m}`)}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
    </section>
  );
}

/** «Workspace» (NC-13): where the project lives and, for a personal one, the
 *  way to share it with the team, here as well as in the list's «⋯». */
function WorkspaceCard({ project, onSaved }: { project: Project; onSaved: () => void }) {
  const { t } = useTranslation();
  const { available, workspaces } = useWorkspace();
  const [sharing, setSharing] = useState(false);
  if (!available) return null;
  const home = workspaces.find((w) => w.id === project.workspaceId);
  // A project still in this device's own workspace is the personal one's.
  const personal = !home || home.kind === "personal";
  const canShare = personal && workspaces.some((w) => w.kind === "shared" && can(w.role, "members.manage"));
  return (
    <section className="pj-card-box pj-card-box--row" aria-labelledby="pj-workspace-title">
      <span className="pj-card-box__icon" aria-hidden="true">
        <Users size={18} />
      </span>
      <div className="pj-card-box__text">
        <h2 id="pj-workspace-title" className="pj-section-title">
          {t("projects.settings.workspace")}
        </h2>
        <p className="pj-card-box__desc" data-testid="project-workspace">
          {personal
            ? t("projects.settings.workspacePersonal")
            : t("projects.settings.workspaceIn", { workspace: home.name })}
        </p>
      </div>
      {canShare && (
        <button type="button" className="header-action" onClick={() => setSharing(true)} data-testid="settings-share">
          <Share2 size={16} aria-hidden="true" />
          <span className="header-action__label">{t("workspaces.share.action")}</span>
        </button>
      )}
      {sharing && (
        <ShareProjectDialog
          projectId={project.id}
          projectName={project.name}
          onCancel={() => setSharing(false)}
          onDone={() => {
            setSharing(false);
            onSaved();
          }}
        />
      )}
    </section>
  );
}

interface LossSummary {
  plans: number;
  cases: number;
  requirements: number;
  cards: number;
}

/** Ajustes del proyecto (ScrAjustesProyecto): General (name and case
 *  numbering), «Campos personalizados» (FLD-01), «Bandas de riesgo» (TRZ-04), «Exportar proyecto (ZIP)»
 *  and «Eliminar proyecto». */
export function ProjectSettings({ project, onSaved }: { project: Project; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { user } = useAuth();
  const owner = user?.id ?? "";
  const navigate = useNavigate();
  const { exportProject, busy, progressModal } = useProjectExport();
  const [name, setName] = useState(project.name);
  const [prefix, setPrefix] = useState(project.caseIdPrefix);
  const [digits, setDigits] = useState(project.caseIdDigits);
  const [saving, setSaving] = useState(false);
  const nameIssue = required(name);
  // NC-030: a changed prefix may not overlap another project's (an old
  // overlap, such as two «ATS_», does not block saving a new name).
  const [others, setOthers] = useState<PrefixOwner[]>([]);
  useEffect(() => {
    let live = true;
    void projectApi
      .list(owner)
      .then((list) => live && setOthers(list))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [owner]);
  const prefixProblem =
    prefix.trim() === project.caseIdPrefix ? null : prefixIssue(prefix, others, project.id);
  const { guard, showSummary, attempted, summaryRef } = useSaveGuard(nameIssue !== null || prefixProblem !== null);
  const [loss, setLoss] = useState<LossSummary | null>(null);
  const [confirming, setConfirming] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await projectApi.update(project.id, {
        ownerId: project.ownerId,
        name: name.trim(),
        caseIdPrefix: prefix.trim(),
        caseIdDigits: digits,
      });
      toast(t("projects.savedToast"));
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  /** Counts what the deletion takes with it, then asks. */
  async function askDelete() {
    try {
      const [plan, cases, requirements, cards] = await Promise.all([
        projectHasPlan(project.id, owner),
        projectCaseCount(project.id, owner),
        requirementApi.list(project.id, owner),
        projectCardCount(project.id, owner),
      ]);
      setLoss({ plans: plan ? 1 : 0, cases, requirements: requirements.length, cards });
      setConfirming(true);
    } catch {
      toast(t("projects.settings.deleteCheckFailed"), "error");
    }
  }

  async function remove() {
    setConfirming(false);
    try {
      await projectApi.remove(project.id, owner);
    } catch {
      toast(t("projects.settings.deleteFailed", { name: project.name }), "error");
      return;
    }
    toast(t("projects.settings.deletedToast", { name: project.name }));
    navigate("/projects", { replace: true });
  }

  const loadProjects = useCallback(() => projectApi.list(owner), [owner]);

  const word = deleteConfirmWord(project);

  return (
    <div className="pj-settings">
      <section className="pj-card-box" aria-labelledby="pj-general-title">
        <div className="pj-card-box__head">
          <h2 id="pj-general-title" className="pj-section-title">
            {t("projects.settings.general")}
          </h2>
          <p className="pj-card-box__desc">{t("projects.settings.generalDesc")}</p>
        </div>
        <ProjectGeneralFields
          idPrefix="pj"
          name={name}
          onName={setName}
          prefix={prefix}
          onPrefix={setPrefix}
          digits={digits}
          onDigits={setDigits}
          nameIssue={attempted ? nameIssue : null}
          prefixIssue={prefixProblem}
        />
        {showSummary && (nameIssue || prefixProblem) && (
          <ErrorSummary
            ref={summaryRef}
            items={[
              ...(nameIssue ? [{ label: t("projects.name"), issue: nameIssue, fieldId: "pj-name" }] : []),
              ...(prefixProblem ? [{ label: t("projects.caseIdPrefix"), issue: prefixProblem, fieldId: "pj-prefix" }] : []),
            ]}
          />
        )}
        <div className="pj-settings__save">
          <button
            type="button"
            className="pj-primary"
            onClick={() => guard(() => void save())}
            disabled={saving}
          >
            <Check size={16} aria-hidden="true" />
            {saving ? t("projects.saving") : t("projects.save")}
          </button>
        </div>
      </section>

      <CustomFieldsCard
        projectId={project.id}
        userId={owner}
        loadProjects={loadProjects}
      />

      <ConfigurationsCard projectId={project.id} userId={owner} />

      <RiskBandsCard project={project} onSaved={onSaved} />

      <PlanHistoryCard project={project} onSaved={onSaved} />

      <WorkspaceCard project={project} onSaved={onSaved} />

      <section className="pj-card-box pj-card-box--row" aria-labelledby="pj-export-title">
        <span className="pj-card-box__icon" aria-hidden="true">
          <Archive size={18} />
        </span>
        <div className="pj-card-box__text">
          <h2 id="pj-export-title" className="pj-section-title">
            {t("projects.exportProject")}
          </h2>
          <p className="pj-card-box__desc">{t("projects.settings.exportDesc")}</p>
        </div>
        <button
          type="button"
          className="header-action"
          disabled={busy}
          onClick={() => void exportProject(project)}
        >
          <Download size={16} aria-hidden="true" />
          <span className="header-action__label">{t("projects.settings.exportZip")}</span>
        </button>
      </section>

      <section
        className="pj-card-box pj-card-box--row pj-card-box--danger"
        aria-labelledby="pj-delete-title"
      >
        <span className="pj-card-box__icon" aria-hidden="true">
          <Trash2 size={18} />
        </span>
        <div className="pj-card-box__text">
          <h2 id="pj-delete-title" className="pj-section-title">
            {t("projects.deleteTitle")}
          </h2>
          <p className="pj-card-box__desc">
            {t(isTauri() ? "projects.deleteWarning" : "projects.deleteWarningWeb", { name: project.name })}
          </p>
        </div>
        <button type="button" className="pj-danger" onClick={() => void askDelete()}>
          <Trash2 size={16} aria-hidden="true" />
          <span className="header-action__label">{t("projects.deleteTitle")}</span>
        </button>
      </section>

      {confirming && loss && (
        <ConfirmDialog
          variant="destructive"
          title={t("projects.deleteTitle")}
          message={t(isTauri() ? "projects.deleteWarning" : "projects.deleteWarningWeb", { name: project.name })}
          confirmLabel={t("projects.deleteConfirm")}
          confirmText={word}
          onConfirm={() => void remove()}
          onCancel={() => setConfirming(false)}
        >
          <ul className="pj-loss" aria-label={t("projects.settings.lossLabel")}>
            <li>{t("projects.settings.lossPlans", { count: loss.plans })}</li>
            <li>{t("projects.settings.lossCases", { count: loss.cases })}</li>
            <li>{t("projects.settings.lossRequirements", { count: loss.requirements })}</li>
            <li>{t("projects.settings.lossCards", { count: loss.cards })}</li>
          </ul>
        </ConfirmDialog>
      )}
      {progressModal}
    </div>
  );
}
