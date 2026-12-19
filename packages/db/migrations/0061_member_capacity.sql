CREATE TABLE "member_capacity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"week_start_date" date NOT NULL,
	"available_hours" numeric(5, 2) NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_capacity_week_unique" UNIQUE("member_id","week_start_date"),
	CONSTRAINT "member_capacity_hours_check" CHECK ("member_capacity"."available_hours" BETWEEN 0 AND 168),
	CONSTRAINT "member_capacity_monday_check" CHECK (extract(isodow from "member_capacity"."week_start_date") = 1),
	CONSTRAINT "member_capacity_version_check" CHECK ("member_capacity"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "member_capacity" ADD CONSTRAINT "member_capacity_member_fk" FOREIGN KEY ("workspace_id","member_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "member_capacity_workspace_week_idx" ON "member_capacity" USING btree ("workspace_id","week_start_date");--> statement-breakpoint
CREATE TRIGGER "member_capacity_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "member_capacity"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
