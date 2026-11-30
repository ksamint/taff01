CREATE TABLE "agent_memories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"body" text NOT NULL,
	"status" text NOT NULL,
	"proposed_by" uuid NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_memories_body_check" CHECK (char_length("agent_memories"."body") BETWEEN 1 AND 500 AND btrim("agent_memories"."body") <> ''),
	CONSTRAINT "agent_memories_status_check" CHECK ("agent_memories"."status" IN ('proposed', 'approved')),
	CONSTRAINT "agent_memories_approval_check" CHECK (("agent_memories"."status" = 'approved') = ("agent_memories"."approved_by" IS NOT NULL AND "agent_memories"."approved_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "agent_memories" ADD CONSTRAINT "agent_memories_agent_fk" FOREIGN KEY ("workspace_id","agent_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memories" ADD CONSTRAINT "agent_memories_proposer_fk" FOREIGN KEY ("workspace_id","proposed_by") REFERENCES "public"."members"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_memories_agent_idx" ON "agent_memories" USING btree ("workspace_id","agent_id","status");--> statement-breakpoint
CREATE TRIGGER "agent_memories_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "agent_memories"
FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
