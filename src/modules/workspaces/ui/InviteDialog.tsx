import { useCallback, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useServerInfo } from "@modules/server-picker";
import { Dialog } from "@shared/ui/Dialog";
import { FormField } from "@shared/ui/FormField";
import { Select } from "@shared/ui/Select";
import { useToast } from "@shared/ui/Toast";
import { workspacesApi, type BatchItem, type ExpiryDays, type InviteePerson } from "../api/workspacesApi";
import { ROLE_ORDER, type WorkspaceRole } from "../model/roles";
import { failureMessage } from "./failure";
import { PeopleField, type Person } from "./PeopleField";
import "@shared/ui/ConfirmDialog.css";
import "./workspaces.css";

const EXPIRY: ExpiryDays[] = [1, 7, 30];

/** True for a server without «Invitar a varias personas» (before NC-12). */
const notThere = (e: unknown) => !!e && typeof e === "object" && "status" in e && (e as { status: number }).status === 404;

/** «Invitar» (SYNC-07; NC-11, NC-12, docs/bocetos/0.6.0-invitaciones.html):
 *  a role and the people, all at once. An account of the server gets the
 *  invitation in Pharos and accepts it there, without a code; anyone else
 *  gets their own one-time code, shown once (the server keeps its hash) with
 *  the server's address and a «Copiar» each. With nobody named, one code for
 *  whoever gets it, as before. No e-mail is sent. */
export function InviteDialog({
  workspaceId,
  workspaceName,
  onDone,
  onCancel,
}: {
  workspaceId: string;
  workspaceName: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const id = useId();
  const { info } = useServerInfo();
  const [role, setRole] = useState<WorkspaceRole>("test_analyst");
  const [people, setPeople] = useState<Person[]>([]);
  const [text, setText] = useState("");
  const [expires, setExpires] = useState<ExpiryDays>(7);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<BatchItem[] | null>(null);

  const search = useCallback((q: string) => workspacesApi.searchInvitees(workspaceId, q), [workspaceId]);

  // What is still typed counts as one more person.
  const typed = text.trim().replace(/,+$/, "").trim();
  const all: Person[] = typed && !people.some((p) => p.kind === "text" && p.text.toLowerCase() === typed.toLowerCase())
    ? [...people, { kind: "text", text: typed }]
    : people;

  async function create() {
    setBusy(true);
    const wire: InviteePerson[] = all.map((p) => (p.kind === "account" ? { userId: p.invitee.userId } : { text: p.text }));
    try {
      try {
        setCreated(await workspacesApi.inviteMany(workspaceId, { role, expiresInDays: expires, people: wire }));
      } catch (e) {
        // A server before NC-12: one code per person, the old way.
        if (!notThere(e) || all.some((p) => p.kind === "account")) throw e;
        const texts = all.length ? all.map((p) => (p.kind === "text" ? p.text : "")) : [""];
        const out: BatchItem[] = [];
        for (const note of texts) {
          const inv = await workspacesApi.invite(workspaceId, { role, ...(note ? { note } : {}), expiresInDays: expires });
          out.push({ ...inv, outcome: "code" });
        }
        setCreated(out);
      }
    } catch (e) {
      toast(failureMessage(t, e), "error");
    } finally {
      setBusy(false);
    }
  }

  async function copy(code: string, at: string) {
    try {
      await navigator.clipboard.writeText(t("workspaces.invite.text", { name: workspaceName, url: info.origin, code }));
      toast(t("workspaces.invite.copied"), "success");
    } catch {
      document.getElementById(at)?.focus();
    }
  }

  if (created) {
    const codes = created.filter((c) => c.outcome === "code");
    const first = created.find((c) => c.outcome !== "already_member");
    const date = first
      ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(new Date(first.expiresAt))
      : "";
    return (
      <Dialog labelledBy={`${id}-done`} describedBy={`${id}-hint`} onClose={onDone}>
        <h3 id={`${id}-done`} className="cd__title">
          {t("workspaces.invite.createdTitle", { count: created.length })}
        </h3>
        <p id={`${id}-hint`} className="cd__msg">
          {codes.length ? t("workspaces.invite.createdHint", { date, count: codes.length }) : t("workspaces.invite.directHint")}
        </p>
        <ul className="ws-results" data-testid="invite-results">
          {created.map((item, i) => {
            const at = `${id}-code-${i}`;
            if (item.outcome === "already_member") {
              return (
                <li key={`m-${item.invitee.userId}`} className="ws-result" data-testid="invite-result" data-outcome={item.outcome}>
                  <span className="ws-result__head">
                    <strong>{item.invitee.name}</strong>
                    <span className="ui-badge">{t("workspaces.invite.alreadyMember")}</span>
                  </span>
                </li>
              );
            }
            if (item.outcome === "invited") {
              return (
                <li key={item.id} className="ws-result" data-testid="invite-result" data-outcome={item.outcome}>
                  <span className="ws-result__head">
                    <strong>{item.invitee?.name ?? item.note}</strong>
                    <span className="ui-badge ws-badge--account">{t("workspaces.invite.inPharos")}</span>
                  </span>
                  <span className="tp__muted">{t("workspaces.invite.toldInPharos")}</span>
                </li>
              );
            }
            return (
              <li key={item.id} className="ws-result" data-testid="invite-result" data-outcome={item.outcome}>
                <span className="ws-result__head">
                  <strong>{item.note || t("workspaces.invite.anyone")}</strong>
                  <button
                    type="button"
                    className="ui-btn ui-btn--small"
                    onClick={() => void copy(item.code, at)}
                    aria-label={t("workspaces.invite.copyFor", { name: item.note || t("workspaces.invite.anyone") })}
                    data-testid="invite-copy"
                  >
                    {t("workspaces.invite.copy")}
                  </button>
                </span>
                <p
                  className="ws-code"
                  id={at}
                  tabIndex={-1}
                  aria-label={t("workspaces.invite.codeLabel")}
                  data-testid="invite-code"
                >
                  {item.code}
                </p>
              </li>
            );
          })}
        </ul>
        {codes.length > 0 && (
          <>
            <p className="tp__muted">{t("workspaces.invite.server", { url: info.origin })}</p>
            <p className="tp__muted">{t("workspaces.invite.once")}</p>
          </>
        )}
        <div className="cd__actions">
          <button type="button" className="cd__confirm" onClick={onDone} data-testid="invite-close">
            {t("common.close")}
          </button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog labelledBy={`${id}-title`} onClose={onCancel} dismissable={!busy}>
      <h3 id={`${id}-title`} className="cd__title">
        {t("workspaces.invite.title", { name: workspaceName })}
      </h3>
      <FormField label={t("workspaces.invite.role")} hint={t(`workspaces.roleHints.${role}`)}>
        {(p) => (
          <Select<WorkspaceRole>
            id={p.id}
            aria-describedby={p["aria-describedby"]}
            value={role}
            onChange={setRole}
            options={ROLE_ORDER.map((r) => ({ value: r, label: t(`workspaces.roles.${r}`) }))}
            data-testid="invite-role"
          />
        )}
      </FormField>
      <FormField label={t("workspaces.invite.note")} hint={t("workspaces.invite.noteHint")}>
        {(p) => (
          <PeopleField
            id={p.id}
            describedBy={p["aria-describedby"]}
            people={people}
            onChange={setPeople}
            text={text}
            onText={setText}
            search={search}
            disabled={busy}
          />
        )}
      </FormField>
      <FormField label={t("workspaces.invite.expires")}>
        {(p) => (
          <Select<string>
            id={p.id}
            value={String(expires)}
            onChange={(v) => setExpires(Number(v) as ExpiryDays)}
            options={EXPIRY.map((d) => ({ value: String(d), label: t(`workspaces.invite.days.${d}`) }))}
          />
        )}
      </FormField>
      <div className="cd__actions">
        <button type="button" className="cd__cancel" onClick={onCancel} disabled={busy}>
          {t("common.cancel")}
        </button>
        <button type="button" className="cd__confirm" onClick={() => void create()} disabled={busy} data-testid="invite-create">
          {all.length ? t("workspaces.invite.submitPeople", { count: all.length }) : t("workspaces.invite.submit")}
        </button>
      </div>
    </Dialog>
  );
}
