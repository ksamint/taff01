CREATE TABLE "appetites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"phase_id" uuid,
	"days" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "appetites_workspace_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "appetites_days_check" CHECK ("appetites"."days" BETWEEN 1 AND 1000),
	CONSTRAINT "appetites_version_check" CHECK ("appetites"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "task_scope" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"appetite_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"importance" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_scope_pk" PRIMARY KEY("appetite_id","task_id"),
	CONSTRAINT "task_scope_id_unique" UNIQUE("id"),
	CONSTRAINT "task_scope_importance_check" CHECK ("task_scope"."importance" IN ('must', 'nice')),
	CONSTRAINT "task_scope_version_check" CHECK ("task_scope"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "appetites" ADD CONSTRAINT "appetites_phase_id_project_phases_id_fk" FOREIGN KEY ("phase_id") REFERENCES "public"."project_phases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appetites" ADD CONSTRAINT "appetites_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_scope" ADD CONSTRAINT "task_scope_appetite_fk" FOREIGN KEY ("workspace_id","appetite_id") REFERENCES "public"."appetites"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_scope" ADD CONSTRAINT "task_scope_task_fk" FOREIGN KEY ("workspace_id","task_id") REFERENCES "public"."tasks"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "appetites_project_unique" ON "appetites" USING btree ("project_id") WHERE "appetites"."phase_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "appetites_phase_unique" ON "appetites" USING btree ("phase_id") WHERE "appetites"."phase_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "task_scope_task_idx" ON "task_scope" USING btree ("workspace_id","task_id");--> statement-breakpoint
CREATE TRIGGER "appetites_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "appetites"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();--> statement-breakpoint
CREATE TRIGGER "task_scope_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "task_scope"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
