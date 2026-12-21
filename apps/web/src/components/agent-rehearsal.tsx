"use client";

import {
  type Rehearsal,
  type RehearsalCommand,
  rehearsalSchema,
} from "@taff/schemas";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, errorKey, request } from "../lib/api";
import { Button } from "./ui/button";

// This scenario has its own synthetic data. Keep the current run on tab changes
// and reconcile uncertainty against its id before offering any further action.
export function AgentRehearsal({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const [current, setRun] = useState<Rehearsal>();
  const latest = useQuery({
    queryKey: ["latest-agent-rehearsal", workspaceId],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const data = await request(
        `/api/agent-operations/rehearsals?workspaceId=${workspaceId}`,
        { signal, cache: "no-store" },
      );
      return data === null ? null : rehearsalSchema.parse(data);
    },
  });
  const run = current ?? latest.data;
  const call = useMutation({
    mutationFn: async ({
      command,
      id,
      version,
    }: {
      command: RehearsalCommand;
      id: string;
      version: number;
    }) =>
      rehearsalSchema.parse(
        await request("/api/agent-operations/rehearsals", {
          method: "POST",
          body: JSON.stringify({ workspaceId, command, id, version }),
        }),
      ),
    onSuccess: setRun,
    retry: false,
  });
  const amount = new Intl.NumberFormat(i18n.language, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 6,
  });
  const terminal = run?.status === "completed" || run?.status === "cancelled";
  const missing = call.error instanceof ApiError && call.error.status === 404;
  function action(command: RehearsalCommand) {
    return (
      <Button
        key={command}
        type="button"
        disabled={call.isPending}
        className={
          command === "start" || command === "claim" ? "button-primary" : ""
        }
        onClick={() => {
          if (command === "start") {
            call.mutate({ id: crypto.randomUUID(), command, version: 0 });
          } else if (command === "read" && call.variables) {
            call.mutate({ ...call.variables, command });
          } else if (run) {
            call.mutate({ id: run.id, version: run.version, command });
          }
        }}
      >
        {t(`agentOperations.rehearsal.actions.${command}`)}
      </Button>
    );
  }
  return (
    <section className="teams-detail">
      <p className="section-hint">{t("agentOperations.rehearsal.hint")}</p>
      {run && (
        <>
          <h3 data-testid="rehearsal-status" role="status">
            {t(`agentOperations.rehearsal.states.${run.status}`)}
          </h3>
          <dl className="collections-rollup">
            <div>
              <dt>{t("agentOperations.executors")}</dt>
              <dd data-testid="rehearsal-executor">
                {run.executor ? t(`agentOperations.${run.executor}`) : "—"}
              </dd>
            </div>
            <div>
              <dt>{t("agentOperations.rehearsal.attempt")}</dt>
              <dd>{run.attempt.toLocaleString(i18n.language)}</dd>
            </div>
            <div>
              <dt>{t("agentOperations.rehearsal.reserved")}</dt>
              <dd>{amount.format(run.reservedMicros / 1_000_000)}</dd>
            </div>
            <div>
              <dt>{t("agentOperations.rehearsal.spent")}</dt>
              <dd>{amount.format(run.spentMicros / 1_000_000)}</dd>
            </div>
          </dl>
        </>
      )}
      {call.isError && (
        <p className="alert" role="alert">
          {t(errorKey(call.error))}
        </p>
      )}
      <div className="teams-actions">
        {latest.isPending ? (
          <p role="status">{t("working")}</p>
        ) : latest.isError ? (
          <p role="alert">{t(errorKey(latest.error))}</p>
        ) : call.isError && !missing ? (
          action("read")
        ) : !run || terminal || missing ? (
          action("start")
        ) : (
          run.actions.map(action)
        )}
      </div>
    </section>
  );
}
