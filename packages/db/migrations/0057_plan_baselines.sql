CREATE TABLE "plan_baseline_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"baseline_id" uuid NOT NULL,
	"item_kind" text NOT NULL,
	"source_id" uuid NOT NULL,
	"label" text NOT NULL,
	"start_date" date,
	"finish_date" date,
	"position" integer NOT NULL,
	CONSTRAINT "plan_baseline_items_kind_check" CHECK ("plan_baseline_items"."item_kind" IN ('task', 'milestone')),
	CONSTRAINT "plan_baseline_items_label_check" CHECK (char_length("plan_baseline_items"."label") BETWEEN 1 AND 500),
	CONSTRAINT "plan_baseline_items_dates_check" CHECK (num_nulls("plan_baseline_items"."start_date", "plan_baseline_items"."finish_date") IN (0, 2) AND ("plan_baseline_items"."start_date" IS NULL OR "plan_baseline_items"."start_date" <= "plan_baseline_items"."finish_date")),
	CONSTRAINT "plan_baseline_items_position_check" CHECK ("plan_baseline_items"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "plan_baselines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"time_zone" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_baselines_workspace_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "plan_baselines_name_check" CHECK (char_length("plan_baselines"."name") BETWEEN 1 AND 80 AND btrim("plan_baselines"."name") <> ''),
	CONSTRAINT "plan_baselines_time_zone_check" CHECK (length("plan_baselines"."time_zone") BETWEEN 1 AND 100)
);
--> statement-breakpoint
ALTER TABLE "plan_baseline_items" ADD CONSTRAINT "plan_baseline_items_baseline_fk" FOREIGN KEY ("workspace_id","baseline_id") REFERENCES "public"."plan_baselines"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_baselines" ADD CONSTRAINT "plan_baselines_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "plan_baseline_items_source_unique" ON "plan_baseline_items" USING btree ("baseline_id","item_kind","source_id");--> statement-breakpoint
CREATE INDEX "plan_baseline_items_baseline_idx" ON "plan_baseline_items" USING btree ("baseline_id","position");--> statement-breakpoint
CREATE INDEX "plan_baselines_project_idx" ON "plan_baselines" USING btree ("project_id","created_at");--> statement-breakpoint
ALTER TABLE "plan_baselines" ADD CONSTRAINT "plan_baselines_creator_fk" FOREIGN KEY ("workspace_id","created_by") REFERENCES "public"."members"("workspace_id","id") ON DELETE SET NULL ("created_by") ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER "plan_baselines_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "plan_baselines"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
