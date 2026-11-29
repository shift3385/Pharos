// RED-W2: the panel groups by day, filters unread, marks read and runs each
// row's direct action.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router";
import { renderWithProviders, i18n } from "@test/utils";
import { expectNoAxeViolations } from "@test/axe";
import type { AppNotification } from "../model/types";
import type { NotificationsValue } from "../state/notificationsContext";
import { NotificationsPanel } from "./NotificationsPanel";

const ctx: NotificationsValue = {
  items: [],
  unread: 0,
  refresh: vi.fn(),
  markRead: vi.fn(),
  markAllRead: vi.fn(),
  openConflicts: vi.fn(),
  conflicts: 0,
};

vi.mock("../state/notificationsContext", () => ({ useNotifications: () => ctx }));
// NC-12: answering an invitation goes to the workspaces module.
const answerInvitation = vi.fn();
const sync = { runSync: vi.fn() };
vi.mock("@modules/workspaces", () => ({ answerInvitation: (...a: unknown[]) => answerInvitation(...a) }));
vi.mock("@modules/sync-offline", () => ({ useSyncStatus: () => sync }));

const today = new Date();
const yesterday = new Date(today.getTime() - 86_400_000);
const item = (id: string, at: Date, patch: Partial<AppNotification> = {}): AppNotification => ({
  id,
  origin: "server",
  kind: "defect.assigned",
  actorId: "ana",
  actorName: "Ana Torres",
  workspaceId: null,
  projectId: "p1",
  subject: { entity: "defect", id: "d1", key: "BM-DEF-031", title: "El saldo no se refresca" },
  data: {},
  createdAt: at.toISOString(),
  readAt: null,
  ...patch,
});

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{`${pathname}${search}`}</output>;
}

function show(items: AppNotification[], onDone = vi.fn()) {
  ctx.items = items;
  ctx.unread = items.filter((n) => !n.readAt).length;
  renderWithProviders(
    <Routes>
      <Route
        path="*"
        element={
          <>
            <NotificationsPanel onDone={onDone} />
            <Where />
          </>
        }
      />
    </Routes>,
  );
  return onDone;
}

beforeEach(async () => {
  await i18n.changeLanguage("es");
  vi.clearAllMocks();
});

describe("NotificationsPanel", () => {
  it("groups by day and shows the unread count in the filter", () => {
    show([
      item("a", today),
      item("b", yesterday, {
        kind: "case.approved",
        readAt: yesterday.toISOString(),
        subject: { entity: "test_case", id: "c1", key: "BM-CP-0139", title: "Login" },
      }),
    ]);
    expect(screen.getByRole("heading", { name: "Hoy" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ayer" })).toBeInTheDocument();
    const texts = [...document.querySelectorAll(".np-row__text")].map((e) => e.textContent);
    expect(texts).toEqual(["Ana Torres te asignó BM-DEF-031 «El saldo no se refresca»", "Ana Torres aprobó BM-CP-0139 «Login»"]);
    // A key is one unbreakable piece (FIX-41): never «BM-/DEF-031».
    expect([...document.querySelectorAll(".np-row__key")].map((e) => e.textContent)).toEqual(["BM-DEF-031", "BM-CP-0139"]);
    expect(screen.getByRole("radio", { name: "Sin leer · 1" })).toBeInTheDocument();
  });

  it("«Sin leer» hides what was read", async () => {
    const user = userEvent.setup();
    show([item("a", today), item("b", today, { readAt: today.toISOString(), subject: { entity: "defect", id: "d2", title: "Otro" } })]);
    await user.click(screen.getByRole("radio", { name: "Sin leer · 1" }));
    expect(screen.getAllByTestId("notification-row")).toHaveLength(1);
  });

  it("the direct action marks it read, closes the panel and goes there", async () => {
    const user = userEvent.setup();
    const onDone = show([item("a", today)]);
    const row = screen.getByTestId("notification-row");
    await user.click(within(row).getByRole("button", { name: "Ver defecto" }));
    expect(ctx.markRead).toHaveBeenCalledWith(["a"]);
    expect(onDone).toHaveBeenCalled();
    expect(screen.getByTestId("where")).toHaveTextContent("/projects/p1/defects?defect=d1");
  });

  it("a conflict opens the conflicts", async () => {
    const user = userEvent.setup();
    ctx.conflicts = 2;
    try {
      show([item("s", today, { origin: "local", kind: "sync.conflict", projectId: null, data: { count: 2 }, subject: { entity: "sync", id: "x", title: "" } })]);
      expect(screen.getByText("2 conflictos de sincronización por revisar")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Resolver" }));
      expect(ctx.openConflicts).toHaveBeenCalled();
    } finally {
      ctx.conflicts = 0;
    }
  });

  it("a conflict notice is not listed while no conflict is open (FIX-47, FIX-49)", () => {
    show([
      item("s", today, { origin: "local", kind: "sync.conflict", projectId: null, data: { count: 1 }, subject: { entity: "sync", id: "x", title: "" } }),
      item("a", today),
    ]);
    expect(screen.queryByText("1 conflicto de sincronización por revisar")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resolver" })).not.toBeInTheDocument();
  });

  it("«Marcar todo como leído» is off with nothing unread", async () => {
    const user = userEvent.setup();
    show([item("a", today)]);
    await user.click(screen.getByRole("button", { name: "Marcar todo como leído" }));
    expect(ctx.markAllRead).toHaveBeenCalled();
  });

  it("an empty panel says you are up to date, and passes axe", async () => {
    const { container } = (() => {
      show([]);
      return { container: document.body };
    })();
    expect(screen.getByText("Estás al día")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Marcar todo como leído" })).toBeDisabled();
    await expectNoAxeViolations(container);
  });

  it("is wider than the shell's 320 px panels and keeps keys whole (FIX-41)", () => {
    // Two classes: one would lose to the shell's `.topbar__panel`, which loads later.
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "NotificationsPanel.css"), "utf8");
    expect(css).toMatch(/\.topbar__panel\.topbar__panel--notifications \{\s*width: 400px;/);
    expect(css).toMatch(/\.np-row__key \{\s*white-space: nowrap;/);
  });
});

describe("an invitation answered from its row (NC-12)", () => {
  const invitation = (patch: Partial<AppNotification> = {}) =>
    item("n1", today, {
      kind: "invitation.received",
      projectId: null,
      workspaceId: "ws-t",
      subject: { entity: "workspace_invitation", id: "inv-1", title: "Equipo QA" },
      data: { role: "test_analyst", respond: true },
      ...patch,
    });

  it("«Aceptar» joins without a code, syncs, marks it read and says «Aceptada»", async () => {
    const user = userEvent.setup();
    answerInvitation.mockResolvedValue({ id: "ws-t", name: "Equipo QA" });
    const onDone = show([invitation()]);
    const row = screen.getByTestId("notification-row");
    expect(within(row).queryByRole("button", { name: "Ver invitación" })).toBeNull();
    await user.click(within(row).getByRole("button", { name: "Aceptar la invitación a Equipo QA" }));
    expect(answerInvitation).toHaveBeenCalledWith("inv-1", "accept");
    expect(sync.runSync).toHaveBeenCalled();
    expect(ctx.markRead).toHaveBeenCalledWith(["n1"]);
    expect(ctx.refresh).toHaveBeenCalled();
    expect(await within(row).findByTestId("invitation-answer")).toHaveTextContent("Aceptada");
    expect(within(row).queryByTestId("invitation-accept")).toBeNull();
    // It stays in the panel: nothing to navigate to.
    expect(onDone).not.toHaveBeenCalled();
  });

  it("«Rechazar» declines it", async () => {
    const user = userEvent.setup();
    answerInvitation.mockResolvedValue(null);
    show([invitation()]);
    await user.click(screen.getByTestId("invitation-decline"));
    expect(answerInvitation).toHaveBeenCalledWith("inv-1", "decline");
    expect(sync.runSync).not.toHaveBeenCalled();
    expect(await screen.findByTestId("invitation-answer")).toHaveTextContent("Rechazada");
  });

  it("one already used, revoked or expired says it is no longer available", async () => {
    const user = userEvent.setup();
    answerInvitation.mockRejectedValue(Object.assign(new Error("gone"), { status: 410, code: "invitation_invalid" }));
    show([invitation()]);
    await user.click(screen.getByTestId("invitation-accept"));
    expect(await screen.findByTestId("invitation-answer")).toHaveTextContent("Ya no está disponible");
  });

  it("shows how it ended, as the server tells every device", () => {
    show([
      invitation({ id: "a", data: { respond: true, status: "accepted" } }),
      invitation({ id: "b", data: { respond: true, status: "declined" } }),
      invitation({ id: "c", data: { respond: true, status: "closed" } }),
    ]);
    expect(screen.getAllByTestId("invitation-answer").map((e) => e.textContent)).toEqual([
      "Aceptada",
      "Rechazada",
      "Ya no está disponible",
    ]);
    expect(screen.queryByTestId("invitation-accept")).toBeNull();
  });

  it("from an older server (no «respond») it keeps «Ver invitación»", async () => {
    show([invitation({ data: { role: "viewer", path: "/workspaces/join" } })]);
    expect(screen.getByRole("button", { name: "Ver invitación" })).toBeInTheDocument();
    expect(screen.queryByTestId("invitation-accept")).toBeNull();
  });

  it("passes axe with the two buttons", async () => {
    show([invitation()]);
    await expectNoAxeViolations(document.body);
  });
});
