import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const dates = {
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
};
export const user = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").default(false).notNull(),
    image: text("image"),
    username: text("username").unique(),
    systemAdmin: boolean("system_admin").default(false).notNull(),
    defaultWorkspaceId: uuid("default_workspace_id"),
    phoneNumber: text("phone_number").unique(),
    phoneNumberVerified: boolean("phone_number_verified")
      .default(false)
      .notNull(),
    locale: text("locale").default("en").notNull(),
    tz: text("tz").default("UTC").notNull(),
    ...dates,
  },
  (t) => [
    check("users_locale", sql`${t.locale} in ('en', 'zh-CN', 'zh-HK')`),
    check(
      "users_username",
      sql`${t.username} is null or ${t.username} ~ '^[a-z0-9_.]{2,30}$'`,
    ),
  ],
);
export const session = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    ...dates,
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);
export const account = pgTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    password: text("password"),
    scope: text("scope"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }),
    ...dates,
  },
  (t) => [
    index("accounts_user_idx").on(t.userId),
    uniqueIndex("accounts_provider_idx").on(t.providerId, t.accountId),
  ],
);
export const verification = pgTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ...dates,
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);
/** Private auth state: never store an OTP or phone number in these rows. */
export const smsAuthChallenges = pgTable(
  "sms_auth_challenges",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    phoneHash: text("phone_hash").notNull().unique(),
    codeHash: text("code_hash"),
    ready: boolean("ready").default(false).notNull(),
    attempts: integer("attempts").default(0).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }).notNull(),
    windowStartedAt: timestamp("window_started_at", {
      withTimezone: true,
    }).notNull(),
    sendCount: integer("send_count").notNull(),
    ...dates,
  },
  (t) => [
    check("sms_auth_challenges_attempts", sql`${t.attempts} between 0 and 3`),
    check("sms_auth_challenges_sends", sql`${t.sendCount} between 1 and 5`),
    check(
      "sms_auth_challenges_hashes",
      sql`${t.phoneHash} ~ '^[a-f0-9]{64}$' and (${t.codeHash} is null or ${t.codeHash} ~ '^[a-f0-9]{64}$')`,
    ),
  ],
);
export const smsAuthLimits = pgTable(
  "sms_auth_limits",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bucket: text("bucket").notNull().unique(),
    windowStartedAt: timestamp("window_started_at", {
      withTimezone: true,
    }).notNull(),
    count: integer("count").notNull(),
    ...dates,
  },
  (t) => [check("sms_auth_limits_count", sql`${t.count} between 1 and 30`)],
);
export const workspaces = pgTable("workspaces", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  /** Short prefix of every task reference in the workspace, such as NW in NW-141. */
  key: text("key").default("WS").notNull(),
  seedKey: text("seed_key").unique(),
  personalOwnerId: text("personal_owner_id")
    .unique()
    .references(() => user.id, { onDelete: "set null" }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  /** Opt-in for the optional model path of Ask taff (D6, ADR 0016). */
  aiEnabled: boolean("ai_enabled").default(false).notNull(),
  timeZone: text("time_zone").default("UTC").notNull(),
  ...dates,
});
export const memberKind = pgEnum("member_kind", ["person", "agent"]);
export const memberRole = pgEnum("member_role", ["admin", "member", "guest"]);
export const members = pgTable(
  "members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: memberKind("kind").notNull(),
    role: memberRole("role").default("member").notNull(),
    ...dates,
  },
  (t) => [
    uniqueIndex("members_workspace_user_idx").on(t.workspaceId, t.userId),
    unique("members_workspace_id_unique").on(t.workspaceId, t.id),
    uniqueIndex("members_workspace_agent_name_idx")
      .on(t.workspaceId, t.name)
      .where(sql`${t.kind} = 'agent'`),
    check(
      "members_identity",
      sql`(${t.kind} = 'person' AND ${t.userId} IS NOT NULL) OR (${t.kind} = 'agent' AND ${t.userId} IS NULL)`,
    ),
  ],
);
export const taskStatus = pgEnum("task_status", [
  "todo",
  "in_progress",
  "needs_review",
  "done",
]);
/** CRM: client and partner companies. Archived, never deleted (ADR 0015). */
export const companies = pgTable(
  "companies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    name: text("name").notNull(),
    industry: text("industry").default("").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    unique("companies_workspace_id_unique").on(t.workspaceId, t.id),
    index("companies_workspace_name_idx").on(t.workspaceId, t.name),
    check("companies_name", sql`length(btrim(${t.name})) BETWEEN 1 AND 200`),
    check("companies_industry", sql`length(${t.industry}) <= 100`),
    check("companies_version", sql`${t.version} > 0`),
  ],
);
/** Commercial stage of a project (ADR 0021); null until someone sets it. */
export const projectStage = pgEnum("project_stage", [
  "lead",
  "proposal_sent",
  "contract_signed",
  "in_service",
  "closed",
]);
export const projects = pgTable(
  "projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    name: text("name").notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }),
    deliveryProgress: integer("delivery_progress").default(0).notNull(),
    archived: boolean("archived").default(false).notNull(),
    version: integer("version").default(1).notNull(),
    /** Finance (read by people, managed by admins; ADR 0021): contract value in `currency`. */
    contractAmount: numeric("contract_amount", { precision: 14, scale: 2 }),
    currency: text("currency"),
    clientCompanyId: uuid("client_company_id"),
    stage: projectStage("stage"),
    /** Person in charge; a person in the project's workspace (trigger). */
    leadId: uuid("lead_id"),
    ...dates,
  },
  (t) => [
    unique("projects_workspace_id_unique").on(t.workspaceId, t.id),
    check("projects_name", sql`length(btrim(${t.name})) BETWEEN 1 AND 100`),
    check(
      "projects_delivery_progress",
      sql`${t.deliveryProgress} BETWEEN 0 AND 100`,
    ),
    check("projects_version", sql`${t.version}>0`),
    check(
      "projects_currency",
      sql`${t.currency} IS NULL OR ${t.currency} ~ '^[A-Z]{3}$'`,
    ),
    check(
      "projects_contract",
      sql`${t.contractAmount} IS NULL OR (${t.contractAmount} >= 0 AND ${t.currency} IS NOT NULL)`,
    ),
    foreignKey({
      columns: [t.workspaceId, t.clientCompanyId],
      foreignColumns: [companies.workspaceId, companies.id],
      name: "projects_client_company_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.leadId],
      foreignColumns: [members.workspaceId, members.id],
      name: "projects_lead_fk",
    }),
  ],
);
export const projectHealth = pgEnum("project_health", [
  "on_track",
  "at_risk",
  "off_track",
]);

export const projectUpdates = pgTable(
  "project_updates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /** Historical member ID remains available after membership removal. */
    authorId: uuid("author_id").notNull(),
    health: projectHealth("health").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
      name: "project_updates_project_fk",
    }).onDelete("cascade"),
    check("project_updates_body", sql`char_length(${t.body}) <= 2000`),
    index("project_updates_history_idx").on(
      t.workspaceId,
      t.projectId,
      t.createdAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
  ],
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    /** Per-workspace sequence shown as the task reference; assigned by core on create. */
    number: integer("number").notNull(),
    description: text("description").default("").notNull(),
    priority: integer("priority").default(3).notNull(),
    labels: text("labels").array().default(sql`ARRAY[]::text[]`).notNull(),
    projectId: uuid("project_id"),
    parentId: uuid("parent_id"),
    version: integer("version").default(1).notNull(),
    ownerId: uuid("owner_id").notNull(),
    workerId: uuid("worker_id"),
    status: taskStatus("status").default("todo").notNull(),
    /** Only untouched suggestion-generated subtasks may be archived by undo. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    dueAt: timestamp("due_at", { withTimezone: true }),
    ...dates,
  },
  (t) => [
    unique("tasks_workspace_id_unique").on(t.workspaceId, t.id),
    unique("tasks_workspace_number_unique").on(t.workspaceId, t.number),
    /** Target of task_contacts so a task's contacts follow its project. */
    unique("tasks_workspace_id_project_unique").on(
      t.workspaceId,
      t.id,
      t.projectId,
    ),
    index("tasks_workspace_created_idx").on(t.workspaceId, t.createdAt),
    foreignKey({
      columns: [t.workspaceId, t.ownerId],
      foreignColumns: [members.workspaceId, members.id],
      name: "tasks_owner_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.workerId],
      foreignColumns: [members.workspaceId, members.id],
      name: "tasks_worker_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
      name: "tasks_project_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.parentId],
      foreignColumns: [t.workspaceId, t.id],
      name: "tasks_parent_fk",
    }),
    check("tasks_priority", sql`${t.priority} BETWEEN 1 AND 4`),
    check("tasks_version", sql`${t.version} > 0`),
    check(
      "tasks_parent_self",
      sql`${t.parentId} IS NULL OR ${t.parentId} <> ${t.id}`,
    ),
    index("tasks_workspace_project_idx").on(t.workspaceId, t.projectId),
    index("tasks_parent_idx").on(t.parentId),
    check("tasks_title", sql`length(btrim(${t.title})) BETWEEN 1 AND 200`),
  ],
);
export const taskLinkKind = pgEnum("task_link_kind", ["related", "duplicate"]);

export const taskLinks = pgTable(
  "task_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    fromTaskId: uuid("from_task_id").notNull(),
    toTaskId: uuid("to_task_id").notNull(),
    kind: taskLinkKind("kind").notNull(),
    /** Historical member ID remains available after membership removal. */
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.fromTaskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
      name: "task_links_from_task_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.toTaskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
      name: "task_links_to_task_fk",
    }).onDelete("cascade"),
    check("task_links_canonical_pair", sql`${t.fromTaskId} < ${t.toTaskId}`),
    unique("task_links_pair_kind").on(
      t.workspaceId,
      t.fromTaskId,
      t.toTaskId,
      t.kind,
    ),
    index("task_links_to_task_idx").on(t.workspaceId, t.toTaskId),
  ],
);

export const activity = pgTable(
  "activity",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorId: text("actor_id").notNull(),
    traceId: text("trace_id"),
    workspaceId: uuid("workspace_id"),
    action: text("action").notNull(),
    resourceId: text("resource_id").notNull(),
    details: jsonb("details").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("activity_workspace_created_idx").on(t.workspaceId, t.createdAt),
    index("activity_workspace_trace_idx").on(t.workspaceId, t.traceId),
    index("activity_summary_render_failure_idx")
      .on(t.resourceId, t.createdAt)
      .where(sql`${t.action}='summary.render_failed'`),
    check(
      "activity_trace_format",
      sql`${t.traceId} IS NULL OR ${t.traceId} ~ '^[a-f0-9]{32}$'`,
    ),
  ],
);

/** Dynamically registered public OAuth clients for MCP (ADR 0022). */
export const oauthClients = pgTable(
  "oauth_clients",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    redirectUris: text("redirect_uris").array().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    check(
      "oauth_clients_name",
      sql`length(btrim(${t.name})) BETWEEN 1 AND 100`,
    ),
    check(
      "oauth_clients_redirects",
      sql`cardinality(${t.redirectUris}) BETWEEN 1 AND 5`,
    ),
  ],
);
export const agentTokens = pgTable(
  "agent_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    memberId: uuid("member_id").notNull(),
    createdBy: uuid("created_by").notNull(),
    name: text("name").notNull(),
    organizationPolicy: text("organization_policy")
      .$type<"explicit" | "all_organizations">()
      .notNull()
      .default("explicit"),
    version: integer("version").notNull().default(1),
    // sha256(token + TOKEN_PEPPER); the raw token is shown once and never stored.
    hash: text("hash").notNull().unique(),
    prefix: text("prefix").notNull(),
    scopes: text("scopes").array().notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /** OAuth grants (ADR 0022): client, access expiry and rotating refresh. */
    oauthClientId: text("oauth_client_id").references(() => oauthClients.id),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    refreshScopes: text("refresh_scopes").array(),
    refreshHash: text("refresh_hash").unique(),
    refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }),
    ...dates,
  },
  (t) => [
    check(
      "agent_tokens_scopes_known",
      sql`${t.scopes} <@ ARRAY['tasks:read','tasks:write','calendar:write','inbox:review','files:write','summaries:read']::text[]`,
    ),
    check(
      "agent_tokens_organization_policy",
      sql`${t.organizationPolicy} IN ('explicit', 'all_organizations')`,
    ),
    index("agent_tokens_workspace_idx").on(t.workspaceId, t.createdAt),
    foreignKey({
      columns: [t.workspaceId, t.memberId],
      foreignColumns: [members.workspaceId, members.id],
      name: "agent_tokens_member_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [members.workspaceId, members.id],
      name: "agent_tokens_creator_fk",
    }),
    check("agent_tokens_name", sql`length(btrim(${t.name})) BETWEEN 1 AND 100`),
    check(
      "agent_tokens_oauth_shape",
      sql`(${t.oauthClientId} IS NULL AND ${t.expiresAt} IS NULL AND ${t.refreshHash} IS NULL AND ${t.refreshExpiresAt} IS NULL) OR (${t.oauthClientId} IS NOT NULL AND ${t.expiresAt} IS NOT NULL AND ${t.refreshExpiresAt} IS NOT NULL)`,
    ),
  ],
);
/** Consumed refresh hashes identify the still-active grant on replay. */
export const oauthRefreshHistory = pgTable(
  "oauth_refresh_history",
  {
    hash: text("hash").primaryKey(),
    tokenId: uuid("token_id")
      .notNull()
      .references(() => agentTokens.id, { onDelete: "cascade" }),
    consumedAt: timestamp("consumed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("oauth_refresh_history_token_idx").on(t.tokenId)],
);
export const agentTokenWorkspaces = pgTable(
  "agent_token_workspaces",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tokenId: uuid("token_id")
      .notNull()
      .references(() => agentTokens.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    memberId: uuid("member_id").notNull(),
    grantedBy: uuid("granted_by").notNull(),
    origin: text("origin")
      .$type<"manual" | "policy">()
      .notNull()
      .default("manual"),
    revokedBy: uuid("revoked_by"),
    scopes: text("scopes").array().notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    ...dates,
  },
  (t) => [
    check(
      "agent_token_workspaces_origin",
      sql`${t.origin} IN ('manual', 'policy')`,
    ),
    unique("agent_token_workspaces_token_workspace").on(
      t.tokenId,
      t.workspaceId,
    ),
    foreignKey({
      columns: [t.workspaceId, t.memberId],
      foreignColumns: [members.workspaceId, members.id],
      name: "agent_token_workspaces_member_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.grantedBy],
      foreignColumns: [members.workspaceId, members.id],
      name: "agent_token_workspaces_grantor_fk",
    }),
  ],
);
/** Single-use authorization codes, hashed, valid for 10 minutes. */
export const oauthCodes = pgTable(
  "oauth_codes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    hash: text("hash").notNull().unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    memberId: uuid("member_id").notNull(),
    createdBy: uuid("created_by").notNull(),
    scopes: text("scopes").array().notNull(),
    redirectUri: text("redirect_uri").notNull(),
    codeChallenge: text("code_challenge").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    tokenId: uuid("token_id").references(() => agentTokens.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.memberId],
      foreignColumns: [members.workspaceId, members.id],
      name: "oauth_codes_member_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [members.workspaceId, members.id],
      name: "oauth_codes_creator_fk",
    }).onDelete("cascade"),
  ],
);
export const mcpCallStatus = pgEnum("mcp_call_status", [
  "ok",
  "error",
  "denied",
  "rate_limited",
]);
// Append-only call log for the MCP page; the tool's own mutation is audited.
export const mcpCalls = pgTable(
  "mcp_calls",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    tokenId: uuid("token_id")
      .notNull()
      .references(() => agentTokens.id, { onDelete: "cascade" }),
    method: text("method").notNull(),
    tool: text("tool"),
    status: mcpCallStatus("status").notNull(),
    durationMs: integer("duration_ms").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("mcp_calls_workspace_created_idx").on(t.workspaceId, t.createdAt),
  ],
);

export const reviewPolicy = pgEnum("review_policy", [
  "always_review",
  "ask_only",
]);
export const permissionDecision = pgEnum("permission_decision", [
  "allow",
  "ask",
  "deny",
]);
export const grantStatus = pgEnum("grant_status", [
  "pending",
  "allowed",
  "denied",
  "revoked",
]);
export const runStatus = pgEnum("run_status", [
  "running",
  "paused",
  "needs_review",
  "changes_requested",
  "completed",
  "canceled",
  "failed",
]);
export const agentProfiles = pgTable(
  "agent_profiles",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    supervisorId: uuid("supervisor_id"),
    reviewPolicy: reviewPolicy("review_policy")
      .default("always_review")
      .notNull(),
    maxDurationMs: bigint("max_duration_ms", { mode: "number" }),
    maxCostMicros: bigint("max_cost_micros", { mode: "number" }),
    ...dates,
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.id],
      foreignColumns: [members.workspaceId, members.id],
      name: "agent_profiles_member_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.supervisorId],
      foreignColumns: [members.workspaceId, members.id],
      name: "agent_profiles_supervisor_fk",
    }),
    check(
      "agent_profiles_limits",
      sql`(${t.maxDurationMs} IS NULL OR ${t.maxDurationMs} > 0) AND (${t.maxCostMicros} IS NULL OR ${t.maxCostMicros} > 0)`,
    ),
  ],
);
export const agentPermissions = pgTable(
  "agent_permissions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    agentId: uuid("agent_id").notNull(),
    capability: text("capability").notNull(),
    decision: permissionDecision("decision").notNull(),
    ...dates,
  },
  (t) => [
    unique("agent_permissions_agent_capability").on(t.agentId, t.capability),
    foreignKey({
      columns: [t.workspaceId, t.agentId],
      foreignColumns: [members.workspaceId, members.id],
      name: "agent_permissions_member_fk",
    }),
  ],
);
export const runs = pgTable(
  "runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    taskId: uuid("task_id").notNull(),
    agentId: uuid("agent_id").notNull(),
    status: runStatus("status").default("running").notNull(),
    version: integer("version").default(1).notNull(),
    summary: text("summary").default("").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    durationMs: bigint("duration_ms", { mode: "number" }).default(0).notNull(),
    costMicros: bigint("cost_micros", { mode: "number" }).default(0).notNull(),
    // Who paused the run: a person's pause holds until a person resumes.
    pausedBy: text("paused_by"),
    ...dates,
  },
  (t) => [
    check(
      "runs_paused_by",
      sql`${t.pausedBy} IS NULL OR ${t.pausedBy} IN ('person', 'agent', 'limit')`,
    ),
    unique("runs_workspace_id_unique").on(t.workspaceId, t.id),
    foreignKey({
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
      name: "runs_task_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.agentId],
      foreignColumns: [members.workspaceId, members.id],
      name: "runs_agent_fk",
    }),
    index("runs_workspace_started_idx").on(t.workspaceId, t.startedAt),
    uniqueIndex("runs_one_active_per_task")
      .on(t.taskId)
      .where(
        sql`${t.status} IN ('running','paused','needs_review','changes_requested')`,
      ),
    check(
      "runs_metrics",
      sql`${t.version} > 0 AND ${t.durationMs} >= 0 AND ${t.costMicros} >= 0`,
    ),
  ],
);
export const runEvents = pgTable(
  "run_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    runId: uuid("run_id").notNull(),
    kind: text("kind").notNull(),
    capability: text("capability"),
    title: text("title").notNull(),
    text: text("text").default("").notNull(),
    sourceUrl: text("source_url"),
    testStatus: text("test_status"),
    durationMs: bigint("duration_ms", { mode: "number" }).default(0).notNull(),
    costMicros: bigint("cost_micros", { mode: "number" }).default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("run_events_workspace_run_id_unique").on(
      t.workspaceId,
      t.runId,
      t.id,
    ),
    foreignKey({
      columns: [t.workspaceId, t.runId],
      foreignColumns: [runs.workspaceId, runs.id],
      name: "run_events_run_fk",
    }),
    index("run_events_run_created_idx").on(t.runId, t.createdAt),
    check(
      "run_events_kind",
      sql`${t.kind} IN ('step','tool_call','message','source','test')`,
    ),
    check(
      "run_events_metrics",
      sql`${t.durationMs} >= 0 AND ${t.costMicros} >= 0`,
    ),
  ],
);
export const runArtifacts = pgTable(
  "run_artifacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    runId: uuid("run_id").notNull(),
    name: text("name").notNull(),
    mimeType: text("mime_type").notNull(),
    content: text("content").notNull(),
    diff: text("diff"),
    sourceUrl: text("source_url"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("run_artifacts_workspace_run_id_unique").on(
      t.workspaceId,
      t.runId,
      t.id,
    ),
    foreignKey({
      columns: [t.workspaceId, t.runId],
      foreignColumns: [runs.workspaceId, runs.id],
      name: "run_artifacts_run_fk",
    }),
  ],
);
export const grants = pgTable(
  "grants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    agentId: uuid("agent_id").notNull(),
    capability: text("capability").notNull(),
    taskId: uuid("task_id"),
    runId: uuid("run_id"),
    status: grantStatus("status").default("pending").notNull(),
    reason: text("reason").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    decidedBy: uuid("decided_by"),
    ...dates,
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.agentId],
      foreignColumns: [members.workspaceId, members.id],
      name: "grants_agent_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
      name: "grants_task_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.runId],
      foreignColumns: [runs.workspaceId, runs.id],
      name: "grants_run_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.decidedBy],
      foreignColumns: [members.workspaceId, members.id],
      name: "grants_decider_fk",
    }),
    unique("grants_workspace_id_unique").on(t.workspaceId, t.id),
    index("grants_agent_created_idx").on(t.agentId, t.createdAt),
  ],
);
export const reviewChecks = pgTable(
  "review_checks",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    matchesDescription: boolean("matches_description").notNull(),
    verifiable: boolean("verifiable").notNull(),
    withinPermissions: boolean("within_permissions").notNull(),
    ...dates,
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.id],
      foreignColumns: [runs.workspaceId, runs.id],
      name: "review_checks_run_fk",
    }),
  ],
);
export const reviewComments = pgTable(
  "review_comments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    runId: uuid("run_id").notNull(),
    authorId: uuid("author_id").notNull(),
    body: text("body").notNull(),
    artifactId: uuid("artifact_id"),
    eventId: uuid("event_id"),
    line: integer("line"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.runId],
      foreignColumns: [runs.workspaceId, runs.id],
      name: "review_comments_run_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.authorId],
      foreignColumns: [members.workspaceId, members.id],
      name: "review_comments_author_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.runId, t.artifactId],
      foreignColumns: [
        runArtifacts.workspaceId,
        runArtifacts.runId,
        runArtifacts.id,
      ],
      name: "review_comments_artifact_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.runId, t.eventId],
      foreignColumns: [runEvents.workspaceId, runEvents.runId, runEvents.id],
      name: "review_comments_event_fk",
    }),
  ],
);
export const reviewItems = pgTable(
  "review_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    runId: uuid("run_id").notNull(),
    artifactId: uuid("artifact_id").notNull(),
    decision: text("decision").notNull(),
    reviewedBy: uuid("reviewed_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.runId, t.artifactId],
      foreignColumns: [
        runArtifacts.workspaceId,
        runArtifacts.runId,
        runArtifacts.id,
      ],
      name: "review_items_artifact_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.reviewedBy],
      foreignColumns: [members.workspaceId, members.id],
      name: "review_items_reviewer_fk",
    }),
    check(
      "review_items_decision",
      sql`${t.decision} IN ('approve','request_changes')`,
    ),
  ],
);
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    id: text("id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    version: integer("version").default(1).notNull(),
    review: boolean("review").default(true).notNull(),
    block: boolean("block").default(true).notNull(),
    mention: boolean("mention").default(true).notNull(),
    done: boolean("done").default(true).notNull(),
    digest: boolean("digest").default(true).notNull(),
    digestAt: text("digest_at").default("09:00").notNull(),
    quiet: boolean("quiet").default(false).notNull(),
    nextDigestAt: timestamp("next_digest_at", {
      withTimezone: true,
      precision: 3,
    })
      .defaultNow()
      .notNull(),
    ...dates,
  },
  (t) => [
    index("notification_preferences_due_idx").on(t.nextDigestAt, t.id),
    check("notification_preferences_version", sql`${t.version}>0`),
    check(
      "notification_preferences_time",
      sql`${t.digestAt} IN ('08:00','09:00','18:00')`,
    ),
  ],
);
export const dailyDigests = pgTable(
  "daily_digests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").notNull(),
    memberId: uuid("member_id").notNull(),
    localDate: text("local_date").notNull(),
    timeZone: text("time_zone").notNull(),
    locale: text("locale").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    ...dates,
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.memberId],
      foreignColumns: [members.workspaceId, members.id],
      name: "daily_digests_member_fk",
    }).onDelete("cascade"),
    unique("daily_digests_user_workspace_day").on(
      t.userId,
      t.workspaceId,
      t.localDate,
    ),
    index("daily_digests_recipient_date_idx").on(
      t.userId,
      t.workspaceId,
      t.localDate,
    ),
    check("daily_digests_date", sql`${t.localDate} ~ '^\\d{4}-\\d{2}-\\d{2}$'`),
    check("daily_digests_locale", sql`${t.locale} IN ('en','zh-CN','zh-HK')`),
  ],
);

export const inboxItems = pgTable(
  "inbox_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    memberId: uuid("member_id").notNull(),
    agentId: uuid("agent_id"),
    taskId: uuid("task_id"),
    runId: uuid("run_id"),
    grantId: uuid("grant_id"),
    digestId: uuid("digest_id").references(() => dailyDigests.id, {
      onDelete: "cascade",
    }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    readAt: timestamp("read_at", { withTimezone: true }),
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    ...dates,
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.memberId],
      foreignColumns: [members.workspaceId, members.id],
      name: "inbox_items_member_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.agentId],
      foreignColumns: [members.workspaceId, members.id],
      name: "inbox_items_agent_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
      name: "inbox_items_task_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.runId],
      foreignColumns: [runs.workspaceId, runs.id],
      name: "inbox_items_run_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.grantId],
      foreignColumns: [grants.workspaceId, grants.id],
      name: "inbox_items_grant_fk",
    }),
    index("inbox_items_member_created_idx").on(t.memberId, t.createdAt),
    check(
      "inbox_items_kind",
      sql`${t.kind} IN ('review','blocker','mention','done','digest')`,
    ),
  ],
);

export const timeEntries = pgTable(
  "time_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    taskId: uuid("task_id").notNull(),
    personId: uuid("person_id").notNull(),
    minutes: integer("minutes").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    note: text("note").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      name: "time_entries_task_fk",
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
    }).onDelete("cascade"),
    index("time_entries_person_day_idx").on(
      t.workspaceId,
      t.personId,
      t.day.desc(),
    ),
    index("time_entries_task_day_idx").on(
      t.workspaceId,
      t.taskId,
      t.day.desc(),
    ),
    check("time_entries_minutes_check", sql`${t.minutes} BETWEEN 1 AND 1440`),
    check("time_entries_note_check", sql`char_length(${t.note}) <= 2000`),
    check(
      "time_entries_day_check",
      sql`${t.day} BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'`,
    ),
  ],
);

export const memberRates = pgTable(
  "member_rates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    personId: uuid("person_id").notNull(),
    rateMicrosPerHour: bigint("rate_micros_per_hour", {
      mode: "number",
    }).notNull(),
    currency: text("currency").notNull(),
    validFrom: date("valid_from", { mode: "string" }).notNull(),
  },
  (t) => [
    unique("member_rates_effective_date_unique").on(
      t.workspaceId,
      t.personId,
      t.validFrom,
    ),
    check(
      "member_rates_amount_check",
      sql`${t.rateMicrosPerHour} BETWEEN 0 AND 9007199254740991`,
    ),
    check("member_rates_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      "member_rates_day_check",
      sql`${t.validFrom} BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'`,
    ),
  ],
);

// Dashboards across projects (plan 0006 G5). A saved choice of widgets and
// projects; every read rechecks the viewer's access per project. Rust owns it.
export const dashboards = pgTable(
  "dashboards",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    ownerId: uuid("owner_id").notNull(),
    name: text("name").notNull(),
    shared: boolean("shared").default(false).notNull(),
    widgets: text("widgets").array().notNull(),
    projectIds: uuid("project_ids").array().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      name: "dashboards_owner_fk",
      columns: [t.workspaceId, t.ownerId],
      foreignColumns: [members.workspaceId, members.id],
    }).onDelete("cascade"),
    index("dashboards_workspace_idx").on(t.workspaceId),
    check(
      "dashboards_name_check",
      sql`char_length(${t.name}) BETWEEN 1 AND 80 AND btrim(${t.name}) <> ''`,
    ),
    check(
      "dashboards_widgets_check",
      sql`cardinality(${t.widgets}) BETWEEN 1 AND 4 AND ${t.widgets} <@ ARRAY['status','risk','budget','milestones']::text[]`,
    ),
    check("dashboards_projects_check", sql`cardinality(${t.projectIds}) <= 50`),
  ],
);

// Teams (plan 0005 W1, spec work-structure.md WS-3): a group of members inside
// one organization that carries its own settings. A team hides nothing and
// changes no project or task authority. Rust owns every read and write.
export const teams = pgTable(
  "teams",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    leadMemberId: uuid("lead_member_id"),
    version: integer("version").default(1).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("teams_workspace_id_unique").on(t.workspaceId, t.id),
    uniqueIndex("teams_workspace_name_idx")
      .on(t.workspaceId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} IS NULL`),
    check(
      "teams_name_check",
      sql`char_length(${t.name}) BETWEEN 1 AND 80 AND btrim(${t.name}) <> ''`,
    ),
    check("teams_version_check", sql`${t.version} >= 1`),
  ],
);

export const teamMembers = pgTable(
  "team_members",
  {
    id: uuid("id").defaultRandom().notNull().unique("team_members_id_unique"),
    workspaceId: uuid("workspace_id").notNull(),
    teamId: uuid("team_id").notNull(),
    memberId: uuid("member_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({
      name: "team_members_pk",
      columns: [t.teamId, t.memberId],
    }),
    foreignKey({
      name: "team_members_team_fk",
      columns: [t.workspaceId, t.teamId],
      foreignColumns: [teams.workspaceId, teams.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "team_members_member_fk",
      columns: [t.workspaceId, t.memberId],
      foreignColumns: [members.workspaceId, members.id],
    }).onDelete("cascade"),
    index("team_members_member_idx").on(t.workspaceId, t.memberId),
  ],
);

// One team per project; the project's authority stays with the project.
export const projectTeams = pgTable(
  "project_teams",
  {
    id: uuid("id").defaultRandom().notNull().unique("project_teams_id_unique"),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").primaryKey(),
    teamId: uuid("team_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      name: "project_teams_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "project_teams_team_fk",
      columns: [t.workspaceId, t.teamId],
      foreignColumns: [teams.workspaceId, teams.id],
    }).onDelete("cascade"),
    index("project_teams_team_idx").on(t.workspaceId, t.teamId),
  ],
);

// Collections of projects (plan 0005 W2, spec work-structure.md WS-4): an
// initiative or a portfolio, nested at most three levels. A collection hides
// nothing and grants nothing; Rust owns every read and write. The lead's key
// into `members` clears only `lead_member_id` (migration 0053).
export const collections = pgTable(
  "collections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    parentId: uuid("parent_id"),
    leadMemberId: uuid("lead_member_id"),
    version: integer("version").default(1).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("collections_workspace_id_unique").on(t.workspaceId, t.id),
    foreignKey({
      name: "collections_parent_fk",
      columns: [t.workspaceId, t.parentId],
      foreignColumns: [t.workspaceId, t.id],
    }),
    index("collections_parent_idx").on(t.workspaceId, t.parentId),
    check(
      "collections_kind_check",
      sql`${t.kind} IN ('initiative', 'portfolio')`,
    ),
    check(
      "collections_name_check",
      sql`char_length(${t.name}) BETWEEN 1 AND 80 AND btrim(${t.name}) <> ''`,
    ),
    check("collections_parent_check", sql`${t.parentId} <> ${t.id}`),
    check("collections_version_check", sql`${t.version} >= 1`),
  ],
);

// A project may sit in several collections; each link is one row.
export const collectionProjects = pgTable(
  "collection_projects",
  {
    id: uuid("id")
      .defaultRandom()
      .notNull()
      .unique("collection_projects_id_unique"),
    workspaceId: uuid("workspace_id").notNull(),
    collectionId: uuid("collection_id").notNull(),
    projectId: uuid("project_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({
      name: "collection_projects_pk",
      columns: [t.collectionId, t.projectId],
    }),
    foreignKey({
      name: "collection_projects_collection_fk",
      columns: [t.workspaceId, t.collectionId],
      foreignColumns: [collections.workspaceId, collections.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "collection_projects_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    index("collection_projects_project_idx").on(t.workspaceId, t.projectId),
  ],
);

// Goals (plan 0005 W3): a measure with a unit, a starting value and a target.
// The current value is the latest update, or the starting value before any.
export const goals = pgTable(
  "goals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    ownerMemberId: uuid("owner_member_id"),
    name: text("name").notNull(),
    unit: text("unit").default("").notNull(),
    startValue: doublePrecision("start_value").notNull(),
    targetValue: doublePrecision("target_value").notNull(),
    version: integer("version").default(1).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("goals_workspace_id_unique").on(t.workspaceId, t.id),
    index("goals_owner_idx").on(t.workspaceId, t.ownerMemberId),
    check(
      "goals_name_check",
      sql`char_length(${t.name}) BETWEEN 1 AND 120 AND btrim(${t.name}) <> ''`,
    ),
    check("goals_unit_check", sql`char_length(${t.unit}) <= 24`),
    check(
      "goals_values_check",
      sql`${t.startValue} <> ${t.targetValue} AND abs(${t.startValue}) <= 1e12 AND abs(${t.targetValue}) <= 1e12`,
    ),
    check("goals_version_check", sql`${t.version} >= 1`),
  ],
);

// A goal advances collections or projects; each link names exactly one.
export const goalLinks = pgTable(
  "goal_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    goalId: uuid("goal_id").notNull(),
    collectionId: uuid("collection_id"),
    projectId: uuid("project_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      name: "goal_links_goal_fk",
      columns: [t.workspaceId, t.goalId],
      foreignColumns: [goals.workspaceId, goals.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "goal_links_collection_fk",
      columns: [t.workspaceId, t.collectionId],
      foreignColumns: [collections.workspaceId, collections.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "goal_links_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    uniqueIndex("goal_links_collection_unique")
      .on(t.goalId, t.collectionId)
      .where(sql`${t.collectionId} IS NOT NULL`),
    uniqueIndex("goal_links_project_unique")
      .on(t.goalId, t.projectId)
      .where(sql`${t.projectId} IS NOT NULL`),
    index("goal_links_collection_idx").on(t.workspaceId, t.collectionId),
    index("goal_links_project_idx").on(t.workspaceId, t.projectId),
    check(
      "goal_links_target_check",
      sql`num_nonnulls(${t.collectionId}, ${t.projectId}) = 1`,
    ),
  ],
);

// Each measurement of a goal; the newest is its current value.
export const goalUpdates = pgTable(
  "goal_updates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    goalId: uuid("goal_id").notNull(),
    memberId: uuid("member_id"),
    value: doublePrecision("value").notNull(),
    note: text("note").default("").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      name: "goal_updates_goal_fk",
      columns: [t.workspaceId, t.goalId],
      foreignColumns: [goals.workspaceId, goals.id],
    }).onDelete("cascade"),
    index("goal_updates_goal_idx").on(t.goalId, t.createdAt),
    check("goal_updates_value_check", sql`abs(${t.value}) <= 1e12`),
    check("goal_updates_note_check", sql`char_length(${t.note}) <= 280`),
  ],
);

// Custom fields (plan 0005 W6): an admin defines a typed field for tasks or
// for projects; editors of a task or a project set its value. Choices keep
// their ids, so archiving a choice leaves the values that use it readable.
export const fieldDefinitions = pgTable(
  "field_definitions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    targetKind: text("target_kind").notNull(),
    name: text("name").notNull(),
    valueType: text("value_type").notNull(),
    choices: jsonb("choices").default(sql`'[]'::jsonb`).notNull(),
    version: integer("version").default(1).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("field_definitions_workspace_id_unique").on(t.workspaceId, t.id),
    uniqueIndex("field_definitions_active_name_unique")
      .on(t.workspaceId, t.targetKind, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} IS NULL`),
    check(
      "field_definitions_target_check",
      sql`${t.targetKind} IN ('task', 'project')`,
    ),
    check(
      "field_definitions_type_check",
      sql`${t.valueType} IN ('text', 'number', 'date', 'choice', 'person', 'boolean')`,
    ),
    check(
      "field_definitions_name_check",
      sql`char_length(${t.name}) BETWEEN 1 AND 60 AND btrim(${t.name}) <> ''`,
    ),
    check(
      "field_definitions_choices_check",
      sql`jsonb_typeof(${t.choices}) = 'array' AND jsonb_array_length(${t.choices}) <= 50`,
    ),
    check("field_definitions_version_check", sql`${t.version} >= 1`),
  ],
);

// One value per definition and task or project.
export const fieldValues = pgTable(
  "field_values",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    definitionId: uuid("definition_id").notNull(),
    taskId: uuid("task_id"),
    projectId: uuid("project_id"),
    value: jsonb("value").notNull(),
    version: integer("version").default(1).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      name: "field_values_definition_fk",
      columns: [t.workspaceId, t.definitionId],
      foreignColumns: [fieldDefinitions.workspaceId, fieldDefinitions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_values_task_fk",
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_values_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    uniqueIndex("field_values_task_unique")
      .on(t.definitionId, t.taskId)
      .where(sql`${t.taskId} IS NOT NULL`),
    uniqueIndex("field_values_project_unique")
      .on(t.definitionId, t.projectId)
      .where(sql`${t.projectId} IS NOT NULL`),
    index("field_values_task_idx").on(t.workspaceId, t.taskId),
    index("field_values_project_idx").on(t.workspaceId, t.projectId),
    check(
      "field_values_target_check",
      sql`num_nonnulls(${t.taskId}, ${t.projectId}) = 1`,
    ),
    check("field_values_version_check", sql`${t.version} >= 1`),
  ],
);

// Named states (plan 0005 E2, spec workflow.md WF-2): ordered labels inside
// the four fixed task statuses, kept for one team or one project. A label
// never moves a task between statuses; Rust owns every read and write.
export const workflowStates = pgTable(
  "workflow_states",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    teamId: uuid("team_id"),
    projectId: uuid("project_id"),
    category: taskStatus("category").notNull(),
    name: text("name").notNull(),
    position: integer("position").default(0).notNull(),
    version: integer("version").default(1).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("workflow_states_workspace_id_unique").on(t.workspaceId, t.id),
    foreignKey({
      name: "workflow_states_team_fk",
      columns: [t.workspaceId, t.teamId],
      foreignColumns: [teams.workspaceId, teams.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workflow_states_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    uniqueIndex("workflow_states_active_name_unique")
      .on(
        sql`coalesce(${t.teamId}, ${t.projectId})`,
        t.category,
        sql`lower(${t.name})`,
      )
      .where(sql`${t.archivedAt} IS NULL`),
    index("workflow_states_team_idx").on(t.workspaceId, t.teamId),
    index("workflow_states_project_idx").on(t.workspaceId, t.projectId),
    check(
      "workflow_states_scope_check",
      sql`num_nonnulls(${t.teamId}, ${t.projectId}) = 1`,
    ),
    check(
      "workflow_states_name_check",
      sql`char_length(${t.name}) BETWEEN 1 AND 40 AND btrim(${t.name}) <> ''`,
    ),
    check("workflow_states_position_check", sql`${t.position} >= 0`),
    check("workflow_states_version_check", sql`${t.version} >= 1`),
  ],
);

// The named state a task carries. It is shown only while the state is active,
// matches the task's status and still applies to the task's project.
export const taskStates = pgTable(
  "task_states",
  {
    id: uuid("id").defaultRandom().notNull().unique("task_states_id_unique"),
    taskId: uuid("task_id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    stateId: uuid("state_id").notNull(),
    version: integer("version").default(1).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      name: "task_states_task_fk",
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "task_states_state_fk",
      columns: [t.workspaceId, t.stateId],
      foreignColumns: [workflowStates.workspaceId, workflowStates.id],
    }).onDelete("cascade"),
    index("task_states_state_idx").on(t.workspaceId, t.stateId),
    check("task_states_version_check", sql`${t.version} >= 1`),
  ],
);

// Saved baselines (plan 0005 T1, spec planning-time.md PT-1): an immutable,
// named copy of a project's Gantt dates. Items keep their source id, label
// and dates when the live task or milestone goes away; Rust owns every read
// and write.
export const planBaselines = pgTable(
  "plan_baselines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    name: text("name").notNull(),
    timeZone: text("time_zone").notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("plan_baselines_workspace_id_unique").on(t.workspaceId, t.id),
    foreignKey({
      name: "plan_baselines_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    index("plan_baselines_project_idx").on(t.projectId, t.createdAt),
    check(
      "plan_baselines_name_check",
      sql`char_length(${t.name}) BETWEEN 1 AND 80 AND btrim(${t.name}) <> ''`,
    ),
    check(
      "plan_baselines_time_zone_check",
      sql`length(${t.timeZone}) BETWEEN 1 AND 100`,
    ),
  ],
);

export const planBaselineItems = pgTable(
  "plan_baseline_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    baselineId: uuid("baseline_id").notNull(),
    itemKind: text("item_kind").notNull(),
    sourceId: uuid("source_id").notNull(),
    label: text("label").notNull(),
    startDate: date("start_date"),
    finishDate: date("finish_date"),
    position: integer("position").notNull(),
  },
  (t) => [
    foreignKey({
      name: "plan_baseline_items_baseline_fk",
      columns: [t.workspaceId, t.baselineId],
      foreignColumns: [planBaselines.workspaceId, planBaselines.id],
    }).onDelete("cascade"),
    uniqueIndex("plan_baseline_items_source_unique").on(
      t.baselineId,
      t.itemKind,
      t.sourceId,
    ),
    index("plan_baseline_items_baseline_idx").on(t.baselineId, t.position),
    check(
      "plan_baseline_items_kind_check",
      sql`${t.itemKind} IN ('task', 'milestone')`,
    ),
    check(
      "plan_baseline_items_label_check",
      sql`char_length(${t.label}) BETWEEN 1 AND 500`,
    ),
    check(
      "plan_baseline_items_dates_check",
      sql`num_nulls(${t.startDate}, ${t.finishDate}) IN (0, 2) AND (${t.startDate} IS NULL OR ${t.startDate} <= ${t.finishDate})`,
    ),
    check("plan_baseline_items_position_check", sql`${t.position} >= 0`),
  ],
);

// Cycles (plan 0005 T3, spec planning-time.md PT-3): a team's time boxes.
// A task sits in at most one open cycle of a team; closing a cycle copies
// its unfinished tasks to the next one and keeps the closed cycle's links as
// history. Rust owns every read and write.
export const cycles = pgTable(
  "cycles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    teamId: uuid("team_id").notNull(),
    name: text("name").notNull(),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    carriedToId: uuid("carried_to_id"),
    version: integer("version").default(1).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("cycles_workspace_id_unique").on(t.workspaceId, t.id),
    foreignKey({
      name: "cycles_team_fk",
      columns: [t.workspaceId, t.teamId],
      foreignColumns: [teams.workspaceId, teams.id],
    }).onDelete("cascade"),
    index("cycles_team_idx").on(t.workspaceId, t.teamId, t.startDate),
    check(
      "cycles_name_check",
      sql`char_length(${t.name}) BETWEEN 1 AND 80 AND btrim(${t.name}) <> ''`,
    ),
    check("cycles_dates_check", sql`${t.startDate} <= ${t.endDate}`),
    check(
      "cycles_carried_check",
      sql`${t.carriedToId} IS NULL OR (${t.closedAt} IS NOT NULL AND ${t.carriedToId} <> ${t.id})`,
    ),
    check("cycles_version_check", sql`${t.version} >= 1`),
  ],
);

export const cycleTasks = pgTable(
  "cycle_tasks",
  {
    id: uuid("id").defaultRandom().notNull().unique("cycle_tasks_id_unique"),
    workspaceId: uuid("workspace_id").notNull(),
    cycleId: uuid("cycle_id").notNull(),
    taskId: uuid("task_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ name: "cycle_tasks_pk", columns: [t.cycleId, t.taskId] }),
    foreignKey({
      name: "cycle_tasks_cycle_fk",
      columns: [t.workspaceId, t.cycleId],
      foreignColumns: [cycles.workspaceId, cycles.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "cycle_tasks_task_fk",
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
    }).onDelete("cascade"),
    index("cycle_tasks_task_idx").on(t.workspaceId, t.taskId),
  ],
);

// Appetite and scope (plan 0005 T4, spec planning-time.md PT-4): a time
// budget in days for a project or one of its phases, and the tasks marked
// must-have or nice-to-have inside it. The plan's dates never change; the
// Gantt flags nice-to-have scope when the forecast runs past the appetite.
// Rust owns every read and write.
export const appetites = pgTable(
  "appetites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    phaseId: uuid("phase_id").references(() => projectPhases.id, {
      onDelete: "cascade",
    }),
    days: integer("days").notNull(),
    version: integer("version").default(1).notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("appetites_workspace_id_unique").on(t.workspaceId, t.id),
    foreignKey({
      name: "appetites_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    uniqueIndex("appetites_project_unique")
      .on(t.projectId)
      .where(sql`${t.phaseId} IS NULL`),
    uniqueIndex("appetites_phase_unique")
      .on(t.phaseId)
      .where(sql`${t.phaseId} IS NOT NULL`),
    check("appetites_days_check", sql`${t.days} BETWEEN 1 AND 1000`),
    check("appetites_version_check", sql`${t.version} >= 1`),
  ],
);

export const taskScope = pgTable(
  "task_scope",
  {
    id: uuid("id").defaultRandom().notNull().unique("task_scope_id_unique"),
    workspaceId: uuid("workspace_id").notNull(),
    appetiteId: uuid("appetite_id").notNull(),
    taskId: uuid("task_id").notNull(),
    importance: text("importance").notNull(),
    version: integer("version").default(1).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ name: "task_scope_pk", columns: [t.appetiteId, t.taskId] }),
    foreignKey({
      name: "task_scope_appetite_fk",
      columns: [t.workspaceId, t.appetiteId],
      foreignColumns: [appetites.workspaceId, appetites.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "task_scope_task_fk",
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
    }).onDelete("cascade"),
    index("task_scope_task_idx").on(t.workspaceId, t.taskId),
    check(
      "task_scope_importance_check",
      sql`${t.importance} IN ('must', 'nice')`,
    ),
    check("task_scope_version_check", sql`${t.version} >= 1`),
  ],
);

// Hill positions (plan 0005 T5, spec planning-time.md PT-5): where a phase
// or a parent task stands on the hill, from figuring out (0–50) to getting
// it done (50–100). Each move appends a point; the history is never edited.
// Rust owns every read and write.
export const hillPoints = pgTable(
  "hill_points",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectPhaseId: uuid("project_phase_id").references(
      () => projectPhases.id,
      { onDelete: "cascade" },
    ),
    taskId: uuid("task_id"),
    position: integer("position").notNull(),
    movedBy: uuid("moved_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("hill_points_workspace_id_unique").on(t.workspaceId, t.id),
    foreignKey({
      name: "hill_points_task_fk",
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
    }).onDelete("cascade"),
    index("hill_points_phase_idx").on(t.projectPhaseId, t.createdAt),
    index("hill_points_task_idx").on(t.workspaceId, t.taskId, t.createdAt),
    check(
      "hill_points_target_check",
      sql`num_nonnulls(${t.projectPhaseId}, ${t.taskId}) = 1`,
    ),
    check("hill_points_position_check", sql`${t.position} BETWEEN 0 AND 100`),
  ],
);

// Weekly capacity (plan 0005 T6, spec planning-time.md PT-6): the hours a
// person is available in one organization-local week, which starts on a
// Monday. An admin records it; the person reads their own. Workload has no
// table: it reads task plans and time entries. Rust owns every read and
// write.
export const memberCapacity = pgTable(
  "member_capacity",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    memberId: uuid("member_id").notNull(),
    weekStartDate: date("week_start_date", { mode: "string" }).notNull(),
    availableHours: numeric("available_hours", {
      precision: 5,
      scale: 2,
    }).notNull(),
    version: integer("version").default(1).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("member_capacity_week_unique").on(t.memberId, t.weekStartDate),
    foreignKey({
      name: "member_capacity_member_fk",
      columns: [t.workspaceId, t.memberId],
      foreignColumns: [members.workspaceId, members.id],
    }).onDelete("cascade"),
    index("member_capacity_workspace_week_idx").on(
      t.workspaceId,
      t.weekStartDate,
    ),
    check(
      "member_capacity_hours_check",
      sql`${t.availableHours} BETWEEN 0 AND 168`,
    ),
    check(
      "member_capacity_monday_check",
      sql`extract(isodow from ${t.weekStartDate}) = 1`,
    ),
    check("member_capacity_version_check", sql`${t.version} >= 1`),
  ],
);

// Agent memory (plan 0006 G1): short notes that later runs of one agent read.
// Only notes a person approved reach the agent; Rust owns every read and write.
export const agentMemories = pgTable(
  "agent_memories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    agentId: uuid("agent_id").notNull(),
    body: text("body").notNull(),
    status: text("status").notNull(),
    proposedBy: uuid("proposed_by").notNull(),
    approvedBy: uuid("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      name: "agent_memories_agent_fk",
      columns: [t.workspaceId, t.agentId],
      foreignColumns: [members.workspaceId, members.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "agent_memories_proposer_fk",
      columns: [t.workspaceId, t.proposedBy],
      foreignColumns: [members.workspaceId, members.id],
    }).onDelete("cascade"),
    index("agent_memories_agent_idx").on(t.workspaceId, t.agentId, t.status),
    check(
      "agent_memories_body_check",
      sql`char_length(${t.body}) BETWEEN 1 AND 500 AND btrim(${t.body}) <> ''`,
    ),
    check(
      "agent_memories_status_check",
      sql`${t.status} IN ('proposed', 'approved')`,
    ),
    check(
      "agent_memories_approval_check",
      sql`(${t.status} = 'approved') = (${t.approvedBy} IS NOT NULL AND ${t.approvedAt} IS NOT NULL)`,
    ),
  ],
);

export const taskCriteria = pgTable(
  "task_criteria",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    taskId: uuid("task_id").notNull(),
    position: integer("position").notNull(),
    text: text("text").notNull(),
    checkedBy: uuid("checked_by"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "task_criteria_task_fk",
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
    }).onDelete("cascade"),
    // Deferred in the migration so one atomic reorder can swap positions.
    unique("task_criteria_task_position_unique").on(t.taskId, t.position),
    check("task_criteria_position_check", sql`${t.position} >= 0`),
    check(
      "task_criteria_text_check",
      sql`char_length(${t.text}) BETWEEN 1 AND 300 AND btrim(${t.text}) <> ''`,
    ),
    check(
      "task_criteria_checked_pair_check",
      sql`(${t.checkedBy} IS NULL) = (${t.checkedAt} IS NULL)`,
    ),
  ],
);

export const taskComments = pgTable(
  "task_comments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    taskId: uuid("task_id").notNull(),
    authorId: uuid("author_id").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
      name: "task_comments_task_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.authorId],
      foreignColumns: [members.workspaceId, members.id],
      name: "task_comments_author_fk",
    }),
    index("task_comments_task_idx").on(t.taskId, t.createdAt),
    check(
      "task_comments_body",
      sql`length(btrim(${t.body})) BETWEEN 1 AND 5000`,
    ),
  ],
);
export const workspaceInvites = pgTable(
  "workspace_invites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    email: text("email").notNull(),
    role: memberRole("role").notNull(),
    hash: text("hash").notNull().unique(),
    status: text("status").default("pending").notNull(),
    createdBy: uuid("created_by").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedBy: text("accepted_by").references(() => user.id),
    ...dates,
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [members.workspaceId, members.id],
      name: "workspace_invites_creator_fk",
    }),
    index("workspace_invites_workspace_idx").on(t.workspaceId, t.createdAt),
    check(
      "workspace_invites_status",
      sql`${t.status} IN ('pending','accepted','revoked')`,
    ),
  ],
);

export const taskCalendar = pgTable(
  "task_calendar",
  {
    taskId: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    endAt: timestamp("end_at", { withTimezone: true }).notNull(),
    timeZone: text("time_zone").notNull(),
    rrule: text("rrule"),
    ...dates,
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
      name: "task_calendar_task_fk",
    }).onDelete("cascade"),
    index("task_calendar_workspace_start_idx").on(t.workspaceId, t.startAt),
    check(
      "task_calendar_duration",
      sql`${t.endAt}>${t.startAt} AND ${t.endAt}<=${t.startAt}+interval '168 hours'`,
    ),
    check(
      "task_calendar_range",
      sql`${t.startAt}>=timestamptz '1970-01-01T00:00:00Z' AND ${t.endAt}<timestamptz '2201-01-01T00:00:00Z'`,
    ),
    check(
      "task_calendar_timezone",
      sql`length(${t.timeZone}) BETWEEN 1 AND 100`,
    ),
    check(
      "task_calendar_rrule",
      sql`${t.rrule} IS NULL OR length(${t.rrule}) BETWEEN 1 AND 500`,
    ),
  ],
);

/** Timeline plan of a task (ADR 0015); `tasks.due_at` follows its end date. */
export const taskPlans = pgTable(
  "task_plans",
  {
    taskId: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    durationDays: integer("duration_days").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
      name: "task_plans_task_fk",
    }).onDelete("cascade"),
    check("task_plans_duration", sql`${t.durationDays} BETWEEN 1 AND 3650`),
    check("task_plans_version", sql`${t.version} > 0`),
  ],
);
export const milestones = pgTable(
  "milestones",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    name: text("name").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    unique("milestones_workspace_id_unique").on(t.workspaceId, t.id),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
      name: "milestones_project_fk",
    }),
    index("milestones_project_idx").on(t.workspaceId, t.projectId),
    check("milestones_name", sql`length(btrim(${t.name})) BETWEEN 1 AND 200`),
    check("milestones_version", sql`${t.version} > 0`),
  ],
);
/** Finish-to-start links; each end is a task or a milestone, never both. */
export const taskDependencies = pgTable(
  "task_dependencies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    predecessorTaskId: uuid("predecessor_task_id"),
    predecessorMilestoneId: uuid("predecessor_milestone_id"),
    successorTaskId: uuid("successor_task_id"),
    successorMilestoneId: uuid("successor_milestone_id"),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    check("task_dependencies_version", sql`${t.version} > 0`),
    foreignKey({
      columns: [t.workspaceId, t.predecessorTaskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
      name: "task_dependencies_predecessor_task_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.successorTaskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
      name: "task_dependencies_successor_task_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.predecessorMilestoneId],
      foreignColumns: [milestones.workspaceId, milestones.id],
      name: "task_dependencies_predecessor_milestone_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.successorMilestoneId],
      foreignColumns: [milestones.workspaceId, milestones.id],
      name: "task_dependencies_successor_milestone_fk",
    }).onDelete("cascade"),
    check(
      "task_dependencies_ends",
      sql`num_nonnulls(${t.predecessorTaskId}, ${t.predecessorMilestoneId}) = 1 AND num_nonnulls(${t.successorTaskId}, ${t.successorMilestoneId}) = 1`,
    ),
    check(
      "task_dependencies_self",
      sql`${t.predecessorTaskId} IS DISTINCT FROM ${t.successorTaskId} OR ${t.predecessorTaskId} IS NULL`,
    ),
    check(
      "task_dependencies_self_milestone",
      sql`${t.predecessorMilestoneId} IS DISTINCT FROM ${t.successorMilestoneId} OR ${t.predecessorMilestoneId} IS NULL`,
    ),
    unique("task_dependencies_pair")
      .on(
        t.workspaceId,
        t.predecessorTaskId,
        t.predecessorMilestoneId,
        t.successorTaskId,
        t.successorMilestoneId,
      )
      .nullsNotDistinct(),
    index("task_dependencies_workspace_idx").on(t.workspaceId),
  ],
);
export const projectPhases = pgTable(
  "project_phases",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    start: date("start_date", { mode: "string" }).notNull(),
    end: date("end_date", { mode: "string" }).notNull(),
  },
  (t) => [
    unique("project_phases_position_unique").on(t.projectId, t.position),
    foreignKey({
      name: "project_phases_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    check("project_phases_position_check", sql`${t.position} >= 0`),
    check(
      "project_phases_name_check",
      sql`char_length(btrim(${t.name})) BETWEEN 1 AND 120`,
    ),
    check(
      "project_phases_span_check",
      sql`${t.start} >= DATE '1970-01-01' AND ${t.start} <= ${t.end} AND ${t.end} < DATE '2200-01-01'`,
    ),
  ],
);

export const projectBudgets = pgTable(
  "project_budgets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    amountMicros: bigint("amount_micros", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
  },
  (t) => [
    unique("project_budgets_project_unique").on(t.projectId),
    foreignKey({
      name: "project_budgets_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    check(
      "project_budgets_amount_check",
      sql`${t.amountMicros} BETWEEN 0 AND 9007199254740991`,
    ),
    check("project_budgets_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  ],
);

export const projectPayments = pgTable(
  "project_payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    note: text("note").default("").notNull(),
    createdBy: uuid("created_by").notNull(),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    check("project_payments_version", sql`${t.version} > 0`),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
      name: "project_payments_project_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [members.workspaceId, members.id],
      name: "project_payments_creator_fk",
    }),
    index("project_payments_project_idx").on(t.workspaceId, t.projectId),
    check("project_payments_amount", sql`${t.amount} > 0`),
    check("project_payments_note", sql`length(${t.note}) <= 500`),
  ],
);
/** CRM: one record per person; companies, projects and tasks hold links. */
export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    /** Employer; ON DELETE SET NULL (company_id) is in hand-written SQL. */
    companyId: uuid("company_id"),
    name: text("name").notNull(),
    title: text("title").default("").notNull(),
    phone: text("phone").default("").notNull(),
    email: text("email").default("").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    unique("contacts_workspace_id_unique").on(t.workspaceId, t.id),
    unique("contacts_workspace_id_company_unique").on(
      t.workspaceId,
      t.id,
      t.companyId,
    ),
    index("contacts_workspace_name_idx").on(t.workspaceId, t.name),
    index("contacts_company_idx").on(t.workspaceId, t.companyId),
    check("contacts_name", sql`length(btrim(${t.name})) BETWEEN 1 AND 200`),
    check("contacts_title", sql`length(${t.title}) <= 200`),
    check("contacts_phone", sql`length(${t.phone}) <= 50`),
    check("contacts_email", sql`length(${t.email}) <= 320`),
    check("contacts_version", sql`${t.version} > 0`),
  ],
);
export const companyContacts = pgTable(
  "company_contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    companyId: uuid("company_id").notNull(),
    contactId: uuid("contact_id").notNull(),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    check("company_contacts_version", sql`${t.version} > 0`),
    unique("company_contacts_link_unique").on(
      t.workspaceId,
      t.companyId,
      t.contactId,
    ),
    // Only the contact's employer can hold a company link.
    foreignKey({
      columns: [t.workspaceId, t.contactId, t.companyId],
      foreignColumns: [contacts.workspaceId, contacts.id, contacts.companyId],
      name: "company_contacts_employer_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [companies.workspaceId, companies.id],
      name: "company_contacts_company_fk",
    }).onDelete("cascade"),
  ],
);
export const projectContacts = pgTable(
  "project_contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    contactId: uuid("contact_id").notNull(),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    check("project_contacts_version", sql`${t.version} > 0`),
    unique("project_contacts_link_unique").on(
      t.workspaceId,
      t.projectId,
      t.contactId,
    ),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
      name: "project_contacts_project_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.contactId],
      foreignColumns: [contacts.workspaceId, contacts.id],
      name: "project_contacts_contact_fk",
    }).onDelete("cascade"),
  ],
);
export const taskContacts = pgTable(
  "task_contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    taskId: uuid("task_id").notNull(),
    projectId: uuid("project_id").notNull(),
    contactId: uuid("contact_id").notNull(),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    check("task_contacts_version", sql`${t.version} > 0`),
    unique("task_contacts_link_unique").on(
      t.workspaceId,
      t.taskId,
      t.contactId,
    ),
    // A task contact is a stakeholder of the task's project; removing the
    // stakeholder removes the task links.
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.contactId],
      foreignColumns: [
        projectContacts.workspaceId,
        projectContacts.projectId,
        projectContacts.contactId,
      ],
      name: "task_contacts_stakeholder_fk",
    }).onDelete("cascade"),
    // The link follows the task's project; core adds the new stakeholder first.
    foreignKey({
      columns: [t.workspaceId, t.taskId, t.projectId],
      foreignColumns: [tasks.workspaceId, tasks.id, tasks.projectId],
      name: "task_contacts_task_fk",
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    index("task_contacts_project_idx").on(t.workspaceId, t.projectId),
  ],
);
/** One row per (link, role); the allowed pairs come from CONTACT_ROLE_RULES. */
export const contactRoles = pgTable(
  "contact_roles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    contactId: uuid("contact_id").notNull(),
    scope: text("scope").notNull(),
    role: text("role").notNull(),
    companyId: uuid("company_id"),
    projectId: uuid("project_id"),
    taskId: uuid("task_id"),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    check("contact_roles_version", sql`${t.version} > 0`),
    foreignKey({
      columns: [t.workspaceId, t.companyId, t.contactId],
      foreignColumns: [
        companyContacts.workspaceId,
        companyContacts.companyId,
        companyContacts.contactId,
      ],
      name: "contact_roles_company_link_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.contactId],
      foreignColumns: [
        projectContacts.workspaceId,
        projectContacts.projectId,
        projectContacts.contactId,
      ],
      name: "contact_roles_project_link_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.taskId, t.contactId],
      foreignColumns: [
        taskContacts.workspaceId,
        taskContacts.taskId,
        taskContacts.contactId,
      ],
      name: "contact_roles_task_link_fk",
    }).onDelete("cascade"),
    check(
      "contact_roles_target",
      sql`(${t.scope} = 'company' AND ${t.companyId} IS NOT NULL AND ${t.projectId} IS NULL AND ${t.taskId} IS NULL) OR (${t.scope} = 'project' AND ${t.projectId} IS NOT NULL AND ${t.companyId} IS NULL AND ${t.taskId} IS NULL) OR (${t.scope} = 'task' AND ${t.taskId} IS NOT NULL AND ${t.companyId} IS NULL AND ${t.projectId} IS NULL)`,
    ),
    unique("contact_roles_unique")
      .on(t.contactId, t.role, t.companyId, t.projectId, t.taskId)
      .nullsNotDistinct(),
    uniqueIndex("contact_roles_company_exclusive_idx")
      .on(t.companyId, t.role)
      .where(sql`${t.scope} = 'company' AND ${t.role} = 'chair'`),
    uniqueIndex("contact_roles_project_exclusive_idx")
      .on(t.projectId, t.role)
      .where(sql`${t.scope} = 'project' AND ${t.role} = 'signoff'`),
    uniqueIndex("contact_roles_task_exclusive_idx")
      .on(t.taskId, t.role)
      .where(sql`${t.scope} = 'task' AND ${t.role} = 'signoff'`),
  ],
);
/**
 * Agent proposals (M17): an agent proposes, a person applies through the
 * normal core operations or dismisses. Never deleted.
 */
export const suggestions = pgTable(
  "suggestions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    taskId: uuid("task_id"),
    createdBy: uuid("created_by").notNull(),
    kind: text("kind").notNull(),
    payload: jsonb("payload").notNull(),
    status: text("status").default("pending").notNull(),
    decidedBy: uuid("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    inverse: jsonb("inverse"),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    unique("suggestions_workspace_id_unique").on(t.workspaceId, t.id),
    foreignKey({
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
      name: "suggestions_task_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [members.workspaceId, members.id],
      name: "suggestions_creator_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.decidedBy],
      foreignColumns: [members.workspaceId, members.id],
      name: "suggestions_decider_fk",
    }),
    index("suggestions_workspace_status_idx").on(
      t.workspaceId,
      t.status,
      t.createdAt,
    ),
    index("suggestions_task_idx").on(t.workspaceId, t.taskId),
    check("suggestions_kind", sql`${t.kind} IN ('split','reschedule')`),
    check(
      "suggestions_status",
      sql`${t.status} IN ('pending','applied','dismissed')`,
    ),
    check(
      "suggestions_decision",
      sql`(${t.status} = 'pending') = (${t.decidedBy} IS NULL AND ${t.decidedAt} IS NULL)`,
    ),
    check("suggestions_version", sql`${t.version} > 0`),
  ],
);
/**
 * Mind map (M18, D8: one per workspace). Nodes and sources are archived,
 * never deleted; edges and node-source links may be removed (audited).
 */
export const mindNodes = pgTable(
  "mind_nodes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    title: text("title").notNull(),
    /** Ring from the centre outwards. */
    layer: integer("layer").notNull(),
    /** Degrees clockwise from the top, [0, 360). */
    angle: numeric("angle", { precision: 5, scale: 2 }).notNull(),
    strength: integer("strength").default(3).notNull(),
    momentum: integer("momentum").default(0).notNull(),
    /** A person's note: evidence and reasoning, never model output. */
    note: text("note").default("").notNull(),
    /** The validation task created from this node. */
    taskId: uuid("task_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    unique("mind_nodes_workspace_id_unique").on(t.workspaceId, t.id),
    foreignKey({
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
      name: "mind_nodes_task_fk",
    }),
    index("mind_nodes_workspace_idx").on(t.workspaceId, t.layer),
    check("mind_nodes_title", sql`length(btrim(${t.title})) BETWEEN 1 AND 200`),
    check("mind_nodes_layer", sql`${t.layer} BETWEEN 0 AND 9`),
    check("mind_nodes_angle", sql`${t.angle} >= 0 AND ${t.angle} < 360`),
    check("mind_nodes_strength", sql`${t.strength} BETWEEN 1 AND 5`),
    check("mind_nodes_momentum", sql`${t.momentum} BETWEEN -2 AND 2`),
    check("mind_nodes_note", sql`length(${t.note}) <= 4000`),
    check("mind_nodes_version", sql`${t.version} > 0`),
  ],
);
export const mindEdges = pgTable(
  "mind_edges",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    fromNodeId: uuid("from_node_id").notNull(),
    toNodeId: uuid("to_node_id").notNull(),
    kind: text("kind").default("relates").notNull(),
    /** M18 screens: the kind is editable, so the row carries a version. */
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    unique("mind_edges_workspace_id_unique").on(t.workspaceId, t.id),
    unique("mind_edges_pair_unique").on(
      t.workspaceId,
      t.fromNodeId,
      t.toNodeId,
    ),
    foreignKey({
      columns: [t.workspaceId, t.fromNodeId],
      foreignColumns: [mindNodes.workspaceId, mindNodes.id],
      name: "mind_edges_from_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.toNodeId],
      foreignColumns: [mindNodes.workspaceId, mindNodes.id],
      name: "mind_edges_to_fk",
    }).onDelete("cascade"),
    index("mind_edges_to_idx").on(t.workspaceId, t.toNodeId),
    check("mind_edges_self", sql`${t.fromNodeId} <> ${t.toNodeId}`),
    check(
      "mind_edges_kind",
      sql`${t.kind} IN ('relates','supports','contradicts')`,
    ),
    check("mind_edges_version", sql`${t.version} > 0`),
  ],
);
export const mindSources = pgTable(
  "mind_sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    title: text("title").notNull(),
    url: text("url"),
    note: text("note").default("").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    unique("mind_sources_workspace_id_unique").on(t.workspaceId, t.id),
    check(
      "mind_sources_title",
      sql`length(btrim(${t.title})) BETWEEN 1 AND 300`,
    ),
    check(
      "mind_sources_url",
      sql`${t.url} IS NULL OR (${t.url} ~ '^https?://' AND length(${t.url}) <= 2000)`,
    ),
    check("mind_sources_note", sql`length(${t.note}) <= 4000`),
    check("mind_sources_version", sql`${t.version} > 0`),
  ],
);
export const mindNodeSources = pgTable(
  "mind_node_sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    nodeId: uuid("node_id").notNull(),
    sourceId: uuid("source_id").notNull(),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    check("mind_node_sources_version", sql`${t.version} > 0`),
    unique("mind_node_sources_workspace_id_unique").on(t.workspaceId, t.id),
    unique("mind_node_sources_link_unique").on(
      t.workspaceId,
      t.nodeId,
      t.sourceId,
    ),
    foreignKey({
      columns: [t.workspaceId, t.nodeId],
      foreignColumns: [mindNodes.workspaceId, mindNodes.id],
      name: "mind_node_sources_node_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.sourceId],
      foreignColumns: [mindSources.workspaceId, mindSources.id],
      name: "mind_node_sources_source_fk",
    }).onDelete("cascade"),
    index("mind_node_sources_source_idx").on(t.workspaceId, t.sourceId),
  ],
);

/** One committed result per operation-specific private-controller receipt. */
export const trustedReviewReceipts = pgTable("trusted_review_receipts", {
  id: uuid("id").primaryKey(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id),
  operationHash: text("operation_hash").notNull(),
  result: jsonb("result").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const approvedAgentReceipts = pgTable("approved_agent_receipts", {
  id: uuid("id").primaryKey(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id),
  tokenId: uuid("token_id")
    .notNull()
    .references(() => agentTokens.id),
  operationHash: text("operation_hash").notNull(),
  result: jsonb("result").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

/**
 * Shareholder daily summaries (ADR 0027). An audience tag is a kind and the
 * audience's own organization; projects carry tags; each recipient of a tag
 * receives one immutable, watermarked summary per local day.
 */
export const audienceTags = pgTable(
  "audience_tags",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    kind: text("kind").notNull(),
    org: text("org").notNull(),
    label: text("label").default("").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    unique("audience_tags_workspace_id_unique").on(t.workspaceId, t.id),
    uniqueIndex("audience_tags_workspace_kind_org_idx").on(
      t.workspaceId,
      t.kind,
      sql`lower(${t.org})`,
    ),
    check("audience_tags_kind", sql`${t.kind} IN ('shareholder')`),
    check("audience_tags_org", sql`length(btrim(${t.org})) BETWEEN 1 AND 100`),
    check("audience_tags_label", sql`length(${t.label}) <= 100`),
    check("audience_tags_version", sql`${t.version} > 0`),
  ],
);
export const projectAudienceTags = pgTable(
  "project_audience_tags",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    tagId: uuid("tag_id").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("project_audience_tags_link_unique").on(
      t.workspaceId,
      t.projectId,
      t.tagId,
    ),
    index("project_audience_tags_tag_idx").on(t.workspaceId, t.tagId),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
      name: "project_audience_tags_project_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.tagId],
      foreignColumns: [audienceTags.workspaceId, audienceTags.id],
      name: "project_audience_tags_tag_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [members.workspaceId, members.id],
      name: "project_audience_tags_creator_fk",
    }),
  ],
);
export const audienceRecipients = pgTable(
  "audience_recipients",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    tagId: uuid("tag_id").notNull(),
    name: text("name").notNull(),
    contactId: uuid("contact_id"),
    /** A Taff account that reads the summary in the app; optional. */
    userId: text("user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    locale: text("locale").notNull(),
    timeZone: text("time_zone").notNull(),
    deliverAt: text("deliver_at").notNull(),
    includeFinance: boolean("include_finance").default(false).notNull(),
    showPeople: boolean("show_people").default(true).notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    nextDueAt: timestamp("next_due_at", {
      withTimezone: true,
      precision: 3,
    }).notNull(),
    version: integer("version").default(1).notNull(),
    ...dates,
  },
  (t) => [
    unique("audience_recipients_workspace_id_unique").on(t.workspaceId, t.id),
    uniqueIndex("audience_recipients_tag_user_idx")
      .on(t.tagId, t.userId)
      .where(sql`${t.userId} IS NOT NULL`),
    index("audience_recipients_due_idx").on(t.enabled, t.nextDueAt, t.id),
    foreignKey({
      columns: [t.workspaceId, t.tagId],
      foreignColumns: [audienceTags.workspaceId, audienceTags.id],
      name: "audience_recipients_tag_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.contactId],
      foreignColumns: [contacts.workspaceId, contacts.id],
      name: "audience_recipients_contact_fk",
    }),
    check(
      "audience_recipients_name",
      sql`length(btrim(${t.name})) BETWEEN 1 AND 100`,
    ),
    check(
      "audience_recipients_locale",
      sql`${t.locale} IN ('en','zh-CN','zh-HK')`,
    ),
    check(
      "audience_recipients_deliver_at",
      sql`${t.deliverAt} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
    check("audience_recipients_version", sql`${t.version} > 0`),
  ],
);
/** Immutable: a trigger rejects UPDATE; the row's watermark never changes. */
export const dailySummaries = pgTable(
  "daily_summaries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    tagId: uuid("tag_id").notNull(),
    recipientId: uuid("recipient_id").notNull(),
    localDate: text("local_date").notNull(),
    timeZone: text("time_zone").notNull(),
    locale: text("locale").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    watermark: jsonb("watermark").notNull(),
    contentHash: text("content_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("daily_summaries_created_idx").on(t.createdAt, t.id),
    unique("daily_summaries_workspace_id_unique").on(t.workspaceId, t.id),
    unique("daily_summaries_recipient_day").on(t.recipientId, t.localDate),
    index("daily_summaries_workspace_tag_date_idx").on(
      t.workspaceId,
      t.tagId,
      t.localDate,
    ),
    foreignKey({
      columns: [t.workspaceId, t.tagId],
      foreignColumns: [audienceTags.workspaceId, audienceTags.id],
      name: "daily_summaries_tag_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.recipientId],
      foreignColumns: [audienceRecipients.workspaceId, audienceRecipients.id],
      name: "daily_summaries_recipient_fk",
    }),
    check(
      "daily_summaries_date",
      sql`${t.localDate} ~ '^\\d{4}-\\d{2}-\\d{2}$'`,
    ),
    check("daily_summaries_locale", sql`${t.locale} IN ('en','zh-CN','zh-HK')`),
    check("daily_summaries_hash", sql`${t.contentHash} ~ '^[a-f0-9]{64}$'`),
  ],
);
/** Signed links; only sha256(token + TOKEN_PEPPER) is stored. */
export const summaryShares = pgTable(
  "summary_shares",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    summaryId: uuid("summary_id").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    createdBy: uuid("created_by").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by"),
    viewCount: integer("view_count").default(0).notNull(),
    lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("summary_shares_summary_idx").on(t.workspaceId, t.summaryId),
    foreignKey({
      columns: [t.workspaceId, t.summaryId],
      foreignColumns: [dailySummaries.workspaceId, dailySummaries.id],
      name: "summary_shares_summary_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [members.workspaceId, members.id],
      name: "summary_shares_creator_fk",
    }),
    foreignKey({
      columns: [t.workspaceId, t.revokedBy],
      foreignColumns: [members.workspaceId, members.id],
      name: "summary_shares_revoker_fk",
    }),
    check("summary_shares_hash", sql`${t.tokenHash} ~ '^[a-f0-9]{64}$'`),
    check("summary_shares_views", sql`${t.viewCount} >= 0`),
  ],
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});
export const summaryRenders = pgTable(
  "summary_renders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    summaryId: uuid("summary_id").notNull(),
    format: text("format").$type<"txt" | "png">().notNull(),
    body: text("body"),
    bytes: bytea("bytes"),
    byteSize: integer("byte_size").notNull(),
    rendererVersion: text("renderer_version").notNull(),
    contentHash: text("content_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("summary_renders_summary_format").on(t.summaryId, t.format),
    foreignKey({
      columns: [t.workspaceId, t.summaryId],
      foreignColumns: [dailySummaries.workspaceId, dailySummaries.id],
      name: "summary_renders_summary_fk",
    }).onDelete("cascade"),
    check("summary_renders_format", sql`${t.format} IN ('txt','png')`),
    check("summary_renders_size", sql`${t.byteSize} > 0`),
    check(
      "summary_renders_renderer",
      sql`length(btrim(${t.rendererVersion})) BETWEEN 1 AND 100`,
    ),
    check("summary_renders_hash", sql`${t.contentHash} ~ '^[a-f0-9]{64}$'`),
    check(
      "summary_renders_shape",
      sql`(${t.format}='txt' AND ${t.body} IS NOT NULL AND ${t.bytes} IS NULL AND char_length(${t.body})<=4000 AND ${t.byteSize}=octet_length(${t.body})) OR (${t.format}='png' AND ${t.body} IS NULL AND ${t.bytes} IS NOT NULL AND ${t.byteSize}=octet_length(${t.bytes}) AND ${t.byteSize}<=409600)`,
    ),
  ],
);

// PT-7 proposals never reference live items by a cascading foreign key:
// deleted tasks and dependencies must be detectable as stale proposals.
export const scenarios = pgTable(
  "scenarios",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    name: text("name").notNull(),
    createdBy: uuid("created_by").notNull(),
    version: integer("version").notNull().default(1),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [
    unique("scenarios_workspace_id_unique").on(t.workspaceId, t.id),
    foreignKey({
      name: "scenarios_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "scenarios_creator_fk",
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [members.workspaceId, members.id],
    }),
    index("scenarios_project_idx").on(t.workspaceId, t.projectId),
    check("scenarios_name_check", sql`length(btrim(${t.name})) > 0`),
  ],
);

export const scenarioChanges = pgTable(
  "scenario_changes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    scenarioId: uuid("scenario_id").notNull(),
    position: integer("position").notNull(),
    itemKind: text("item_kind").notNull(),
    itemId: uuid("item_id").notNull(),
    operation: text("operation").notNull(),
    beforeVersion: integer("before_version"),
    payload: jsonb("payload").notNull(),
  },
  (t) => [
    foreignKey({
      name: "scenario_changes_scenario_fk",
      columns: [t.workspaceId, t.scenarioId],
      foreignColumns: [scenarios.workspaceId, scenarios.id],
    }).onDelete("cascade"),
    index("scenario_changes_scenario_idx").on(t.workspaceId, t.scenarioId),
    check(
      "scenario_changes_kind_check",
      sql`${t.itemKind} IN ('task','dependency')`,
    ),
    check(
      "scenario_changes_operation_check",
      sql`${t.operation} IN ('set','remove')`,
    ),
  ],
);

// Append-only decisions. A retrospective never changes the original run.
export const runRetrospectives = pgTable(
  "run_retrospectives",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull(),
    runId: uuid("run_id").notNull(),
    reviewerId: uuid("reviewer_id").notNull(),
    runVersion: integer("run_version").notNull(),
    decision: text("decision").notNull(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("run_retrospective_version").on(
      t.workspaceId,
      t.runId,
      t.runVersion,
    ),
    foreignKey({
      name: "run_retrospective_run_fk",
      columns: [t.workspaceId, t.runId],
      foreignColumns: [runs.workspaceId, runs.id],
    }),
    foreignKey({
      name: "run_retrospective_reviewer_fk",
      columns: [t.workspaceId, t.reviewerId],
      foreignColumns: [members.workspaceId, members.id],
    }),
    check(
      "run_retrospective_decision",
      sql`${t.decision} IN ('approve','request_changes')`,
    ),
  ],
);

// Store the entire validated draft per revision. Provider metadata contains
// names and model identifiers only. No credentials or runtime endpoints.
export const agentPolicyRevisions = pgTable(
  "agent_policy_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    version: integer("version").notNull(),
    policy: jsonb("policy").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("agent_policy_rev").on(t.workspaceId, t.version),
    foreignKey({
      name: "agent_policy_author_fk",
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [members.workspaceId, members.id],
    }),
  ],
);
export const modelRegistryRevisions = pgTable(
  "model_registry_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    version: integer("version").notNull().unique(),
    providers: jsonb("providers").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "model_registry_author_fk",
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [members.workspaceId, members.id],
    }),
  ],
);
export const agentRehearsals = pgTable(
  "agent_rehearsals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    createdBy: uuid("created_by").notNull(),
    state: jsonb("state").notNull(),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "agent_rehearsal_author_fk",
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [members.workspaceId, members.id],
    }),
  ],
);

// Metadata-only lessons. An approved revision lives in agent_memories only,
// so forgetting an approved note also forgets any human-edited text.
export const agentMemoryProposals = pgTable(
  "agent_memory_proposals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull(),
    agentId: uuid("agent_id").notNull(),
    runId: uuid("run_id").notNull(),
    runVersion: integer("run_version").notNull(),
    signal: text("signal").notNull(),
    status: text("status").notNull().default("pending"),
    memoryId: uuid("memory_id").references(() => agentMemories.id, {
      onDelete: "set null",
    }),
    duplicate: boolean("duplicate").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    decidedBy: uuid("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    unique("memory_proposal_version").on(t.workspaceId, t.runId, t.runVersion),
    unique("memory_proposal_lesson").on(t.workspaceId, t.agentId, t.signal),
    foreignKey({
      name: "memory_proposal_run_fk",
      columns: [t.workspaceId, t.runId],
      foreignColumns: [runs.workspaceId, runs.id],
    }),
    foreignKey({
      name: "memory_proposal_agent_fk",
      columns: [t.workspaceId, t.agentId],
      foreignColumns: [members.workspaceId, members.id],
    }),
    foreignKey({
      name: "memory_proposal_reviewer_fk",
      columns: [t.workspaceId, t.decidedBy],
      foreignColumns: [members.workspaceId, members.id],
    }),
    check(
      "memory_proposal_signal",
      sql`${t.signal} IN ('accepted','corrected') AND ${t.runVersion} > 0`,
    ),
    check(
      "memory_proposal_decision",
      sql`
       (${t.status}='pending' AND ${t.decidedBy} IS NULL AND ${t.decidedAt} IS NULL OR
        ${t.status} IN ('approved','rejected') AND ${t.decidedBy} IS NOT NULL AND ${t.decidedAt} IS NOT NULL)
       AND (${t.status}='approved' OR (${t.memoryId} IS NULL AND NOT ${t.duplicate}))`,
    ),
  ],
);

// Draft only. Prior revisions remain tied to the original task assignment
// and both policy snapshots, even when an executor identifier is reused.
export const taskExecutionPolicyDrafts = pgTable(
  "task_execution_policy_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull(),
    taskId: uuid("task_id").notNull(),
    taskVersion: integer("task_version").notNull(),
    agentId: uuid("agent_id").notNull(),
    ownerId: uuid("owner_id").notNull(),
    policyVersion: integer("policy_version").notNull(),
    registryVersion: integer("registry_version").notNull(),
    version: integer("version").notNull(),
    executorIds: text("executor_ids").array().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("task_execution_rev").on(t.workspaceId, t.taskId, t.version),
    foreignKey({
      name: "task_execution_task_fk",
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
    }),
    foreignKey({
      name: "task_execution_agent_fk",
      columns: [t.workspaceId, t.agentId],
      foreignColumns: [members.workspaceId, members.id],
    }),
    foreignKey({
      name: "task_execution_owner_fk",
      columns: [t.workspaceId, t.ownerId],
      foreignColumns: [members.workspaceId, members.id],
    }),
    foreignKey({
      name: "task_execution_policy_fk",
      columns: [t.workspaceId, t.policyVersion],
      foreignColumns: [
        agentPolicyRevisions.workspaceId,
        agentPolicyRevisions.version,
      ],
    }),
    check(
      "task_execution_selection",
      sql`cardinality(${t.executorIds}) > 0 AND ${t.version} > 0 AND ${t.taskVersion} > 0 AND ${t.registryVersion} >= 0`,
    ),
  ],
);
