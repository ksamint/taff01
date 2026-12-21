CREATE TABLE "task_execution_policy_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"task_version" integer NOT NULL,
	"agent_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"policy_version" integer NOT NULL,
	"registry_version" integer NOT NULL,
	"version" integer NOT NULL,
	"executor_ids" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_execution_rev" UNIQUE("workspace_id","task_id","version"),
	CONSTRAINT "task_execution_selection" CHECK (cardinality("task_execution_policy_drafts"."executor_ids") > 0 AND "task_execution_policy_drafts"."version" > 0 AND "task_execution_policy_drafts"."task_version" > 0 AND "task_execution_policy_drafts"."registry_version" >= 0)
);
--> statement-breakpoint
ALTER TABLE "task_execution_policy_drafts" ADD CONSTRAINT "task_execution_task_fk" FOREIGN KEY ("workspace_id","task_id") REFERENCES "public"."tasks"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_execution_policy_drafts" ADD CONSTRAINT "task_execution_agent_fk" FOREIGN KEY ("workspace_id","agent_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_execution_policy_drafts" ADD CONSTRAINT "task_execution_owner_fk" FOREIGN KEY ("workspace_id","owner_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_execution_policy_drafts" ADD CONSTRAINT "task_execution_policy_fk" FOREIGN KEY ("workspace_id","policy_version") REFERENCES "public"."agent_policy_revisions"("workspace_id","version") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TRIGGER "task_execution_policy_drafts_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "task_execution_policy_drafts" FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
