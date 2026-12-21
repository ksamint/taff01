// zod/mini with named imports keeps one schema definition for server and
// client while letting the bundler drop unused validators and locales, so the
// Today route stays within its JavaScript budget.
import {
  boolean,
  type infer as Infer,
  maxLength,
  minLength,
  nullable,
  optional,
  regex,
  strictObject,
  string,
} from "zod/mini";
import { idSchema } from "./primitives";
/** Safe routing metadata emitted transactionally by PostgreSQL taff_changes. */
export const changeEventSchema = strictObject({
  recipientOnly: optional(boolean()),
  activityId: idSchema,
  workspaceId: nullable(idSchema),
  resourceId: string().check(minLength(1), maxLength(200)),
  action: string().check(
    regex(
      /^(?:(users|sessions|accounts|verifications|workspaces|members|tasks|task_links|task_criteria|time_entries|member_rates|agent_tokens|mcp_calls|agent_profiles|agent_permissions|grants|runs|run_events|run_artifacts|review_checks|review_comments|review_items|inbox_items|projects|task_comments|workspace_invites|task_calendar|notification_preferences|daily_digests|sms_auth_challenges|sms_auth_limits|companies|contacts|company_contacts|project_contacts|task_contacts|contact_roles|task_plans|milestones|task_dependencies|project_payments|project_budgets|project_updates|project_phases|suggestions|mind_nodes|mind_edges|mind_sources|mind_node_sources|audience_tags|project_audience_tags|audience_recipients|daily_summaries|summary_shares|summary_renders|agent_token_workspaces|agent_memories|dashboards|teams|team_members|project_teams|collections|collection_projects|goals|goal_links|goal_updates|field_definitions|field_values|workflow_states|task_states|plan_baselines|cycles|cycle_tasks|appetites|task_scope|hill_points|member_capacity|scenarios|scenario_changes|run_retrospectives|agent_policy_revisions|model_registry_revisions|agent_rehearsals|agent_memory_proposals|task_execution_policy_drafts)\.(insert|update|delete)|summary\.render_failed)$/,
    ),
  ),
  actorId: string().check(minLength(1), maxLength(200)),
  userId: nullable(string().check(minLength(1), maxLength(200))),
});
export type ChangeEvent = Infer<typeof changeEventSchema>;
