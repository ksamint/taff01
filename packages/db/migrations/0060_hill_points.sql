CREATE TABLE "hill_points" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_phase_id" uuid,
	"task_id" uuid,
	"position" integer NOT NULL,
	"moved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hill_points_workspace_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "hill_points_target_check" CHECK (num_nonnulls("hill_points"."project_phase_id", "hill_points"."task_id") = 1),
	CONSTRAINT "hill_points_position_check" CHECK ("hill_points"."position" BETWEEN 0 AND 100)
);
--> statement-breakpoint
ALTER TABLE "hill_points" ADD CONSTRAINT "hill_points_project_phase_id_project_phases_id_fk" FOREIGN KEY ("project_phase_id") REFERENCES "public"."project_phases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hill_points" ADD CONSTRAINT "hill_points_task_fk" FOREIGN KEY ("workspace_id","task_id") REFERENCES "public"."tasks"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hill_points_phase_idx" ON "hill_points" USING btree ("project_phase_id","created_at");--> statement-breakpoint
CREATE INDEX "hill_points_task_idx" ON "hill_points" USING btree ("workspace_id","task_id","created_at");--> statement-breakpoint
CREATE TRIGGER "hill_points_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "hill_points"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
