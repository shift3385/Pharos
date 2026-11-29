// The workspaces' events as notifications (RED-W2, ADR-0048). W exposes
// `WorkspaceHooks` (invitationCreated, memberJoined, memberRemoved) and calls
// them inside its own transaction; these are the handlers to plug in. Who is
// told is decided here, so the emits are `trusted`: an invitee or a removed
// person is no longer (or not yet) a member.
import type { Pool, PoolClient } from "pg";
import { emitNotification, type Membership } from "./notifications.js";

type Db = Pool | PoolClient;

export interface InvitationCreated {
  invitationId: string;
  workspaceId: string;
  workspaceName: string;
  /** Who invited. */
  actorId: string;
  /** The registered account the invitation's email matches, if any: an
   *  invitation is a code, so without one nobody can be told. */
  inviteeUserId: string | null;
  role: string;
  /** Where the invitation is accepted in the app («/…»). */
  path?: string;
  /** NC-12: the invitee accepts or declines it from the notification. */
  respond?: boolean;
}

/** NC-12: how an invitation tied to a person ended. */
export interface InvitationSettled {
  invitationId: string;
  inviteeUserId: string;
  status: "accepted" | "declined" | "closed";
}

export interface MemberJoined {
  workspaceId: string;
  workspaceName: string;
  /** Who joined (the actor). */
  userId: string;
  role: string;
  /** Where the members are seen in the app («/…»). */
  path?: string;
}

export interface MemberRemoved {
  workspaceId: string;
  workspaceName: string;
  /** Who was removed: the one told. */
  userId: string;
  /** Who removed them (the actor). */
  actorId: string;
}

/** Roles told when someone joins. */
export const JOIN_WATCHERS = ["test_manager"] as const;

const subject = (workspaceId: string, title: string) => ({ entity: "workspace", id: workspaceId, title });

export function notificationWorkspaceHooks(membership: Membership) {
  return {
    async invitationCreated(db: Db, e: InvitationCreated): Promise<void> {
      if (!e.inviteeUserId) return;
      await emitNotification(
        db,
        {
          kind: "invitation.received",
          actorId: e.actorId,
          recipientIds: [e.inviteeUserId],
          workspaceId: e.workspaceId,
          subject: { entity: "workspace_invitation", id: e.invitationId, title: e.workspaceName },
          data: { role: e.role, ...(e.path ? { path: e.path } : {}), ...(e.respond ? { respond: true } : {}) },
          dedupeKey: `${e.invitationId}:invitation.received`,
          trusted: true,
        },
        membership,
      );
    },

    /** The invitee's notification says how it ended (`data.status`), on
     *  every device: `seq` moves, as for a read mark. Accepting or declining
     *  it also marks it read. */
    async invitationSettled(db: Db, e: InvitationSettled): Promise<void> {
      await db.query(
        `UPDATE notifications
            SET data = data || jsonb_build_object('status', $3::text),
                read_at = CASE WHEN $3 IN ('accepted', 'declined') THEN coalesce(read_at, now()) ELSE read_at END,
                seq = nextval('notifications_seq')
          WHERE recipient_id = $1 AND kind = 'invitation.received' AND dedupe_key = $2`,
        [e.inviteeUserId, `${e.invitationId}:invitation.received`, e.status],
      );
    },

    async memberJoined(db: Db, e: MemberJoined): Promise<void> {
      await emitNotification(
        db,
        {
          kind: "member.joined",
          actorId: e.userId,
          recipientIds: { workspaceId: e.workspaceId, roles: JOIN_WATCHERS },
          workspaceId: e.workspaceId,
          subject: subject(e.workspaceId, e.workspaceName),
          data: { role: e.role, ...(e.path ? { path: e.path } : {}) },
          trusted: true,
        },
        membership,
      );
    },

    async memberRemoved(db: Db, e: MemberRemoved): Promise<void> {
      await emitNotification(
        db,
        {
          kind: "member.removed",
          actorId: e.actorId,
          recipientIds: [e.userId],
          workspaceId: e.workspaceId,
          subject: subject(e.workspaceId, e.workspaceName),
          trusted: true,
        },
        membership,
      );
    },
  };
}

export type NotificationWorkspaceHooks = ReturnType<typeof notificationWorkspaceHooks>;
