import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { aliasOf, personName, useAuth } from "@modules/auth";
import { Alert } from "@shared/ui/Alert";
import { InfoTip } from "@shared/ui/InfoTip";
import { Select } from "@shared/ui/Select";
import { Switch } from "@shared/ui/Switch";
import { TabPanel, Tabs } from "@shared/ui/Tabs";
import { IntegrationsTab } from "@modules/integrations";
import { useSyncStatus } from "@modules/sync-offline";
import { isTauri } from "@shared/platform";
import { useToast } from "@shared/ui/Toast";
import { useConfirm } from "@shared/ui/useConfirm";
import { projectWorkspaces, workspacesApi, type Invitation, type Member } from "../api/workspacesApi";
import { openInvitations } from "../model/invitations";
import { can, ROLE_ORDER, type WorkspaceRole } from "../model/roles";
import { failureMessage } from "./failure";
import { InviteDialog } from "./InviteDialog";
import { useWorkspace } from "./workspaceContext";
import "./workspaces.css";

// A member by the official name, the alias below it (GLOSARIO, FIX-43).
const nameOf = (m: Member) => personName(m);

/** «Miembros y roles» (SYNC-07, boceto 2). Everyone sees the members; only a
 *  Test Manager changes roles, removes people and handles invitations. The
 *  server guards all of it (never without a Test Manager). The tab
 *  «Integraciones» holds the workspace's project tokens (INT-02, ADR-0052). */
export function WorkspaceMembersPage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { user } = useAuth();
  const { confirm, dialog } = useConfirm();
  const [params, setParams] = useSearchParams();
  // «Miembros» or «Integraciones» (INT-02, ADR-0052): `?tab=integrations`.
  const tab = params.get("tab") === "integrations" ? "integrations" : "members";
  const { workspaces, current, reload } = useWorkspace();
  const sync = useSyncStatus();
  const workspace = workspaces.find((w) => w.id === params.get("id")) ?? current;
  const manager = workspace?.kind === "shared" && can(workspace.role, "members.manage");
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [inviting, setInviting] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!workspace) return;
    try {
      setMembers(await workspacesApi.members(workspace.id));
    } catch {
      // Offline: what the last sync brought.
      setMembers(workspace.members);
    }
    if (manager) {
      try {
        setInvitations(openInvitations(await workspacesApi.invitations(workspace.id)));
      } catch {
        setInvitations([]);
      }
    }
  }, [workspace, manager]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!workspace) {
    return (
      <section className="ws-page">
        <div className="ws-page__top ui-backdrop">
          <h1 className="ws-page__title">{t("workspaces.switcher.members")}</h1>
          <p className="ws-muted">{t("workspaces.members.none")}</p>
        </div>
      </section>
    );
  }

  async function run(action: () => Promise<unknown>, done?: string) {
    setBusy(true);
    try {
      await action();
      if (done) toast(done, "success");
      await Promise.all([load(), reload()]);
    } catch (e) {
      toast(failureMessage(t, e), "error");
    } finally {
      setBusy(false);
    }
  }

  async function remove(m: Member) {
    const self = m.userId === user?.id;
    const ok = await confirm({
      title: self
        ? t("workspaces.members.leaveTitle", { workspace: workspace!.name })
        : t("workspaces.members.removeTitle", { name: nameOf(m) }),
      message: self
        ? t("workspaces.members.leaveConfirm")
        : t("workspaces.members.removeConfirm", { name: nameOf(m), workspace: workspace!.name }),
      confirmLabel: self ? t("workspaces.members.leave") : t("workspaces.members.remove"),
      danger: true,
    });
    if (!ok) return;
    await run(
      () => workspacesApi.removeMember(workspace!.id, m.userId),
      self ? undefined : t("workspaces.members.removed", { name: nameOf(m) }),
    );
  }

  /** «Eliminar workspace» (FIX-55): a Test Manager of a shared workspace,
   *  after confirming. The server refuses one with projects; on the desktop a
   *  project not synced yet counts too. The device's own copy goes at once
   *  (it was the person's choice, so no «you lost it» card follows); the
   *  other members lose it on their next sync. */
  async function deleteWorkspace() {
    const target = workspace!;
    const ok = await confirm({
      title: t("workspaces.delete.confirmTitle", { workspace: target.name }),
      message: t("workspaces.delete.confirm"),
      confirmLabel: t("workspaces.delete.confirmLabel"),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const local = await projectWorkspaces();
      if (Object.values(local).includes(target.id)) {
        toast(t("workspaces.errors.notEmpty"), "error");
        return;
      }
      await workspacesApi.remove(target.id);
      if (isTauri()) {
        await workspacesApi.dropCopy(target.id).catch(() => 0);
        sync?.runSync();
      }
      toast(t("workspaces.delete.done", { workspace: target.name }), "success");
      setParams(new URLSearchParams(), { replace: true });
      await reload();
    } catch (e) {
      toast(failureMessage(t, e), "error");
    } finally {
      setBusy(false);
    }
  }

  /** «Aprobación independiente» (PLN-08, ADR-0049): turning it off asks
   *  first. The desktop's copy follows with a sync. */
  async function setIndependent(enabled: boolean) {
    if (!enabled) {
      const ok = await confirm({
        title: t("workspaces.rules.disableTitle"),
        message: t("workspaces.rules.disableConfirm", { workspace: workspace!.name }),
        confirmLabel: t("workspaces.rules.disable"),
      });
      if (!ok) return;
    }
    await run(
      async () => {
        await workspacesApi.setIndependentApproval(workspace!.id, enabled);
        if (isTauri()) sync?.runSync();
      },
      t(enabled ? "workspaces.rules.enabled" : "workspaces.rules.disabled"),
    );
  }

  // Only active Test Managers count (SEC-12): a disabled one is not.
  const managers = (members ?? []).filter((m) => m.role === "test_manager" && !m.disabled).length;
  // The app's date format («20 nov 2026»), not «20/11/2026» (FIX-46).
  const date = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(new Date(iso)) : "";

  return (
    <section className="ws-page" aria-labelledby="ws-members-title">
      {/* Title and tabs share one band over the background photo (FIX-36). */}
      <div className="ws-page__top ui-backdrop">
      <header className="ws-page__head">
        <h1 id="ws-members-title" className="ws-page__title">
          {/* The workspace by name: the tabs say which part of it shows (FIX-46). */}
          {workspace.name}
        </h1>
        {manager && tab === "members" && (
          <button type="button" className="ui-btn ui-btn--primary" onClick={() => setInviting(true)} data-testid="members-invite">
            {t("workspaces.members.invite")}
          </button>
        )}
      </header>
      <Tabs
        label={t("workspaces.tabs.label")}
        variant="underline"
        idPrefix="ws-"
        items={[
          { id: "members", label: t("workspaces.tabs.members") },
          { id: "integrations", label: t("workspaces.tabs.integrations") },
        ]}
        value={tab}
        onChange={(id) => {
          const next = new URLSearchParams(params);
          if (id === "members") next.delete("tab");
          else next.set("tab", id);
          setParams(next, { replace: true });
        }}
      />
      </div>
      {tab === "integrations" ? (
        <TabPanel id="integrations" idPrefix="ws-" className="ws-panel">
          <IntegrationsTab workspace={workspace} manager={can(workspace.role, "token.manage")} />
        </TabPanel>
      ) : (
      <TabPanel id="members" idPrefix="ws-" className="ws-panel">
      {workspace.kind === "personal" && <Alert kind="info">{t("workspaces.members.personal")}</Alert>}

      <div className="ws-table-wrap ui-card">
      {workspace.kind === "shared" && !manager && <p className="ws-muted">{t("workspaces.members.readOnly")}</p>}
        <table className="ws-table">
          <thead>
            <tr>
              <th scope="col">{t("workspaces.members.person")}</th>
              <th scope="col">{t("workspaces.members.email")}</th>
              <th scope="col">{t("workspaces.members.role")}</th>
              <th scope="col">{t("workspaces.members.since")}</th>
              {workspace.kind === "shared" && <th scope="col">{t("workspaces.members.actions")}</th>}
            </tr>
          </thead>
          <tbody>
            {(members ?? []).map((m) => {
              const self = m.userId === user?.id;
              const lastManager = m.role === "test_manager" && managers <= 1;
              return (
                <tr key={m.userId} data-testid={`member-${m.userId}`} data-email={m.email}>
                  <td>
                    {nameOf(m)} {self && <span className="ui-badge">{t("workspaces.members.you")}</span>}
                    {aliasOf(m) && (
                      <small className="ws-member__alias" data-testid={`member-alias-${m.userId}`}>
                        {aliasOf(m)}
                      </small>
                    )}
                    {m.disabled && (
                      <span className="ui-badge" title={t("workspaces.members.disabledHint")}>
                        {t("workspaces.members.disabled")}
                      </span>
                    )}
                  </td>
                  <td>{m.email}</td>
                  <td>
                    {manager ? (
                      <Select<WorkspaceRole>
                        aria-label={t("workspaces.members.role")}
                        data-testid={`member-role-${m.email}`}
                        value={m.role}
                        disabled={busy || lastManager}
                        title={lastManager ? t("workspaces.members.lastManager") : undefined}
                        onChange={(role) =>
                          void run(
                            () => workspacesApi.setRole(workspace.id, m.userId, role),
                            t("workspaces.members.roleChanged", { name: nameOf(m), role: t(`workspaces.roles.${role}`) }),
                          )
                        }
                        options={ROLE_ORDER.map((r) => ({ value: r, label: t(`workspaces.roles.${r}`) }))}
                      />
                    ) : (
                      t(`workspaces.roles.${m.role}`)
                    )}
                  </td>
                  <td>{date(m.addedAt)}</td>
                  {workspace.kind === "shared" && (
                    <td>
                      {(manager || self) && (
                        <button
                          type="button"
                          className="ui-btn ui-btn--small ui-btn--danger"
                          disabled={busy || lastManager}
                          title={lastManager ? t("workspaces.members.lastManager") : undefined}
                          onClick={() => void remove(m)}
                          data-testid={`member-${self ? "leave" : "remove"}-${m.email}`}
                        >
                          {self ? t("workspaces.members.leave") : t("workspaces.members.remove")}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <section className="ws-section" aria-labelledby="ws-rules" data-testid="workspace-rules">
        {/* The rule's explanation is help behind «?», never a standing
            paragraph (FIX-46); the switch is still described by it. */}
        <div className="ws-section__titleline">
          <h2 id="ws-rules" className="ws-section__title">
            {t("workspaces.rules.title")}
          </h2>
          <InfoTip id="ws-rule-hint" label={t("workspaces.rules.title")}>
            {t(workspace.kind === "personal" ? "workspaces.rules.personalHint" : "workspaces.rules.independentHint")}
          </InfoTip>
        </div>
        <div className="ws-rule">
          <Switch
            label={t("workspaces.rules.independent")}
            checked={workspace.kind === "shared" && workspace.independentApproval === true}
            disabled={busy || !manager}
            title={
              workspace.kind === "personal"
                ? t("workspaces.rules.personalLocked")
                : !manager
                  ? t("workspaces.rules.onlyManager")
                  : undefined
            }
            describedBy="ws-rule-hint"
            testId="workspace-independent-approval"
            onChange={(on) => void setIndependent(on)}
          />
        </div>
      </section>

      {manager && (
        <section className="ws-section" aria-labelledby="ws-invitations">
          <h2 id="ws-invitations" className="ws-section__title">
            {t("workspaces.members.invitations")}
          </h2>
          {invitations.length === 0 ? (
            <p className="ws-muted">{t("workspaces.members.noInvitations")}</p>
          ) : (
            <div className="ws-table-wrap">
              <table className="ws-table">
                <thead>
                  <tr>
                    <th scope="col">{t("workspaces.members.invFor")}</th>
                    <th scope="col">{t("workspaces.members.role")}</th>
                    <th scope="col">{t("workspaces.members.expires")}</th>
                    <th scope="col">{t("workspaces.members.status")}</th>
                    <th scope="col">{t("workspaces.members.actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {invitations.map((inv) => (
                    <tr key={inv.id}>
                      <td>
                        {inv.invitee ? (
                          <>
                            {inv.invitee.name}
                            {/* NC-12: told in Pharos, accepts without a code. */}
                            <span className="ui-badge ws-badge--account">{t("workspaces.invite.inPharos")}</span>
                          </>
                        ) : (
                          (inv.note ?? <span className="ws-muted">{t("workspaces.members.noNote")}</span>)
                        )}
                      </td>
                      <td>{t(`workspaces.roles.${inv.role}`)}</td>
                      <td>{date(inv.expiresAt)}</td>
                      <td>
                        <span className={`ui-badge ws-status--${inv.status}`}>{t(`workspaces.members.statuses.${inv.status}`)}</span>
                      </td>
                      <td>
                        {inv.status === "pending" && (
                          <button
                            type="button"
                            className="ui-btn ui-btn--small"
                            disabled={busy}
                            onClick={() => void run(() => workspacesApi.revokeInvitation(workspace.id, inv.id))}
                          >
                            {t("workspaces.members.revoke")}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <details className="ws-section">
        <summary>{t("workspaces.members.roles")}</summary>
        <dl className="ws-roles">
          {ROLE_ORDER.map((r) => (
            <div key={r}>
              <dt>{t(`workspaces.roles.${r}`)}</dt>
              <dd>{t(`workspaces.roleHints.${r}`)}</dd>
            </div>
          ))}
        </dl>
      </details>

      {manager && (
        <section className="ws-section" aria-labelledby="ws-delete" data-testid="workspace-delete-section">
          <h2 id="ws-delete" className="ws-section__title">
            {t("workspaces.delete.title")}
          </h2>
          <p className="ws-muted" id="ws-delete-hint">
            {t("workspaces.delete.hint")}
          </p>
          <div>
            <button
              type="button"
              className="ui-btn ui-btn--danger"
              disabled={busy}
              aria-describedby="ws-delete-hint"
              onClick={() => void deleteWorkspace()}
              data-testid="workspace-delete"
            >
              {t("workspaces.delete.action")}
            </button>
          </div>
        </section>
      )}
      </TabPanel>
      )}

      {inviting && (
        <InviteDialog
          workspaceId={workspace.id}
          workspaceName={workspace.name}
          onCancel={() => setInviting(false)}
          onDone={() => {
            setInviting(false);
            void load();
          }}
        />
      )}
      {dialog}
    </section>
  );
}
