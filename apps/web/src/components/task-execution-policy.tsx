"use client";

import {
  saveTaskExecutionPolicySchema,
  type Task,
  type TaskExecutionDraft,
  taskExecutionPolicySchema,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { Button } from "./ui/button";

export function TaskExecutionPolicy({ task }: { task: Task }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <details
      className="agent-profile-disclosure"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{t("taskExecution.title")}</summary>
      <p className="field-hint">{t("taskExecution.preview")}</p>
      {open && <OwnerDraft task={task} />}
    </details>
  );
}

function OwnerDraft({ task }: { task: Task }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const path = `/api/tasks/${task.id}/execution-policy`;
  const queryKey = [
    "task-execution-policy",
    task.workspaceId,
    task.id,
    task.ownerId,
    task.version,
  ];
  const query = useQuery({
    queryKey,
    queryFn: async () => taskExecutionPolicySchema.parse(await request(path)),
    retry: false,
    staleTime: 0,
  });
  const save = useMutation({
    mutationFn: async ({
      data,
      ids,
    }: {
      data: TaskExecutionDraft;
      ids: string[];
    }) => {
      const body = saveTaskExecutionPolicySchema.parse({
        workspaceId: data.workspaceId,
        agentId: data.agentId,
        taskVersion: data.taskVersion,
        version: data.version,
        policyVersion: data.policyVersion,
        registryVersion: data.registryVersion,
        executorIds: ids,
      });
      return taskExecutionPolicySchema.parse(
        await request(path, { method: "PUT", body: JSON.stringify(body) }),
      );
    },
    onSuccess: (data) => client.setQueryData(queryKey, data),
    onError: () => client.invalidateQueries({ queryKey }),
  });
  if (query.isPending) return <p className="field-hint">{t("loading")}</p>;
  if (query.isError)
    return (
      <p className="alert" role="alert">
        {t(errorKey(query.error))}
      </p>
    );
  const data = query.data;
  if (
    data.workspaceId !== task.workspaceId ||
    data.taskId !== task.id ||
    data.agentId !== task.workerId ||
    data.taskVersion !== task.version
  )
    return (
      <p className="alert" role="alert">
        {t("taskExecution.reload")}
      </p>
    );
  return (
    <>
      {data.stale && <p role="alert">{t("taskExecution.stale")}</p>}
      {data.executors.length ? (
        <Selection
          key={`${data.version}-${data.policyVersion}-${data.registryVersion}`}
          data={data}
          disabled={save.isPending || query.isFetching}
          submit={(ids) => save.mutate({ data, ids })}
          clearStatus={save.reset}
        />
      ) : (
        <p className="field-hint">{t("taskExecution.empty")}</p>
      )}
      {save.isError && (
        <p role="alert" className="alert">
          {t(errorKey(save.error))}
        </p>
      )}
      {save.isSuccess && <p role="status">{t("taskExecution.saved")}</p>}
    </>
  );
}

function Selection({
  data,
  disabled,
  submit,
  clearStatus,
}: {
  data: TaskExecutionDraft;
  disabled: boolean;
  submit: (ids: string[]) => void;
  clearStatus: () => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState(data.executorIds);
  const restricted =
    data.policyRestricted || selected.length < data.executors.length;
  const unchanged =
    !data.stale &&
    data.version !== 0 &&
    selected.length === data.executorIds.length &&
    selected.every((id) => data.executorIds.includes(id));
  return (
    <fieldset className="plain-fieldset" disabled={disabled}>
      <legend>{t("agentOperations.executors")}</legend>
      {data.executors.map((executor) => (
        <div className="field" key={executor.id}>
          <label>
            <input
              type="checkbox"
              checked={selected.includes(executor.id)}
              onChange={(event) => {
                clearStatus();
                setSelected(
                  event.target.checked
                    ? [...selected, executor.id]
                    : selected.filter((id) => id !== executor.id),
                );
              }}
            />{" "}
            {executor.name} · {t(`agentOperations.${executor.kind}`)}
          </label>
        </div>
      ))}
      <p className="field-hint" aria-live="polite">
        {t(
          !selected.length
            ? "taskExecution.pick"
            : restricted
              ? "agentOperations.restrictedLevel"
              : "agentOperations.standardLevel",
        )}
      </p>
      <Button
        type="button"
        disabled={disabled || !selected.length || unchanged}
        onClick={() => submit(selected)}
      >
        {t("taskExecution.save")}
      </Button>
    </fieldset>
  );
}
