CREATE TABLE "goal_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"goal_id" uuid NOT NULL,
	"collection_id" uuid,
	"project_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goal_links_target_check" CHECK (num_nonnulls("goal_links"."collection_id", "goal_links"."project_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "goal_updates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"goal_id" uuid NOT NULL,
	"member_id" uuid,
	"value" double precision NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goal_updates_value_check" CHECK (abs("goal_updates"."value") <= 1e12),
	CONSTRAINT "goal_updates_note_check" CHECK (char_length("goal_updates"."note") <= 280)
);
--> statement-breakpoint
CREATE TABLE "goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"owner_member_id" uuid,
	"name" text NOT NULL,
	"unit" text DEFAULT '' NOT NULL,
	"start_value" double precision NOT NULL,
	"target_value" double precision NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goals_workspace_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "goals_name_check" CHECK (char_length("goals"."name") BETWEEN 1 AND 120 AND btrim("goals"."name") <> ''),
	CONSTRAINT "goals_unit_check" CHECK (char_length("goals"."unit") <= 24),
	CONSTRAINT "goals_values_check" CHECK ("goals"."start_value" <> "goals"."target_value" AND abs("goals"."start_value") <= 1e12 AND abs("goals"."target_value") <= 1e12),
	CONSTRAINT "goals_version_check" CHECK ("goals"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "goal_links" ADD CONSTRAINT "goal_links_goal_fk" FOREIGN KEY ("workspace_id","goal_id") REFERENCES "public"."goals"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_links" ADD CONSTRAINT "goal_links_collection_fk" FOREIGN KEY ("workspace_id","collection_id") REFERENCES "public"."collections"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_links" ADD CONSTRAINT "goal_links_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_updates" ADD CONSTRAINT "goal_updates_goal_fk" FOREIGN KEY ("workspace_id","goal_id") REFERENCES "public"."goals"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "goal_links_collection_unique" ON "goal_links" USING btree ("goal_id","collection_id") WHERE "goal_links"."collection_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "goal_links_project_unique" ON "goal_links" USING btree ("goal_id","project_id") WHERE "goal_links"."project_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "goal_links_collection_idx" ON "goal_links" USING btree ("workspace_id","collection_id");--> statement-breakpoint
CREATE INDEX "goal_links_project_idx" ON "goal_links" USING btree ("workspace_id","project_id");--> statement-breakpoint
CREATE INDEX "goal_updates_goal_idx" ON "goal_updates" USING btree ("goal_id","created_at");--> statement-breakpoint
CREATE INDEX "goals_owner_idx" ON "goals" USING btree ("workspace_id","owner_member_id");--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_owner_fk" FOREIGN KEY ("workspace_id","owner_member_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE SET NULL ("owner_member_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_updates" ADD CONSTRAINT "goal_updates_member_fk" FOREIGN KEY ("workspace_id","member_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE SET NULL ("member_id") ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER "goals_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "goals"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();--> statement-breakpoint
CREATE TRIGGER "goal_links_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "goal_links"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();--> statement-breakpoint
CREATE TRIGGER "goal_updates_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "goal_updates"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
