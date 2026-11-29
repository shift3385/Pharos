import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { renderWithProviders, i18n } from "@test/utils";
import { expectNoAxeViolations } from "@test/axe";
import { WorkspaceProvider } from "./WorkspaceProvider";
import { WorkspaceMembersPage } from "./WorkspaceMembersPage";
import { JoinWorkspacePage } from "./JoinWorkspacePage";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";
import { WorkspaceNotices } from "./WorkspaceNotices";
import { ToastProvider } from "@shared/ui/Toast";
import type { Workspace } from "../api/workspacesApi";

// The workspaces UI (SYNC-07) on the web: every request goes to the server.

const ME = "test-user";
const member = (userId: string, role: Workspace["role"], name: string) => ({
  userId,
  email: `${name.toLowerCase()}@pharos.dev`,
  displayName: name,
  firstName: name,
  lastName: "",
  role,
  addedAt: "2026-11-18T10:00:00.000Z",
});
const PERSONAL: Workspace = { id: "ws-p", name: "Personal", kind: "personal", role: "test_manager", members: [member(ME, "test_manager", "Ana")] };
const team = (role: Workspace["role"]): Workspace => ({
  id: "ws-t",
  name: "Equipo QA",
  kind: "shared",
  role,
  members: [member(ME, role, "Ana"), member("luis", "test_analyst", "Luis"), member("marta", "viewer", "Marta")],
});

type Answer = { status?: number; body?: unknown };
let requests: { method: string; path: string; body: unknown }[] = [];

/** A fake server answering by method and path. */
function serve(routes: Record<string, Answer | ((body: unknown) => Answer)>) {
  localStorage.setItem("pharos.session", JSON.stringify({ accessToken: "tok", refreshToken: "r", user: { id: ME } }));
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const method = init.method ?? "GET";
      const path = String(url).replace(/^https?:\/\/[^/]+/, "");
      const body = init.body ? JSON.parse(init.body as string) : undefined;
      requests.push({ method, path, body });
      const route = routes[`${method} ${path}`];
      const answer = typeof route === "function" ? route(body) : (route ?? { status: 404, body: { code: "not_found" } });
      return answer.status === 204
        ? new Response(null, { status: 204 })
        : new Response(JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200 });
    }),
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("es");
  localStorage.clear();
});
afterEach(() => {
  localStorage.clear();
});

const withWorkspaces = (ui: React.ReactElement, route = "/") =>
  renderWithProviders(<WorkspaceProvider>{ui}</WorkspaceProvider>, { route });

describe("workspace switcher", () => {
  it("stays hidden while the server has no workspaces", async () => {
    serve({});
    withWorkspaces(<WorkspaceSwitcher />);
    await waitFor(() => expect(requests.some((r) => r.path === "/workspaces")).toBe(true));
    expect(screen.queryByTestId("workspace-switcher")).toBeNull();
  });

  it("shows the role beside the workspace and switches", async () => {
    serve({ "GET /workspaces": { body: { workspaces: [PERSONAL, team("viewer")] } } });
    withWorkspaces(<WorkspaceSwitcher />);
    const button = await screen.findByTestId("workspace-switcher");
    expect(button).toHaveTextContent("Personal");
    expect(button).toHaveTextContent("Test Manager");
    await userEvent.click(button);
    await userEvent.click(await screen.findByTestId("workspace-ws-t"));
    expect(button).toHaveTextContent("Equipo QA");
    expect(button).toHaveTextContent("Viewer (solo lectura)");
    expect(localStorage.getItem(`pharos.workspace.${ME}`)).toBe("ws-t");
  });

  it("a list asked earlier that answers later does not hide the selector (FIX-43)", async () => {
    // A new account: the list asked when it enters (nothing yet) answers
    // after the one the first sync's `pharos:workspaces` asked (Personal).
    let calls = 0;
    let answerFirst: (r: Response) => void = () => undefined;
    localStorage.setItem("pharos.session", JSON.stringify({ accessToken: "tok", refreshToken: "r", user: { id: ME } }));
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        calls += 1;
        if (calls === 1) return new Promise<Response>((done) => (answerFirst = done));
        return Promise.resolve(new Response(JSON.stringify({ workspaces: [PERSONAL] }), { status: 200 }));
      }),
    );
    withWorkspaces(<WorkspaceSwitcher />);
    await waitFor(() => expect(calls).toBe(1));
    act(() => {
      window.dispatchEvent(new CustomEvent("pharos:workspaces"));
    });
    expect(await screen.findByTestId("workspace-switcher")).toHaveTextContent("Personal");
    await act(async () => answerFirst(new Response(JSON.stringify({ code: "not_found" }), { status: 404 })));
    expect(screen.getByTestId("workspace-switcher")).toHaveTextContent("Personal");
  });
});

describe("read-only notice (exit criterion: un auditor no edita)", () => {
  it("tells a Viewer they only read, and nobody else", async () => {
    serve({ "GET /workspaces": { body: { workspaces: [PERSONAL, team("viewer")] } } });
    localStorage.setItem(`pharos.workspace.${ME}`, "ws-t");
    withWorkspaces(<WorkspaceNotices />);
    expect(await screen.findByTestId("workspace-read-only")).toHaveTextContent("Solo lectura");
  });

  it("offers to drop the copy of a lost workspace, and keeps it until then", async () => {
    serve({ "GET /workspaces": { body: { workspaces: [PERSONAL] } } });
    withWorkspaces(<WorkspaceNotices />);
    act(() => {
      window.dispatchEvent(
        new CustomEvent("pharos:workspaces-revoked", {
          detail: { workspaces: [{ id: "ws-t", name: "Equipo QA", projects: 2, pending: 1 }] },
        }),
      );
    });
    const card = await screen.findByTestId("revoked-ws-t");
    expect(card).toHaveTextContent("Ya no eres miembro de «Equipo QA».");
    await userEvent.click(within(card).getByRole("button", { name: "Más tarde" }));
    expect(screen.queryByTestId("revoked-ws-t")).toBeNull();
  });
});

describe("members and roles", () => {
  it("a Test Manager changes roles, removes people and invites", async () => {
    serve({
      "GET /workspaces": { body: { workspaces: [PERSONAL, team("test_manager")] } },
      "GET /workspaces/ws-t/invitations": {
        body: {
          invitations: [
            { id: "inv1", role: "viewer", note: "jorge@pharos.dev", createdAt: "2026-11-18T10:00:00Z", expiresAt: "2026-11-25T10:00:00Z", status: "pending" },
            // Used or revoked: not pending any more (FIX-41).
            { id: "inv0", role: "test_analyst", note: "Luis, ya dentro", createdAt: "2026-11-17T10:00:00Z", expiresAt: "2026-11-24T10:00:00Z", status: "accepted" },
            { id: "inv9", role: "viewer", note: "revocada", createdAt: "2026-11-17T10:00:00Z", expiresAt: "2026-11-24T10:00:00Z", status: "revoked" },
          ],
        },
      },
      "POST /workspaces/ws-t/invitations": (body) => ({
        status: 201,
        body: { id: "inv2", code: "PHX-ABCD-EFGH-JKMN", ...(body as object), createdAt: "2026-11-18T10:00:00Z", expiresAt: "2026-11-25T10:00:00Z", status: "pending" },
      }),
      "PATCH /workspaces/ws-t/members/marta": { body: { members: [] } },
    });
    withWorkspaces(<WorkspaceMembersPage />, "/workspaces/members?id=ws-t");
    expect(await screen.findByRole("heading", { name: "Equipo QA" })).toBeInTheDocument();
    expect(await screen.findByTestId("member-luis")).toHaveTextContent("Luis");
    expect(await screen.findByText("jorge@pharos.dev")).toBeInTheDocument();
    expect(screen.queryByText("Luis, ya dentro")).toBeNull();
    expect(screen.queryByText("revocada")).toBeNull();
    expect(screen.queryByText("Aceptada")).toBeNull();
    // The only Test Manager cannot lose the role.
    const anaRow = screen.getByTestId(`member-${ME}`);
    expect(within(anaRow).getByRole("button", { name: "Salir" })).toBeDisabled();

    await userEvent.click(screen.getByTestId("members-invite"));
    const dialog = await screen.findByRole("dialog", { name: "Invitar a Equipo QA" });
    await userEvent.type(within(dialog).getByLabelText("Para quién (nota opcional, no se envía)"), "jorge@pharos.dev");
    await userEvent.click(within(dialog).getByTestId("invite-create"));
    expect(await screen.findByText("PHX-ABCD-EFGH-JKMN")).toBeInTheDocument();
    const sent = requests.find((r) => r.method === "POST" && r.path === "/workspaces/ws-t/invitations");
    expect(sent?.body).toEqual({ role: "test_analyst", note: "jorge@pharos.dev", expiresInDays: 7 });
  });

  it("names a member by the official name, with the alias under it (GLOSARIO, FIX-43)", async () => {
    const liomar = { ...member("liomar", "test_analyst", "Liomar"), displayName: "Liomar QA", lastName: "Rodríguez" };
    const ws = { ...team("viewer"), members: [...team("viewer").members, liomar] };
    serve({ "GET /workspaces": { body: { workspaces: [PERSONAL, ws] } } });
    withWorkspaces(<WorkspaceMembersPage />, "/workspaces/members?id=ws-t");
    const row = await screen.findByTestId("member-liomar");
    expect(row).toHaveTextContent("Liomar Rodríguez");
    expect(within(row).getByTestId("member-alias-liomar")).toHaveTextContent("Liomar QA");
    // Without an alias of its own, no second line.
    expect(screen.queryByTestId("member-alias-luis")).toBeNull();
  });

  it("everyone else only reads", async () => {
    serve({ "GET /workspaces": { body: { workspaces: [PERSONAL, team("test_analyst")] } } });
    withWorkspaces(<WorkspaceMembersPage />, "/workspaces/members?id=ws-t");
    expect(await screen.findByTestId("member-luis")).toBeInTheDocument();
    expect(screen.queryByTestId("members-invite")).toBeNull();
    expect(screen.getByText("Solo un Test Manager cambia miembros e invitaciones.")).toBeInTheDocument();
    expect(within(screen.getByTestId("member-luis")).queryByRole("button")).toBeNull();
    expect(requests.some((r) => r.path.endsWith("/invitations"))).toBe(false);
  });

  it("a Test Manager deletes a shared workspace after confirming (FIX-55)", async () => {
    let deleted = false;
    serve({
      "GET /workspaces": () => ({ body: { workspaces: deleted ? [PERSONAL] : [PERSONAL, team("test_manager")] } }),
      "GET /workspaces/ws-t/invitations": { body: { invitations: [] } },
      "DELETE /workspaces/ws-t": () => {
        deleted = true;
        return { status: 204 };
      },
    });
    withWorkspaces(
      <ToastProvider>
        <WorkspaceMembersPage />
      </ToastProvider>,
      "/workspaces/members?id=ws-t",
    );
    await screen.findByTestId("member-luis");

    // Cancelling sends nothing.
    await userEvent.click(screen.getByTestId("workspace-delete"));
    let dialog = await screen.findByRole("alertdialog", { name: "¿Eliminar «Equipo QA»?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(requests.some((r) => r.method === "DELETE")).toBe(false);

    await userEvent.click(screen.getByTestId("workspace-delete"));
    dialog = await screen.findByRole("alertdialog", { name: "¿Eliminar «Equipo QA»?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Eliminar" }));
    expect(await screen.findByText("Workspace «Equipo QA» eliminado")).toBeInTheDocument();
    expect(requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual(["/workspaces/ws-t"]);
    // The page moves to the workspace that is left.
    expect(await screen.findByRole("heading", { name: "Personal" })).toBeInTheDocument();
  });

  it("says to move or delete the projects first when the workspace has some (FIX-55)", async () => {
    serve({
      "GET /workspaces": { body: { workspaces: [PERSONAL, team("test_manager")] } },
      "GET /workspaces/ws-t/invitations": { body: { invitations: [] } },
      "DELETE /workspaces/ws-t": {
        status: 409,
        body: { code: "workspace_not_empty", message: "Move or delete its projects first." },
      },
    });
    withWorkspaces(
      <ToastProvider>
        <WorkspaceMembersPage />
      </ToastProvider>,
      "/workspaces/members?id=ws-t",
    );
    await screen.findByTestId("member-luis");
    await userEvent.click(screen.getByTestId("workspace-delete"));
    const dialog = await screen.findByRole("alertdialog", { name: "¿Eliminar «Equipo QA»?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Eliminar" }));
    expect(
      await screen.findByText("Este workspace todavía tiene proyectos. Muévelos a otro workspace o elimínalos antes."),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Equipo QA" })).toBeInTheDocument();
  });

  it("only a Test Manager of a shared workspace sees «Eliminar workspace» (FIX-55)", async () => {
    serve({ "GET /workspaces": { body: { workspaces: [PERSONAL, team("test_analyst")] } } });
    const { unmount } = withWorkspaces(<WorkspaceMembersPage />, "/workspaces/members?id=ws-t");
    await screen.findByTestId("member-luis");
    expect(screen.queryByTestId("workspace-delete")).toBeNull();
    unmount();

    serve({ "GET /workspaces": { body: { workspaces: [PERSONAL] } } });
    withWorkspaces(<WorkspaceMembersPage />, "/workspaces/members?id=ws-p");
    expect(await screen.findByRole("heading", { name: "Personal" })).toBeInTheDocument();
    expect(screen.queryByTestId("workspace-delete")).toBeNull();
  });

  it("has no accessibility violations", async () => {
    await i18n.changeLanguage("en");
    serve({ "GET /workspaces": { body: { workspaces: [PERSONAL, team("test_manager")] } } });
    const { container } = withWorkspaces(<WorkspaceMembersPage />, "/workspaces/members?id=ws-t");
    await screen.findByTestId("member-luis");
    await expectNoAxeViolations(container);
  });
});

describe("«Reglas»: Aprobación independiente (PLN-08)", () => {
  it("a Test Manager turns it off after confirming; the server gets the change", async () => {
    let on = true;
    serve({
      "GET /workspaces": () => ({ body: { workspaces: [PERSONAL, { ...team("test_manager"), independentApproval: on }] } }),
      "GET /workspaces/ws-t/invitations": { body: { invitations: [] } },
      "PATCH /workspaces/ws-t/policy": (body) => {
        on = (body as { independentApproval: boolean }).independentApproval;
        return { body: { ...team("test_manager"), independentApproval: on } };
      },
    });
    withWorkspaces(<WorkspaceMembersPage />, "/workspaces/members?id=ws-t");
    const rules = await screen.findByTestId("workspace-rules");
    const toggle = within(rules).getByRole("switch", { name: "Aprobación independiente" });
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
    expect(toggle).toBeEnabled();
    await userEvent.click(toggle);
    const confirm = await screen.findByRole("alertdialog", { name: "¿Desactivar la aprobación independiente?" });
    await userEvent.click(within(confirm).getByRole("button", { name: "Desactivar" }));
    await waitFor(() =>
      expect(requests.find((r) => r.method === "PATCH" && r.path === "/workspaces/ws-t/policy")?.body).toEqual({
        independentApproval: false,
      }),
    );
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "false"));
  });

  it("only a Test Manager changes it, and never in the personal workspace", async () => {
    serve({ "GET /workspaces": { body: { workspaces: [PERSONAL, { ...team("test_analyst"), independentApproval: true }] } } });
    const { unmount } = withWorkspaces(<WorkspaceMembersPage />, "/workspaces/members?id=ws-t");
    const shared = within(await screen.findByTestId("workspace-rules")).getByRole("switch");
    await waitFor(() => expect(shared).toHaveAttribute("aria-checked", "true"));
    expect(shared).toBeDisabled();
    unmount();
    serve({ "GET /workspaces": { body: { workspaces: [PERSONAL] } } });
    withWorkspaces(<WorkspaceMembersPage />, "/workspaces/members?id=ws-p");
    const personal = within(await screen.findByTestId("workspace-rules")).getByRole("switch");
    expect(personal).toHaveAttribute("aria-checked", "false");
    expect(personal).toBeDisabled();
    expect(screen.getByText(/Trabajas solo: apruebas tus propios planes y casos/)).toBeInTheDocument();
  });
});

describe("join with a code", () => {
  it("shows what the code joins before using it", async () => {
    serve({
      "GET /workspaces": { body: { workspaces: [PERSONAL] } },
      "POST /invitations/preview": { body: { workspaceName: "Equipo QA", role: "automation_engineer", invitedBy: "Ana" } },
      "POST /invitations/accept": { body: team("automation_engineer") },
    });
    withWorkspaces(
      <Routes>
        <Route path="/workspaces/join" element={<JoinWorkspacePage />} />
        <Route path="/projects" element={<p>projects</p>} />
      </Routes>,
      "/workspaces/join?code=PHX-ABCD",
    );
    expect(screen.getByTestId("join-code")).toHaveValue("PHX-ABCD");
    await userEvent.click(screen.getByTestId("join-submit"));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Te unes a «Equipo QA» como Automation Engineer, invitado por Ana.",
    );
    expect(requests.some((r) => r.path === "/invitations/accept")).toBe(false);
    await userEvent.click(screen.getByTestId("join-submit"));
    expect(await screen.findByText("projects")).toBeInTheDocument();
    expect(requests.find((r) => r.path === "/invitations/accept")?.body).toEqual({ code: "PHX-ABCD" });
  });

  it("says when a code no longer works", async () => {
    serve({
      "GET /workspaces": { body: { workspaces: [PERSONAL] } },
      "POST /invitations/preview": { status: 410, body: { code: "invitation_invalid", message: "gone" } },
    });
    withWorkspaces(<JoinWorkspacePage />, "/workspaces/join");
    await userEvent.type(screen.getByTestId("join-code"), "PHX-OLD1");
    await userEvent.click(screen.getByTestId("join-submit"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Este código ya se usó o caducó");
  });
});

describe("share a project", () => {
  it("moves it to a shared workspace the person manages", async () => {
    const { ShareProjectDialog } = await import("./ShareProjectDialog");
    serve({
      "GET /workspaces": {
        body: { workspaces: [PERSONAL, team("test_manager"), { ...team("viewer"), id: "ws-v", name: "Auditoría" }] },
      },
      "POST /workspaces/ws-t/move-project": { body: { moved: 12, from: "ws-p", to: "ws-t" } },
    });
    const onDone = vi.fn();
    withWorkspaces(<ShareProjectDialog projectId="p1" projectName="Pagos" onDone={onDone} onCancel={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "Compartir «Pagos»" });
    await waitFor(() => expect(within(dialog).getByTestId("share-submit")).toBeEnabled());
    await userEvent.click(within(dialog).getByTestId("share-submit"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(requests.find((r) => r.method === "POST")).toMatchObject({
      path: "/workspaces/ws-t/move-project",
      body: { projectId: "p1" },
    });
  });

  it("says why there is nowhere to share it", async () => {
    const { ShareProjectDialog } = await import("./ShareProjectDialog");
    serve({ "GET /workspaces": { body: { workspaces: [PERSONAL, team("test_analyst")] } } });
    withWorkspaces(<ShareProjectDialog projectId="p1" projectName="Pagos" onDone={() => {}} onCancel={() => {}} />);
    expect(await screen.findByText(/No eres Test Manager de ningún workspace compartido/)).toBeInTheDocument();
    expect(screen.queryByTestId("share-submit")).toBeNull();
  });
});

describe("FIX-33/FIX-34: what the desktop's mirror does not have yet", () => {
  /** A sync-status stub: `runSync` is what the shell's provider shares. */
  async function withSync(ui: React.ReactElement, runSync: () => void, syncNow?: () => Promise<boolean>) {
    const { SyncStatusContext } = await import("@modules/sync-offline/ui/syncStatusContext");
    const value = { status: "idle", label: "", title: "", conflicts: 0, pending: 0, syncing: false, runSync, syncNow, openConflicts: () => {} };
    return withWorkspaces(<SyncStatusContext.Provider value={value as never}>{ui}</SyncStatusContext.Provider>);
  }

  it("a new workspace is chosen as soon as the list has it, after the sync it starts", async () => {
    // The list lags behind the create, as the desktop's local mirror does.
    let listed = [PERSONAL];
    serve({
      "GET /workspaces": () => ({ body: { workspaces: listed } }),
      "POST /workspaces": { status: 201, body: team("test_manager") },
    });
    const runSync = vi.fn(() => {
      listed = [PERSONAL, team("test_manager")];
      window.dispatchEvent(new CustomEvent("pharos:synced"));
    });
    await withSync(<WorkspaceSwitcher />, runSync);
    await userEvent.click(await screen.findByTestId("workspace-switcher"));
    await userEvent.click(screen.getByTestId("workspace-create"));
    await userEvent.type(within(screen.getByRole("dialog")).getByRole("textbox"), "Equipo QA");
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Crear" }));
    await waitFor(() => expect(runSync).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId("workspace-switcher")).toHaveTextContent("Equipo QA"));
  });

  it("sharing a project the server does not have yet sends it and keeps the dialog open", async () => {
    const { ShareProjectDialog } = await import("./ShareProjectDialog");
    serve({
      "GET /workspaces": { body: { workspaces: [PERSONAL, team("test_manager")] } },
      "POST /workspaces/ws-t/move-project": { status: 404, body: { code: "not_found", message: "Project not found." } },
    });
    const runSync = vi.fn();
    const onDone = vi.fn();
    await withSync(<ShareProjectDialog projectId="p1" projectName="Pagos" onDone={onDone} onCancel={() => {}} />, runSync);
    const dialog = await screen.findByRole("dialog", { name: "Compartir «Pagos»" });
    await waitFor(() => expect(within(dialog).getByTestId("share-submit")).toBeEnabled());
    await userEvent.click(within(dialog).getByTestId("share-submit"));
    await waitFor(() => expect(runSync).toHaveBeenCalled());
    expect(onDone).not.toHaveBeenCalled();
    await waitFor(() => expect(within(dialog).getByTestId("share-submit")).toBeEnabled());
  });

  it("NC-13: a project the server does not have yet is sent, then moved, without asking again", async () => {
    const { ShareProjectDialog } = await import("./ShareProjectDialog");
    let sent = false;
    serve({
      "GET /workspaces": { body: { workspaces: [PERSONAL, team("test_manager")] } },
      "POST /workspaces/ws-t/move-project": () =>
        sent ? { body: { moved: 3, from: "ws-p", to: "ws-t" } } : { status: 404, body: { code: "not_found", message: "Project not found." } },
    });
    let release: (ok: boolean) => void = () => {};
    const syncNow = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          release = (ok) => {
            sent = ok;
            resolve(ok);
          };
        }),
    );
    const onDone = vi.fn();
    await withSync(<ShareProjectDialog projectId="p1" projectName="Pagos" onDone={onDone} onCancel={() => {}} />, vi.fn(), syncNow);
    const dialog = await screen.findByRole("dialog", { name: "Compartir «Pagos»" });
    await waitFor(() => expect(within(dialog).getByTestId("share-submit")).toBeEnabled());
    await userEvent.click(within(dialog).getByTestId("share-submit"));
    expect(await within(dialog).findByTestId("share-sending")).toHaveTextContent("enviándolo para moverlo");
    await act(async () => release(true));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(requests.filter((r) => r.path === "/workspaces/ws-t/move-project")).toHaveLength(2);
  });

  it("NC-13: when that sync fails it says so and keeps the dialog", async () => {
    const { ShareProjectDialog } = await import("./ShareProjectDialog");
    serve({
      "GET /workspaces": { body: { workspaces: [PERSONAL, team("test_manager")] } },
      "POST /workspaces/ws-t/move-project": { status: 404, body: { code: "not_found", message: "Project not found." } },
    });
    const onDone = vi.fn();
    const { ToastProvider } = await import("@shared/ui/Toast");
    await withSync(
      <ToastProvider>
        <ShareProjectDialog projectId="p1" projectName="Pagos" onDone={onDone} onCancel={() => {}} />
      </ToastProvider>,
      vi.fn(),
      vi.fn(async () => false),
    );
    const dialog = await screen.findByRole("dialog", { name: "Compartir «Pagos»" });
    await waitFor(() => expect(within(dialog).getByTestId("share-submit")).toBeEnabled());
    await userEvent.click(within(dialog).getByTestId("share-submit"));
    expect(await screen.findByText(/no se pudo enviar ahora/)).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
    expect(requests.filter((r) => r.path === "/workspaces/ws-t/move-project")).toHaveLength(1);
    await waitFor(() => expect(within(dialog).getByTestId("share-submit")).toBeEnabled());
  });
});
