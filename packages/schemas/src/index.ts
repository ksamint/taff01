// zod/mini with named imports keeps one schema definition for server and
// client while letting the bundler drop unused validators and locales, so the
// Today route stays within its JavaScript budget.
import {
  _default,
  array,
  boolean,
  email,
  extend,
  type infer as Infer,
  int,
  iso,
  literal,
  maximum,
  maxLength,
  minimum,
  minLength,
  nullable,
  number,
  object,
  omit,
  optional,
  record,
  refine,
  regex,
  strictObject,
  string,
  trim,
  unknown,
  enum as zodEnum,
} from "zod/mini";
import {
  calendarScheduleInputSchema,
  createTaskSchema,
  memberSchema,
  taskSchema,
} from "./base";
import { projectFinanceFields } from "./plan";
import {
  boundedText,
  calendarInstantSchema,
  idSchema,
  labelsSchema,
  localeSchema,
  memberRoleSchema,
  nonnegativeInteger,
  positiveInteger,
  prioritySchema,
  scopeSchema,
  taskFields,
  taskStatusSchema,
  timeZone,
  versionSchema,
} from "./primitives";
import { projectStageSchema } from "./project-read";
import { runSchema, runStatusSchema } from "./run-read";
import { dailySummaryListQuerySchema } from "./summaries";

export * from "./assistant";
export * from "./base";

export * from "./calendar-read";
export * from "./changes";
export * from "./crm";
export * from "./email-verification";
export * from "./graph";
export * from "./inbox-read";
export * from "./mind";
export * from "./notification-preferences";
export * from "./oauth";
export * from "./operation-templates";
export * from "./plan";
export * from "./project-read";
export * from "./run-read";
export * from "./run-review";
export * from "./summaries";
export * from "./today-bootstrap";
export * from "./workspace-read";

export const updateTaskStatusSchema = strictObject({
  version: optional(
    number().check(refine((v) => Number.isSafeInteger(v) && v > 0)),
  ),
  status: taskStatusSchema,
});
export const updateTaskWorkSchema = strictObject({
  workerId: optional(nullable(idSchema)),
  status: optional(zodEnum(["todo", "in_progress", "needs_review", "done"])),
  version: optional(number().check(int(), minimum(1))),
});
/** Call-log row written by the MCP adapter; strings are bounded here too. */
export const mcpCallEntrySchema = strictObject({
  tokenId: idSchema,
  workspaceId: idSchema,
  method: string().check(regex(/^[A-Za-z][\w./-]{0,63}$/)),
  tool: nullable(string().check(regex(/^[\w.-]{1,100}$/))),
  status: zodEnum(["ok", "error", "denied", "rate_limited"]),
  durationMs: number().check(int(), minimum(0), maximum(2_147_483_647)),
});
export const scheduleTaskSchema = strictObject({
  version: optional(
    number().check(refine((v) => Number.isSafeInteger(v) && v > 0)),
  ),
  dueAt: nullable(iso.datetime({ offset: true })),
});
export const createAgentTokenSchema = strictObject({
  workspaceId: idSchema,
  memberId: idSchema,
  name: string().check(trim(), minLength(1), maxLength(100)),
  scopes: array(scopeSchema).check(minLength(1)),
});
export const tokenOrganizationPolicySchema = zodEnum([
  "explicit",
  "all_organizations",
]);
export const tokenOrganizationPolicyInputSchema = strictObject({
  version: versionSchema,
  policy: tokenOrganizationPolicySchema,
});
export const agentTokenSchema = object({
  organizationPolicy: _default(tokenOrganizationPolicySchema, "explicit"),
  version: _default(versionSchema, 1),
  id: idSchema,
  workspaceId: idSchema,
  memberId: idSchema,
  createdBy: idSchema,
  name: string(),
  prefix: string(),
  oauthClientId: optional(nullable(string())),
  scopes: array(scopeSchema),
  createdAt: iso.datetime(),
  revokedAt: nullable(iso.datetime()),
  lastUsedAt: nullable(iso.datetime()),
});
export const agentTokenListSchema = array(agentTokenSchema);
/** Returned once, right after creation. */
export const issuedAgentTokenSchema = extend(agentTokenSchema, {
  token: string(),
});
export const mcpCallSchema = object({
  id: idSchema,
  workspaceId: idSchema,
  tokenId: idSchema,
  method: string(),
  tool: nullable(string()),
  status: zodEnum(["ok", "error", "denied", "rate_limited"]),
  durationMs: number(),
  createdAt: iso.datetime(),
});
export const mcpCallListSchema = array(mcpCallSchema);
/* MCP tool arguments. The token fixes the workspace, so no tool takes one. */

export const mcpTasksCreateArgs = extend(
  omit(createTaskSchema, {
    workspaceId: true,
    workerId: true,
  }),
  { workspaceId: optional(idSchema) },
);

export const mcpTasksUpdateArgs = extend(
  strictObject({
    taskId: idSchema,
    status: optional(zodEnum(["in_progress", "needs_review"])),
    workerId: optional(nullable(idSchema)),
  }),
  { workspaceId: optional(idSchema) },
);
export const mcpCalendarScheduleArgs = extend(
  strictObject({
    taskId: idSchema,
    dueAt: nullable(iso.datetime({ offset: true })),
  }),
  { workspaceId: optional(idSchema) },
);
export const mcpInboxRequestReviewArgs = extend(
  strictObject({
    taskId: idSchema,
    note: optional(string().check(maxLength(2000))),
  }),
  { workspaceId: optional(idSchema) },
);
/** Thrown by every schema above on invalid input. */

export type Scope = Infer<typeof scopeSchema>;
export { scopeSchema };
export type CreateAgentToken = Infer<typeof createAgentTokenSchema>;
export type AgentToken = Infer<typeof agentTokenSchema>;
export type IssuedAgentToken = Infer<typeof issuedAgentTokenSchema>;
export type McpCall = Infer<typeof mcpCallSchema>;

// M3: shared run, review, permissions and Inbox boundaries.
export const capabilitySchema = zodEnum([
  "tasks.read",
  "tasks.write",
  "projects.manage",
  "calendar.schedule",
  "files.attach",
  "web.search",
  "repo.read",
  "repo.pr",
  "repo.merge",
  "deploy.prod",
  "staging.read",
  "staging.write",
  "alerts",
  "crm.read",
  "crm.write",
  "crm.contact_details",
]);
export const permissionDecisionSchema = zodEnum(["allow", "ask", "deny"]);
export const reviewPolicySchema = zodEnum(["always_review", "ask_only"]);
const httpUrlSchema = string().check(
  maxLength(2000),
  refine((value) => {
    try {
      return ["https:", "http:"].includes(new URL(value).protocol);
    } catch {
      return false;
    }
  }),
);
export const startRunSchema = strictObject({});
export const controlRunSchema = strictObject({
  version: versionSchema,
  action: zodEnum(["pause", "resume", "cancel"]),
});
export const appendRunEventSchema = strictObject({
  version: versionSchema,
  kind: zodEnum(["step", "tool_call", "message", "source", "test"]),
  title: boundedText(200),
  text: _default(string().check(maxLength(20000)), ""),
  sourceUrl: _default(nullable(httpUrlSchema), null),
  testStatus: _default(
    nullable(zodEnum(["passed", "failed", "skipped"])),
    null,
  ),
  durationMs: _default(nonnegativeInteger, 0),
  costMicros: _default(nonnegativeInteger, 0),
  capability: optional(capabilitySchema),
});
export const attachRunArtifactSchema = strictObject({
  version: versionSchema,
  name: boundedText(200),
  mimeType: boundedText(100),
  content: string().check(minLength(1), maxLength(200000)),
  diff: _default(nullable(string().check(maxLength(200000))), null),
  sourceUrl: _default(nullable(httpUrlSchema), null),
});
export const submitRunSchema = strictObject({
  version: versionSchema,
  summary: boundedText(5000),
  requestReview: _default(boolean(), true),
});
export const reviewChecksSchema = strictObject({
  matchesDescription: boolean(),
  verifiable: boolean(),
  withinPermissions: boolean(),
});
export const reviewRunSchema = strictObject({
  version: versionSchema,
  decision: zodEnum(["approve", "request_changes"]),
  checks: reviewChecksSchema,
  comment: _default(string().check(trim(), maxLength(5000)), ""),
  items: _default(
    array(
      strictObject({
        artifactId: idSchema,
        decision: zodEnum(["approve", "request_changes"]),
        comment: _default(string().check(trim(), maxLength(5000)), ""),
      }),
    ).check(maxLength(100)),
    [],
  ),
});
export const reviewCommentSchema = strictObject({
  version: versionSchema,
  body: boundedText(5000),
  artifactId: optional(idSchema),
  eventId: optional(idSchema),
  line: optional(positiveInteger),
});
export const agentProfileInputSchema = strictObject({
  supervisorId: nullable(idSchema),
  reviewPolicy: reviewPolicySchema,
  maxDurationMs: _default(nullable(positiveInteger), null),
  maxCostMicros: _default(nullable(positiveInteger), null),
});
export const agentPermissionInputSchema = strictObject({
  capability: capabilitySchema,
  decision: permissionDecisionSchema,
});
export const requestGrantSchema = strictObject({
  capability: capabilitySchema,
  taskId: optional(idSchema),
  runId: optional(idSchema),
  reason: boundedText(2000),
});
export const decideGrantSchema = strictObject({
  decision: zodEnum(["allow", "deny", "revoke"]),
  expiresAt: optional(iso.datetime({ offset: true })),
});
export const inboxFilterSchema = strictObject({
  tab: _default(zodEnum(["all", "reviews", "blockers", "snoozed"]), "all"),
});
export const inboxItemInputSchema = strictObject({
  read: optional(boolean()),
  snoozedUntil: optional(nullable(iso.datetime({ offset: true }))),
}).check(
  refine(
    (value) => value.read !== undefined || value.snoozedUntil !== undefined,
  ),
);
export const runEventSchema = object({
  id: idSchema,
  workspaceId: idSchema,
  runId: idSchema,
  kind: appendRunEventSchema.shape.kind,
  title: string(),
  text: string(),
  capability: nullable(capabilitySchema),
  sourceUrl: nullable(httpUrlSchema),
  testStatus: appendRunEventSchema.shape.testStatus,
  durationMs: nonnegativeInteger,
  costMicros: nonnegativeInteger,
  createdAt: iso.datetime(),
});
export const runArtifactSchema = object({
  id: idSchema,
  workspaceId: idSchema,
  runId: idSchema,
  name: string(),
  mimeType: string(),
  content: string(),
  diff: nullable(string()),
  sourceUrl: nullable(httpUrlSchema),
  createdAt: iso.datetime(),
});
export const reviewCommentDtoSchema = object({
  id: idSchema,
  workspaceId: idSchema,
  runId: idSchema,
  authorId: idSchema,
  body: string(),
  artifactId: nullable(idSchema),
  eventId: nullable(idSchema),
  line: nullable(positiveInteger),
  createdAt: iso.datetime(),
});
export const runDetailSchema = object({
  run: runSchema,
  events: array(runEventSchema),
  artifacts: array(runArtifactSchema),
  canControl: boolean(),
  canSubmit: boolean(),
});
export const reviewWorkspaceSchema = extend(runDetailSchema, {
  task: taskSchema,
  checks: reviewChecksSchema,
  comments: array(reviewCommentDtoSchema),
  canReview: boolean(),
});
export const grantSchema = object({
  id: idSchema,
  workspaceId: idSchema,
  agentId: idSchema,
  capability: capabilitySchema,
  taskId: nullable(idSchema),
  runId: nullable(idSchema),
  status: zodEnum(["pending", "allowed", "denied", "revoked"]),
  reason: string(),
  expiresAt: nullable(iso.datetime()),
  decidedBy: nullable(idSchema),
  createdAt: iso.datetime(),
  updatedAt: iso.datetime(),
});
export const agentHistorySchema = object({
  id: idSchema,
  actorId: string(),
  action: string(),
  resourceId: string(),
  details: record(string(), unknown()),
  createdAt: iso.datetime(),
});
export const agentProfileSchema = object({
  member: memberSchema,
  supervisorId: nullable(idSchema),
  reviewPolicy: reviewPolicySchema,
  maxDurationMs: nullable(positiveInteger),
  maxCostMicros: nullable(positiveInteger),
  permissions: array(agentPermissionInputSchema),
  grants: array(grantSchema),
  history: array(agentHistorySchema),
  runs: array(runSchema),
  canManage: boolean(),
  canDecideGrants: boolean(),
});
export const mcpFilesAttachArgs = extend(
  extend(attachRunArtifactSchema, {
    runId: idSchema,
  }),
  { workspaceId: optional(idSchema) },
);
export const mcpRunsGetArgs = extend(strictObject({ runId: idSchema }), {
  workspaceId: optional(idSchema),
});
export const mcpRunsStartArgs = extend(strictObject({ taskId: idSchema }), {
  workspaceId: optional(idSchema),
});
export const mcpRunsControlArgs = extend(
  extend(controlRunSchema, { runId: idSchema }),
  { workspaceId: optional(idSchema) },
);
export const mcpRunsEventArgs = extend(
  extend(appendRunEventSchema, {
    runId: idSchema,
  }),
  { workspaceId: optional(idSchema) },
);
export const mcpRunsSubmitArgs = extend(
  extend(submitRunSchema, { runId: idSchema }),
  { workspaceId: optional(idSchema) },
);
export const mcpGrantsRequestArgs = extend(
  extend(requestGrantSchema, {
    agentId: idSchema,
  }),
  { workspaceId: optional(idSchema) },
);
export type Capability = Infer<typeof capabilitySchema>;
export type PermissionDecision = Infer<typeof permissionDecisionSchema>;
export type ReviewPolicy = Infer<typeof reviewPolicySchema>;

export type RunDetail = Infer<typeof runDetailSchema>;
export type RunEvent = Infer<typeof runEventSchema>;
export type RunArtifact = Infer<typeof runArtifactSchema>;
export type ReviewChecks = Infer<typeof reviewChecksSchema>;
export type ReviewWorkspace = Infer<typeof reviewWorkspaceSchema>;
export type ReviewComment = Infer<typeof reviewCommentDtoSchema>;
export type Grant = Infer<typeof grantSchema>;
export type AgentProfile = Infer<typeof agentProfileSchema>;
export type StartRun = Infer<typeof startRunSchema>;
export type ControlRun = Infer<typeof controlRunSchema>;
export type AppendRunEvent = Infer<typeof appendRunEventSchema>;
export type AttachRunArtifact = Infer<typeof attachRunArtifactSchema>;
export type SubmitRun = Infer<typeof submitRunSchema>;
export type ReviewRun = Infer<typeof reviewRunSchema>;
export type ReviewCommentInput = Infer<typeof reviewCommentSchema>;
export type AgentProfileInput = Infer<typeof agentProfileInputSchema>;
export type AgentPermissionInput = Infer<typeof agentPermissionInputSchema>;
export type RequestGrant = Infer<typeof requestGrantSchema>;
export type DecideGrant = Infer<typeof decideGrantSchema>;
export type InboxItemInput = Infer<typeof inboxItemInputSchema>;

// M5 planning, collaboration and organizations.
export const updateTaskSchema = strictObject({
  ...taskFields,
  version: versionSchema,
  title: optional(boundedText(200)),
  ownerId: optional(idSchema),
  dueAt: optional(nullable(iso.datetime({ offset: true }))),
  status: optional(taskStatusSchema),
}).check(
  refine((v) =>
    [
      v.title,
      v.description,
      v.ownerId,
      v.dueAt,
      v.priority,
      v.projectId,
      v.labels,
      v.status,
    ].some((field) => field !== undefined),
  ),
);
export const taskFilterSchema = strictObject({
  status: optional(taskStatusSchema),
  projectId: optional(nullable(idSchema)),
  parentId: optional(nullable(idSchema)),
  ownerId: optional(idSchema),
  workerId: optional(nullable(idSchema)),
  priority: optional(prioritySchema),
  label: optional(boundedText(40)),
  sort: optional(zodEnum(["created", "updated", "due", "priority", "title"])),
});
export const taskCommentInputSchema = strictObject({ body: boundedText(5000) });
export const taskCommentSchema = object({
  id: idSchema,
  workspaceId: idSchema,
  taskId: idSchema,
  authorId: idSchema,
  body: string(),
  createdAt: iso.datetime(),
});
const projectProfileFields = {
  dueAt: optional(nullable(iso.datetime())),
  deliveryProgress: optional(
    number().check(refine((v) => Number.isInteger(v) && v >= 0 && v <= 100)),
  ),
  stage: optional(nullable(projectStageSchema)),
  leadId: optional(nullable(idSchema)),
};
export const projectInputSchema = strictObject({
  name: boundedText(100),
  ...projectProfileFields,
  ...projectFinanceFields,
}).check(
  refine(
    (v) =>
      (v.contractAmount == null && v.receivedAmount === undefined) ||
      v.currency != null,
  ),
);
export const projectUpdateSchema = strictObject({
  version: versionSchema,
  name: optional(boundedText(100)),
  archived: optional(boolean()),
  ...projectProfileFields,
  ...projectFinanceFields,
}).check(
  refine((v) =>
    [
      v.name,
      v.dueAt,
      v.deliveryProgress,
      v.receivedAmount,
      v.archived,
      v.stage,
      v.leadId,
      v.contractAmount,
      v.currency,
      v.clientCompanyId,
    ].some((field) => field !== undefined),
  ),
);
export const workspaceCreateSchema = strictObject({
  name: boundedText(100),
  agentIds: optional(
    array(idSchema).check(
      maxLength(20),
      refine((v) => new Set(v).size === v.length),
    ),
  ),
});
export const workspaceAgentInputSchema = strictObject({
  name: boundedText(100),
  kind: zodEnum(["agent"]),
});
export const workspaceSchema = object({
  id: idSchema,
  name: string(),
  key: string(),
  memberId: idSchema,
});
export const workspaceLifecycleSchema = object({
  id: idSchema,
  archived: boolean(),
});
export const workspaceAdministrationSchema = object({
  id: idSchema,
  name: string(),
  personalOwnerId: nullable(string()),
  archivedAt: nullable(iso.datetime()),
});
export const workspaceAdministrationListSchema = array(
  workspaceAdministrationSchema,
);
export type WorkspaceAdministration = Infer<
  typeof workspaceAdministrationSchema
>;
export const workspaceInviteInputSchema = strictObject({
  email: email(),
  role: _default(memberRoleSchema, "member"),
});
export const workspaceInviteAcceptSchema = strictObject({
  token: string().check(minLength(32), maxLength(200)),
});
export const workspaceInviteSchema = object({
  id: idSchema,
  workspaceId: idSchema,
  email: email(),
  role: memberRoleSchema,
  status: zodEnum(["pending", "accepted", "revoked", "expired"]),
  expiresAt: iso.datetime(),
  createdAt: iso.datetime(),
});
export const issuedWorkspaceInviteSchema = extend(workspaceInviteSchema, {
  emailDelivery: zodEnum(["sent", "logged", "failed"]),
  token: string(),
});
export const memberRoleInputSchema = strictObject({ role: memberRoleSchema });
export const searchInputSchema = strictObject({
  query: boundedText(200),
  scope: _default(zodEnum(["workspace", "all"]), "workspace"),
  types: optional(
    array(zodEnum(["task", "comment"])).check(minLength(1), maxLength(2)),
  ),
  filters: optional(taskFilterSchema),
  limit: _default(
    number().check(refine((v) => Number.isInteger(v) && v >= 1 && v <= 100)),
    50,
  ),
});
export const searchResultSchema = object({
  id: idSchema,
  type: zodEnum(["task", "comment"]),
  workspaceId: idSchema,
  workspaceName: string(),
  workspaceKey: string(),
  taskId: idSchema,
  title: string(),
  snippet: string(),
  match: zodEnum(["title", "description", "comment"]),
  task: taskSchema,
});
export const quickAddInputSchema = strictObject({ text: boundedText(1000) });
export const quickAddResultSchema = object({
  title: string(),
  ownerId: nullable(idSchema),
  workerId: nullable(idSchema),
  priority: prioritySchema,
  projectId: nullable(idSchema),
  labels: labelsSchema,
  dueDate: nullable(iso.date()),
  dueTime: nullable(string().check(regex(/^\d{2}:\d{2}$/))),
  dueAt: nullable(iso.datetime()),
  warnings: array(
    zodEnum([
      "unknown_member",
      "ambiguous_member",
      "unknown_project",
      "ambiguous_project",
      "invalid_time",
      "invalid_date",
      "empty_title",
    ]),
  ),
  unresolved: array(string()),
});
export const mcpTasksEditArgs = extend(
  extend(updateTaskSchema, { taskId: idSchema }),
  { workspaceId: optional(idSchema) },
);
export const mcpTaskCommentsListArgs = extend(
  strictObject({ taskId: idSchema }),
  { workspaceId: optional(idSchema) },
);
export const mcpTaskCommentsAddArgs = extend(
  extend(taskCommentInputSchema, {
    taskId: idSchema,
  }),
  { workspaceId: optional(idSchema) },
);
export const mcpContextGetArgs = extend(strictObject({}), {
  workspaceId: optional(idSchema),
});
export const mcpContextSchema = object({
  authorizedWorkspaces: _default(
    array(object({ workspaceId: idSchema, name: string() })),
    [],
  ),
  now: calendarInstantSchema,
  workspace: object({
    id: idSchema,
    name: string(),
    key: string(),
    timeZone: string().check(refine(timeZone)),
    timeZoneSource: zodEnum(["user_profile"]),
  }),
  memberId: idSchema,
  ownerId: nullable(idSchema),
  members: array(
    object({
      id: idSchema,
      name: string(),
      kind: zodEnum(["person", "agent"]),
      role: memberRoleSchema,
    }),
  ),
  projects: array(object({ id: idSchema, name: string() })),
});
export type McpContext = Infer<typeof mcpContextSchema>;
export const mcpProjectsListArgs = extend(strictObject({}), {
  workspaceId: optional(idSchema),
});
export const mcpProjectsCreateArgs = extend(projectInputSchema, {
  workspaceId: optional(idSchema),
});
export const mcpProjectsEditArgs = extend(
  extend(projectUpdateSchema, {
    projectId: idSchema,
  }),
  { workspaceId: optional(idSchema) },
);
export const mcpSearchArgs = extend(searchInputSchema, {
  workspaceId: optional(idSchema),
});
export const mcpQuickAddArgs = extend(quickAddInputSchema, {
  workspaceId: optional(idSchema),
});
export type UpdateTask = Infer<typeof updateTaskSchema>;
export type TaskFilter = Infer<typeof taskFilterSchema>;
export type TaskCommentInput = Infer<typeof taskCommentInputSchema>;
export type TaskComment = Infer<typeof taskCommentSchema>;
export type ProjectInput = Infer<typeof projectInputSchema>;
export type ProjectUpdate = Infer<typeof projectUpdateSchema>;
export type WorkspaceCreate = Infer<typeof workspaceCreateSchema>;
export type WorkspaceAgentInput = Infer<typeof workspaceAgentInputSchema>;
export type Workspace = Infer<typeof workspaceSchema>;
export type WorkspaceInviteInput = Infer<typeof workspaceInviteInputSchema>;
export type WorkspaceInvite = Infer<typeof workspaceInviteSchema>;
export type IssuedWorkspaceInvite = Infer<typeof issuedWorkspaceInviteSchema>;
export type WorkspaceInviteAccept = Infer<typeof workspaceInviteAcceptSchema>;
export type MemberRoleInput = Infer<typeof memberRoleInputSchema>;
export type SearchInput = Infer<typeof searchInputSchema>;
export type SearchResult = Infer<typeof searchResultSchema>;
export type QuickAddInput = Infer<typeof quickAddInputSchema>;
export type QuickAddResult = Infer<typeof quickAddResultSchema>;

export const mcpTasksListArgs = extend(taskFilterSchema, {
  workspaceId: optional(idSchema),
});

export const taskAccessSchema = object({
  canEditMetadata: boolean(),
  canEdit: boolean(),
  canComment: boolean(),
  canAssign: boolean(),
  allowedStatuses: array(taskStatusSchema),
});
export type TaskAccess = Infer<typeof taskAccessSchema>;

export const calendarRangeSchema = strictObject({
  from: calendarInstantSchema,
  to: calendarInstantSchema,
}).check(
  refine(
    (v) =>
      Date.parse(v.to) > Date.parse(v.from) &&
      Date.parse(v.to) - Date.parse(v.from) <= 62 * 86400000,
  ),
);
export const setTaskCalendarSchema = strictObject({
  version: versionSchema,
  schedule: nullable(calendarScheduleInputSchema),
});
export const mcpCalendarListArgs = extend(calendarRangeSchema, {
  workspaceId: optional(idSchema),
});
export const mcpCalendarSetArgs = extend(
  extend(setTaskCalendarSchema, {
    taskId: idSchema,
  }),
  { workspaceId: optional(idSchema) },
);
export type CalendarRange = Infer<typeof calendarRangeSchema>;
export type SetTaskCalendar = Infer<typeof setTaskCalendarSchema>;
export {
  calendarCivilTime,
  calendarWallToInstant,
  canonicalCalendarTimeZone,
  shiftCalendarSeries,
} from "./calendar";

const digestTaskLinkSchema = object({ taskId: idSchema, title: string() });
export const digestSnapshotSchema = object({
  reviews: object({
    count: nonnegativeInteger,
    items: array(
      extend(digestTaskLinkSchema, { runId: nullable(idSchema) }),
    ).check(maxLength(20)),
  }),
  dueToday: object({
    count: nonnegativeInteger,
    items: array(extend(digestTaskLinkSchema, { dueAt: iso.datetime() })).check(
      maxLength(20),
    ),
  }),
  agents: object({
    count: nonnegativeInteger,
    items: array(
      extend(digestTaskLinkSchema, {
        runId: idSchema,
        agentId: idSchema,
        status: runStatusSchema,
        lastEventAt: nullable(iso.datetime()),
        eventCount: nonnegativeInteger,
        durationMs: nonnegativeInteger,
        costMicros: nonnegativeInteger,
      }),
    ).check(maxLength(20)),
  }),
  truncated: boolean(),
});
export const dailyDigestSchema = object({
  id: idSchema,
  userId: string(),
  workspaceId: idSchema,
  memberId: idSchema,
  localDate: string().check(regex(/^\d{4}-\d{2}-\d{2}$/)),
  timeZone: string(),
  locale: localeSchema,
  snapshot: digestSnapshotSchema,
  createdAt: iso.datetime(),
});
export const dailyDigestListSchema = object({
  items: array(dailyDigestSchema).check(maxLength(31)),
  truncated: boolean(),
});
export const digestJobSchema = strictObject({
  userId: string().check(minLength(1), maxLength(200)),
  scheduledAt: iso.datetime({ offset: true }),
  preferenceVersion: versionSchema,
});
export const digestJobCursorSchema = strictObject({
  userId: string().check(minLength(1), maxLength(200)),
  scheduledAt: iso.datetime({ offset: true }),
});
export const dueDigestJobsSchema = object({
  jobs: array(digestJobSchema),
  nextCursor: nullable(digestJobCursorSchema),
});
export const digestJobResultSchema = object({
  status: zodEnum(["generated", "skipped"]),
  digestIds: array(idSchema),
});
export type DigestSnapshot = Infer<typeof digestSnapshotSchema>;
export type DailyDigest = Infer<typeof dailyDigestSchema>;
export type DailyDigestList = Infer<typeof dailyDigestListSchema>;
export type DigestJob = Infer<typeof digestJobSchema>;
export type DigestJobCursor = Infer<typeof digestJobCursorSchema>;
export type DueDigestJobs = Infer<typeof dueDigestJobsSchema>;
export type DigestJobResult = Infer<typeof digestJobResultSchema>;

export * from "./administration";
export {
  DEFAULT_NOTIFICATION_PREFERENCES,
  shouldShowForegroundNotification,
} from "./notifications";

export const integrationTraceIdSchema = string().check(regex(/^[a-f0-9]{32}$/));
export const integrationCorrelationFields = {
  trace_id: optional(integrationTraceIdSchema),
  request_id: optional(string().check(regex(/^[A-Za-z0-9_.:-]{1,200}$/))),
  approval_id: optional(string().check(regex(/^[A-Za-z0-9_.:-]{1,200}$/))),
};
export const integrationAuditQuerySchema = strictObject({
  workspaceId: idSchema,
  receipt_id: optional(idSchema),
  ...integrationCorrelationFields,
});
/** One audit row as the admin search returns it (JSON: dates as ISO strings). */
export const integrationAuditEntrySchema = object({
  id: idSchema,
  actorId: string(),
  traceId: nullable(string()),
  workspaceId: nullable(idSchema),
  action: string(),
  resourceId: string(),
  details: unknown(),
  createdAt: iso.datetime({ offset: true }),
});
export const integrationAuditResultSchema = object({
  entries: array(integrationAuditEntrySchema).check(maxLength(200)),
  truncated: boolean(),
});
export type IntegrationAuditEntry = Infer<typeof integrationAuditEntrySchema>;
export const integrationPermissionQuerySchema = strictObject({
  workspaceId: idSchema,
  tokenId: idSchema,
});

export const trustedReviewReceiptSchema = strictObject({
  ...integrationCorrelationFields,
  version: literal(1),
  audience: literal("taff"),
  issuer: literal("twin"),
  source: literal("private_wechat"),
  receipt_id: idSchema,
  controller_id: string().check(minLength(1), maxLength(200)),
  controller_identity_id: optional(idSchema),
  workspace_id: idSchema,
  run_id: idSchema,
  expires_at: iso.datetime(),
  operation_hash: string().check(regex(/^[a-f0-9]{64}$/)),
  review: reviewRunSchema,
});
export type TrustedReviewReceipt = Infer<typeof trustedReviewReceiptSchema>;

export const approvedAgentToolSchemas = {
  "projects.create": mcpProjectsCreateArgs,
  "projects.edit": mcpProjectsEditArgs,
  "tasks.create": mcpTasksCreateArgs,
  "tasks.edit": mcpTasksEditArgs,
  "tasks.comments.add": mcpTaskCommentsAddArgs,
  "calendar.set": mcpCalendarSetArgs,
  "runs.start": mcpRunsStartArgs,
  "runs.control": mcpRunsControlArgs,
  "runs.event": mcpRunsEventArgs,
  "files.attach": mcpFilesAttachArgs,
  "runs.submit": mcpRunsSubmitArgs,
};
export const approvedAgentOperationSchema = strictObject({
  ...integrationCorrelationFields,
  version: literal(1),
  audience: literal("taff_agent"),
  issuer: literal("twin"),
  source: literal("private_wechat"),
  receipt_id: idSchema,
  controller_id: string().check(minLength(1), maxLength(200)),
  controller_identity_id: optional(idSchema),
  workspace_id: idSchema,
  expires_at: iso.datetime(),
  tool: zodEnum([
    "projects.create",
    "projects.edit",
    "tasks.create",
    "tasks.edit",
    "tasks.comments.add",
    "calendar.set",
    "runs.start",
    "runs.control",
    "runs.event",
    "files.attach",
    "runs.submit",
  ]),
  arguments: record(string(), unknown()),
  expected_version: nullable(versionSchema),
  credential_hash: string().check(regex(/^[a-f0-9]{64}$/)),
  operation_hash: string().check(regex(/^[a-f0-9]{64}$/)),
});
export type ApprovedAgentOperation = Infer<typeof approvedAgentOperationSchema>;

export const approvedAgentPayloadSchema = omit(approvedAgentOperationSchema, {
  operation_hash: true,
});
export const approvedAgentEnvelopeSchema = strictObject({
  operation_json: string().check(minLength(1), maxLength(1_048_576)),
  operation_hash: string().check(regex(/^[a-f0-9]{64}$/)),
});

export const agentTokenWorkspaceSchema = object({
  id: idSchema,
  tokenId: idSchema,
  workspaceId: idSchema,
  memberId: idSchema,
  grantedBy: idSchema,
  scopes: array(scopeSchema),
  origin: zodEnum(["manual", "policy"]),
  revokedAt: nullable(iso.datetime()),
  revokedBy: nullable(idSchema),
  createdAt: iso.datetime(),
  updatedAt: iso.datetime(),
});
export const agentTokenWorkspaceListSchema = array(agentTokenWorkspaceSchema);
export type AgentTokenWorkspace = Infer<typeof agentTokenWorkspaceSchema>;
export const agentTokenWorkspaceInputSchema = strictObject({
  workspaceId: idSchema,
  memberId: idSchema,
  scopes: array(scopeSchema).check(minLength(1)),
  revoked: optional(boolean()),
});

export const permissionRowSchema = object({
  action: string(),
  admin: boolean(),
  member: boolean(),
  guest: boolean(),
  agent: boolean(),
});
export const accessMatrixTokenSchema = extend(agentTokenSchema, {
  grants: array(agentTokenWorkspaceSchema),
});
export const accessMatrixSchema = object({
  workspaceId: idSchema,
  people: array(memberSchema),
  agents: array(agentProfileSchema),
  tokens: array(accessMatrixTokenSchema),
  oauthGrants: array(extend(agentTokenSchema, { clientName: string() })),
  pendingGrants: array(grantSchema),
  actions: array(permissionRowSchema),
});
export const systemAccessMatrixSchema = object({
  organizations: array(
    object({
      id: idSchema,
      name: string(),
      archivedAt: nullable(iso.datetime()),
    }),
  ),
  tokens: array(accessMatrixTokenSchema),
});
export type AccessMatrix = Infer<typeof accessMatrixSchema>;
export type SystemAccessMatrix = Infer<typeof systemAccessMatrixSchema>;

export const integrationPermissionExplanationSchema = object({
  adapter: literal("taff_native"),
  token_id: idSchema,
  member_id: idSchema,
  active: boolean(),
  scopes: array(scopeSchema),
  permissions: array(agentPermissionInputSchema),
  review_policy: nullable(reviewPolicySchema),
});

export const mcpSummariesListArgs = extend(dailySummaryListQuerySchema, {
  workspaceId: optional(idSchema),
});
export const mcpSummariesGetArgs = strictObject({
  summaryId: idSchema,
  workspaceId: optional(idSchema),
  format: _default(zodEnum(["json", "txt"]), "json"),
});
export const mcpSummariesImageArgs = strictObject({
  summaryId: idSchema,
  workspaceId: optional(idSchema),
});

export { type AgentCost, agentCostSchema } from "./agent-cost";
export * from "./agent-memory";
export * from "./agent-operations";
export * from "./appetite";
export * from "./calendar-image";
export * from "./capacity";
export * from "./collection";
export * from "./combined-timeline";
export * from "./cycle";
export * from "./dashboard";
export * from "./field";
export * from "./goal";
export * from "./graph-image";
export * from "./hill";
export * from "./organization-settings";
export * from "./plan-baseline";
export * from "./project-actual";
export * from "./project-health";
export * from "./project-margin";
export * from "./project-phase";
export * from "./rehearsal";
export * from "./scenarios";
export * from "./summary-image";
export * from "./summary-layout";
export * from "./task-criteria";
export * from "./task-execution-policy";
export * from "./task-link";
export * from "./team";
export * from "./time-tracking";
export * from "./timeline-image";
export * from "./view-export";
export * from "./workflow-state";
