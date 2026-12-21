CREATE TABLE "scenario_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"scenario_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"item_kind" text NOT NULL,
	"item_id" uuid NOT NULL,
	"operation" text NOT NULL,
	"before_version" integer,
	"payload" jsonb NOT NULL,
	CONSTRAINT "scenario_changes_kind_check" CHECK ("scenario_changes"."item_kind" IN ('task','dependency')),
	CONSTRAINT "scenario_changes_operation_check" CHECK ("scenario_changes"."operation" IN ('set','remove'))
);
--> statement-breakpoint
CREATE TABLE "scenarios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_by" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "scenarios_workspace_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "scenarios_name_check" CHECK (length(btrim("scenarios"."name")) > 0)
);
--> statement-breakpoint
ALTER TABLE "scenario_changes" ADD CONSTRAINT "scenario_changes_scenario_fk" FOREIGN KEY ("workspace_id","scenario_id") REFERENCES "public"."scenarios"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scenarios" ADD CONSTRAINT "scenarios_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scenarios" ADD CONSTRAINT "scenarios_creator_fk" FOREIGN KEY ("workspace_id","created_by") REFERENCES "public"."members"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "scenario_changes_scenario_idx" ON "scenario_changes" USING btree ("workspace_id","scenario_id");--> statement-breakpoint
CREATE INDEX "scenarios_project_idx" ON "scenarios" USING btree ("workspace_id","project_id");
--> statement-breakpoint
CREATE TRIGGER "scenarios_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "scenarios"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
--> statement-breakpoint
CREATE TRIGGER "scenario_changes_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "scenario_changes"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
