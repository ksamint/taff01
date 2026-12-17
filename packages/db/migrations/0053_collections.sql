CREATE TABLE "collection_projects" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"collection_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "collection_projects_pk" PRIMARY KEY("collection_id","project_id"),
	CONSTRAINT "collection_projects_id_unique" UNIQUE("id")
);
--> statement-breakpoint
CREATE TABLE "collections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"parent_id" uuid,
	"lead_member_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "collections_workspace_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "collections_kind_check" CHECK ("collections"."kind" IN ('initiative', 'portfolio')),
	CONSTRAINT "collections_name_check" CHECK (char_length("collections"."name") BETWEEN 1 AND 80 AND btrim("collections"."name") <> ''),
	CONSTRAINT "collections_parent_check" CHECK ("collections"."parent_id" <> "collections"."id"),
	CONSTRAINT "collections_version_check" CHECK ("collections"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "collection_projects" ADD CONSTRAINT "collection_projects_collection_fk" FOREIGN KEY ("workspace_id","collection_id") REFERENCES "public"."collections"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_projects" ADD CONSTRAINT "collection_projects_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collections" ADD CONSTRAINT "collections_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collections" ADD CONSTRAINT "collections_parent_fk" FOREIGN KEY ("workspace_id","parent_id") REFERENCES "public"."collections"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "collection_projects_project_idx" ON "collection_projects" USING btree ("workspace_id","project_id");--> statement-breakpoint
CREATE INDEX "collections_parent_idx" ON "collections" USING btree ("workspace_id","parent_id");--> statement-breakpoint
ALTER TABLE "collections" ADD CONSTRAINT "collections_lead_fk" FOREIGN KEY ("workspace_id","lead_member_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE SET NULL ("lead_member_id") ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER "collections_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "collections"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();--> statement-breakpoint
CREATE TRIGGER "collection_projects_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "collection_projects"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
