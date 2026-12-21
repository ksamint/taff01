import type {
  Capability,
  Grant,
  Member,
  PermissionDecision,
  ReviewPolicy,
  Scope,
  TaskStatus,
} from "@taff/schemas";

export const PERMISSION_ACTIONS = [
  "workspace:archive",
  "workspace:default",
  "workspace:create",
  "workspace:join",
  "workspace:manage",
  "scenario:read",
  "scenario:manage",
  "project:manage",
  "project:stage",
  "project:health:post",
  "task:edit",
  "task:owner",
  "task:comment",
  "workspace:read",
  "task:create",
  "task:assign",
  "task:status",
  "task:schedule",
  "task:review",
  "token:policy",
  "token:grant",
  "token:grant_revoke",
  "token:manage",
  "token:connect",
  "token:revoke",
  "profile:read",
  "profile:update",
  "notification:read",
  "notification:update",
  "digest:read",
  "run:start",
  "run:control",
  "run:submit",
  "run:request_review",
  "files:attach",
  "agent:manage",
  "grant:request",
  "grant:decide",
  "inbox:read",
  "inbox:update",
  "capability:use",
  "review:comment",
  "task:finish",
  "dependency:edit",
  "finance:read",
  "finance:manage",
  "contact:read",
  "contact:details",
  "contact:manage",
  "crm:archive",
  "crm:audit",
  "suggestion:create",
  "suggestion:decide",
  "suggestion:undo",
  "mind:write",
  "mind:archive",
  "audience:read",
  "audience:manage",
  "summary:read",
  "summary:preview",
  "summary:share",
  "summary:revoke",
  "view:export",
] as const;
export type Action = (typeof PERMISSION_ACTIONS)[number];
export type Resource =
  | {
      workspaceId: string;
      approvedProjectOperation?: boolean;
      ownerId?: string;
      oauthGrant?: boolean;
      leadId?: string | null;
      workerId?: string | null;
      toWorkerId?: string | null;
      to?: TaskStatus;
      taskId?: string;
      runId?: string;
      agentId?: string;
      supervisorId?: string | null;
      memberId?: string;
      capability?: Capability;
      requestedReview?: boolean;
      /** The Taff account linked to a summary recipient (ADR 0027). */
      recipientUserId?: string | null;
    }
  | { userId: string };
/** A member acting through an agent token carries that token's scopes. */
export type Actor = Member & {
  systemAdmin?: boolean;
  scopes?: Scope[];
  permissions?: { capability: Capability; decision: PermissionDecision }[];
  grants?: Pick<
    Grant,
    "capability" | "taskId" | "runId" | "status" | "expiresAt"
  >[];
  reviewPolicy?: ReviewPolicy;
};

const SCOPE_FOR: Partial<Record<Action, Scope>> = {
  "workspace:read": "tasks:read",
  "task:create": "tasks:write",
  "task:assign": "tasks:write",
  "task:status": "tasks:write",
  "task:schedule": "calendar:write",
};
/** Statuses an agent may set on its own. Approval is a person's act. */
const AGENT_STATUSES: TaskStatus[] = ["in_progress", "needs_review"];

export function can(
  actor: Actor | null,
  action: Action,
  resource: Resource,
): boolean {
  if (!actor) return false;
  if (action === "token:policy")
    return actor.kind === "person" && actor.systemAdmin === true;
  if (action === "token:grant" || action === "token:grant_revoke")
    return (
      actor.kind === "person" &&
      (actor.systemAdmin === true ||
        ("workspaceId" in resource &&
          actor.workspaceId === resource.workspaceId &&
          actor.role === "admin"))
    );
  if (action === "workspace:default")
    return (
      actor.kind === "person" &&
      "userId" in resource &&
      (actor.userId === resource.userId || actor.systemAdmin === true)
    );
  if (action === "workspace:archive")
    return (
      actor.kind === "person" &&
      (actor.systemAdmin === true ||
        (actor.role === "admin" &&
          "workspaceId" in resource &&
          actor.workspaceId === resource.workspaceId))
    );

  if (
    action === "notification:read" ||
    action === "notification:update" ||
    action === "profile:read" ||
    action === "profile:update" ||
    action === "workspace:create" ||
    action === "workspace:join"
  )
    return (
      "userId" in resource &&
      actor.kind === "person" &&
      actor.userId === resource.userId
    );
  if (
    !("workspaceId" in resource) ||
    actor.workspaceId !== resource.workspaceId
  )
    return false;
  if (action === "scenario:read" || action === "scenario:manage") {
    if (actor.kind === "agent")
      return (
        action === "scenario:read" && can(actor, "workspace:read", resource)
      );
    return (
      actor.role === "admin" ||
      (actor.role !== "guest" && actor.id === resource.leadId)
    );
  }
  if (action === "project:health:post")
    return (
      actor.kind === "person" &&
      (actor.role === "admin" || actor.id === resource.leadId)
    );
  if (
    actor.role === "guest" &&
    ![
      "workspace:read",
      "inbox:read",
      "inbox:update",
      "digest:read",
      "summary:read",
    ].includes(action)
  )
    return false;
  // Shareholder summaries (ADR 0027): people only. Admins manage audiences,
  // preview and share; a linked recipient (often a guest) reads their own.
  if (
    action === "audience:manage" ||
    action === "summary:preview" ||
    action === "summary:share" ||
    action === "summary:revoke"
  )
    return actor.kind === "person" && actor.role === "admin";
  if (action === "audience:read") return actor.kind === "person";
  // Guests stop above; agents need both effective workspace scopes.
  if (action === "view:export")
    return (
      actor.kind === "person" ||
      (!!actor.scopes?.includes("tasks:read") &&
        !!actor.scopes?.includes("summaries:read"))
    );
  if (action === "summary:read" && actor.kind === "agent")
    return !!actor.scopes?.includes("summaries:read");
  if (action === "summary:read")
    return (
      actor.kind === "person" &&
      (actor.role === "admin" ||
        (!!resource.recipientUserId &&
          actor.userId === resource.recipientUserId))
    );
  if (action === "project:manage")
    return actor.kind === "person"
      ? actor.role === "admin"
      : resource.approvedProjectOperation === true &&
          !!actor.scopes?.includes("tasks:write") &&
          can(actor, "capability:use", {
            ...resource,
            capability: "projects.manage",
          });
  if (
    action === "workspace:manage" ||
    action === "finance:manage" ||
    action === "crm:archive" ||
    action === "crm:audit" ||
    action === "mind:archive"
  )
    return actor.kind === "person" && actor.role === "admin";
  if (action === "token:connect")
    return (
      actor.kind === "person" &&
      (actor.role === "admin" || actor.id === resource.supervisorId)
    );
  if (action === "token:revoke")
    return (
      actor.kind === "person" &&
      (actor.role === "admin" ||
        (resource.oauthGrant === true && actor.id === resource.ownerId))
    );
  if (action === "project:stage")
    return (
      actor.kind === "person" &&
      (actor.role === "admin" || actor.id === resource.leadId)
    );
  if (action === "finance:read" && actor.kind === "agent")
    return (
      !!actor.scopes?.includes("tasks:read") &&
      can(actor, "capability:use", {
        ...resource,
        capability: "projects.manage",
      })
    );
  // Non-guest people read finance; explicitly granted project agents are handled above (ADR0025).
  if (
    action === "contact:manage" ||
    action === "mind:write" ||
    action === "finance:read"
  )
    return actor.kind === "person";
  if (action === "suggestion:create") {
    if (actor.kind === "person")
      return actor.role === "admin" || actor.id === resource.ownerId;
    // Agents only propose on work they hold; token limits still apply.
    return (
      actor.kind === "agent" &&
      actor.id === resource.workerId &&
      !!actor.scopes?.includes("tasks:write") &&
      can(actor, "capability:use", { ...resource, capability: "tasks.write" })
    );
  }
  if (action === "suggestion:decide" || action === "suggestion:undo")
    // A person decides; applying also needs the normal operation's right.
    return (
      actor.kind === "person" &&
      (actor.role === "admin" || actor.id === resource.ownerId)
    );
  if (action === "contact:read" || action === "contact:details") {
    if (actor.kind === "person") return true;
    // Agents read CRM with tasks:read plus the crm.read capability a person
    // grants (default ask); phone and email need a separate capability.
    return (
      !!actor.scopes?.includes("tasks:read") &&
      can(actor, "capability:use", { ...resource, capability: "crm.read" }) &&
      (action === "contact:read" ||
        can(actor, "capability:use", {
          ...resource,
          capability: "crm.contact_details",
        }))
    );
  }
  if (action === "dependency:edit") {
    // Owner or admin of the successor task; an agent only as its worker.
    if (actor.kind === "person")
      return actor.role === "admin" || actor.id === resource.ownerId;
    return (
      actor.id === resource.workerId &&
      !!actor.scopes?.includes("tasks:write") &&
      can(actor, "capability:use", { ...resource, capability: "tasks.write" })
    );
  }
  const owns = actor.role === "admin" || actor.id === resource.ownerId;
  if (["task:edit", "task:owner", "task:comment"].includes(action)) {
    if (actor.kind === "person") return action === "task:comment" || owns;
    return (
      action !== "task:owner" &&
      actor.id === resource.workerId &&
      can(actor, "capability:use", { ...resource, capability: "tasks.write" })
    );
  }
  if (action === "agent:manage")
    return actor.kind === "person" && actor.role === "admin";
  if (action === "grant:decide")
    return (
      actor.kind === "person" &&
      (actor.role === "admin" || actor.id === resource.supervisorId)
    );
  if (action === "grant:request")
    return actor.kind === "agent"
      ? actor.id === resource.agentId &&
          !!actor.scopes?.includes(
            capabilityScope(resource.capability ?? "tasks.write"),
          )
      : owns;
  if (
    action === "inbox:read" ||
    action === "inbox:update" ||
    action === "digest:read"
  )
    return (
      actor.kind === "person" &&
      (resource.memberId === undefined || resource.memberId === actor.id)
    );
  if (action === "capability:use") {
    if (actor.kind === "person") return true;
    const capability = resource.capability;
    if (!capability) return false;
    const scope = capabilityScope(capability);
    if (!actor.scopes?.includes(scope)) return false;
    const decision =
      actor.permissions?.find(
        (permission) => permission.capability === capability,
      )?.decision ?? DEFAULT_PERMISSIONS[capability];
    if (decision === "deny") return false;
    if (decision === "allow") return true;
    return !!actor.grants?.some(
      (grant) =>
        grant.capability === capability &&
        grant.status === "allowed" &&
        grant.expiresAt &&
        Date.parse(grant.expiresAt) > Date.now() &&
        (!grant.taskId || grant.taskId === resource.taskId) &&
        (!grant.runId || grant.runId === resource.runId),
    );
  }
  if (
    [
      "run:start",
      "run:control",
      "run:submit",
      "run:request_review",
      "files:attach",
      "review:comment",
      "task:finish",
    ].includes(action)
  ) {
    if (actor.kind === "agent") {
      if (actor.id !== resource.workerId) return false;
      if (
        !can(actor, "capability:use", {
          ...resource,
          capability:
            action === "files:attach" ? "files.attach" : "tasks.write",
        })
      )
        return false;
      if (action === "task:finish") return false;
      if (action === "run:start" || action === "run:request_review")
        return !!actor.scopes?.includes("inbox:review");
      return true;
    }
    return action === "review:comment" || owns;
  }
  if (actor.kind === "agent") {
    if (action === "token:manage" || action === "task:review") return false;
    const needed =
      action === "task:status" && resource.to === "needs_review"
        ? "inbox:review"
        : SCOPE_FOR[action];
    if (!needed || !actor.scopes?.includes(needed)) return false;
    const capability: Capability =
      action === "workspace:read"
        ? "tasks.read"
        : action === "task:schedule"
          ? "calendar.schedule"
          : "tasks.write";
    if (!can(actor, "capability:use", { ...resource, capability }))
      return false;
    if (action === "task:status")
      return (
        !!resource.to &&
        AGENT_STATUSES.includes(resource.to) &&
        resource.workerId === actor.id
      );
    if (action === "task:schedule") return resource.workerId === actor.id;
    if (action === "task:assign")
      // An agent may take an unassigned task or release its own, never
      // hand work to someone else or take it from another worker.
      return resource.workerId === actor.id
        ? resource.toWorkerId === null || resource.toWorkerId === actor.id
        : resource.workerId == null && resource.toWorkerId === actor.id;
    if (action === "task:create")
      // A task an agent creates is its own work or unassigned, never someone else's.
      return !resource.toWorkerId || resource.toWorkerId === actor.id;
    return true;
  }
  switch (action) {
    case "workspace:read":
    case "task:create":
      return true;
    case "token:manage":
      return actor.role === "admin";
    case "task:assign":
    case "task:schedule":
      return owns;
    case "task:status":
      // Only a reviewer closes work that waits for review (task:review).
      return (
        !!resource.to &&
        (owns || actor.id === resource.workerId) &&
        resource.to !== "done"
      );
    case "task:review":
      return owns || actor.id === resource.supervisorId;
    default:
      return false;
  }
}

export const DEFAULT_PERMISSIONS: Record<Capability, PermissionDecision> = {
  "tasks.read": "allow",
  "tasks.write": "allow",
  "projects.manage": "deny",
  "files.attach": "allow",
  "calendar.schedule": "allow",
  "web.search": "ask",
  "repo.read": "ask",
  "repo.pr": "ask",
  "repo.merge": "deny",
  "deploy.prod": "deny",
  "staging.read": "ask",
  "staging.write": "ask",
  alerts: "ask",
  "crm.read": "ask",
  "crm.write": "deny",
  "crm.contact_details": "deny",
};

function capabilityScope(capability: Capability): Scope {
  return capability === "tasks.read"
    ? "tasks:read"
    : capability === "calendar.schedule"
      ? "calendar:write"
      : capability === "files.attach"
        ? "files:write"
        : capability.startsWith("crm.")
          ? "tasks:read"
          : "tasks:write";
}

/** OAuth approval narrows an agent's existing capabilities; it never expands them. */
export const OAUTH_SCOPE_CEILING: Record<
  "admin" | "member" | "guest",
  Scope[]
> = {
  admin: [
    "summaries:read",
    "tasks:read",
    "tasks:write",
    "calendar:write",
    "inbox:review",
    "files:write",
  ],
  member: ["tasks:read", "tasks:write", "calendar:write", "inbox:review"],
  guest: [],
};
export function canGrantOAuthScopes(
  actor: Actor | null,
  resource: Resource,
  scopes: Scope[],
): boolean {
  return (
    !!actor &&
    can(actor, "token:connect", resource) &&
    scopes.every((scope) => OAUTH_SCOPE_CEILING[actor.role].includes(scope))
  );
}

/** Baseline: unrelated owner, agent is its own worker, default capabilities, no temporary grants. */
export function exportPermissionRows() {
  const base: Actor = {
    id: "person",
    userId: "user",
    workspaceId: "workspace",
    name: "Person",
    kind: "person",
    role: "member",
  };
  const actors = {
    admin: { ...base, role: "admin" as const },
    member: base,
    guest: { ...base, role: "guest" as const },
    agent: {
      ...base,
      id: "agent",
      userId: null,
      kind: "agent" as const,
      scopes: OAUTH_SCOPE_CEILING.admin,
      reviewPolicy: "always_review" as const,
    },
  };
  return PERMISSION_ACTIONS.map((action) => {
    const resource: Resource = [
      "workspace:default",
      "workspace:create",
      "workspace:join",
      "profile:read",
      "profile:update",
      "notification:read",
      "notification:update",
    ].includes(action)
      ? { userId: "user" }
      : {
          workspaceId: "workspace",
          ownerId: "other",
          workerId: "agent",
          agentId: "agent",
          supervisorId: null,
          to: "in_progress",
          capability: "tasks.write",
        };
    return {
      action,
      admin: can(actors.admin, action, resource),
      member: can(actors.member, action, resource),
      guest: can(actors.guest, action, resource),
      agent: can(actors.agent, action, resource),
    };
  });
}
