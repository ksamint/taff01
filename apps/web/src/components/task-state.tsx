"use client";

// A task's named state (plan 0005 E2, spec workflow.md WF-2). It offers the
// active states of the task's current status that apply to its project; a
// state from another status is never shown. The person who may edit the task
// picks one; the server checks the choice again.
import "../styles/field-values.css";

import { type StateCategory, taskStateSchema } from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { currentSession } from "../lib/session-cache";

export function TaskStatePicker({
  taskId,
  status,
}: {
  taskId: string;
  status: StateCategory;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const id = useId();
  const path = `/api/workflow-states/tasks/${encodeURIComponent(taskId)}`;
  const query = useQuery({
    queryKey: ["task-state", taskId, status] as const,
    enabled: currentSession(client)?.confirmed !== false,
    retry: false,
    queryFn: async () => taskStateSchema.parse(await request(path)),
  });
  const save = useMutation({
    mutationFn: async (stateId: string) =>
      stateId
        ? taskStateSchema.parse(
            await request(path, {
              method: "PUT",
              body: JSON.stringify({ stateId }),
            }),
          )
        : request(path, { method: "DELETE" }),
    onSettled: () =>
      client.invalidateQueries({ queryKey: ["task-state", taskId] }),
  });
  const data = query.data;
  // Hidden while the server and the task view disagree on the status.
  if (!data || data.category !== status || data.states.length === 0)
    return null;
  const current = data.states.find((state) => state.id === data.stateId);
  return (
    <dl className="field-values" data-testid="task-state">
      <div className="field-values-row">
        <dt>
          <label htmlFor={data.canSet ? id : undefined}>
            {t("states.taskLabel", { status: t(`status.${status}`) })}
          </label>
        </dt>
        <dd>
          {data.canSet ? (
            <select
              id={id}
              data-testid="task-state-select"
              value={current?.id ?? ""}
              disabled={save.isPending}
              onChange={(event) => save.mutate(event.target.value)}
            >
              <option value="">{t("states.unset")}</option>
              {data.states.map((state) => (
                <option key={state.id} value={state.id}>
                  {state.name}
                </option>
              ))}
            </select>
          ) : (
            <span data-testid="task-state-shown">
              {current?.name ?? t("states.unset")}
            </span>
          )}
          {save.isError && (
            <span className="alert" role="alert">
              {t(errorKey(save.error))}
            </span>
          )}
        </dd>
      </div>
    </dl>
  );
}
