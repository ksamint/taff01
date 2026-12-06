import {
  agentTokens,
  type Database,
  members,
  type Transaction,
  user,
} from "@taff/db";
import { and, eq } from "drizzle-orm";
import { CoreError, type Principal } from "./index";
import type { Actor } from "./permissions";

/** Actor-relative dates use the human caller or the token issuer's saved zone. */
export async function actorTimeZone(
  q: Database | Transaction,
  principal: Principal,
  actor?: Actor,
): Promise<{ userId: string; timeZone: string; locale: string }> {
  const personId =
    principal.kind === "user"
      ? principal.userId
      : actor &&
        (
          await q
            .select({ userId: members.userId })
            .from(agentTokens)
            .innerJoin(
              members,
              and(
                eq(members.id, agentTokens.createdBy),
                eq(members.workspaceId, agentTokens.workspaceId),
              ),
            )
            .where(and(eq(agentTokens.id, principal.tokenId)))
        )[0]?.userId;
  if (!personId) throw new CoreError("unauthorized", 401);
  const [person] = await q
    .select({ tz: user.tz, locale: user.locale })
    .from(user)
    .where(eq(user.id, personId));
  if (!person) throw new CoreError("unauthorized", 401);
  return { userId: personId, timeZone: person.tz, locale: person.locale };
}

export async function zoneOf(
  q: Database | Transaction,
  p: Principal,
  actor?: Actor,
): Promise<string> {
  return (await actorTimeZone(q, p, actor)).timeZone;
}

/**
 * The zone a new organization starts in: its creator's saved zone, spelled as
 * Intl spells it, or UTC for a fixed offset or a zone this runtime does not
 * know. An admin changes it later (spec workspaces.md WS-TZ.2).
 */
export function organizationTimeZone(personZone: string): string {
  if (/^[+-]/.test(personZone)) return "UTC";
  try {
    return new Intl.DateTimeFormat("en", {
      timeZone: personZone,
    }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}
