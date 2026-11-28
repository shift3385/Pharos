import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, i18n } from "@test/utils";
import { ProfilePage } from "./ui/ProfilePage";
import { setViewportWidth } from "@test/viewport";
import { expectNoAxeViolations } from "@test/axe";

vi.mock("./api/profileApi", () => ({
  profileApi: {
    get: vi.fn(),
    upsert: vi.fn(),
  },
}));

// The account security card (SEC-08) has its own tests.
vi.mock("@modules/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@modules/auth")>();
  const status = { total: 10, remaining: 10, generatedAt: null, lastUsedAt: null };
  return {
    ...actual,
    accountApi: { changePassword: vi.fn(), recoveryStatus: vi.fn(async () => status), regenerateCodes: vi.fn() },
  };
});

import { profileApi } from "./api/profileApi";

const savedProfile = {
  id: "1",
  workspaceId: "w",
  displayName: "QA",
  firstName: "Quality",
  lastName: "Analyst",
  role: "test_manager",
  createdBy: "1",
  updatedBy: "1",
  createdAt: "2026-07-15T00:00:00Z",
  updatedAt: "2026-07-15T00:00:00Z",
  revision: 2,
};

describe("profile page", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("es");
    vi.clearAllMocks();
    vi.mocked(profileApi.get).mockResolvedValue(null);
  });

  it("prefills from the signed-in user and saves a change via the API", async () => {
    vi.mocked(profileApi.upsert).mockResolvedValue({ ...savedProfile, displayName: "QA 2" });
    const user = userEvent.setup();
    renderWithProviders(<ProfilePage />);

    // Seeded from the authenticated user (test session).
    await screen.findByDisplayValue("Quality");
    const alias = screen.getByDisplayValue("QA");
    await user.clear(alias);
    await user.type(alias, "QA 2");

    await user.click(screen.getByRole("button", { name: "Guardar" }));

    expect(profileApi.upsert).toHaveBeenCalledWith({
      displayName: "QA 2",
      firstName: "Quality",
      lastName: "Analyst",
    }, "test-user");
    expect(await screen.findByText("Guardado")).toBeInTheDocument();
    // Saved: the form is clean again (NC-3).
    expect(screen.getByRole("button", { name: "Guardar" })).toBeDisabled();
  });

  // NC-3: «Guardar» only with changes; saving the same values writes nothing,
  // and the local revision counter is not shown.
  it("enables «Guardar» only when a value changed and never saves an unchanged form", async () => {
    vi.mocked(profileApi.get).mockResolvedValue(savedProfile);
    const user = userEvent.setup();
    renderWithProviders(<ProfilePage />);
    const alias = await screen.findByDisplayValue("QA");
    const save = screen.getByRole("button", { name: "Guardar" });
    expect(save).toBeDisabled();

    await user.type(alias, "!");
    expect(save).toBeEnabled();
    // Back to the stored value: clean again.
    await user.type(alias, "{Backspace}");
    expect(save).toBeDisabled();

    // Enter in a field submits the form: still nothing is written.
    await user.type(alias, "{Enter}");
    expect(profileApi.upsert).not.toHaveBeenCalled();
  });

  it("does not show the «Revisión» counter", async () => {
    vi.mocked(profileApi.get).mockResolvedValue(savedProfile);
    renderWithProviders(<ProfilePage />);
    await screen.findByDisplayValue("QA");
    expect(screen.getByText("Creado")).toBeInTheDocument();
    expect(screen.queryByText("Revisión")).toBeNull();
    expect(screen.queryByTestId("profile-revision")).toBeNull();
  });

  it("shows «Administrador del servidor» only to an administrator (SEC-11)", async () => {
    const { unmount } = renderWithProviders(<ProfilePage />);
    await screen.findByDisplayValue("Quality");
    expect(screen.queryByTestId("profile-admin")).toBeNull();
    unmount();
    renderWithProviders(<ProfilePage />, { admin: true });
    expect(await screen.findByTestId("profile-admin")).toHaveTextContent("Administrador del servidor");
  });

  it("keeps the form disabled until the profile has loaded", async () => {
    let finish: (value: typeof savedProfile) => void = () => {};
    vi.mocked(profileApi.get).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderWithProviders(<ProfilePage />);

    expect(screen.getByLabelText(/Nombre/, { selector: "#firstName" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Guardar" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Cargando");

    await act(async () => finish({ ...savedProfile, firstName: "Stored" }));

    const first = screen.getByDisplayValue("Stored");
    expect(first).toBeEnabled();
    // Loaded and clean: «Guardar» waits for a change (NC-3).
    expect(screen.getByRole("button", { name: "Guardar" })).toBeDisabled();
    expect(screen.queryByText("Cargando…")).toBeNull();
  });

  it("if the profile cannot be read, falls back to the signed-in user and enables the form", async () => {
    vi.mocked(profileApi.get).mockRejectedValue(new Error("db"));
    renderWithProviders(<ProfilePage />);

    expect(await screen.findByDisplayValue("Quality")).toBeEnabled();
    expect(screen.getByRole("button", { name: "Guardar" })).toBeDisabled();
  });

  it("shows who is signed in and keeps «Cerrar sesión» for mobile only", async () => {
    setViewportWidth(1440);
    const { unmount } = renderWithProviders(<ProfilePage />);
    await screen.findByDisplayValue("Quality");
    // The profile: the alias and, under it, the official name (GLOSARIO, FIX-43).
    expect(document.querySelector(".profile__name")).toHaveTextContent(/^QA$/);
    expect(screen.getByTestId("profile-official")).toHaveTextContent(/^Quality Analyst$/);
    expect(screen.getByTitle("qa@pharos.dev")).toHaveTextContent(
      "qa@pharos.dev",
    );
    expect(screen.queryByRole("button", { name: "Cerrar sesión" })).toBeNull();
    unmount();

    setViewportWidth(390);
    renderWithProviders(<ProfilePage />);
    await screen.findByDisplayValue("Quality");
    expect(
      screen.getByRole("button", { name: "Cerrar sesión" }),
    ).toBeInTheDocument();
  });

  it("offers «Según el sistema» and keeps it chosen (NC-022, MAN-03)", async () => {
    const user = userEvent.setup();
    setViewportWidth(1440);
    renderWithProviders(<ProfilePage />);
    await screen.findByDisplayValue("Quality");
    const theme = screen.getByRole("radiogroup", { name: "Tema" });
    await user.click(within(theme).getByRole("radio", { name: "Según el sistema" }));
    expect(within(theme).getByRole("radio", { name: "Según el sistema" })).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("pharos.theme")).toBe("system");
    await user.click(within(theme).getByRole("radio", { name: "Claro" }));
  });

  it("changes language and theme from Preferencias", async () => {
    const user = userEvent.setup();
    setViewportWidth(1440);
    renderWithProviders(<ProfilePage />);
    await screen.findByDisplayValue("Quality");

    const theme = screen.getByRole("radiogroup", { name: "Tema" });
    const before = document.documentElement.getAttribute("data-theme");
    const other = before === "dark" ? "Claro" : "Oscuro";
    await user.click(within(theme).getByRole("radio", { name: other }));
    expect(within(theme).getByRole("radio", { name: other })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(document.documentElement.getAttribute("data-theme")).not.toBe(
      before,
    );

    const language = screen.getByRole("radiogroup", { name: "Idioma" });
    expect(
      within(language).getByRole("radio", { name: "Español" }),
    ).toHaveAttribute("aria-checked", "true");
    await user.click(within(language).getByRole("radio", { name: "English" }));
    expect(
      screen.getByRole("heading", { name: "Preferences" }),
    ).toBeInTheDocument();
    await i18n.changeLanguage("es");
  });

  it("passes axe; the recovery key lives in Administración › Seguridad now", async () => {
    setViewportWidth(390);
    renderWithProviders(<ProfilePage />);
    await screen.findByDisplayValue("Quality");
    expect(
      screen.queryByRole("heading", { name: "Clave de recuperación" }),
    ).not.toBeInTheDocument();
    await expectNoAxeViolations();
  });
});

// FIX-46: the local store writes UTC with no zone («2026-11-20 15:00:00»);
// the page shows it in local time, as every other date of the app.
describe("profile audit times", () => {
  it("reads a zone-less stored time as UTC", async () => {
    await i18n.changeLanguage("es");
    vi.mocked(profileApi.get).mockResolvedValue({ ...savedProfile, createdAt: "2026-11-20 15:00:00", updatedAt: "2026-11-20 15:00:00" });
    renderWithProviders(<ProfilePage />);
    const expected = new Intl.DateTimeFormat("es", { dateStyle: "medium", timeStyle: "short" }).format(new Date(Date.UTC(2026, 10, 20, 15)));
    expect((await screen.findAllByText(expected)).length).toBe(2);
  });
});
