// Invitations to people (NC-11, NC-12; ADR-0042 §4, amendment 2026-11-28).
//
// A Test Manager looks up the accounts of this server to invite («Nombre o
// correo»), and invites several people at once with one role:
//   - an account of the server gets an invitation tied to it, without a code:
//     only that account accepts or declines it, by id, from its notification;
//   - anyone else (a name, an e-mail without an account) gets their own
//     single-use code, as before (SYNC-07).
// These are extra methods of the workspace service: they share its
// transaction, its permission checks and its hooks.
import type { Pool, PoolClient } from "pg";
import { AppError } from "../auth/errors.js";
import { personNameSql } from "../auth/personName.js";
import { lockWorkspaces } from "../sync/sync.repository.js";
import { hashCode, newInvitationCode } from "./invitations.js";
import { requireRole } from "./access.js";
import type { Membership } from "./members.js";
import { isRole, type WorkspaceRole } from "./roles.js";
import type {
  ExpiryDays,
  InvitationView,
  WorkspaceHooks,
  WorkspaceView,
} from "./workspaces.service.js";

/** Suggestions per search, and the shortest text searched. */
export const INVITEE_SEARCH_LIMIT = 5;
export const INVITEE_SEARCH_MIN = 3;
/** People in one «Invitar». */
export const INVITE_BATCH_MAX = 20;

/** An account that can be invited, as the suggestions show it. */
export interface InviteeView {
  userId: string;
  name: string;
  email: string;
}

/** One person of a batch: an account picked from the suggestions, or what
 *  was typed (a name or an e-mail). */
export type InviteePerson = { userId: string } | { text: string };

/** What a batch made for each person. `invited`: an account of the server,
 *  told in Pharos (no code). `code`: its own code, shown once.
 *  `already_member`: nothing was made. */
export type BatchItem =
  | (InvitationView & { outcome: "invited" })
  | (InvitationView & { outcome: "code"; code: string })
  | { outcome: "already_member"; invitee: InviteeView };

/** How an invitation tied to a person ended, as its notification says it.
 *  `closed`: revoked, or its code used by someone else. */
export type InvitationSettlement = "accepted" | "declined" | "closed";

interface Ctx {
  pool: Pool;
  hooks: WorkspaceHooks;
  inTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T>;
  managed(
    c: PoolClient,
    userId: string,
    workspaceId: string,
  ): Promise<Membership>;
  joined(userId: string, workspaceId: string): Promise<WorkspaceView>;
  membersPath: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

export const invalidInvitation = () =>
  new AppError(
    410,
    "invitation_invalid",
    "This invitation was already used, declined, revoked or expired.",
  );

const conflict = (code: string, message: string) =>
  new AppError(409, code, message);

/** The open invitation row a person joins with (by code or by id). */
export interface OpenInvitation {
  id: string;
  workspace_id: string;
  role: string;
  invited_by: string;
  invitee_id: string | null;
  name: string;
}

/** Joins `userId` to the invitation's workspace with its role (back again if
 *  they were removed before) and marks it used. Inside the caller's
 *  transaction, with the invitation row locked. */
export async function joinWith(
  c: PoolClient,
  hooks: WorkspaceHooks,
  inv: OpenInvitation,
  userId: string,
  membersPath: string,
): Promise<void> {
  if (!isRole(inv.role)) throw invalidInvitation();
  await lockWorkspaces(c, [inv.workspace_id]);
  const current = await c.query(
    `SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND removed_at IS NULL`,
    [inv.workspace_id, userId],
  );
  if (current.rowCount)
    throw conflict(
      "already_member",
      "You are already a member of this workspace.",
    );
  await c.query(
    `INSERT INTO workspace_members (workspace_id, user_id, role, added_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (workspace_id, user_id) DO UPDATE
       SET role = EXCLUDED.role, added_by = EXCLUDED.added_by, added_at = now(), removed_at = NULL`,
    [inv.workspace_id, userId, inv.role, inv.invited_by],
  );
  await c.query(
    `UPDATE workspace_invitations SET accepted_by = $2, accepted_at = now() WHERE id = $1`,
    [inv.id, userId],
  );
  if (inv.invitee_id) {
    await hooks.invitationSettled?.(c, {
      invitationId: inv.id,
      inviteeUserId: inv.invitee_id,
      status: inv.invitee_id === userId ? "accepted" : "closed",
    });
  }
  await hooks.memberJoined?.(c, {
    workspaceId: inv.workspace_id,
    workspaceName: inv.name,
    userId,
    role: inv.role,
    path: membersPath,
  });
}

/** The «still open» condition of an invitation, on alias `i`. */
export const OPEN_SQL = `i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.declined_at IS NULL AND i.expires_at > now()`;

export function inviteeMethods(ctx: Ctx) {
  const { pool, hooks, inTx, managed } = ctx;

  return {
    /** «Nombre o correo» (NC-11): up to five active accounts of this server
     *  that are not members of the workspace, by name (any part) or by the
     *  start of their e-mail. Only who may invite there asks; the route is
     *  rate-limited per account. Text shorter than three characters finds
     *  nobody, so the list of accounts cannot be read out. */
    async searchInvitees(
      userId: string,
      workspaceId: string,
      q: string,
    ): Promise<InviteeView[]> {
      const m = await requireRole(pool, userId, workspaceId, "members.manage");
      if (m.kind !== "shared")
        throw conflict(
          "personal_workspace",
          "A personal workspace has no other members.",
        );
      const text = q.trim().toLowerCase();
      if (text.length < INVITEE_SEARCH_MIN) return [];
      const like = likeEscape(text);
      const { rows } = await pool.query<{
        id: string;
        name: string;
        email: string;
      }>(
        `SELECT u.id, ${personNameSql("u")} AS name, u.email FROM users u
          WHERE u.disabled_at IS NULL AND u.id <> $2
            AND NOT EXISTS (SELECT 1 FROM workspace_members m
                             WHERE m.workspace_id = $1 AND m.user_id = u.id AND m.removed_at IS NULL)
            AND (lower(u.email) LIKE $3 || '%'
                 OR lower(${personNameSql("u")}) LIKE '%' || $3 || '%'
                 OR lower(u.display_name) LIKE '%' || $3 || '%')
          ORDER BY (lower(u.email) = $4) DESC, (lower(u.email) LIKE $3 || '%') DESC, name
          LIMIT ${INVITEE_SEARCH_LIMIT}`,
        [workspaceId, userId, like, text],
      );
      return rows.map((r) => ({ userId: r.id, name: r.name, email: r.email }));
    },

    /** «Invitar» for several people with one role (NC-12). No one: a single
     *  code for whoever gets it, as before. Inviting again someone with an
     *  open invitation replaces it. */
    async inviteMany(
      userId: string,
      workspaceId: string,
      input: {
        role: WorkspaceRole;
        expiresInDays: ExpiryDays;
        people: InviteePerson[];
      },
    ): Promise<BatchItem[]> {
      return inTx(async (c) => {
        const ws = await managed(c, userId, workspaceId);
        const people: InviteePerson[] = input.people.length
          ? input.people
          : [{ text: "" }];
        const out: BatchItem[] = [];
        const seen = new Set<string>();
        for (const p of people) {
          let account: InviteeView | null = null;
          const text = "text" in p ? p.text.trim() : "";
          if ("userId" in p) {
            const { rows } = await c.query<{
              id: string;
              name: string;
              email: string;
            }>(
              `SELECT id, ${personNameSql()} AS name, email FROM users WHERE id = $1 AND disabled_at IS NULL`,
              [p.userId],
            );
            if (!rows[0])
              throw new AppError(
                404,
                "invitee_not_found",
                "That account does not exist or is disabled.",
              );
            account = {
              userId: rows[0].id,
              name: rows[0].name,
              email: rows[0].email,
            };
          } else if (EMAIL.test(text)) {
            const { rows } = await c.query<{
              id: string;
              name: string;
              email: string;
            }>(
              `SELECT id, ${personNameSql()} AS name, email FROM users WHERE lower(email) = lower($1) AND disabled_at IS NULL`,
              [text],
            );
            if (rows[0])
              account = {
                userId: rows[0].id,
                name: rows[0].name,
                email: rows[0].email,
              };
          }
          const key = account
            ? `u:${account.userId}`
            : text
              ? `t:${text.toLowerCase()}`
              : `anon:${out.length}`;
          if (seen.has(key)) continue;
          seen.add(key);

          if (account) {
            const member = await c.query(
              `SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND removed_at IS NULL`,
              [workspaceId, account.userId],
            );
            if (member.rowCount) {
              out.push({ outcome: "already_member", invitee: account });
              continue;
            }
            // An open invitation to the same person is replaced.
            const { rows: old } = await c.query<{ id: string }>(
              `UPDATE workspace_invitations i SET revoked_at = now()
                WHERE i.workspace_id = $1 AND i.invitee_id = $2 AND i.accepted_at IS NULL
                  AND i.revoked_at IS NULL AND i.declined_at IS NULL
                RETURNING i.id`,
              [workspaceId, account.userId],
            );
            for (const o of old) {
              await hooks.invitationSettled?.(c, {
                invitationId: o.id,
                inviteeUserId: account.userId,
                status: "closed",
              });
            }
            const { rows } = await c.query<{
              id: string;
              created_at: Date;
              expires_at: Date;
            }>(
              `INSERT INTO workspace_invitations (workspace_id, role, token_hash, note, invited_by, expires_at, invitee_id)
               VALUES ($1, $2, NULL, $3, $4, now() + make_interval(days => $5), $6) RETURNING id, created_at, expires_at`,
              [
                workspaceId,
                input.role,
                account.name,
                userId,
                input.expiresInDays,
                account.userId,
              ],
            );
            await hooks.invitationCreated?.(c, {
              invitationId: rows[0].id,
              workspaceId,
              workspaceName: ws.name,
              actorId: userId,
              inviteeUserId: account.userId,
              role: input.role,
              respond: true,
            });
            out.push({
              outcome: "invited",
              id: rows[0].id,
              role: input.role,
              note: account.name,
              invitee: account,
              createdAt: rows[0].created_at.toISOString(),
              expiresAt: rows[0].expires_at.toISOString(),
              status: "pending",
            });
          } else {
            const code = newInvitationCode();
            const { rows } = await c.query<{
              id: string;
              created_at: Date;
              expires_at: Date;
            }>(
              `INSERT INTO workspace_invitations (workspace_id, role, token_hash, note, invited_by, expires_at)
               VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6)) RETURNING id, created_at, expires_at`,
              [
                workspaceId,
                input.role,
                hashCode(code),
                text || null,
                userId,
                input.expiresInDays,
              ],
            );
            out.push({
              outcome: "code",
              code,
              id: rows[0].id,
              role: input.role,
              note: text || null,
              invitee: null,
              createdAt: rows[0].created_at.toISOString(),
              expiresAt: rows[0].expires_at.toISOString(),
              status: "pending",
            });
          }
        }
        return out;
      });
    },

    /** «Aceptar» or «Rechazar» from the notification (NC-12): only the
     *  invitee, only while it is open. Anyone else, or an invitation used,
     *  declined, revoked or expired, gets the same 410. */
    async respondInvitation(
      userId: string,
      invitationId: string,
      answer: "accept" | "decline",
    ): Promise<WorkspaceView | null> {
      const workspaceId = await inTx(async (c) => {
        const { rows } = await c.query<OpenInvitation>(
          `SELECT i.id, i.workspace_id, i.role, i.invited_by, i.invitee_id, w.name FROM workspace_invitations i
             JOIN workspaces w ON w.id = i.workspace_id AND w.deleted_at IS NULL
            WHERE i.id = $1 AND i.invitee_id = $2 AND ${OPEN_SQL}
            FOR UPDATE OF i`,
          [invitationId, userId],
        );
        const inv = rows[0];
        if (!inv) throw invalidInvitation();
        if (answer === "accept") {
          await joinWith(c, hooks, inv, userId, ctx.membersPath);
          return inv.workspace_id;
        }
        await c.query(
          `UPDATE workspace_invitations SET declined_at = now() WHERE id = $1`,
          [inv.id],
        );
        await hooks.invitationSettled?.(c, {
          invitationId: inv.id,
          inviteeUserId: userId,
          status: "declined",
        });
        return null;
      });
      return workspaceId ? ctx.joined(userId, workspaceId) : null;
    },
  };
}

/** A uuid, or the request is refused before any query. */
export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
