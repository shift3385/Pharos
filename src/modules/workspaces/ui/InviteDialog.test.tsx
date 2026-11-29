// «Invitar» with «Nombre o correo» (NC-11, NC-12): suggestions after a
// pause, people as chips, one code per person without an account with its
// own «Copiar», and the older server's way when the server lacks it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, i18n } from "@test/utils";
import { expectNoAxeViolations } from "@test/axe";
import { InviteDialog } from "./InviteDialog";

const ME = "test-user";
type Answer = { status?: number; body?: unknown };
let requests: { method: string; path: string; body: unknown }[] = [];

function serve(
  routes: Record<string, Answer | ((body: unknown, path: string) => Answer)>,
) {
  localStorage.setItem(
    "pharos.session",
    JSON.stringify({ accessToken: "tok", refreshToken: "r", user: { id: ME } }),
  );
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const method = init.method ?? "GET";
      const path = String(url).replace(/^https?:\/\/[^/]+/, "");
      const body = init.body ? JSON.parse(init.body as string) : undefined;
      requests.push({ method, path, body });
      const key = `${method} ${path.split("?")[0]}`;
      const route = routes[key];
      const answer =
        typeof route === "function"
          ? route(body, path)
          : (route ?? { status: 404, body: { code: "not_found" } });
      return answer.status === 204
        ? new Response(null, { status: 204 })
        : new Response(JSON.stringify(answer.body ?? {}), {
            status: answer.status ?? 200,
          });
    }),
  );
}

const JORGE = {
  userId: "u-jorge",
  name: "Jorge Meneses",
  email: "jorge@pharos.dev",
};
const JORDANA = {
  userId: "u-jordana",
  name: "Jordana Ruiz",
  email: "jordana@pharos.dev",
};
const searches = () =>
  requests.filter((r) => r.path.startsWith("/workspaces/ws-t/invitees"));
const times = {
  createdAt: "2026-11-28T10:00:00Z",
  expiresAt: "2026-12-05T10:00:00Z",
  status: "pending",
};

function open() {
  const onDone = vi.fn();
  renderWithProviders(
    <InviteDialog
      workspaceId="ws-t"
      workspaceName="Equipo QA"
      onDone={onDone}
      onCancel={vi.fn()}
    />,
  );
  return {
    onDone,
    dialog: screen.getByRole("dialog", { name: "Invitar a Equipo QA" }),
  };
}

beforeEach(async () => {
  await i18n.changeLanguage("es");
  localStorage.clear();
});
afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

describe("«Nombre o correo» (NC-11)", () => {
  it("asks the server once, about 300 ms after typing stops, and only from three letters", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    serve({
      "GET /workspaces/ws-t/invitees": { body: { people: [JORGE, JORDANA] } },
    });
    const { dialog } = open();
    const field = within(dialog).getByLabelText("Nombre o correo");
    await user.type(field, "jo");
    await vi.advanceTimersByTimeAsync(500);
    expect(searches()).toHaveLength(0);
    await user.type(field, "rge");
    await vi.advanceTimersByTimeAsync(200);
    expect(searches()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(150);
    expect(searches().map((r) => r.path)).toEqual([
      "/workspaces/ws-t/invitees?q=jorge",
    ]);
    const options = await within(dialog).findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "Jorge Menesesjorge@pharos.dev",
      "Jordana Ruizjordana@pharos.dev",
    ]);
    expect(field).toHaveAttribute("aria-expanded", "true");
  });

  it("people become chips: a suggestion, Enter, a comma; Backspace takes the last away", async () => {
    const user = userEvent.setup();
    serve({
      "GET /workspaces/ws-t/invitees": { body: { people: [JORGE, JORDANA] } },
    });
    const { dialog } = open();
    const field = within(dialog).getByLabelText("Nombre o correo");
    await user.type(field, "jor");
    await user.click(
      await within(dialog).findByRole("option", { name: /Jorge Meneses/ }),
    );
    // With the keyboard: the second suggestion (Jorge is already in).
    await user.type(field, "jor");
    await within(dialog).findByRole("option", { name: /Jordana/ });
    expect(
      within(dialog).queryByRole("option", { name: /Jorge Meneses/ }),
    ).toBeNull();
    await user.keyboard("{ArrowDown}{Enter}");
    await user.type(field, "luis@externo.com{Enter}");
    await user.type(field, "Carla,");
    const chips = () =>
      within(dialog)
        .getAllByTestId("invite-chip")
        .map((c) => [c.dataset.kind, c.textContent]);
    expect(chips()).toEqual([
      ["account", "Jorge Meneses · jorge@pharos.dev"],
      ["account", "Jordana Ruiz · jordana@pharos.dev"],
      ["text", "luis@externo.com"],
      ["text", "Carla"],
    ]);
    await user.keyboard("{Backspace}");
    expect(chips()).toHaveLength(3);
    await user.click(
      within(dialog).getByRole("button", { name: "Quitar a Jordana Ruiz" }),
    );
    expect(chips().map((c) => c[1])).toEqual([
      "Jorge Meneses · jorge@pharos.dev",
      "luis@externo.com",
    ]);
    expect(within(dialog).getByTestId("invite-create")).toHaveTextContent(
      "Invitar a 2 personas",
    );
    await expectNoAxeViolations(dialog);
  });

  it("a failed search (too many, or an older server) just offers nothing", async () => {
    const user = userEvent.setup();
    serve({
      "GET /workspaces/ws-t/invitees": {
        status: 429,
        body: { code: "rate_limited" },
      },
    });
    const { dialog } = open();
    await user.type(within(dialog).getByLabelText("Nombre o correo"), "jorge");
    await waitFor(() => expect(searches()).toHaveLength(1));
    expect(within(dialog).queryByRole("option")).toBeNull();
  });
});

describe("several people at once (NC-12)", () => {
  it("an account is told in Pharos; each other person gets a code with its own «Copiar»", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    serve({
      "GET /workspaces/ws-t/invitees": { body: { people: [JORGE] } },
      "POST /workspaces/ws-t/invitations/batch": {
        status: 201,
        body: {
          invitations: [
            {
              outcome: "invited",
              id: "i1",
              role: "viewer",
              note: "Jorge Meneses",
              invitee: JORGE,
              ...times,
            },
            {
              outcome: "code",
              id: "i2",
              code: "PHX-AAAA-BBBB",
              role: "viewer",
              note: "luis@externo.com",
              invitee: null,
              ...times,
            },
            {
              outcome: "code",
              id: "i3",
              code: "PHX-CCCC-DDDD",
              role: "viewer",
              note: "Carla",
              invitee: null,
              ...times,
            },
          ],
        },
      },
    });
    const { dialog } = open();
    const field = within(dialog).getByLabelText("Nombre o correo");
    await user.type(field, "jor");
    await user.click(
      await within(dialog).findByRole("option", { name: /Jorge/ }),
    );
    await user.type(field, "luis@externo.com{Enter}");
    // What is still typed counts too.
    await user.type(field, "Carla");
    expect(within(dialog).getByTestId("invite-create")).toHaveTextContent(
      "Invitar a 3 personas",
    );
    await user.click(within(dialog).getByTestId("invite-create"));

    const done = await screen.findByRole("dialog", {
      name: "Invitaciones creadas",
    });
    const sent = requests.find(
      (r) => r.path === "/workspaces/ws-t/invitations/batch",
    );
    expect(sent?.body).toEqual({
      role: "test_analyst",
      expiresInDays: 7,
      people: [
        { userId: "u-jorge" },
        { text: "luis@externo.com" },
        { text: "Carla" },
      ],
    });
    const rows = within(done).getAllByTestId("invite-result");
    expect(rows.map((r) => r.dataset.outcome)).toEqual([
      "invited",
      "code",
      "code",
    ]);
    expect(rows[0]).toHaveTextContent("Jorge Meneses");
    expect(rows[0]).toHaveTextContent("En Pharos");
    expect(within(rows[0]).queryByTestId("invite-code")).toBeNull();
    expect(
      within(done)
        .getAllByTestId("invite-code")
        .map((c) => c.textContent),
    ).toEqual(["PHX-AAAA-BBBB", "PHX-CCCC-DDDD"]);
    await user.click(
      within(rows[2]).getByRole("button", {
        name: "Copiar el texto de invitación de Carla",
      }),
    );
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining("Código: PHX-CCCC-DDDD"),
    );
    expect(writeText.mock.calls[0][0]).toContain("«Equipo QA»");
    await expectNoAxeViolations(done);
  });

  it("with nobody named, one code for whoever gets it", async () => {
    const user = userEvent.setup();
    serve({
      "POST /workspaces/ws-t/invitations/batch": {
        status: 201,
        body: {
          invitations: [
            {
              outcome: "code",
              id: "i1",
              code: "PHX-ZZZZ",
              role: "test_analyst",
              note: null,
              invitee: null,
              ...times,
            },
          ],
        },
      },
    });
    const { dialog } = open();
    expect(within(dialog).getByTestId("invite-create")).toHaveTextContent(
      "Crear invitación",
    );
    await user.click(within(dialog).getByTestId("invite-create"));
    const done = await screen.findByRole("dialog", {
      name: "Invitación creada",
    });
    expect(within(done).getByTestId("invite-result")).toHaveTextContent(
      "Cualquiera con el código",
    );
    expect(requests.find((r) => r.path.endsWith("/batch"))?.body).toMatchObject(
      { people: [] },
    );
  });

  it("an older server: one code per person through the earlier endpoint", async () => {
    const user = userEvent.setup();
    let n = 0;
    serve({
      "POST /workspaces/ws-t/invitations": (body) => ({
        status: 201,
        body: {
          id: `i${++n}`,
          code: `PHX-OLD-${n}`,
          ...(body as object),
          ...times,
        },
      }),
    });
    const { dialog } = open();
    const field = within(dialog).getByLabelText("Nombre o correo");
    await user.type(field, "Luis{Enter}Carla{Enter}");
    await user.click(within(dialog).getByTestId("invite-create"));
    const done = await screen.findByRole("dialog", {
      name: "Invitaciones creadas",
    });
    expect(
      within(done)
        .getAllByTestId("invite-code")
        .map((c) => c.textContent),
    ).toEqual(["PHX-OLD-1", "PHX-OLD-2"]);
    expect(
      requests
        .filter((r) => r.path === "/workspaces/ws-t/invitations")
        .map((r) => r.body),
    ).toEqual([
      { role: "test_analyst", note: "Luis", expiresInDays: 7 },
      { role: "test_analyst", note: "Carla", expiresInDays: 7 },
    ]);
  });
});
