// Node supplies fixtures and reference results; the Rust probe only reads them.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import {
  CoreError,
  createCore,
  hashToken,
  userPrincipal,
} from "../../packages/core/src/index";
import {
  agentPermissions,
  agentProfiles,
  agentTokens,
  agentTokenWorkspaces,
  connectDatabase,
  grants,
  members,
  oauthClients,
  user,
  workspaces,
} from "../../packages/db/src/index";
import { migrateDatabase } from "../../packages/db/src/migrate";
import type { Scope } from "../../packages/schemas/src/index";

const { and, eq, inArray, sql } = createRequire(
  new URL("../../packages/db/package.json", import.meta.url),
)("drizzle-orm");
const databaseUrl = process.env.TEST_DATABASE_URL;
assert(databaseUrl, "agent access parity requires TEST_DATABASE_URL");
let url: URL;
try {
  url = new URL(databaseUrl);
} catch {
  throw new Error("TEST_DATABASE_URL must be a valid test database URL");
}
assert(
  ["postgres:", "postgresql:"].includes(url.protocol) &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
    url.pathname.endsWith("_test") &&
    !url.searchParams.has("host"),
  "agent access parity requires a loopback _test database",
);

const userId = randomUUID();
const admin = userPrincipal(userId);
const pepper = randomUUID();
const oauthClientId = randomUUID();
const past = new Date("2000-01-01T00:00:00.000Z");
const future = new Date("2099-01-01T00:00:00.000Z");
const read: Scope[] = ["tasks:read"];
const readWrite: Scope[] = ["tasks:read", "tasks:write"];

await migrateDatabase(databaseUrl);
const connection = connectDatabase(databaseUrl);
const { db } = connection;
const core = createCore({
  databaseUrl,
  authUrl: "http://localhost:3000",
  authSecret: randomUUID(),
  tokenPepper: pepper,
});

async function seed() {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('taff.actor_id','system:rust-agent-parity',true)`,
    );
    await tx.insert(user).values({
      id: userId,
      email: `rust-agent-parity-${userId}@example.test`,
      name: "Agent parity admin",
      emailVerified: true,
    });
    const [personal] = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.personalOwnerId, userId));
    const [home, target, ungranted, archived] = await tx
      .insert(workspaces)
      .values([
        { name: "Agent parity home" },
        { name: "Agent parity target" },
        { name: "Agent parity ungranted" },
        { name: "Agent parity archived", archivedAt: past },
      ])
      .returning({ id: workspaces.id });
    const access = await Promise.all(
      [home, target, ungranted, archived, personal].map(async (workspace) => {
        const [person] =
          workspace === personal
            ? await tx
                .select({ id: members.id })
                .from(members)
                .where(
                  and(
                    eq(members.workspaceId, personal.id),
                    eq(members.userId, userId),
                  ),
                )
            : await tx
                .insert(members)
                .values({
                  workspaceId: workspace.id,
                  userId,
                  name: "Parity admin",
                  kind: "person",
                  role: "admin",
                })
                .returning({ id: members.id });
        const [agent] = await tx
          .insert(members)
          .values({
            workspaceId: workspace.id,
            name: "Fixture agent",
            kind: "agent",
          })
          .returning({ id: members.id });
        return {
          workspaceId: workspace.id,
          personId: person.id,
          memberId: agent.id,
        };
      }),
    );
    const [
      homeAccess,
      targetAccess,
      ungrantedAccess,
      archivedAccess,
      personalAccess,
    ] = access;
    await tx.insert(oauthClients).values({
      id: oauthClientId,
      name: "Fixture client",
      redirectUris: ["https://example.test/callback"],
    });
    async function bearer(
      name: string,
      source: (typeof access)[number],
      extra: Partial<typeof agentTokens.$inferInsert> = {},
    ) {
      const raw = `taff_${randomUUID()}`;
      const [token] = await tx
        .insert(agentTokens)
        .values({
          name,
          workspaceId: source.workspaceId,
          memberId: source.memberId,
          createdBy: source.personId,
          scopes: readWrite,
          prefix: raw.slice(0, 12),
          hash: hashToken(raw, pepper),
          ...extra,
        })
        .returning({ id: agentTokens.id });
      return { id: token.id, raw };
    }
    const manual = await bearer("Manual", homeAccess);
    const policy = await bearer("All organizations", homeAccess, {
      organizationPolicy: "all_organizations",
    });
    const personalToken = await bearer("Personal", personalAccess, {
      scopes: read,
    });
    const oauth = await bearer("OAuth", homeAccess, {
      oauthClientId,
      expiresAt: future,
      refreshExpiresAt: future,
      scopes: read,
      refreshScopes: readWrite,
    });
    const expired = await bearer("Expired", homeAccess, {
      oauthClientId,
      expiresAt: past,
      refreshExpiresAt: future,
    });
    const archivedHome = await bearer("Archived home", archivedAccess);
    const revoked = await bearer("Revoked", homeAccess, { revokedAt: past });
    const missingHome = await bearer("Missing home binding", homeAccess);
    async function binding(
      tokenId: string,
      destination: (typeof access)[number],
      scopes: Scope[],
      origin: "manual" | "policy" = "manual",
    ) {
      return tx.insert(agentTokenWorkspaces).values({
        tokenId,
        workspaceId: destination.workspaceId,
        memberId: destination.memberId,
        grantedBy: destination.personId,
        scopes,
        origin,
      });
    }
    await binding(manual.id, homeAccess, readWrite);
    await binding(manual.id, targetAccess, read);
    await binding(manual.id, archivedAccess, read);
    await binding(policy.id, homeAccess, readWrite);
    await binding(policy.id, targetAccess, readWrite, "policy");
    await binding(personalToken.id, personalAccess, read);
    await binding(
      missingHome.id,
      { ...targetAccess, memberId: targetAccess.personId },
      read,
    );
    await tx.insert(agentProfiles).values({
      id: targetAccess.memberId,
      workspaceId: target.id,
      reviewPolicy: "ask_only",
    });
    await tx.insert(agentPermissions).values({
      agentId: targetAccess.memberId,
      workspaceId: target.id,
      capability: "tasks.write",
      decision: "deny",
    });
    await tx.insert(grants).values([
      {
        agentId: targetAccess.memberId,
        workspaceId: target.id,
        capability: "repo.read",
        status: "allowed",
        expiresAt: future,
        reason: "Parity fixture",
      },
      {
        agentId: targetAccess.memberId,
        workspaceId: target.id,
        capability: "repo.pr",
        status: "pending",
        reason: "Parity fixture",
      },
    ]);
    return {
      workspaceIds: access.map((entry) => entry.workspaceId),
      home,
      target,
      targetAccess,
      ungranted: ungrantedAccess,
      archived,
      personal,
      manual,
      policy,
      personalToken,
      oauth,
      expired,
      archivedHome,
      revoked,
      missingHome,
    };
  });
}

type Case = {
  name: string;
  token: string;
  workspaceId?: string;
  status: number;
};

async function observe(caseInfo: Case) {
  const authenticated = await core.authenticateAgentToken(caseInfo.token);
  if (!authenticated) return { authenticated: null };
  let resolved: Awaited<ReturnType<typeof core.resolveAgentWorkspace>>;
  try {
    resolved = await core.resolveAgentWorkspace(
      authenticated,
      caseInfo.workspaceId,
    );
  } catch (error) {
    if (!(error instanceof CoreError)) throw error;
    return { authenticated, error: error.code, status: error.status };
  }
  let readStatus = 200;
  try {
    await core.listTasks(resolved, resolved.workspaceId);
  } catch (error) {
    if (!(error instanceof CoreError)) throw error;
    readStatus = error.status;
  }
  const profile = await core.getAgentProfile(admin, resolved.memberId);
  const explicitPermissions = await db
    .select({ capability: agentPermissions.capability })
    .from(agentPermissions)
    .where(eq(agentPermissions.agentId, resolved.memberId));
  const actor = {
    id: profile.member.id,
    workspaceId: profile.member.workspaceId,
    userId: profile.member.userId,
    name: profile.member.name,
    kind: profile.member.kind,
    role: profile.member.role,
    systemAdmin: false,
    scopes: resolved.scopes,
    permissions: profile.permissions
      .filter((permission) =>
        explicitPermissions.some(
          (row) => row.capability === permission.capability,
        ),
      )
      .map(({ capability, decision }) => [capability, decision])
      .sort(),
    grants: [...profile.grants]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(({ capability, taskId, runId, status, expiresAt }) => ({
        capability,
        taskId,
        runId,
        status: status === "allowed" ? status : "other",
        expiresAtMs: expiresAt === null ? null : Date.parse(expiresAt),
      })),
    reviewPolicy: profile.reviewPolicy,
  };
  return { authenticated, resolved, actor, readStatus };
}

async function compare(cases: Case[]) {
  const expected: Awaited<ReturnType<typeof observe>>[] = [];
  for (const scenario of cases) expected.push(await observe(scenario));
  const run = spawnSync(
    "cargo",
    [
      "run",
      "--quiet",
      "--locked",
      "-p",
      "taff-db",
      "--example",
      "agent_access_probe",
    ],
    {
      cwd: new URL("../../backend/", import.meta.url),
      encoding: "utf8",
      input: JSON.stringify({ pepper, cases }),
    },
  );
  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stderr);
  const actual: unknown[] = JSON.parse(run.stdout);
  assert.equal(actual.length, cases.length);
  for (const [index, scenario] of cases.entries()) {
    const node: Awaited<ReturnType<typeof observe>> = expected[index];
    const status: number | undefined =
      node.authenticated === null ? 401 : (node.status ?? node.readStatus);
    assert.equal(status, scenario.status, scenario.name);
    assert.deepStrictEqual(actual[index], node, scenario.name);
  }
  return cases.length;
}

let fixture: Awaited<ReturnType<typeof seed>> | undefined;
try {
  fixture = await seed();
  const {
    home,
    target,
    targetAccess,
    ungranted,
    archived,
    personal,
    manual,
    policy,
    personalToken,
    oauth,
    expired,
    archivedHome,
    revoked,
    missingHome,
  } = fixture;
  let checks = await compare([
    { name: "active home default", token: manual.raw, status: 200 },
    {
      name: "explicit home",
      token: manual.raw,
      workspaceId: home.id,
      status: 200,
    },
    {
      name: "active grant with narrower scopes and review policy",
      token: manual.raw,
      workspaceId: target.id,
      status: 200,
    },
    {
      name: "manual workspace spelling is preserved",
      token: manual.raw,
      workspaceId: target.id.toUpperCase(),
      status: 403,
    },
    {
      name: "invalid workspace argument",
      token: manual.raw,
      workspaceId: "invalid",
      status: 400,
    },
    { name: "missing home binding", token: missingHome.raw, status: 403 },
    {
      name: "binding to a person cannot resolve an agent",
      token: missingHome.raw,
      workspaceId: target.id,
      status: 403,
    },
    { name: "revoked token", token: revoked.raw, status: 401 },
    { name: "unknown token", token: `taff_${randomUUID()}`, status: 401 },
    { name: "wrong prefix", token: randomUUID(), status: 401 },
    {
      name: "oversized UTF-16 token",
      token: `taff_${"📅".repeat(100)}`,
      status: 401,
    },
    { name: "expired OAuth access", token: expired.raw, status: 401 },
    {
      name: "OAuth workspace default and current access scopes",
      token: oauth.raw,
      status: 200,
    },
    {
      name: "OAuth cannot switch workspace",
      token: oauth.raw,
      workspaceId: target.id,
      status: 403,
    },
    {
      name: "OAuth workspace equality is case-sensitive",
      token: oauth.raw,
      workspaceId: home.id.toUpperCase(),
      status: 403,
    },
    {
      name: "archive of granted workspace",
      token: manual.raw,
      workspaceId: archived.id,
      status: 403,
    },
    { name: "archive of home workspace", token: archivedHome.raw, status: 401 },
    {
      name: "materialized organization policy grant",
      token: policy.raw,
      workspaceId: target.id,
      status: 200,
    },
    {
      name: "policy cannot replace a missing grant",
      token: policy.raw,
      workspaceId: ungranted.workspaceId,
      status: 403,
    },
    {
      name: "organization policy excludes personal workspace",
      token: policy.raw,
      workspaceId: personal.id,
      status: 403,
    },
    {
      name: "personal home with its active binding",
      token: personalToken.raw,
      status: 200,
    },
  ]);
  const grant = await core.setAgentTokenWorkspace(admin, manual.id, {
    workspaceId: target.id,
    memberId: targetAccess.memberId,
    scopes: read,
    revoked: true,
  });
  checks += await compare([
    {
      name: "revoked grant still authenticates bearer",
      token: manual.raw,
      workspaceId: target.id,
      status: 403,
    },
    {
      name: "grant revocation leaves home usable",
      token: manual.raw,
      status: 200,
    },
  ]);
  await core.restoreTokenWorkspaceGrant(admin, grant.id);
  checks += await compare([
    {
      name: "restored grant",
      token: manual.raw,
      workspaceId: target.id,
      status: 200,
    },
  ]);
  await core.setAgentTokenWorkspace(admin, manual.id, {
    workspaceId: target.id,
    memberId: targetAccess.memberId,
    scopes: ["tasks:write"],
    revoked: false,
  });
  checks += await compare([
    {
      name: "current grant loses tasks:read",
      token: manual.raw,
      workspaceId: target.id,
      status: 403,
    },
  ]);
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('taff.actor_id','system:rust-agent-parity',true)`,
    );
    await tx.insert(agentPermissions).values({
      agentId: targetAccess.memberId,
      workspaceId: target.id,
      capability: "tasks.read",
      decision: "deny",
    });
  });
  checks += await compare([
    {
      name: "current capability denies read despite scopes",
      token: policy.raw,
      workspaceId: target.id,
      status: 403,
    },
  ]);
  console.log(`Agent access parity: ${checks} Node-to-Rust cases matched`);
} finally {
  try {
    if (fixture) {
      const ids = fixture.workspaceIds;
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('taff.actor_id','system:rust-agent-parity',true)`,
        );
        await tx
          .delete(agentTokens)
          .where(inArray(agentTokens.workspaceId, ids));
        await tx.delete(grants).where(inArray(grants.workspaceId, ids));
        await tx
          .delete(agentPermissions)
          .where(inArray(agentPermissions.workspaceId, ids));
        await tx
          .delete(agentProfiles)
          .where(inArray(agentProfiles.workspaceId, ids));
        await tx.delete(user).where(eq(user.id, userId));
        await tx.delete(workspaces).where(inArray(workspaces.id, ids));
        await tx.delete(oauthClients).where(eq(oauthClients.id, oauthClientId));
      });
    }
  } finally {
    await Promise.all([core.close(), connection.close()]);
  }
}
