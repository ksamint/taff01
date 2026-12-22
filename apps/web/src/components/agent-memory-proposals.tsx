"use client";

import "../styles/agent-memory.css";
import {
  type AgentProfile,
  type MemoryProposal,
  memoryProposalDecisionSchema,
  memoryProposalListSchema,
  memoryProposalScanSchema,
  memoryProposalSchema,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { useWorkspace } from "./app-shell";
import { Button } from "./ui/button";

const path = "/api/agent-memory/proposals";
type Action =
  | { decision: "scan" }
  | { decision: "approve"; id: string; body?: string }
  | { decision: "reject"; id: string };

export function MemoryProposals({
  data,
  taskTitle,
  when,
}: {
  data: AgentProfile;
  taskTitle: (id: string) => string;
  when: (iso: string) => string;
}) {
  const { t } = useTranslation();
  const { workspace, confirmed } = useWorkspace();
  const heading = useId();
  const client = useQueryClient();
  const agentId = data.member.id;
  const [draft, edit] = useState<{ id: string; body: string } | null>(null);
  // Keep private suggestions separate from the notes everyone may read.
  const key = [
    "agent-memory",
    agentId,
    "proposals",
    workspace.id,
    workspace.memberId,
  ];
  const proposals = useQuery({
    queryKey: key,
    enabled: confirmed,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      memoryProposalListSchema.parse(
        await request(`${path}?agentId=${agentId}`, {
          signal,
          cache: "no-store",
        }),
      ),
  });
  const change = useMutation({
    retry: false,
    mutationFn: async (input: Action) => {
      if (input.decision === "scan") {
        return memoryProposalListSchema.parse(
          await request(path, {
            method: "POST",
            body: JSON.stringify(memoryProposalScanSchema.parse({ agentId })),
          }),
        );
      }
      const { id, ...decision } = input;
      return memoryProposalSchema.parse(
        await request(`${path}/${id}/decision`, {
          method: "POST",
          body: JSON.stringify(memoryProposalDecisionSchema.parse(decision)),
        }),
      );
    },
    onSuccess: () => edit(null),
    onSettled: () =>
      client.invalidateQueries({ queryKey: ["agent-memory", agentId] }),
  });
  if (!confirmed) return null;
  const busy = change.isPending;
  const items = proposals.isSuccess ? proposals.data : [];
  const pending = items.filter((item) => item.status === "pending");
  const history = items.filter((item) => item.status !== "pending");
  const editing = pending.some((item) => item.id === draft?.id) ? draft : null;
  function result(item: MemoryProposal) {
    if (item.duplicate) return t("agentMemory.suggestions.duplicate");
    return t(
      item.status === "approved"
        ? "agentMemory.status.approved"
        : "agentMemory.suggestions.rejected",
    );
  }
  function row(item: MemoryProposal) {
    const run = data.runs.find((run) => run.id === item.runId);
    const pending = item.status === "pending";
    return (
      <li
        key={item.id}
        data-testid="proposal-row"
        data-run={item.runId}
        data-status={item.status}
      >
        <p className="section-hint">
          {t(`agentMemory.suggestions.${item.signal}`)} · {when(item.createdAt)}
          <br />
          {run && (
            <Link
              className="text-link"
              prefetch={false}
              href={`/tasks/${run.taskId}/review`}
            >
              {taskTitle(run.taskId)}
            </Link>
          )}{" "}
          {t("agentMemory.suggestions.source", {
            run: item.runId,
            version: item.runVersion,
          })}
        </p>
        {pending && editing?.id === item.id ? (
          <form
            className="agent-memory-edit"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy && editing.body.trim())
                change.mutate({
                  id: item.id,
                  decision: "approve",
                  body: editing.body,
                });
            }}
          >
            <textarea
              aria-label={t("agentMemory.edit")}
              maxLength={500}
              rows={3}
              value={editing.body}
              disabled={busy}
              onChange={(event) =>
                edit({ id: item.id, body: event.target.value })
              }
            />
            <div className="agent-memory-actions">
              <Button
                type="submit"
                data-testid="proposal-save"
                disabled={busy || !editing.body.trim()}
              >
                {t("agentMemory.saveApprove")}
              </Button>
              <Button
                type="button"
                className="button-quiet"
                disabled={busy}
                onClick={() => edit(null)}
              >
                {t("agentMemory.cancel")}
              </Button>
            </div>
          </form>
        ) : (
          <>
            <p>{item.body}</p>
            {pending ? (
              <div className="agent-memory-actions">
                <Button
                  type="button"
                  disabled={busy || !!editing}
                  onClick={() =>
                    change.mutate({ id: item.id, decision: "approve" })
                  }
                >
                  {t("agentMemory.approve")}
                </Button>
                <Button
                  type="button"
                  className="button-quiet"
                  data-testid="proposal-edit"
                  disabled={busy || !!editing}
                  onClick={() => edit({ id: item.id, body: item.body })}
                >
                  {t("agentMemory.edit")}
                </Button>
                <Button
                  type="button"
                  className="button-quiet"
                  disabled={busy || !!editing}
                  onClick={() =>
                    change.mutate({ id: item.id, decision: "reject" })
                  }
                >
                  {t("agentMemory.suggestions.reject")}
                </Button>
              </div>
            ) : (
              <span className="agent-memory-status">
                {result(item)}
                {item.decidedAt && ` · ${when(item.decidedAt)}`}
              </span>
            )}
          </>
        )}
      </li>
    );
  }
  return (
    <section
      className="agent-profile-section agent-memory"
      aria-labelledby={heading}
      data-testid="memory-proposals"
    >
      <h2 id={heading}>{t("agentMemory.suggestions.title")}</h2>
      <p className="section-hint">{t("agentMemory.suggestions.hint")}</p>
      <div className="agent-memory-actions">
        {proposals.isError && (
          <Button
            type="button"
            disabled={proposals.isFetching}
            onClick={() => void proposals.refetch()}
          >
            {t("retry")}
          </Button>
        )}
        <Button
          type="button"
          data-testid="proposal-scan"
          disabled={busy || !!editing || !proposals.isSuccess}
          onClick={() => change.mutate({ decision: "scan" })}
        >
          {t("agentMemory.suggestions.scan")}
        </Button>
      </div>
      {(proposals.error || change.error) && (
        <p className="alert" role="alert">
          {t(errorKey(proposals.error ?? change.error))}
        </p>
      )}
      <p className="section-hint" role="status">
        {busy || proposals.isPending
          ? t("working")
          : proposals.isSuccess && change.data && !Array.isArray(change.data)
            ? result(change.data)
            : proposals.isSuccess && !pending.length
              ? t("agentMemory.suggestions.empty")
              : null}
      </p>
      <ul className="agent-memory-list">{pending.map(row)}</ul>
      {history.length > 0 && (
        <details>
          <summary>
            {t("agentMemory.suggestions.history")} ({history.length})
          </summary>
          <ul className="agent-memory-list">{history.map(row)}</ul>
        </details>
      )}
    </section>
  );
}
