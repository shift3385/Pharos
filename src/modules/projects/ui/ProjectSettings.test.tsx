import { beforeEach, describe, expect, it, vi } from "vitest";
import { selectValue } from "@test/select";
import "@test/slow";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router";
import { renderWithProviders, i18n } from "@test/utils";
import { setViewportWidth } from "@test/viewport";
import { expectNoAxeViolations } from "@test/axe";
import { projectApi } from "../api/projectApi";
import { deleteConfirmWord } from "../model/projectTable";
import type { Project } from "../model/types";
import { ProjectSettings } from "./ProjectSettings";
import { WorkspaceContext, type Workspace, type WorkspaceContextValue } from "@modules/workspaces";

vi.mock("@modules/test-cases", () => ({ projectCaseCount: async () => 240 }));
vi.mock("@modules/test-plan", () => ({ projectHasPlan: async () => true }));
vi.mock("@modules/planner", () => ({ projectCardCount: async () => 12 }));
vi.mock("@modules/traceability", () => ({
  requirementApi: { list: async () => Array.from({ length: 48 }, (_, i) => ({ id: String(i) })) },
}));
// The «Campos personalizados» card (FLD-01) has its own tests; here it lists none.
vi.mock("@modules/custom-fields/api/customFieldApi", () => ({
  customFieldApi: { list: async () => [] },
}));
vi.mock("../api/projectApi", () => ({
  projectApi: {
    update: vi.fn(async () => null),
    remove: vi.fn(async () => undefined),
    get: vi.fn(),
    // The other projects, for the prefix overlap (NC-030).
    list: vi.fn(async () => [
      { id: "p1", name: "Portal Clientes v3", caseIdPrefix: "PCL-" },
      { id: "p2", name: "Pharos", caseIdPrefix: "PH-" },
    ]),
  },
}));

const PROJECT: Project = {
  id: "p1",
  workspaceId: "w",
  ownerId: "test-user",
  name: "Portal Clientes v3",
  caseIdPrefix: "PCL-",
  caseIdDigits: 4,
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
  revision: 1,
};

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function renderSettings(project = PROJECT) {
  return renderWithProviders(
    <>
      <Routes>
        <Route path="/projects/:id/settings" element={<ProjectSettings project={project} onSaved={() => {}} />} />
        <Route path="/projects" element={<p>lista</p>} />
      </Routes>
      <Where />
    </>,
    { route: "/projects/p1/settings" },
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("es");
  vi.mocked(projectApi.update).mockClear();
  vi.mocked(projectApi.remove).mockClear();
});

describe("Ajustes del proyecto (SPEC §6/§8)", () => {
  it("previews the numbering and saves name, prefix and digits", async () => {
    setViewportWidth(1440);
    renderSettings();
    expect(screen.getByText("PCL-0001")).toBeInTheDocument();
    await selectValue(screen.getByRole("combobox", { name: "Dígitos del número" }), "3");
    expect(screen.getByText("PCL-001")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(projectApi.update).toHaveBeenCalledWith(
      "p1",
      expect.objectContaining({ name: "Portal Clientes v3", caseIdPrefix: "PCL-", caseIdDigits: 3 }),
    );
    await expectNoAxeViolations();
  });

  it("a prefix that overlaps another project's is explained and not saved (NC-030)", async () => {
    setViewportWidth(1440);
    renderSettings();
    const field = screen.getByLabelText("Prefijo de ID de caso");
    await userEvent.clear(field);
    await userEvent.type(field, "PHA-");
    expect(await screen.findByText(/Se solapa con «PH-» de Pharos/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(projectApi.update).not.toHaveBeenCalled();
    await userEvent.clear(field);
    await userEvent.type(field, "PCV-");
    expect(screen.queryByText(/Se solapa/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(projectApi.update).toHaveBeenCalledWith("p1", expect.objectContaining({ caseIdPrefix: "PCV-" }));
  });

  it("«Historial en el plan exportado» starts at the current version and saves the choice (PLN-02)", async () => {
    setViewportWidth(1440);
    renderSettings();
    const group = screen.getByRole("group", { name: "Historial en el plan exportado" });
    const current = within(group).getByRole("radio", { name: /Solo la versión vigente/ });
    const revisions = within(group).getByRole("radio", { name: /Historial de revisiones/ });
    expect(current).toBeChecked();
    await userEvent.click(revisions);
    expect(projectApi.update).toHaveBeenCalledWith(
      "p1",
      expect.objectContaining({ name: "Portal Clientes v3", caseIdDigits: 4, planExportHistory: "revisions" }),
    );
    expect(revisions).toBeChecked();
    await expectNoAxeViolations();
  });

  it("shows the saved history setting of the project", () => {
    setViewportWidth(1440);
    renderSettings({ ...PROJECT, planExportHistory: "revisions" });
    expect(screen.getByRole("radio", { name: /Historial de revisiones/ })).toBeChecked();
  });

  it("a blank name blocks saving and is explained", async () => {
    setViewportWidth(1440);
    renderSettings();
    await userEvent.clear(screen.getByRole("textbox", { name: /Nombre del proyecto/ }));
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(projectApi.update).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: /Nombre del proyecto/ })).toHaveAttribute("aria-invalid", "true");
  });

  it("deleting shows what is lost, needs the prefix typed and closes only with «Cancelar»", async () => {
    setViewportWidth(1440);
    renderSettings();
    await userEvent.click(screen.getByRole("button", { name: "Eliminar proyecto" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Eliminar proyecto" });
    const loss = within(dialog).getByRole("list", { name: "Se eliminará" });
    expect(loss).toHaveTextContent("1 plan");
    expect(loss).toHaveTextContent("240 casos");
    expect(loss).toHaveTextContent("48 requisitos");
    expect(loss).toHaveTextContent("12 tarjetas");
    const confirm = within(dialog).getByRole("button", { name: "Sí, eliminar todo" });
    expect(confirm).toBeDisabled();
    await expectNoAxeViolations();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Escribe «PCL» para confirmar" }), "PCL");
    await userEvent.click(confirm);
    expect(projectApi.remove).toHaveBeenCalledWith("p1", "test-user");
    expect(await screen.findByText("lista")).toBeInTheDocument();
  });

  it("«Cancelar» closes the dialog without deleting", async () => {
    setViewportWidth(390);
    renderSettings();
    await userEvent.click(screen.getByRole("button", { name: "Eliminar proyecto" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(projectApi.remove).not.toHaveBeenCalled();
  });

  it("the word to type is the prefix without its separator, or the name without a prefix", () => {
    expect(deleteConfirmWord({ name: "X", caseIdPrefix: "ATS_" })).toBe("ATS");
    expect(deleteConfirmWord({ name: " Mi proyecto ", caseIdPrefix: "" })).toBe("Mi proyecto");
  });
});

describe("«Workspace» card (NC-13)", () => {
  const PERSONAL: Workspace = { id: "ws-p", name: "Personal", kind: "personal", role: "test_manager", members: [] };
  const TEAM: Workspace = { id: "ws-t", name: "Pharos", kind: "shared", role: "test_manager", members: [] };

  function renderWith(workspaces: Workspace[], project = PROJECT) {
    const value: WorkspaceContextValue = {
      available: workspaces.length > 0,
      workspaces,
      current: workspaces[0] ?? null,
      setCurrent: () => {},
      role: "test_manager",
      can: () => true,
      reload: async () => {},
    };
    return renderWithProviders(
      <WorkspaceContext.Provider value={value}>
        <ProjectSettings project={project} onSaved={() => {}} />
      </WorkspaceContext.Provider>,
    );
  }

  it("a personal project offers to share it, and the dialog opens from here", async () => {
    renderWith([PERSONAL, TEAM], { ...PROJECT, workspaceId: "ws-p" });
    expect(screen.getByTestId("project-workspace")).toHaveTextContent("Este proyecto está en tu workspace Personal");
    await userEvent.click(screen.getByTestId("settings-share"));
    expect(screen.getByRole("dialog", { name: "Compartir «Portal Clientes v3»" })).toBeInTheDocument();
  });

  it("a shared project says where it is and offers no move", () => {
    renderWith([PERSONAL, TEAM], { ...PROJECT, workspaceId: "ws-t" });
    expect(screen.getByTestId("project-workspace")).toHaveTextContent("Este proyecto está en «Pharos».");
    expect(screen.queryByTestId("settings-share")).toBeNull();
  });

  it("is not shown without workspaces", () => {
    renderWith([]);
    expect(screen.queryByTestId("project-workspace")).toBeNull();
  });
});
