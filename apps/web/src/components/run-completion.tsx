"use client";

import {
  type AgentProfile,
  type CompletionEvidence,
  completionEvidenceSchema,
  completionHistorySchema,
  completionOutcomeSchema,
  type RetrospectiveInput,
  retrospectiveSchema,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { currentSession } from "../lib/session-cache";
import { useWorkspace } from "./app-shell";
import { Button } from "./ui/button";
import { Label } from "./ui/label";

function useEvidenceScope() {
  const { workspace, me } = useWorkspace();
  const client = useQueryClient();
  return {
    queryKey: ["run-reviews", workspace.id, me.user.id],
    enabled: currentSession(client)?.confirmed !== false,
    retry: false,
    staleTime: 0,
  };
}

function LaterReview({ evidence }: { evidence: CompletionEvidence }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const scope = useEvidenceScope();
  const reasonId = useId();
  const decisionId = useId();
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: async (input: RetrospectiveInput) =>
      completionEvidenceSchema.parse(
        await request(`/api/run-reviews/${evidence.runId}/retrospectives`, {
          method: "POST",
          body: JSON.stringify(input),
        }),
      ),
    onSettled: () => client.invalidateQueries({ queryKey: scope.queryKey }),
  });
  return (
    <details className="agent-profile-disclosure">
      <summary>{t("completion.record")}</summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const input = retrospectiveSchema.safeParse({
            version: evidence.version,
            decision: data.get("decision"),
            reason,
          });
          if (input.success && scope.enabled && !save.isPending)
            save.mutate(input.data);
        }}
      >
        <p className="field-hint">{t("completion.explanation")}</p>
        <div className="field">
          <Label htmlFor={decisionId}>{t("completion.decision")}</Label>
          <select id={decisionId} name="decision" required defaultValue="">
            <option value="" disabled>
              {t("completion.choose")}
            </option>
            <option value="approve">{t("completion.approve")}</option>
            <option value="request_changes">
              {t("completion.request_changes")}
            </option>
          </select>
        </div>
        <div className="field">
          <Label htmlFor={reasonId}>{t("completion.reason")}</Label>
          <textarea
            id={reasonId}
            className="input"
            rows={3}
            maxLength={1000}
            required
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        {save.isError && (
          <p role="alert" className="alert">
            {t(errorKey(save.error))}
          </p>
        )}
        <Button
          type="submit"
          disabled={!scope.enabled || !reason.trim() || save.isPending}
        >
          {t(save.isPending ? "working" : "completion.record")}
        </Button>
      </form>
    </details>
  );
}

function Evidence({ evidence }: { evidence: CompletionEvidence }) {
  const { t } = useTranslation();
  return (
    <div>
      <strong>{t(`completion.${evidence.outcome}`)}</strong>
      {evidence.retrospective && (
        <p className="field-hint">
          {t(`completion.later.${evidence.retrospective}`)}
        </p>
      )}
      {evidence.canReview && <LaterReview evidence={evidence} />}
    </div>
  );
}

export function RunCompletion({ runId }: { runId: string }) {
  const { t } = useTranslation();
  const scope = useEvidenceScope();
  const query = useQuery({
    ...scope,
    queryKey: [...scope.queryKey, "run", runId],
    queryFn: async () =>
      completionEvidenceSchema.parse(
        await request(`/api/run-reviews/${runId}/completion-evidence`),
      ),
  });
  if (query.isError)
    return (
      <p className="alert" role="alert">
        {t(errorKey(query.error))}
      </p>
    );
  return query.data ? <Evidence key={runId} evidence={query.data} /> : null;
}

export function RunHistory({
  data,
  taskTitle,
  when,
}: {
  data: AgentProfile;
  taskTitle: (id: string) => string;
  when: (iso: string) => string;
}) {
  const { t } = useTranslation();
  const scope = useEvidenceScope();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("all");
  const filterId = useId();
  const hasCompleted = data.runs.some((run) => run.status === "completed");
  const history = useQuery({
    ...scope,
    queryKey: [...scope.queryKey, "agent", data.member.id],
    enabled: scope.enabled && open && hasCompleted,
    queryFn: async () =>
      completionHistorySchema.parse(
        await request(`/api/run-reviews?agentId=${data.member.id}`),
      ),
  });
  const evidence = new Map(history.data?.map((item) => [item.runId, item]));
  const runs = data.runs.filter(
    (run) => filter === "all" || evidence.get(run.id)?.outcome === filter,
  );
  return (
    <details
      className="agent-profile-disclosure"
      data-testid="agent-run-history"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{t("agentProfile.runHistory")}</summary>
      {history.isError && (
        <p className="alert" role="alert">
          {t(errorKey(history.error))}
        </p>
      )}
      {hasCompleted && (
        <div className="field">
          <Label htmlFor={filterId}>{t("completion.filter")}</Label>
          <select
            id={filterId}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            disabled={!history.data}
          >
            <option value="all">{t("completion.all")}</option>
            {completionOutcomeSchema.options.map((outcome) => (
              <option key={outcome} value={outcome}>
                {t(`completion.${outcome}`)}
              </option>
            ))}
          </select>
        </div>
      )}
      {runs.length === 0 ? (
        <p className="section-hint">
          {t(data.runs.length ? "completion.noMatches" : "agentProfile.noRuns")}
        </p>
      ) : (
        <ul className="history-list">
          {runs.map((run) => {
            const item = evidence.get(run.id);
            return (
              <li key={run.id}>
                <Link className="text-link" href={`/tasks/${run.taskId}`}>
                  {taskTitle(run.taskId)}
                </Link>
                {item ? (
                  <Evidence evidence={item} />
                ) : (
                  <span>{t(`run.status.${run.status}`)}</span>
                )}
                <time dateTime={run.startedAt}>{when(run.startedAt)}</time>
              </li>
            );
          })}
        </ul>
      )}
    </details>
  );
}
