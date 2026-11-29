import { beforeEach, describe, expect, it, vi } from "vitest";
import "@test/slow";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router";
import { renderWithProviders, i18n } from "@test/utils";
import { setViewportWidth } from "@test/viewport";
import { expectNoAxeViolations } from "@test/axe";
import { projectApi } from "../api/projectApi";
import { projectRows } from "../model/projectRows";
import type { ProjectRow } from "../model/projectTable";
import { ProjectsPage } from "./ProjectsPage";
import { WorkspaceContext, can, type Workspace, type WorkspaceContextValue } from "@modules/workspaces";

const now = Date.now();
const ago = (h: number) => new Date(now - h * 3_600_000).toISOString();

const ROWS: ProjectRow[] = Array.from({ length: 14 }, (_, i) => ({
  id: `p${i}`,
  name: i === 0 ? "Portal Clientes v3" : `Proyecto ${String(i).padStart(2, "0")}`,
  caseIdPrefix: i === 0 ? "PCL-" : `P${i}_`,
  caseIdDigits: i === 0 ? 5 : 4,
  planExportHistory: i === 0 ? "revisions" : undefined,
  updatedAt: ago(500 + i),
  lastAccess: i < 5 ? ago(i + 1) : null,
  planStatus: i === 0 ? "approved" : i % 2 ? "reviewed" : null,
  cases: 10 * i,
  coverage: i === 0 ? 0.92 : null,
  closeDate: null,
  execution: i === 0 ? { executed: 3, total: 4 } : null,
}));

vi.mock("../model/projectRows", () => ({ projectRows: vi.fn(async () => ROWS) }));
vi.mock("../api/projectApi", () => ({
  projectApi: { create: vi.fn(async () => ({ id: "new" })), get: vi.fn(), list: vi.fn(async () => []) },
}));

function Where() {
  return <output data-testid="where">{useLocation().pathname + useLocation().search}</output>;
}

function renderPage(route = "/projects") {
  return renderWithProviders(
    <>
      <Routes>
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/:projectId/:section" element={<p>dentro</p>} />
      </Routes>
      <Where />
    </>,
    { route },
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("es");
  vi.mocked(projectRows).mockClear();
  vi.mocked(projectApi.create).mockClear();
  vi.mocked(projectApi.get).mockReset();
});

describe("Proyectos when the list fails to load", () => {
  it("shows the error instead of «Cargando…», and «Reintentar» loads it", async () => {
    setViewportWidth(1440);
    vi.mocked(projectRows).mockRejectedValueOnce(new Error("Authentication is required."));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo cargar la lista de proyectos.");
    expect(screen.queryByText("Cargando…")).not.toBeInTheDocument();
    await expectNoAxeViolations();

    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("table", { name: "Todos los proyectos" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("a retry that fails again says so again", async () => {
    vi.mocked(projectRows).mockRejectedValueOnce(new Error("down"));
    vi.mocked(projectRows).mockRejectedValueOnce(new Error("down"));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(projectRows).toHaveBeenCalledTimes(2);
  });

  it("a failed reload keeps the list on screen and adds the error", async () => {
    setViewportWidth(1440);
    renderPage();
    await screen.findByRole("table", { name: "Todos los proyectos" });
    vi.mocked(projectRows).mockRejectedValueOnce(new Error("down"));
    window.dispatchEvent(new CustomEvent("pharos:synced"));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Todos los proyectos" })).toBeInTheDocument();
  });
});

describe("Proyectos (SPEC §8)", () => {
  it("shows the 4 recent projects and the first page of the table", async () => {
    setViewportWidth(1440);
    renderPage();
    const recent = await screen.findByRole("region", { name: "Recientes" });
    expect(within(recent).getAllByRole("link")).toHaveLength(4);
    const table = screen.getByRole("table", { name: "Todos los proyectos" });
    // Header + 5 rows.
    expect(within(table).getAllByRole("row")).toHaveLength(6);
    expect(screen.getByText(/Mostrando/)).toHaveTextContent("Mostrando 1–5 de 14 proyectos");
    expect(screen.getByRole("button", { name: "5 por página" })).toBeInTheDocument();
    expect(within(table).getAllByText("Aprobado").length).toBeGreaterThan(0);
    expect(within(table).getByText("92 %")).toBeInTheDocument();
    // «Ejecutado» (NC-021): real progress, with its count in the title; «—» without data.
    expect(within(table).getByText("75 %")).toHaveAttribute("title", "3 de 4 casos con resultado");
    expect(within(recent).getAllByText("75 %").length).toBeGreaterThan(0);
    await expectNoAxeViolations();
  });

  it("a project not opened on this device reads «—», not «Nunca» (FIX-49)", async () => {
    setViewportWidth(1440);
    renderPage();
    const table = await screen.findByRole("table", {
      name: "Todos los proyectos",
    });
    await userEvent.type(screen.getByRole("searchbox"), "Proyecto 07");
    await waitFor(() =>
      expect(within(table).getAllByRole("row")).toHaveLength(2),
    );
    expect(within(table).queryByText("Nunca")).toBeNull();
    expect(within(table).getAllByText("—").length).toBeGreaterThan(0);
  });

  it("searches by name or prefix and says when nothing matches", async () => {
    setViewportWidth(1440);
    renderPage();
    const search = await screen.findByRole("searchbox", { name: "Buscar por nombre o prefijo…" });
    await userEvent.type(search, "pcl");
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    await userEvent.clear(search);
    await userEvent.type(search, "zzz");
    expect(screen.getByText("Ningún proyecto coincide con «zzz».")).toBeInTheDocument();
  });

  it("orders by name and changes page", async () => {
    setViewportWidth(1440);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Orden: Último acceso · Descendente" }));
    // NC-021: the execution progress has data now.
    expect(screen.getByRole("menuitemradio", { name: "Progreso de ejecución" })).toBeEnabled();
    expect(screen.getByRole("menuitemradio", { name: "Fin del plan" })).toBeDisabled();
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Nombre (A–Z)" }));
    await userEvent.click(screen.getByRole("button", { name: "Orden: Nombre (A–Z) · Descendente" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Ascendente" }));
    const first = () => within(screen.getByRole("table")).getAllByRole("link")[0];
    expect(first()).toHaveTextContent("Portal Clientes v3");
    await userEvent.click(screen.getByRole("button", { name: /Página 2/ }));
    expect(screen.getByText(/Mostrando/)).toHaveTextContent("Mostrando 6–10 de 14 proyectos");
  });

  it("the filters without data are offered disabled with a reason", async () => {
    setViewportWidth(1440);
    renderPage();
    const closed = await screen.findByRole("button", { name: "Cerrados" });
    expect(closed).toHaveAttribute("aria-disabled", "true");
    expect(closed).toHaveAttribute("title", expect.stringMatching(/Próximamente/));
  });

  it("a row's ⋯ menu opens its settings", async () => {
    setViewportWidth(1440);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Más acciones de Portal Clientes v3" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Ajustes del proyecto" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/projects/p0/settings");
  });

  // UX-29: the inline row is gone; the wizard creates and the page opens the plan.
  it("«Nuevo proyecto» opens the wizard, and a created project opens on its plan", async () => {
    setViewportWidth(1440);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Nuevo proyecto" }));
    const wizard = screen.getByRole("dialog", { name: "Nuevo proyecto" });
    await userEvent.click(within(wizard).getByRole("button", { name: "Siguiente" }));
    await userEvent.type(within(wizard).getByRole("textbox", { name: /Nombre/ }), "Pharos{Enter}");
    expect(await screen.findByText("dentro")).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/projects/new/plan");
    expect(projectApi.create).toHaveBeenCalledWith(expect.objectContaining({ name: "Pharos", caseIdPrefix: "PHA-" }));
  });

  it("keeps /projects?new=1 (the Home's «Nuevo proyecto») opening the wizard, then drops the parameter", async () => {
    setViewportWidth(1440);
    renderPage("/projects?new=1");
    const wizard = await screen.findByRole("dialog", { name: "Nuevo proyecto" });
    expect(within(wizard).getByRole("radio", { name: /Proyecto en blanco/ })).toHaveFocus();
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/projects$/);
  });

  it("on mobile the table becomes a list of two-line rows, with compact pages", async () => {
    setViewportWidth(390);
    renderPage();
    const list = await screen.findByRole("list", { name: "Todos los proyectos" });
    expect(within(list).getAllByRole("link")[0]).toHaveTextContent(/·/);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Orden/ })).not.toBeInTheDocument();
    expect(screen.getByText("Página 1 de 3")).toBeInTheDocument();
    await expectNoAxeViolations();
  });
});

describe("Proyectos when an action fails", () => {
  it("a failed row export says which project, and «Reintentar» repeats it", async () => {
    setViewportWidth(1440);
    vi.mocked(projectApi.get).mockRejectedValueOnce(new Error("down"));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Más acciones de Portal Clientes v3" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /ZIP/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo exportar «Portal Clientes v3».");

    vi.mocked(projectApi.get).mockResolvedValueOnce(null);
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(projectApi.get).toHaveBeenCalledTimes(2);
  });
});

describe("«Nuevo proyecto» in a shared workspace (NC-13)", () => {
  const PERSONAL: Workspace = { id: "ws-p", name: "Personal", kind: "personal", role: "test_manager", members: [] };
  const team = (role: Workspace["role"]): Workspace => ({ id: "ws-t", name: "Pharos", kind: "shared", role, members: [] });

  function renderIn(current: Workspace) {
    const value: WorkspaceContextValue = {
      available: true,
      workspaces: [PERSONAL, current],
      current,
      setCurrent: () => {},
      role: current.role,
      can: (cap) => can(current.role, cap),
      reload: async () => {},
    };
    return renderWithProviders(
      <WorkspaceContext.Provider value={value}>
        <Routes>
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/projects/:projectId/:section" element={<p>dentro</p>} />
        </Routes>
      </WorkspaceContext.Provider>,
      { route: "/projects" },
    );
  }

  it("a Test Manager creates it in the workspace selected, and its projects are listed", async () => {
    setViewportWidth(1440);
    vi.mocked(projectRows).mockResolvedValueOnce([
      { ...ROWS[1], id: "mine", name: "Personal suyo", workspaceId: "ws-p" },
      { ...ROWS[2], id: "team", name: "Del equipo", workspaceId: "ws-t" },
    ]);
    renderIn(team("test_manager"));
    expect(await screen.findAllByText("Del equipo")).not.toHaveLength(0);
    expect(screen.queryByText("Personal suyo")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Nuevo proyecto" }));
    const wizard = screen.getByRole("dialog", { name: "Nuevo proyecto" });
    expect(within(wizard).getByTestId("new-project-workspace")).toHaveTextContent("Se creará en «Pharos».");
    await userEvent.click(within(wizard).getByRole("button", { name: "Siguiente" }));
    await userEvent.type(within(wizard).getByRole("textbox", { name: /Nombre/ }), "Pagos{Enter}");
    expect(await screen.findByText("dentro")).toBeInTheDocument();
    expect(projectApi.create).toHaveBeenCalledWith(expect.objectContaining({ name: "Pagos", workspaceId: "ws-t" }));
  });

  it("without the role the button is off and says why", async () => {
    setViewportWidth(1440);
    renderIn(team("test_analyst"));
    const button = await screen.findByRole("button", { name: "Nuevo proyecto" });
    expect(button).toBeDisabled();
    const why = "No puedes crear proyectos en «Pharos»: tu rol allí es Test Analyst.";
    expect(screen.getByTestId("new-project-blocked")).toHaveTextContent(why);
    expect(button).toHaveAttribute("title", expect.stringContaining(why));
    expect(button).toHaveAccessibleDescription(expect.stringContaining(why));
  });

  it("in Personal nothing changes: no workspace is sent", async () => {
    setViewportWidth(1440);
    renderIn(PERSONAL);
    await userEvent.click(await screen.findByRole("button", { name: "Nuevo proyecto" }));
    const wizard = screen.getByRole("dialog", { name: "Nuevo proyecto" });
    expect(within(wizard).queryByTestId("new-project-workspace")).toBeNull();
    await userEvent.click(within(wizard).getByRole("button", { name: "Siguiente" }));
    await userEvent.type(within(wizard).getByRole("textbox", { name: /Nombre/ }), "Solo{Enter}");
    expect(await screen.findByText("dentro")).toBeInTheDocument();
    expect(vi.mocked(projectApi.create).mock.calls[0][0]).not.toHaveProperty("workspaceId");
  });
});
