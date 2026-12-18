CREATE TABLE "field_definitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"target_kind" text NOT NULL,
	"name" text NOT NULL,
	"value_type" text NOT NULL,
	"choices" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "field_definitions_workspace_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "field_definitions_target_check" CHECK ("field_definitions"."target_kind" IN ('task', 'project')),
	CONSTRAINT "field_definitions_type_check" CHECK ("field_definitions"."value_type" IN ('text', 'number', 'date', 'choice', 'person', 'boolean')),
	CONSTRAINT "field_definitions_name_check" CHECK (char_length("field_definitions"."name") BETWEEN 1 AND 60 AND btrim("field_definitions"."name") <> ''),
	CONSTRAINT "field_definitions_choices_check" CHECK (jsonb_typeof("field_definitions"."choices") = 'array' AND jsonb_array_length("field_definitions"."choices") <= 50),
	CONSTRAINT "field_definitions_version_check" CHECK ("field_definitions"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "field_values" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"definition_id" uuid NOT NULL,
	"task_id" uuid,
	"project_id" uuid,
	"value" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "field_values_target_check" CHECK (num_nonnulls("field_values"."task_id", "field_values"."project_id") = 1),
	CONSTRAINT "field_values_version_check" CHECK ("field_values"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "field_definitions" ADD CONSTRAINT "field_definitions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_values" ADD CONSTRAINT "field_values_definition_fk" FOREIGN KEY ("workspace_id","definition_id") REFERENCES "public"."field_definitions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_values" ADD CONSTRAINT "field_values_task_fk" FOREIGN KEY ("workspace_id","task_id") REFERENCES "public"."tasks"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_values" ADD CONSTRAINT "field_values_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "field_definitions_active_name_unique" ON "field_definitions" USING btree ("workspace_id","target_kind",lower("name")) WHERE "field_definitions"."archived_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "field_values_task_unique" ON "field_values" USING btree ("definition_id","task_id") WHERE "field_values"."task_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "field_values_project_unique" ON "field_values" USING btree ("definition_id","project_id") WHERE "field_values"."project_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "field_values_task_idx" ON "field_values" USING btree ("workspace_id","task_id");--> statement-breakpoint
CREATE INDEX "field_values_project_idx" ON "field_values" USING btree ("workspace_id","project_id");--> statement-breakpoint
CREATE TRIGGER "field_definitions_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "field_definitions"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();--> statement-breakpoint
CREATE TRIGGER "field_values_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "field_values"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
