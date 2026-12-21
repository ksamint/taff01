"use client";

import "../styles/plan-scenarios.css";
import {
  type ProjectScenarios,
  projectScenariosSchema,
  type Scenario,
  type ScenarioChange,
  type ScenarioComparison,
  scenarioComparisonSchema,
  scenarioSchema,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, errorKey, request } from "../lib/api";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export function PlanScenarios({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const [selected, select] = useState<string>();
  const [draft, edit] = useState<Scenario | null>();
  const list = useQuery({
    queryKey: ["scenarios", projectId],
    retry: false,
    queryFn: async () =>
      projectScenariosSchema.parse(
        await request(
          `/api/scenarios?projectId=${encodeURIComponent(projectId)}`,
        ),
      ),
  });
  const data = list.data;
  const current =
    data?.scenarios.find((s) => s.id === selected) ?? data?.scenarios[0];
  const comparison = useQuery({
    queryKey: ["scenario", current?.id, current?.version],
    retry: false,
    enabled: !!current && draft === undefined && list.isSuccess,
    queryFn: async () =>
      scenarioComparisonSchema.parse(
        await request(`/api/scenarios/${current?.id}/comparison`),
      ),
  });
  if (list.isError)
    return list.error instanceof ApiError &&
      list.error.status === 403 ? null : (
      <p role="alert">{t(errorKey(list.error))}</p>
    );
  if (!data) return null;
  return (
    <section className="plan-scenarios" data-testid="plan-scenarios">
      <h3>{t("scenarios.title")}</h3>
      <p className="section-hint">{t("scenarios.hint")}</p>
      {draft !== undefined ? (
        <Editor
          projectId={projectId}
          data={data}
          initial={draft}
          close={(id) => {
            if (id) select(id);
            edit(undefined);
          }}
        />
      ) : (
        <>
          <div className="scenario-tools">
            {current && (
              <>
                <select
                  aria-label={t("scenarios.title")}
                  value={current.id}
                  onChange={(e) => select(e.target.value)}
                >
                  {data.scenarios.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  className="button-quiet"
                  data-testid="scenario-edit"
                  onClick={() => edit(current)}
                >
                  {t("scenarios.edit")}
                </Button>
              </>
            )}
            {data.tasks.length > 0 ? (
              <Button
                type="button"
                data-testid="scenario-new"
                onClick={() => edit(null)}
              >
                {t("scenarios.new")}
              </Button>
            ) : (
              <span>{t("scenarios.empty")}</span>
            )}
          </div>
          {current && <Changes data={data} changes={current.changes} />}
          {comparison.isError ? (
            <p role="alert">{t(errorKey(comparison.error))}</p>
          ) : (
            comparison.data && (
              <Comparison data={data} result={comparison.data} />
            )
          )}
        </>
      )}
    </section>
  );
}

function Editor({
  data,
  initial,
  close,
  projectId,
}: {
  data: ProjectScenarios;
  initial: Scenario | null;
  close: (id?: string) => void;
  projectId: string;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [name, setName] = useState(initial?.name ?? "");
  const [changes, setChanges] = useState<ScenarioChange[]>(
    initial?.changes ?? [],
  );
  const [taskId, choose] = useState(data.tasks[0]?.id ?? "");
  const task = data.tasks.find((item) => item.id === taskId);
  const [target, setTarget] = useState("");
  const [mode, setMode] = useState("task");
  const linked = data.links.some(
    (link) => link.from === taskId && link.to === target,
  );
  const save = useMutation({
    mutationFn: async () =>
      scenarioSchema.parse(
        await request(
          initial ? `/api/scenarios/${initial.id}` : "/api/scenarios",
          {
            method: initial ? "PATCH" : "POST",
            body: JSON.stringify({
              ...(initial ? { version: initial.version } : { projectId }),
              name: name.trim(),
              changes,
            }),
          },
        ),
      ),
    onSuccess: async (saved) => {
      await client.invalidateQueries({ queryKey: ["scenarios", projectId] });
      close(saved.id);
    },
  });
  const duplicate = changes.some((c) =>
    mode === "task"
      ? c.kind === "task" && c.taskId === taskId
      : c.kind === "dependency" && c.from === taskId && c.to === target,
  );
  return (
    <div>
      <fieldset disabled={save.isPending}>
        <label>
          {t("scenarios.name")}
          <Input
            data-testid="scenario-name"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <Changes
          data={data}
          changes={changes}
          remove={(index) => setChanges(changes.filter((_, i) => i !== index))}
        />
        {task && changes.length < 100 && (
          <form
            className="scenario-tools"
            key={changes.length}
            onSubmit={(e) => {
              e.preventDefault();
              if (duplicate) return;
              const fields = new FormData(e.currentTarget);
              setChanges([
                ...changes,
                mode === "task"
                  ? {
                      kind: "task",
                      taskId,
                      startDate: String(fields.get("start")),
                      durationDays: Number(fields.get("days")),
                    }
                  : {
                      kind: "dependency",
                      from: taskId,
                      to: target,
                      remove: linked,
                    },
              ]);
            }}
          >
            <label>
              {t("scenarios.change")}
              <select
                data-testid="scenario-kind"
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              >
                <option value="task">{t("scenarios.schedule")}</option>
                <option value="dependency">{t("scenarios.link")}</option>
              </select>
            </label>
            <label>
              {t(mode === "task" ? "scenarios.task" : "scenarios.from")}
              <select
                data-testid="scenario-task"
                value={taskId}
                onChange={(e) => {
                  choose(e.target.value);
                  setTarget("");
                }}
              >
                {data.tasks.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            </label>
            {mode === "task" ? (
              <div className="scenario-tools" key={taskId}>
                <label>
                  {t("scenarios.start")}
                  <Input
                    data-testid="scenario-start"
                    name="start"
                    type="date"
                    min="1970-01-01"
                    max="2199-12-31"
                    required
                    defaultValue={task.startDate ?? ""}
                  />
                </label>
                <label>
                  {t("scenarios.days")}
                  <Input
                    data-testid="scenario-days"
                    name="days"
                    type="number"
                    required
                    min={1}
                    max={3650}
                    defaultValue={task.durationDays ?? 1}
                  />
                </label>
              </div>
            ) : (
              <label>
                {t("scenarios.to")}
                <select
                  required
                  data-testid="scenario-to"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  <option value="">—</option>
                  {data.tasks
                    .filter((item) => item.id !== taskId)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <Button
              type="submit"
              className="button-quiet"
              data-testid="scenario-add"
              disabled={duplicate}
            >
              {t(
                mode === "task"
                  ? "scenarios.add"
                  : linked
                    ? "scenarios.unlink"
                    : "scenarios.connect",
              )}
            </Button>
          </form>
        )}
        <div className="scenario-tools">
          <Button
            type="button"
            data-testid="scenario-save"
            disabled={!name.trim() || !changes.length}
            onClick={() => save.mutate()}
          >
            {t("scenarios.save")}
          </Button>
          <Button
            type="button"
            className="button-quiet"
            onClick={() => close()}
          >
            {t("scenarios.cancel")}
          </Button>
        </div>
        {save.isError && (
          <p className="alert" role="alert">
            {t(errorKey(save.error))}
          </p>
        )}
      </fieldset>
    </div>
  );
}

function Changes({
  changes,
  data,
  remove,
}: {
  changes: ScenarioChange[];
  data: ProjectScenarios;
  remove?: (index: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const title = (id: string) =>
    data.tasks.find((item) => item.id === id)?.title ?? "—";
  return (
    <ul>
      {changes.map((change, index) => (
        <li
          key={
            change.kind === "task"
              ? change.taskId
              : `${change.from}:${change.to}`
          }
        >
          {change.kind === "task" ? (
            t("scenarios.summary", {
              task: title(change.taskId),
              date: formatDate(change.startDate, i18n.language),
              days: change.durationDays.toLocaleString(i18n.language),
            })
          ) : (
            <>
              {t(change.remove ? "scenarios.unlink" : "scenarios.connect")} ·{" "}
              {title(change.from)} → {title(change.to)}
            </>
          )}
          {remove && (
            <Button
              type="button"
              className="button-quiet"
              onClick={() => remove(index)}
            >
              {t("scenarios.discard")}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

function formatDate(day: string | null, locale: string) {
  return day
    ? new Date(day).toLocaleDateString(locale, {
        timeZone: "UTC",
        dateStyle: "medium",
      })
    : "—";
}

function Comparison({
  data,
  result,
}: {
  data: ProjectScenarios;
  result: ScenarioComparison;
}) {
  const { t, i18n } = useTranslation();
  const sides = [result.live, result.proposed];
  const load = new Map<
    string,
    { member: string; week: string; days: number[] }
  >();
  sides.forEach((side, index) => {
    for (const row of side.weeklyLoad ?? []) {
      const key = row.weekStart + row.memberId;
      const entry = load.get(key) ?? {
        member: data.members.find((m) => m.id === row.memberId)?.name ?? "—",
        week: row.weekStart,
        days: [0, 0],
      };
      entry.days[index] = row.plannedDays;
      load.set(key, entry);
    }
  });
  const path = (ids: string[]) =>
    ids
      .map((id) => data.tasks.find((task) => task.id === id)?.title ?? "—")
      .join(" → ") || "—";
  return (
    <table data-testid="scenario-comparison">
      <thead>
        <tr>
          <th>{t("scenarios.compare")}</th>
          <th>{t("scenarios.live")}</th>
          <th>{t("scenarios.proposed")}</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">{t("scenarios.finish")}</th>
          <td>{formatDate(result.live.finishDate, i18n.language)}</td>
          <td>{formatDate(result.proposed.finishDate, i18n.language)}</td>
        </tr>
        <tr>
          <th scope="row">{t("scenarios.path")}</th>
          <td>{path(result.live.criticalPath)}</td>
          <td>{path(result.proposed.criticalPath)}</td>
        </tr>
        {load.size > 0 && (
          <tr>
            <th colSpan={3}>{t("scenarios.load")}</th>
          </tr>
        )}
        {[...load]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, row]) => (
            <tr key={key}>
              <th scope="row">
                {row.member}
                <br />
                {formatDate(row.week, i18n.language)}
              </th>
              <td>{row.days[0]?.toLocaleString(i18n.language)}</td>
              <td>{row.days[1]?.toLocaleString(i18n.language)}</td>
            </tr>
          ))}
      </tbody>
    </table>
  );
}
