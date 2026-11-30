CREATE TABLE "dashboards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"shared" boolean DEFAULT false NOT NULL,
	"widgets" text[] NOT NULL,
	"project_ids" uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dashboards_name_check" CHECK (char_length("dashboards"."name") BETWEEN 1 AND 80 AND btrim("dashboards"."name") <> ''),
	CONSTRAINT "dashboards_widgets_check" CHECK (cardinality("dashboards"."widgets") BETWEEN 1 AND 4 AND "dashboards"."widgets" <@ ARRAY['status','risk','budget','milestones']::text[]),
	CONSTRAINT "dashboards_projects_check" CHECK (cardinality("dashboards"."project_ids") <= 50)
);
--> statement-breakpoint
ALTER TABLE "dashboards" ADD CONSTRAINT "dashboards_owner_fk" FOREIGN KEY ("workspace_id","owner_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dashboards_workspace_idx" ON "dashboards" USING btree ("workspace_id");--> statement-breakpoint
CREATE TRIGGER "dashboards_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "dashboards"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
