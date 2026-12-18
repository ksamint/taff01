CREATE TABLE "task_states" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"state_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_states_id_unique" UNIQUE("id"),
	CONSTRAINT "task_states_version_check" CHECK ("task_states"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "workflow_states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"team_id" uuid,
	"project_id" uuid,
	"category" "task_status" NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_states_workspace_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "workflow_states_scope_check" CHECK (num_nonnulls("workflow_states"."team_id", "workflow_states"."project_id") = 1),
	CONSTRAINT "workflow_states_name_check" CHECK (char_length("workflow_states"."name") BETWEEN 1 AND 40 AND btrim("workflow_states"."name") <> ''),
	CONSTRAINT "workflow_states_position_check" CHECK ("workflow_states"."position" >= 0),
	CONSTRAINT "workflow_states_version_check" CHECK ("workflow_states"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "task_states" ADD CONSTRAINT "task_states_task_fk" FOREIGN KEY ("workspace_id","task_id") REFERENCES "public"."tasks"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_states" ADD CONSTRAINT "task_states_state_fk" FOREIGN KEY ("workspace_id","state_id") REFERENCES "public"."workflow_states"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_states" ADD CONSTRAINT "workflow_states_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_states" ADD CONSTRAINT "workflow_states_team_fk" FOREIGN KEY ("workspace_id","team_id") REFERENCES "public"."teams"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_states" ADD CONSTRAINT "workflow_states_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_states_state_idx" ON "task_states" USING btree ("workspace_id","state_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_states_active_name_unique" ON "workflow_states" USING btree (coalesce("team_id", "project_id"),"category",lower("name")) WHERE "workflow_states"."archived_at" IS NULL;--> statement-breakpoint
CREATE INDEX "workflow_states_team_idx" ON "workflow_states" USING btree ("workspace_id","team_id");--> statement-breakpoint
CREATE INDEX "workflow_states_project_idx" ON "workflow_states" USING btree ("workspace_id","project_id");--> statement-breakpoint
CREATE TRIGGER "workflow_states_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "workflow_states"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();--> statement-breakpoint
CREATE TRIGGER "task_states_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "task_states"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
