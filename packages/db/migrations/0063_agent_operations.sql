CREATE TABLE "agent_policy_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"policy" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_policy_rev" UNIQUE("workspace_id","version")
);
--> statement-breakpoint
CREATE TABLE "model_registry_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"providers" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_registry_revisions_version_unique" UNIQUE("version")
);
--> statement-breakpoint
CREATE TABLE "run_retrospectives" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"run_version" integer NOT NULL,
	"decision" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_retrospective_version" UNIQUE("workspace_id","run_id","run_version"),
	CONSTRAINT "run_retrospective_decision" CHECK ("run_retrospectives"."decision" IN ('approve','request_changes'))
);
--> statement-breakpoint
ALTER TABLE "agent_policy_revisions" ADD CONSTRAINT "agent_policy_revisions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_policy_revisions" ADD CONSTRAINT "agent_policy_author_fk" FOREIGN KEY ("workspace_id","created_by") REFERENCES "public"."members"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_registry_revisions" ADD CONSTRAINT "model_registry_revisions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_registry_revisions" ADD CONSTRAINT "model_registry_author_fk" FOREIGN KEY ("workspace_id","created_by") REFERENCES "public"."members"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_retrospectives" ADD CONSTRAINT "run_retrospective_run_fk" FOREIGN KEY ("workspace_id","run_id") REFERENCES "public"."runs"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_retrospectives" ADD CONSTRAINT "run_retrospective_reviewer_fk" FOREIGN KEY ("workspace_id","reviewer_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TRIGGER "run_retrospectives_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "run_retrospectives" FOR EACH ROW EXECUTE FUNCTION taff_audit_change();

--> statement-breakpoint
CREATE TRIGGER "agent_policy_revisions_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "agent_policy_revisions" FOR EACH ROW EXECUTE FUNCTION taff_audit_change();

--> statement-breakpoint
CREATE TRIGGER "model_registry_revisions_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "model_registry_revisions" FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
