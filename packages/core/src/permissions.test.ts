import type { Member } from "@taff/schemas";
import { describe, expect, it } from "vitest";
import {
  type Action,
  type Actor,
  can,
  canGrantOAuthScopes,
  exportPermissionRows,
  OAUTH_SCOPE_CEILING,
  PERMISSION_ACTIONS,
  type Resource,
} from "./permissions";

const person: Member = {
  id: "owner",
  workspaceId: "workspace",
  userId: "user",
  name: "Person",
  kind: "person",
  role: "member",
};
const agent: Actor = {
  id: "agent",
  workspaceId: "workspace",
  userId: null,
  name: "Agent",
  kind: "agent",
  role: "member",
  scopes: ["tasks:read", "tasks:write"],
};
const task = { workspaceId: "workspace", ownerId: "owner", workerId: "agent" };
describe("permissions", () => {
  it.each<[string, Actor | null, Action, Resource, boolean]>([
    ...((): [string, Actor, Action, Resource, boolean][] => {
      const rows: [string, Actor, Action, Resource, boolean][] = [];
      for (const [name, actor] of Object.entries({
        admin: { ...person, role: "admin" as const },
        member: person,
        guest: { ...person, role: "guest" as const },
        system: { ...person, systemAdmin: true },
        agent: { ...agent, systemAdmin: true },
        outsider: {
          ...person,
          role: "admin" as const,
          workspaceId: "elsewhere",
        },
      })) {
        for (const action of [
          "token:policy",
          "token:grant",
          "token:grant_revoke",
        ] as const)
          rows.push([
            `${name} ${action}`,
            actor,
            action,
            { workspaceId: "workspace" },
            name === "system" ||
              (name === "admin" && action !== "token:policy"),
          ]);
      }
      return rows;
    })(),
    ...([
      [
        "admin moves stage",
        { ...person, role: "admin" },
        "project:stage",
        task,
        true,
      ],
      [
        "lead moves stage",
        person,
        "project:stage",
        { ...task, leadId: person.id },
        true,
      ],
      ["other member cannot move stage", person, "project:stage", task, false],
      [
        "guest lead cannot move stage",
        { ...person, role: "guest" },
        "project:stage",
        { ...task, leadId: person.id },
        false,
      ],
      [
        "agent lead cannot move stage",
        agent,
        "project:stage",
        { ...task, leadId: agent.id },
        false,
      ],
      [
        "other workspace cannot move stage",
        person,
        "project:stage",
        { workspaceId: "other", leadId: person.id },
        false,
      ],
    ] as [string, Actor, Action, Resource, boolean][]),
    ...((): [string, Actor, Action, Resource, boolean][] => {
      // Shareholder summaries (ADR 0027): every new action against each role.
      const admin: Actor = { ...person, role: "admin" };
      const guest: Actor = { ...person, role: "guest" };
      const workspace = { workspaceId: "workspace" };
      const mine = { ...workspace, recipientUserId: person.userId };
      const theirs = { ...workspace, recipientUserId: "someone-else" };
      const elsewhere = {
        workspaceId: "other",
        recipientUserId: person.userId,
      };
      const managed = [
        "audience:manage",
        "summary:preview",
        "summary:share",
        "summary:revoke",
      ] as const;
      return [
        ...managed.flatMap(
          (action): [string, Actor, Action, Resource, boolean][] => [
            [`admin ${action}`, admin, action, workspace, true],
            [`member cannot ${action}`, person, action, mine, false],
            [`guest cannot ${action}`, guest, action, mine, false],
            [`agent cannot ${action}`, agent, action, workspace, false],
            [
              `other-workspace admin cannot ${action}`,
              admin,
              action,
              elsewhere,
              false,
            ],
          ],
        ),
        ["admin reads audiences", admin, "audience:read", workspace, true],
        ["member reads audiences", person, "audience:read", workspace, true],
        [
          "guest cannot read audiences",
          guest,
          "audience:read",
          workspace,
          false,
        ],
        [
          "agent cannot read audiences",
          agent,
          "audience:read",
          workspace,
          false,
        ],
        // Exported view images (ADR 0031): lowest reaching role is member.
        ["admin exports a view", admin, "view:export", workspace, true],
        ["member exports a view", person, "view:export", workspace, true],
        ["guest cannot export a view", guest, "view:export", workspace, false],
        [
          "agent without summaries cannot export",
          agent,
          "view:export",
          workspace,
          false,
        ],
        [
          "agent with both scopes exports",
          { ...agent, scopes: ["tasks:read", "summaries:read"] },
          "view:export",
          workspace,
          true,
        ],
        [
          "agent without tasks cannot export",
          { ...agent, scopes: ["summaries:read"] },
          "view:export",
          workspace,
          false,
        ],
        [
          "agent cannot export foreign workspace",
          { ...agent, scopes: ["tasks:read", "summaries:read"] },
          "view:export",
          { workspaceId: "other" },
          false,
        ],
        [
          "other-workspace member cannot export a view",
          person,
          "view:export",
          { workspaceId: "other" },
          false,
        ],
        ["admin reads any summary", admin, "summary:read", theirs, true],
        [
          "admin reads an unlinked summary",
          admin,
          "summary:read",
          workspace,
          true,
        ],
        ["linked member reads own summary", person, "summary:read", mine, true],
        ["linked guest reads own summary", guest, "summary:read", mine, true],
        [
          "member cannot read another's summary",
          person,
          "summary:read",
          theirs,
          false,
        ],
        [
          "guest cannot read another's summary",
          guest,
          "summary:read",
          theirs,
          false,
        ],
        [
          "member cannot read an unlinked summary",
          person,
          "summary:read",
          workspace,
          false,
        ],
        [
          "null link never matches a missing user id",
          { ...person, userId: null },
          "summary:read",
          { ...workspace, recipientUserId: null },
          false,
        ],
        ["agent cannot read summaries", agent, "summary:read", mine, false],
        [
          "linked person in another workspace cannot read",
          person,
          "summary:read",
          elsewhere,
          false,
        ],
      ];
    })(),
    [
      "user can select own login default",
      person,
      "workspace:default",
      { userId: "user" },
      true,
    ],
    [
      "user cannot change another login default",
      person,
      "workspace:default",
      { userId: "other" },
      false,
    ],
    [
      "system admin can change another login default",
      { ...person, systemAdmin: true },
      "workspace:default",
      { userId: "other" },
      true,
    ],
    [
      "agent cannot change login default",
      agent,
      "workspace:default",
      { userId: "user" },
      false,
    ],
    [
      "organization admin can archive own organization",
      { ...person, role: "admin" },
      "workspace:archive",
      task,
      true,
    ],
    [
      "member cannot archive organization",
      person,
      "workspace:archive",
      task,
      false,
    ],
    [
      "system admin can archive organization",
      { ...person, systemAdmin: true },
      "workspace:archive",
      task,
      true,
    ],
    [
      "agent cannot archive organization",
      agent,
      "workspace:archive",
      task,
      false,
    ],
    ["anonymous cannot read", null, "workspace:read", task, false],
    ["member can read", person, "workspace:read", task, true],
    [
      "other workspace denied",
      person,
      "workspace:read",
      { workspaceId: "other" },
      false,
    ],
    ["person can create", person, "task:create", task, true],
    ["owner can assign", person, "task:assign", task, true],
    [
      "other member cannot assign",
      person,
      "task:assign",
      { ...task, ownerId: "other" },
      false,
    ],
    [
      "admin can assign",
      { ...person, role: "admin" },
      "task:assign",
      { ...task, ownerId: "other" },
      true,
    ],
    [
      "admin isolated",
      { ...person, role: "admin" },
      "task:assign",
      { ...task, workspaceId: "other" },
      false,
    ],
    [
      "owner moves status",
      person,
      "task:status",
      { ...task, to: "in_progress" },
      true,
    ],
    [
      "worker moves status",
      { ...person, id: "worker" },
      "task:status",
      { ...task, workerId: "worker", to: "needs_review" },
      true,
    ],
    [
      "bystander cannot move status",
      { ...person, id: "other" },
      "task:status",
      { ...task, to: "in_progress" },
      false,
    ],
    [
      "done needs review action",
      person,
      "task:status",
      { ...task, to: "done" },
      false,
    ],
    ["owner reviews", person, "task:review", { ...task, to: "done" }, true],
    ["owner schedules", person, "task:schedule", task, true],
    [
      "admin manages tokens",
      { ...person, role: "admin" },
      "token:manage",
      task,
      true,
    ],
    ["member cannot manage tokens", person, "token:manage", task, false],
    ["own profile allowed", person, "profile:update", { userId: "user" }, true],
    [
      "another profile denied",
      person,
      "profile:update",
      { userId: "other" },
      false,
    ],
    ["agent reads with scope", agent, "workspace:read", task, true],
    [
      "agent without read scope",
      { ...agent, scopes: ["tasks:write"] },
      "workspace:read",
      task,
      false,
    ],
    ["agent creates with write scope", agent, "task:create", task, true],
    [
      "agent without write scope cannot create",
      { ...agent, scopes: ["tasks:read"] },
      "task:create",
      task,
      false,
    ],
    [
      "agent starts its own task",
      agent,
      "task:status",
      { ...task, to: "in_progress" },
      true,
    ],
    [
      "agent cannot start another worker's task",
      agent,
      "task:status",
      { ...task, workerId: "other", to: "in_progress" },
      false,
    ],
    [
      "agent cannot mark done",
      agent,
      "task:status",
      { ...task, to: "done" },
      false,
    ],
    [
      "agent cannot review",
      agent,
      "task:review",
      { ...task, to: "done" },
      false,
    ],
    [
      "agent needs inbox scope to request review",
      agent,
      "task:status",
      { ...task, to: "needs_review" },
      false,
    ],
    [
      "agent creates unassigned or self-assigned work",
      agent,
      "task:create",
      { workspaceId: "workspace", toWorkerId: "agent" },
      true,
    ],
    [
      "agent cannot create work for someone else",
      agent,
      "task:create",
      { workspaceId: "workspace", toWorkerId: "owner" },
      false,
    ],
    [
      "agent releases its task",
      agent,
      "task:assign",
      { ...task, toWorkerId: null },
      true,
    ],
    [
      "agent takes an unassigned task",
      agent,
      "task:assign",
      { ...task, workerId: null, toWorkerId: "agent" },
      true,
    ],
    [
      "agent cannot hand its task to a person",
      agent,
      "task:assign",
      { ...task, toWorkerId: "owner" },
      false,
    ],
    [
      "agent cannot take another worker's task",
      agent,
      "task:assign",
      { ...task, workerId: "other", toWorkerId: "agent" },
      false,
    ],
    [
      "agent requests review with scope",
      { ...agent, scopes: ["tasks:write", "inbox:review"] },
      "task:status",
      { ...task, to: "needs_review" },
      true,
    ],
    [
      "agent schedules its task with scope",
      { ...agent, scopes: ["calendar:write"] },
      "task:schedule",
      task,
      true,
    ],
    [
      "agent cannot schedule without scope",
      agent,
      "task:schedule",
      task,
      false,
    ],
    [
      "agent never manages tokens",
      {
        ...agent,
        role: "admin",
        scopes: ["tasks:read", "tasks:write", "calendar:write", "inbox:review"],
      },
      "token:manage",
      task,
      false,
    ],
    [
      "agent cannot change person profile",
      agent,
      "profile:update",
      { userId: "user" },
      false,
    ],
    [
      "agent isolated to its workspace",
      agent,
      "workspace:read",
      { workspaceId: "other" },
      false,
    ],
  ])("%s", (_, actor, action, resource, allowed) =>
    expect(can(actor, action, resource)).toBe(allowed),
  );
});

describe("M3 permission decisions", () => {
  const scoped = {
    ...agent,
    scopes: [
      "tasks:read",
      "tasks:write",
      "inbox:review",
      "files:write",
    ] as Actor["scopes"],
  };
  const resource = {
    ...task,
    taskId: "task",
    runId: "run",
    agentId: "agent",
    capability: "repo.read" as const,
  };
  const validGrant = {
    capability: "repo.read" as const,
    taskId: "task",
    runId: "run",
    status: "allowed" as const,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  it.each<[string, Actor | null, Action, Resource, boolean]>([
    [
      "request review requires inbox scope",
      agent,
      "run:request_review",
      resource,
      false,
    ],
    ["request review with scope", scoped, "run:request_review", resource, true],
    [
      "calendar-only token requests matching grant",
      { ...scoped, scopes: ["calendar:write"] },
      "grant:request",
      { ...resource, capability: "calendar.schedule" },
      true,
    ],
    [
      "file-only token requests matching grant",
      { ...scoped, scopes: ["files:write"] },
      "grant:request",
      { ...resource, capability: "files.attach" },
      true,
    ],
    [
      "allow capability",
      {
        ...scoped,
        permissions: [{ capability: "repo.read", decision: "allow" }],
      },
      "capability:use",
      resource,
      true,
    ],
    ["ask without grant", scoped, "capability:use", resource, false],
    [
      "ask with scoped future grant",
      { ...scoped, grants: [validGrant] },
      "capability:use",
      resource,
      true,
    ],
    [
      "expired grant denied",
      {
        ...scoped,
        grants: [{ ...validGrant, expiresAt: new Date(0).toISOString() }],
      },
      "capability:use",
      resource,
      false,
    ],
    [
      "pending grant denied",
      { ...scoped, grants: [{ ...validGrant, status: "pending" }] },
      "capability:use",
      resource,
      false,
    ],
    [
      "denied grant denied",
      { ...scoped, grants: [{ ...validGrant, status: "denied" }] },
      "capability:use",
      resource,
      false,
    ],
    [
      "revoked grant denied",
      { ...scoped, grants: [{ ...validGrant, status: "revoked" }] },
      "capability:use",
      resource,
      false,
    ],
    [
      "other task grant denied",
      { ...scoped, grants: [{ ...validGrant, taskId: "other" }] },
      "capability:use",
      resource,
      false,
    ],
    [
      "other run grant denied",
      { ...scoped, grants: [{ ...validGrant, runId: "other" }] },
      "capability:use",
      resource,
      false,
    ],
    [
      "workspace-wide grant",
      { ...scoped, grants: [{ ...validGrant, taskId: null, runId: null }] },
      "capability:use",
      resource,
      true,
    ],
    [
      "deny beats grant",
      {
        ...scoped,
        permissions: [{ capability: "repo.read", decision: "deny" }],
        grants: [validGrant],
      },
      "capability:use",
      resource,
      false,
    ],
    [
      "grant cannot extend token",
      { ...scoped, scopes: ["tasks:read"], grants: [validGrant] },
      "capability:use",
      resource,
      false,
    ],
    ["missing file scope", agent, "files:attach", resource, false],
    [
      "file scope allows assigned agent",
      scoped,
      "files:attach",
      resource,
      true,
    ],
    [
      "file deny beats token",
      {
        ...scoped,
        permissions: [{ capability: "files.attach", decision: "deny" }],
      },
      "files:attach",
      resource,
      false,
    ],
    [
      "task deny reaches existing create",
      {
        ...scoped,
        permissions: [{ capability: "tasks.write", decision: "deny" }],
      },
      "task:create",
      resource,
      false,
    ],
    ["agent own run", scoped, "run:start", resource, true],
    [
      "start needs review scope",
      { ...scoped, scopes: ["tasks:write"] },
      "run:start",
      resource,
      false,
    ],
    [
      "other worker run denied",
      scoped,
      "run:start",
      { ...resource, workerId: "other" },
      false,
    ],
    ["owner controls run", person, "run:control", resource, true],
    [
      "member cannot control run",
      { ...person, id: "other" },
      "run:control",
      resource,
      false,
    ],
    ["assigned agent controls run", scoped, "run:control", resource, true],
    ["assigned agent submits run", scoped, "run:submit", resource, true],
    [
      "other agent cannot submit",
      { ...scoped, id: "other" },
      "run:submit",
      resource,
      false,
    ],
    [
      "default always review",
      scoped,
      "task:finish",
      { ...resource, requestedReview: false },
      false,
    ],
    [
      "always review cannot be bypassed",
      { ...scoped, reviewPolicy: "always_review" },
      "task:finish",
      { ...resource, requestedReview: false },
      false,
    ],
    [
      "legacy ask only cannot finish",
      { ...scoped, reviewPolicy: "ask_only" },
      "task:finish",
      { ...resource, requestedReview: false },
      false,
    ],
    [
      "ask only respects explicit review",
      { ...scoped, reviewPolicy: "ask_only" },
      "task:finish",
      { ...resource, requestedReview: true },
      false,
    ],
    ["only admin changes policy", person, "agent:manage", resource, false],
    [
      "admin changes policy",
      { ...person, role: "admin" },
      "agent:manage",
      resource,
      true,
    ],
    [
      "agent admin cannot change policy",
      { ...scoped, role: "admin" },
      "agent:manage",
      resource,
      false,
    ],
    ["own agent requests grant", scoped, "grant:request", resource, true],
    [
      "other agent cannot request grant",
      { ...scoped, id: "other" },
      "grant:request",
      resource,
      false,
    ],
    [
      "grant request needs scope",
      { ...scoped, scopes: ["tasks:read"] },
      "grant:request",
      resource,
      false,
    ],
    ["task owner requests grant", person, "grant:request", resource, true],
    [
      "supervisor decides grant",
      person,
      "grant:decide",
      { ...resource, supervisorId: "owner" },
      true,
    ],
    ["non-supervisor denied", person, "grant:decide", resource, false],
    [
      "admin decides grant",
      { ...person, role: "admin" },
      "grant:decide",
      resource,
      true,
    ],
    [
      "agent never decides",
      scoped,
      "grant:decide",
      { ...resource, supervisorId: "agent" },
      false,
    ],
    [
      "supervisor reviews",
      { ...person, id: "supervisor" },
      "task:review",
      { ...resource, supervisorId: "supervisor" },
      true,
    ],
    [
      "agent cannot review even supervisor",
      scoped,
      "task:review",
      { ...resource, supervisorId: "agent" },
      false,
    ],
    [
      "member comments",
      { ...person, id: "other" },
      "review:comment",
      resource,
      true,
    ],
    ["assigned agent comments", scoped, "review:comment", resource, true],
    [
      "other agent cannot comment",
      { ...scoped, id: "other" },
      "review:comment",
      resource,
      false,
    ],
    ["human inbox", person, "inbox:read", resource, true],
    ["agent inbox denied", scoped, "inbox:read", resource, false],
    [
      "own inbox state",
      person,
      "inbox:update",
      { ...resource, memberId: "owner" },
      true,
    ],
    [
      "other inbox state denied",
      person,
      "inbox:update",
      { ...resource, memberId: "other" },
      false,
    ],
    [
      "admin cannot read another inbox",
      { ...person, role: "admin" },
      "inbox:update",
      { ...resource, memberId: "other" },
      false,
    ],
    [
      "cross workspace deny new run",
      scoped,
      "run:start",
      { ...resource, workspaceId: "other" },
      false,
    ],
  ])("%s", (_, actor, action, target, expected) =>
    expect(can(actor, action, target)).toBe(expected),
  );
});

describe("M5 permission decisions", () => {
  it.each<[string, Actor, Action, Resource, boolean]>([
    [
      "admin manages organization",
      { ...person, role: "admin" },
      "workspace:manage",
      task,
      true,
    ],
    [
      "member cannot manage organization",
      person,
      "workspace:manage",
      task,
      false,
    ],
    [
      "guest cannot add workspace agents",
      { ...person, role: "guest" },
      "workspace:manage",
      task,
      false,
    ],
    [
      "agent admin cannot manage organization",
      { ...agent, role: "admin" },
      "workspace:manage",
      task,
      false,
    ],
    [
      "admin manages projects",
      { ...person, role: "admin" },
      "project:manage",
      task,
      true,
    ],
    ["member cannot manage projects", person, "project:manage", task, false],
    ["owner edits", person, "task:edit", task, true],
    [
      "bystander cannot edit",
      { ...person, id: "other" },
      "task:edit",
      task,
      false,
    ],
    ["assigned scoped agent edits", agent, "task:edit", task, true],
    [
      "agent cannot edit other worker",
      agent,
      "task:edit",
      { ...task, workerId: "other" },
      false,
    ],
    [
      "scope cannot be widened",
      { ...agent, scopes: ["tasks:read"] },
      "task:edit",
      task,
      false,
    ],
    [
      "deny beats write scope",
      {
        ...agent,
        permissions: [{ capability: "tasks.write", decision: "deny" }],
      },
      "task:edit",
      task,
      false,
    ],
    ["owner changes owner", person, "task:owner", task, true],
    ["agent never changes owner", agent, "task:owner", task, false],
    ["member comments", { ...person, id: "other" }, "task:comment", task, true],
    ["assigned agent comments", agent, "task:comment", task, true],
    [
      "other agent cannot comment",
      { ...agent, id: "other" },
      "task:comment",
      task,
      false,
    ],
    [
      "guest can read",
      { ...person, role: "guest" },
      "workspace:read",
      task,
      true,
    ],
    [
      "guest can read own inbox",
      { ...person, role: "guest" },
      "inbox:read",
      task,
      true,
    ],
    [
      "guest cannot edit",
      { ...person, role: "guest" },
      "task:edit",
      task,
      false,
    ],
    [
      "guest cannot comment",
      { ...person, role: "guest" },
      "task:comment",
      task,
      false,
    ],
    [
      "guest cannot review as owner",
      { ...person, role: "guest" },
      "task:review",
      task,
      false,
    ],
    [
      "guest cannot create",
      { ...person, role: "guest" },
      "task:create",
      task,
      false,
    ],
    [
      "guest cannot use generic capability",
      { ...person, role: "guest" },
      "capability:use",
      { ...task, capability: "tasks.write" },
      false,
    ],
    [
      "cross-workspace edit denied",
      person,
      "task:edit",
      { ...task, workspaceId: "other" },
      false,
    ],
    [
      "cross-workspace admin denied",
      { ...person, role: "admin" },
      "workspace:manage",
      { workspaceId: "other" },
      false,
    ],
  ])("%s", (_, actor, action, resource, expected) =>
    expect(can(actor, action, resource)).toBe(expected),
  );
});

describe("M5 authenticated workspace identity rules", () => {
  for (const action of ["workspace:create", "workspace:join"] as const) {
    it.each<[string, Actor | null, Resource, boolean]>([
      ["person acts for self", person, { userId: "user" }, true],
      [
        "guest can create or accept new workspace",
        { ...person, role: "guest" },
        { userId: "user" },
        true,
      ],
      [
        "another user cannot be impersonated",
        person,
        { userId: "other" },
        false,
      ],
      ["anonymous denied", null, { userId: "user" }, false],
      ["agent denied", agent, { userId: "user" }, false],
      ["workspace resource is not user identity", person, task, false],
    ])(`${action}: %s`, (_, actor, resource, expected) =>
      expect(can(actor, action, resource)).toBe(expected),
    );
  }
});

describe("M12 planning and CRM permission decisions", () => {
  const admin: Actor = { ...person, id: "admin", role: "admin" };
  const other: Actor = { ...person, id: "other" };
  const guest: Actor = { ...person, id: "guest", role: "guest" };
  const crmAgent: Actor = { ...agent, scopes: ["tasks:read"] };
  const allow = (capability: "crm.read" | "crm.contact_details") => ({
    capability,
    decision: "allow" as const,
  });
  const grant = {
    capability: "crm.read" as const,
    taskId: null,
    runId: null,
    status: "allowed" as const,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  const workspace = { workspaceId: "workspace" };
  it.each<[string, Actor, Action, Resource, boolean]>([
    ["admin reads finance", admin, "finance:read", workspace, true],
    ["member reads finance", person, "finance:read", workspace, true],
    ["guest cannot read finance", guest, "finance:read", workspace, false],
    ["admin manages finance", admin, "finance:manage", workspace, true],
    [
      "member cannot manage finance",
      person,
      "finance:manage",
      workspace,
      false,
    ],
    [
      "agent cannot read finance",
      { ...agent, role: "admin" },
      "finance:read",
      workspace,
      false,
    ],
    [
      "cross-workspace admin cannot read finance",
      admin,
      "finance:read",
      { workspaceId: "other" },
      false,
    ],
    ["member reads contacts", person, "contact:read", workspace, true],
    [
      "member reads contact details",
      person,
      "contact:details",
      workspace,
      true,
    ],
    ["guest cannot read contacts", guest, "contact:read", workspace, false],
    ["member manages contacts", person, "contact:manage", workspace, true],
    ["guest cannot manage contacts", guest, "contact:manage", workspace, false],
    [
      "agent never manages contacts",
      crmAgent,
      "contact:manage",
      workspace,
      false,
    ],
    ["admin archives CRM records", admin, "crm:archive", workspace, true],
    [
      "member cannot archive CRM records",
      person,
      "crm:archive",
      workspace,
      false,
    ],
    ["admin audits CRM", admin, "crm:audit", workspace, true],
    ["member cannot audit CRM", person, "crm:audit", workspace, false],
    [
      "agent without tasks:read cannot read contacts",
      { ...agent, scopes: ["tasks:write"], permissions: [allow("crm.read")] },
      "contact:read",
      workspace,
      false,
    ],
    [
      "crm.read defaults to ask, so no grant means no read",
      crmAgent,
      "contact:read",
      workspace,
      false,
    ],
    [
      "crm.read with an allowed grant reads contacts",
      { ...crmAgent, grants: [grant] },
      "contact:read",
      workspace,
      true,
    ],
    [
      "crm.read with allow permission reads contacts",
      { ...crmAgent, permissions: [allow("crm.read")] },
      "contact:read",
      workspace,
      true,
    ],
    [
      "contact details stay hidden from agents by default",
      { ...crmAgent, permissions: [allow("crm.read")] },
      "contact:details",
      workspace,
      false,
    ],
    [
      "contact details need their own allow",
      {
        ...crmAgent,
        permissions: [allow("crm.read"), allow("crm.contact_details")],
      },
      "contact:details",
      workspace,
      true,
    ],
    [
      "denied crm.read blocks details too",
      {
        ...crmAgent,
        permissions: [
          { capability: "crm.read", decision: "deny" },
          allow("crm.contact_details"),
        ],
      },
      "contact:details",
      workspace,
      false,
    ],
    [
      "successor owner edits dependencies",
      person,
      "dependency:edit",
      task,
      true,
    ],
    ["admin edits dependencies", admin, "dependency:edit", task, true],
    [
      "other member cannot edit dependencies",
      other,
      "dependency:edit",
      task,
      false,
    ],
    ["guest cannot edit dependencies", guest, "dependency:edit", task, false],
    ["worker agent edits dependencies", agent, "dependency:edit", task, true],
    [
      "agent that is not the worker cannot edit dependencies",
      agent,
      "dependency:edit",
      { ...task, workerId: "someone" },
      false,
    ],
    [
      "read-only agent cannot edit dependencies",
      { ...agent, scopes: ["tasks:read"] },
      "dependency:edit",
      task,
      false,
    ],
    [
      "denied tasks.write blocks agent dependency edits",
      {
        ...agent,
        permissions: [{ capability: "tasks.write", decision: "deny" }],
      },
      "dependency:edit",
      task,
      false,
    ],
    ["owner schedules plans", person, "task:schedule", task, true],
    ["other member cannot schedule plans", other, "task:schedule", task, false],
    ["admin manages milestones", admin, "project:manage", workspace, true],
    [
      "member cannot manage milestones",
      person,
      "project:manage",
      workspace,
      false,
    ],
  ])("%s", (_, actor, action, resource, expected) =>
    expect(can(actor, action, resource)).toBe(expected),
  );
});

describe("Phase B suggestion and mind-map permission decisions", () => {
  const admin: Actor = { ...person, id: "admin", role: "admin" };
  const other: Actor = { ...person, id: "other" };
  const guest: Actor = { ...person, id: "guest", role: "guest" };
  const workspace = { workspaceId: "workspace" };
  const elsewhere = { ...task, workspaceId: "other" };
  it.each<[string, Actor, Action, Resource, boolean]>([
    [
      "the task's agent worker proposes",
      agent,
      "suggestion:create",
      task,
      true,
    ],
    [
      "an agent that is not the worker cannot propose",
      agent,
      "suggestion:create",
      { ...task, workerId: "someone" },
      false,
    ],
    [
      "an agent without tasks:write cannot propose",
      { ...agent, scopes: ["tasks:read"] },
      "suggestion:create",
      task,
      false,
    ],
    [
      "a denied tasks.write capability blocks proposals",
      {
        ...agent,
        permissions: [{ capability: "tasks.write", decision: "deny" }],
      },
      "suggestion:create",
      task,
      false,
    ],
    [
      "an agent in another workspace cannot propose",
      agent,
      "suggestion:create",
      elsewhere,
      false,
    ],
    [
      "a task owner proposes as a person",
      person,
      "suggestion:create",
      { ...task, workerId: "agent" },
      true,
    ],
    ["an admin proposes", admin, "suggestion:create", task, true],
    ["another member cannot propose", other, "suggestion:create", task, false],
    [
      "a guest owner cannot propose",
      { ...guest, id: "owner" },
      "suggestion:create",
      task,
      false,
    ],
    [
      "another workspace's admin cannot propose",
      admin,
      "suggestion:create",
      elsewhere,
      false,
    ],
    ["the task owner undoes", person, "suggestion:undo", task, true],
    ["an admin undoes", admin, "suggestion:undo", task, true],
    ["another member cannot undo", other, "suggestion:undo", task, false],
    ["an agent cannot undo", agent, "suggestion:undo", task, false],
    ["a guest cannot undo", guest, "suggestion:undo", task, false],
    [
      "another workspace cannot undo",
      admin,
      "suggestion:undo",
      elsewhere,
      false,
    ],
    ["the task owner decides", person, "suggestion:decide", task, true],
    ["an admin decides", admin, "suggestion:decide", task, true],
    ["another member cannot decide", other, "suggestion:decide", task, false],
    [
      "a guest cannot decide",
      { ...guest, id: "owner" },
      "suggestion:decide",
      task,
      false,
    ],
    [
      "an agent never decides, even as the worker",
      { ...agent, role: "admin" },
      "suggestion:decide",
      task,
      false,
    ],
    ["a member writes the mind map", person, "mind:write", workspace, true],
    [
      "a guest cannot write the mind map",
      guest,
      "mind:write",
      workspace,
      false,
    ],
    [
      "an agent cannot write the mind map",
      { ...agent, scopes: ["tasks:write"] },
      "mind:write",
      workspace,
      false,
    ],
    [
      "another workspace's member cannot write",
      person,
      "mind:write",
      { workspaceId: "other" },
      false,
    ],
    ["an admin archives mind nodes", admin, "mind:archive", workspace, true],
    [
      "a member cannot archive mind nodes",
      person,
      "mind:archive",
      workspace,
      false,
    ],
    [
      "an agent cannot archive mind nodes",
      { ...agent, role: "admin" },
      "mind:archive",
      workspace,
      false,
    ],
    ["a guest reads the mind map", guest, "workspace:read", workspace, true],
  ])("%s", (_, actor, action, resource, expected) =>
    expect(can(actor, action, resource)).toBe(expected),
  );
});

describe("self profile read permission", () => {
  it.each<[string, Actor | null, Resource, boolean]>([
    ["person reads self", person, { userId: "user" }, true],
    [
      "guest reads self",
      { ...person, role: "guest" },
      { userId: "user" },
      true,
    ],
    [
      "identity needs no workspace",
      { ...person, workspaceId: "" },
      { userId: "user" },
      true,
    ],
    ["person cannot read another identity", person, { userId: "other" }, false],
    [
      "admin cannot read another identity",
      { ...person, role: "admin" },
      { userId: "other" },
      false,
    ],
    [
      "agent cannot read a person identity",
      { ...agent, userId: "user" },
      { userId: "user" },
      false,
    ],
    ["anonymous cannot read", null, { userId: "user" }, false],
    ["workspace is not an identity", person, task, false],
  ])("%s", (_, actor, resource, expected) =>
    expect(can(actor, "profile:read", resource)).toBe(expected),
  );
});

describe("role-based OAuth approval", () => {
  const supervised = {
    workspaceId: person.workspaceId,
    supervisorId: person.id,
  };
  it.each([
    ["admin", { ...person, role: "admin" }, true, true],
    ["supervisor", person, true, false],
    ["other member", { ...person, id: "other" }, false, false],
    ["guest supervisor", { ...person, role: "guest" }, false, false],
    ["agent supervisor", { ...agent, id: person.id }, false, false],
    [
      "foreign admin",
      { ...person, workspaceId: "foreign", role: "admin" },
      false,
      false,
    ],
  ] as [string, Actor, boolean, boolean][])(
    "%s connection and scope ceiling",
    (_, actor, connect, files) => {
      expect(can(actor, "token:connect", supervised)).toBe(connect);
      expect(
        canGrantOAuthScopes(actor, supervised, [
          "tasks:read",
          "tasks:write",
          "calendar:write",
          "inbox:review",
        ]),
      ).toBe(connect);
      expect(canGrantOAuthScopes(actor, supervised, ["files:write"])).toBe(
        files,
      );
    },
  );
  it.each([
    ["admin personal", { ...person, role: "admin" }, false, "other", true],
    ["admin OAuth", { ...person, role: "admin" }, true, "other", true],
    ["own grant", person, true, person.id, true],
    ["other grant", person, true, "other", false],
    ["own personal", person, false, person.id, false],
    ["guest", { ...person, role: "guest" }, true, person.id, false],
    ["agent", agent, true, agent.id, false],
    ["foreign", { ...person, workspaceId: "foreign" }, true, person.id, false],
  ] as [string, Actor, boolean, string, boolean][])(
    "%s revocation",
    (_, actor, oauthGrant, ownerId, allowed) => {
      expect(
        can(actor, "token:revoke", {
          workspaceId: person.workspaceId,
          oauthGrant,
          ownerId,
        }),
      ).toBe(allowed);
    },
  );
  it("exports precisely the role ceilings", () => {
    expect(OAUTH_SCOPE_CEILING.admin).toHaveLength(6);
    expect(OAUTH_SCOPE_CEILING.admin).toContain("summaries:read");
    expect(OAUTH_SCOPE_CEILING.member).not.toContain("summaries:read");
    expect(OAUTH_SCOPE_CEILING.member).toHaveLength(4);
    expect(OAUTH_SCOPE_CEILING.member).not.toContain("files:write");
    expect(OAUTH_SCOPE_CEILING.guest).toEqual([]);
  });
});

describe("published permission rows", () => {
  it("covers the action registry exactly once", () =>
    expect(exportPermissionRows().map((row) => row.action)).toEqual([
      ...PERMISSION_ACTIONS,
    ]));
  it.each(exportPermissionRows())(
    "publishes $action decisions for every baseline role",
    (row) => {
      expect(Object.keys(row)).toEqual([
        "action",
        "admin",
        "member",
        "guest",
        "agent",
      ]);
      if (["token:policy"].includes(row.action))
        expect(row).toMatchObject({
          admin: false,
          member: false,
          guest: false,
          agent: false,
        });
      if (
        [
          "workspace:manage",
          "token:grant",
          "token:grant_revoke",
          "agent:manage",
        ].includes(row.action)
      )
        expect(row).toMatchObject({
          admin: true,
          member: false,
          guest: false,
          agent: false,
        });
      if (row.action === "workspace:read")
        expect(row).toMatchObject({
          admin: true,
          member: true,
          guest: true,
          agent: true,
        });
    },
  );
});

it("summary scope permits only same-workspace agent reads", () => {
  const reader: Actor = { ...agent, scopes: ["summaries:read"] };
  expect(can(reader, "summary:read", { workspaceId: "workspace" })).toBe(true);
  expect(can(reader, "summary:read", { workspaceId: "other" })).toBe(false);
  for (const action of [
    "summary:share",
    "summary:preview",
    "summary:revoke",
    "audience:read",
    "audience:manage",
  ] as const)
    expect(can(reader, action, { workspaceId: "workspace" })).toBe(false);
  expect(
    can({ ...reader, scopes: [] }, "summary:read", {
      workspaceId: "workspace",
    }),
  ).toBe(false);
});

it("limits scenario management to human editors and keeps Agent reads scoped", () => {
  const resource = { workspaceId: person.workspaceId, leadId: person.id };
  for (const action of ["scenario:read", "scenario:manage"] as const) {
    expect(can(person, action, resource)).toBe(true);
    expect(can({ ...person, role: "guest" }, action, resource)).toBe(false);
    expect(can({ ...person, id: "other" }, action, resource)).toBe(false);
    expect(
      can({ ...person, id: "other", role: "admin" }, action, resource),
    ).toBe(true);
    expect(can({ ...agent, scopes: [] }, action, resource)).toBe(false);
    expect(can(agent, action, resource)).toBe(action === "scenario:read");
    expect(can(agent, action, { workspaceId: "foreign" })).toBe(false);
  }
});
