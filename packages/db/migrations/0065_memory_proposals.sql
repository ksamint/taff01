CREATE TABLE "agent_memory_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"run_version" integer NOT NULL,
	"signal" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"memory_id" uuid,
	"duplicate" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	CONSTRAINT "memory_proposal_version" UNIQUE("workspace_id","run_id","run_version"),
	CONSTRAINT "memory_proposal_lesson" UNIQUE("workspace_id","agent_id","signal"),
	CONSTRAINT "memory_proposal_signal" CHECK ("agent_memory_proposals"."signal" IN ('accepted','corrected') AND "agent_memory_proposals"."run_version" > 0),
	CONSTRAINT "memory_proposal_decision" CHECK (
       ("agent_memory_proposals"."status"='pending' AND "agent_memory_proposals"."decided_by" IS NULL AND "agent_memory_proposals"."decided_at" IS NULL OR
        "agent_memory_proposals"."status" IN ('approved','rejected') AND "agent_memory_proposals"."decided_by" IS NOT NULL AND "agent_memory_proposals"."decided_at" IS NOT NULL)
       AND ("agent_memory_proposals"."status"='approved' OR ("agent_memory_proposals"."memory_id" IS NULL AND NOT "agent_memory_proposals"."duplicate")))
);
--> statement-breakpoint
ALTER TABLE "agent_memory_proposals" ADD CONSTRAINT "agent_memory_proposals_memory_id_agent_memories_id_fk" FOREIGN KEY ("memory_id") REFERENCES "public"."agent_memories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memory_proposals" ADD CONSTRAINT "memory_proposal_run_fk" FOREIGN KEY ("workspace_id","run_id") REFERENCES "public"."runs"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memory_proposals" ADD CONSTRAINT "memory_proposal_agent_fk" FOREIGN KEY ("workspace_id","agent_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memory_proposals" ADD CONSTRAINT "memory_proposal_reviewer_fk" FOREIGN KEY ("workspace_id","decided_by") REFERENCES "public"."members"("workspace_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TRIGGER "agent_memory_proposals_audit_change" AFTER INSERT OR UPDATE OR DELETE ON "agent_memory_proposals" FOR EACH ROW EXECUTE FUNCTION taff_audit_change();
