CREATE TABLE "project_teams" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid PRIMARY KEY NOT NULL,
	"team_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_teams_id_unique" UNIQUE("id")
);
--> statement-breakpoint
CREATE TABLE "team_members" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_members_pk" PRIMARY KEY("team_id","member_id"),
	CONSTRAINT "team_members_id_unique" UNIQUE("id")
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"lead_member_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teams_workspace_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "teams_name_check" CHECK (char_length("teams"."name") BETWEEN 1 AND 80 AND btrim("teams"."name") <> ''),
	CONSTRAINT "teams_version_check" CHECK ("teams"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "project_teams" ADD CONSTRAINT "project_teams_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_teams" ADD CONSTRAINT "project_teams_team_fk" FOREIGN KEY ("workspace_id","team_id") REFERENCES "public"."teams"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_team_fk" FOREIGN KEY ("workspace_id","team_id") REFERENCES "public"."teams"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_member_fk" FOREIGN KEY ("workspace_id","member_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_teams_team_idx" ON "project_teams" USING btree ("workspace_id","team_id");--> statement-breakpoint
CREATE INDEX "team_members_member_idx" ON "team_members" USING btree ("workspace_id","member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "teams_workspace_name_idx" ON "teams" USING btree ("workspace_id",lower("name")) WHERE "teams"."archived_at" IS NULL;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_lead_fk" FOREIGN KEY ("id","lead_member_id") REFERENCES "public"."team_members"("team_id","member_id") ON DELETE SET NULL ("lead_member_id") ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER "teams_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "teams"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();--> statement-breakpoint
CREATE TRIGGER "team_members_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "team_members"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();--> statement-breakpoint
CREATE TRIGGER "project_teams_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "project_teams"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
