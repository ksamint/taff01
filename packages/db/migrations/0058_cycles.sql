CREATE TABLE "cycle_tasks" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cycle_tasks_pk" PRIMARY KEY("cycle_id","task_id"),
	CONSTRAINT "cycle_tasks_id_unique" UNIQUE("id")
);
--> statement-breakpoint
CREATE TABLE "cycles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"name" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"closed_at" timestamp with time zone,
	"carried_to_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cycles_workspace_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "cycles_name_check" CHECK (char_length("cycles"."name") BETWEEN 1 AND 80 AND btrim("cycles"."name") <> ''),
	CONSTRAINT "cycles_dates_check" CHECK ("cycles"."start_date" <= "cycles"."end_date"),
	CONSTRAINT "cycles_carried_check" CHECK ("cycles"."carried_to_id" IS NULL OR ("cycles"."closed_at" IS NOT NULL AND "cycles"."carried_to_id" <> "cycles"."id")),
	CONSTRAINT "cycles_version_check" CHECK ("cycles"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "cycle_tasks" ADD CONSTRAINT "cycle_tasks_cycle_fk" FOREIGN KEY ("workspace_id","cycle_id") REFERENCES "public"."cycles"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycle_tasks" ADD CONSTRAINT "cycle_tasks_task_fk" FOREIGN KEY ("workspace_id","task_id") REFERENCES "public"."tasks"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycles" ADD CONSTRAINT "cycles_team_fk" FOREIGN KEY ("workspace_id","team_id") REFERENCES "public"."teams"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cycle_tasks_task_idx" ON "cycle_tasks" USING btree ("workspace_id","task_id");--> statement-breakpoint
CREATE INDEX "cycles_team_idx" ON "cycles" USING btree ("workspace_id","team_id","start_date");--> statement-breakpoint
ALTER TABLE "cycles" ADD CONSTRAINT "cycles_carried_to_fk" FOREIGN KEY ("workspace_id","carried_to_id") REFERENCES "public"."cycles"("workspace_id","id") ON DELETE SET NULL ("carried_to_id") ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER "cycles_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "cycles"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();--> statement-breakpoint
CREATE TRIGGER "cycle_tasks_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "cycle_tasks"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
