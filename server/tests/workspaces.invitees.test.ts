// Invitations to people (NC-11, NC-12; ADR-0042 §4, amendment 2026-11-28):
// looking up accounts to invite, several people at once, and accepting or
// declining by id, only by the invitee and only once.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { setupTestApp, truncateAll } from "./helpers";
import {
  FEATURES_HEADER,
  SERVER_FEATURES,
  SERVER_VERSION,
  VERSION_HEADER,
} from "../src/modules/sync/sync.version";
import { INVITEE_SEARCH_RATE } from "../src/modules/workspaces/workspaces.routes";

let app: FastifyInstance;
let pool: Pool;

beforeAll(async () => {
  ({ app, pool } = await setupTestApp());
});
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await truncateAll(pool);
});

interface Account {
  token: string;
  userId: string;
}

async function register(
  email: string,
  firstName: string,
  lastName: string,
): Promise<Account> {
  const res = await app.inject({
    method: "POST",
    url: "/auth/register",
    payload: {
      email,
      password: "supersecret1",
      displayName: firstName,
      firstName,
      lastName,
    },
  });
  const body = res.json();
  return { token: body.accessToken, userId: body.user.id };
}

const headers = (a: Account) => ({
  authorization: `Bearer ${a.token}`,
  [VERSION_HEADER]: SERVER_VERSION,
  [FEATURES_HEADER]: SERVER_FEATURES.join(","),
});
const call = (a: Account, method: string, url: string, payload?: unknown) =>
  app.inject({
    method: method as "GET",
    url,
    headers: headers(a),
    payload: payload as object,
  });

async function createShared(a: Account, name = "Equipo QA"): Promise<string> {
  const res = await call(a, "POST", "/workspaces", { name });
  expect(res.statusCode).toBe(201);
  return res.json().id;
}
const search = (a: Account, ws: string, q: string) =>
  call(a, "GET", `/workspaces/${ws}/invitees?q=${encodeURIComponent(q)}`);
const batch = (a: Account, ws: string, body: object) =>
  call(a, "POST", `/workspaces/${ws}/invitations/batch`, body);
const notices = async (a: Account) =>
  (await call(a, "GET", "/api/me/notifications?since=0")).json().items as {
    kind: string;
    subject: { id: string };
    data: Record<string, unknown>;
    readAt: string | null;
  }[];

describe("«Nombre o correo»: looking up accounts (NC-11)", () => {
  it("finds a few active non-members by name or e-mail start, from three characters", async () => {
    const ana = await register("ana@pharos.dev", "Ana", "Pérez");
    const jorge = await register("jorge@pharos.dev", "Jorge", "Meneses");
    await register("jordana@pharos.dev", "Jordana", "Ruiz");
    const marta = await register("marta@otro.dev", "Marta", "Gil");
    const ws = await createShared(ana);

    expect((await search(ana, ws, "jo")).json().people).toEqual([]);
    const found = (await search(ana, ws, "jor")).json().people;
    expect(found.map((p: { email: string }) => p.email).sort()).toEqual([
      "jordana@pharos.dev",
      "jorge@pharos.dev",
    ]);
    expect(
      found.find((p: { userId: string }) => p.userId === jorge.userId),
    ).toEqual({
      userId: jorge.userId,
      name: "Jorge Meneses",
      email: "jorge@pharos.dev",
    });
    // By a part of the name; the e-mail only by its start.
    expect(
      (await search(ana, ws, "gil"))
        .json()
        .people.map((p: { userId: string }) => p.userId),
    ).toEqual([marta.userId]);
    expect((await search(ana, ws, "otro.dev")).json().people).toEqual([]);
    // LIKE wildcards are text.
    expect((await search(ana, ws, "%%%")).json().people).toEqual([]);
    // Never oneself, and nobody already a member.
    expect((await search(ana, ws, "ana@")).json().people).toEqual([]);
    const inv = (
      await batch(ana, ws, { role: "viewer", people: [{ text: "x" }] })
    ).json().invitations[0];
    await call(jorge, "POST", "/invitations/accept", { code: inv.code });
    expect(
      (await search(ana, ws, "jor"))
        .json()
        .people.map((p: { email: string }) => p.email),
    ).toEqual(["jordana@pharos.dev"]);
    // A disabled account is not offered.
    await pool.query("UPDATE users SET disabled_at = now() WHERE id = $1", [
      marta.userId,
    ]);
    expect((await search(ana, ws, "marta")).json().people).toEqual([]);
  });

  it("returns five at most", async () => {
    const ana = await register("ana@pharos.dev", "Ana", "Pérez");
    for (let i = 0; i < 7; i++)
      await register(`tester${i}@pharos.dev`, `Tester${i}`, "QA");
    const ws = await createShared(ana);
    expect((await search(ana, ws, "tester")).json().people).toHaveLength(5);
  });

  it("only who may invite there searches, and not in a personal workspace", async () => {
    const ana = await register("ana@pharos.dev", "Ana", "Pérez");
    const luis = await register("luis@pharos.dev", "Luis", "Mora");
    const out = await register("out@pharos.dev", "Fuera", "Nadie");
    const ws = await createShared(ana);
    const inv = (
      await batch(ana, ws, { role: "test_analyst", people: [{ text: "Luis" }] })
    ).json().invitations[0];
    await call(luis, "POST", "/invitations/accept", { code: inv.code });
    // A Test Analyst member: 403; an outsider: not found (404); no session: 401.
    expect((await search(luis, ws, "fuera")).statusCode).toBe(403);
    expect((await search(out, ws, "luis")).statusCode).toBe(404);
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/workspaces/${ws}/invitees?q=luis`,
        })
      ).statusCode,
    ).toBe(401);
    const personal = (await call(ana, "GET", "/workspaces"))
      .json()
      .workspaces.find((w: { kind: string }) => w.kind === "personal").id;
    expect((await search(ana, personal, "luis")).json().code).toBe(
      "personal_workspace",
    );
  });

  it("is rate-limited per account", async () => {
    const ana = await register("ana@pharos.dev", "Ana", "Pérez");
    const bea = await register("bea@pharos.dev", "Bea", "Soto");
    const ws = await createShared(ana);
    const wsB = await createShared(bea);
    for (let i = 0; i < INVITEE_SEARCH_RATE.max; i++)
      expect((await search(ana, ws, "abc")).statusCode).toBe(200);
    const over = await search(ana, ws, "abc");
    expect([over.statusCode, over.json().code]).toEqual([429, "rate_limited"]);
    // Another account keeps its own allowance.
    expect((await search(bea, wsB, "abc")).statusCode).toBe(200);
  });
});

describe("several people at once (NC-12)", () => {
  it("an account gets a direct invitation without code; anyone else gets their own code", async () => {
    const ana = await register("ana@pharos.dev", "Ana", "Pérez");
    const jorge = await register("jorge@pharos.dev", "Jorge", "Meneses");
    const bea = await register("bea@pharos.dev", "Bea", "Soto");
    const ws = await createShared(ana);
    const res = await batch(ana, ws, {
      role: "test_analyst",
      expiresInDays: 7,
      people: [
        { userId: jorge.userId },
        // A typed e-mail of an account counts as that account.
        { text: "BEA@pharos.dev" },
        { text: "luis@externo.com" },
        { text: "Carla, la nueva" },
        // Twice the same person: once.
        { userId: jorge.userId },
        // Oneself (a member): nothing is made.
        { text: "ana@pharos.dev" },
      ],
    });
    expect(res.statusCode).toBe(201);
    const items = res.json().invitations as {
      outcome: string;
      id?: string;
      code?: string;
      note?: string | null;
      invitee?: { userId: string } | null;
      role?: string;
    }[];
    expect(items.map((i) => i.outcome)).toEqual([
      "invited",
      "invited",
      "code",
      "code",
      "already_member",
    ]);
    expect(items[0]).toMatchObject({
      invitee: { userId: jorge.userId, name: "Jorge Meneses" },
      role: "test_analyst",
    });
    expect(items[0].code).toBeUndefined();
    expect(items[1].invitee?.userId).toBe(bea.userId);
    expect(items[2]).toMatchObject({ note: "luis@externo.com", invitee: null });
    expect(items[2].code).toMatch(/^PHX-/);
    expect(items[3].code).toMatch(/^PHX-/);
    expect(items[2].code).not.toBe(items[3].code);
    // A direct invitation has no code stored at all.
    const stored = await pool.query(
      "SELECT token_hash, invitee_id FROM workspace_invitations WHERE id = $1",
      [items[0].id],
    );
    expect(stored.rows[0]).toEqual({
      token_hash: null,
      invitee_id: jorge.userId,
    });
    // Jorge and Bea are told, with «Aceptar» / «Rechazar».
    const [n] = await notices(jorge);
    expect(n).toMatchObject({
      kind: "invitation.received",
      subject: { id: items[0].id },
      data: { role: "test_analyst", respond: true },
    });
    expect(n.data.path).toBeUndefined();
    expect((await notices(bea)).map((x) => x.kind)).toEqual([
      "invitation.received",
    ]);
    // The inviter sees each one, with whom it is for.
    const list = (
      await call(ana, "GET", `/workspaces/${ws}/invitations`)
    ).json().invitations as {
      status: string;
      invitee: { userId: string } | null;
    }[];
    expect(list).toHaveLength(4);
    expect(
      list
        .filter((i) => i.invitee)
        .map((i) => i.invitee!.userId)
        .sort(),
    ).toEqual([jorge.userId, bea.userId].sort());
    // The free-text codes work as always.
    const luis = await register("luis@externo.com", "Luis", "Mora");
    expect(
      (await call(luis, "POST", "/invitations/accept", { code: items[2].code }))
        .statusCode,
    ).toBe(200);
  });

  it("with nobody, one code for whoever gets it; only a Test Manager; at most 20 people", async () => {
    const ana = await register("ana@pharos.dev", "Ana", "Pérez");
    const luis = await register("luis@pharos.dev", "Luis", "Mora");
    const ws = await createShared(ana);
    const res = await batch(ana, ws, { role: "viewer" });
    expect(res.json().invitations).toMatchObject([
      { outcome: "code", note: null, invitee: null },
    ]);
    await call(luis, "POST", "/invitations/accept", {
      code: res.json().invitations[0].code,
    });
    expect(
      (await batch(luis, ws, { role: "viewer", people: [{ text: "x" }] }))
        .statusCode,
    ).toBe(403);
    const many = Array.from({ length: 21 }, (_, i) => ({ text: `p${i}` }));
    expect(
      (await batch(ana, ws, { role: "viewer", people: many })).statusCode,
    ).toBe(400);
    expect(
      (
        await batch(ana, ws, {
          role: "viewer",
          people: [{ userId: "not-a-uuid" }],
        })
      ).statusCode,
    ).toBe(400);
    const ghost = await batch(ana, ws, {
      role: "viewer",
      people: [{ userId: "00000000-0000-4000-8000-000000000000" }],
    });
    expect([ghost.statusCode, ghost.json().code]).toEqual([
      404,
      "invitee_not_found",
    ]);
  });

  it("inviting again replaces the open invitation, and its old notice is closed", async () => {
    const ana = await register("ana@pharos.dev", "Ana", "Pérez");
    const jorge = await register("jorge@pharos.dev", "Jorge", "Meneses");
    const ws = await createShared(ana);
    const first = (
      await batch(ana, ws, {
        role: "viewer",
        people: [{ userId: jorge.userId }],
      })
    ).json().invitations[0];
    const second = (
      await batch(ana, ws, {
        role: "test_analyst",
        people: [{ userId: jorge.userId }],
      })
    ).json().invitations[0];
    expect(
      (await call(jorge, "POST", `/invitations/${first.id}/accept`)).statusCode,
    ).toBe(410);
    const byId = Object.fromEntries(
      (await notices(jorge)).map((n) => [n.subject.id, n.data.status]),
    );
    expect(byId).toEqual({ [first.id]: "closed", [second.id]: undefined });
    const joined = await call(
      jorge,
      "POST",
      `/invitations/${second.id}/accept`,
    );
    expect(joined.json().role).toBe("test_analyst");
  });
});

describe("accepting or declining by id (NC-12)", () => {
  async function setup() {
    const ana = await register("ana@pharos.dev", "Ana", "Pérez");
    const jorge = await register("jorge@pharos.dev", "Jorge", "Meneses");
    const eve = await register("eve@pharos.dev", "Eve", "Otra");
    const ws = await createShared(ana);
    const inv = (
      await batch(ana, ws, {
        role: "test_analyst",
        people: [{ userId: jorge.userId }],
      })
    ).json().invitations[0];
    return { ana, jorge, eve, ws, inv };
  }

  it("only the invitee accepts, once; the inviter sees it and the notice says so", async () => {
    const { ana, jorge, eve, ws, inv } = await setup();
    // Someone else cannot, and learns nothing (the same 410).
    const stranger = await call(eve, "POST", `/invitations/${inv.id}/accept`);
    expect([stranger.statusCode, stranger.json().code]).toEqual([
      410,
      "invitation_invalid",
    ]);
    expect(
      (await call(ana, "POST", `/invitations/${inv.id}/accept`)).statusCode,
    ).toBe(410);
    const ok = await call(jorge, "POST", `/invitations/${inv.id}/accept`);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({
      id: ws,
      name: "Equipo QA",
      role: "test_analyst",
    });
    // Not again.
    expect(
      (await call(jorge, "POST", `/invitations/${inv.id}/accept`)).statusCode,
    ).toBe(410);
    expect(
      (await call(jorge, "POST", `/invitations/${inv.id}/decline`)).statusCode,
    ).toBe(410);
    // The inviter: a member now (and «member.joined»).
    const list = (
      await call(ana, "GET", `/workspaces/${ws}/invitations`)
    ).json().invitations;
    expect(list[0].status).toBe("accepted");
    expect((await notices(ana)).map((n) => n.kind)).toEqual(["member.joined"]);
    // Jorge's notice: «Aceptada», and read.
    const [n] = await notices(jorge);
    expect(n.data.status).toBe("accepted");
    expect(n.readAt).not.toBeNull();
  });

  it("the invitee declines: it cannot be used afterwards and the inviter sees «Rechazada»", async () => {
    const { ana, jorge, ws, inv } = await setup();
    expect(
      (await call(jorge, "POST", `/invitations/${inv.id}/decline`)).statusCode,
    ).toBe(204);
    expect(
      (await call(jorge, "POST", `/invitations/${inv.id}/accept`)).statusCode,
    ).toBe(410);
    expect(
      (await call(jorge, "POST", `/invitations/${inv.id}/decline`)).statusCode,
    ).toBe(410);
    expect(
      (await call(ana, "GET", `/workspaces/${ws}/invitations`)).json()
        .invitations[0].status,
    ).toBe("declined");
    expect((await notices(jorge))[0].data.status).toBe("declined");
    // Nothing to revoke any more.
    expect(
      (await call(ana, "DELETE", `/workspaces/${ws}/invitations/${inv.id}`))
        .statusCode,
    ).toBe(204);
    expect(
      (await call(ana, "GET", `/workspaces/${ws}/invitations`)).json()
        .invitations[0].status,
    ).toBe("declined");
    const members = (await call(ana, "GET", "/workspaces"))
      .json()
      .workspaces.find((w: { id: string }) => w.id === ws).members;
    expect(members).toHaveLength(1);
  });

  it("a revoked or expired invitation cannot be accepted; a bad id is refused", async () => {
    const { ana, jorge, ws, inv } = await setup();
    expect(
      (await call(ana, "DELETE", `/workspaces/${ws}/invitations/${inv.id}`))
        .statusCode,
    ).toBe(204);
    expect(
      (await call(jorge, "POST", `/invitations/${inv.id}/accept`)).statusCode,
    ).toBe(410);
    expect((await notices(jorge))[0].data.status).toBe("closed");
    const again = (
      await batch(ana, ws, {
        role: "viewer",
        people: [{ userId: jorge.userId }],
      })
    ).json().invitations[0];
    await pool.query(
      "UPDATE workspace_invitations SET expires_at = now() - interval '1 minute' WHERE id = $1",
      [again.id],
    );
    expect(
      (await call(jorge, "POST", `/invitations/${again.id}/accept`)).statusCode,
    ).toBe(410);
    expect(
      (await call(jorge, "POST", "/invitations/nope/accept")).statusCode,
    ).toBe(400);
  });

  it("the older endpoint: a note with an account's e-mail can also be accepted by id; its code then is used", async () => {
    const ana = await register("ana@pharos.dev", "Ana", "Pérez");
    const luis = await register("luis@pharos.dev", "Luis", "Mora");
    const ws = await createShared(ana);
    const inv = (
      await call(ana, "POST", `/workspaces/${ws}/invitations`, {
        role: "viewer",
        note: "luis@pharos.dev",
      })
    ).json();
    expect(inv.invitee).toMatchObject({ userId: luis.userId });
    expect((await notices(luis))[0].data).toMatchObject({
      path: "/workspaces/join",
      respond: true,
    });
    expect(
      (await call(luis, "POST", `/invitations/${inv.id}/accept`)).statusCode,
    ).toBe(200);
    const reuse = await call(luis, "POST", "/invitations/preview", {
      code: inv.code,
    });
    expect([reuse.statusCode, reuse.json().code]).toEqual([
      410,
      "invitation_invalid",
    ]);
  });

  it("a declined invitation's code no longer works either", async () => {
    const ana = await register("ana@pharos.dev", "Ana", "Pérez");
    const luis = await register("luis@pharos.dev", "Luis", "Mora");
    const eve = await register("eve@pharos.dev", "Eve", "Otra");
    const ws = await createShared(ana);
    const inv = (
      await call(ana, "POST", `/workspaces/${ws}/invitations`, {
        role: "viewer",
        note: "luis@pharos.dev",
      })
    ).json();
    expect(
      (await call(luis, "POST", `/invitations/${inv.id}/decline`)).statusCode,
    ).toBe(204);
    expect(
      (await call(eve, "POST", "/invitations/accept", { code: inv.code }))
        .statusCode,
    ).toBe(410);
  });

  it("someone else using the code closes the invitee's notice", async () => {
    const ana = await register("ana@pharos.dev", "Ana", "Pérez");
    const luis = await register("luis@pharos.dev", "Luis", "Mora");
    const eve = await register("eve@pharos.dev", "Eve", "Otra");
    const ws = await createShared(ana);
    const inv = (
      await call(ana, "POST", `/workspaces/${ws}/invitations`, {
        role: "viewer",
        note: "luis@pharos.dev",
      })
    ).json();
    expect(
      (await call(eve, "POST", "/invitations/accept", { code: inv.code }))
        .statusCode,
    ).toBe(200);
    expect((await notices(luis))[0].data.status).toBe("closed");
    expect(
      (await call(luis, "POST", `/invitations/${inv.id}/accept`)).statusCode,
    ).toBe(410);
  });
});
