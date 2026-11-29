import { workspacesApi, type Workspace } from "../api/workspacesApi";

/** The invitee accepts or declines an invitation tied to them (NC-12), by
 *  its id, from its notification. Accepting returns the workspace joined; the
 *  caller syncs so its projects arrive. A used, declined, revoked or expired
 *  one fails with `invitation_invalid`. */
export async function answerInvitation(
  invitationId: string,
  answer: "accept" | "decline",
): Promise<Workspace | null> {
  if (answer === "accept") {
    const joined = await workspacesApi.acceptInvitation(invitationId);
    window.dispatchEvent(new Event("pharos:workspaces"));
    return joined;
  }
  await workspacesApi.declineInvitation(invitationId);
  return null;
}
