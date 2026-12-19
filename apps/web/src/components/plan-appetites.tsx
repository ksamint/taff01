"use client";

// Appetite and scope on the project timeline (plan 0005 T4, spec
// planning-time.md PT-4). The project's lead or an admin sets a time budget in
// days for the project or one of its phases and marks tasks must-have or
// nice-to-have. Everyone who reads the timeline sees the forecast against the
// appetite; while it runs over, nice-to-have tasks that are not done are
// flagged for review. The plan's dates never change here.
import "../styles/plan-appetites.css";

import {
  type Appetite,
  appetiteSchema,
  type ProjectPhase,
  type ScopeImportance,
} from "@taff/schemas";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { appetitesKey, useAppetites } from "../lib/appetites";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export type AppetiteTask = { id: string; title: string };

const time = (date: string) => Date.parse(`${date}T00:00:00Z`);

function useAppetiteChange(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      path,
      method,
      body,
    }: {
      path: string;
      method: "POST" | "PATCH" | "PUT" | "DELETE";
      body?: unknown;
    }) =>
      appetiteSchema.parse(
        await request(path, {
          method,
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      ),
    onSettled: () =>
      client.invalidateQueries({ queryKey: appetitesKey(projectId) }),
  });
}

export function PlanAppetites({
  projectId,
  phases,
  tasks,
}: {
  projectId: string;
  phases: ProjectPhase[];
  tasks: AppetiteTask[];
}) {
  const { t } = useTranslation();
  const heading = useId();
  const list = useAppetites(projectId, true);
  if (!list.data) return null;
  const { appetites, canManage } = list.data;
  if (appetites.length === 0 && !canManage) return null;
  const taken = new Set(appetites.map((appetite) => appetite.phaseId ?? ""));
  const open = [
    ...(taken.has("") ? [] : [{ id: "", name: t("appetites.wholeProject") }]),
    ...phases.filter((phase) => !taken.has(phase.id)),
  ];
  return (
    <section
      className="plan-appetites"
      aria-labelledby={heading}
      data-testid="plan-appetites"
    >
      <h3 id={heading}>{t("appetites.title")}</h3>
      <p className="section-hint">{t("appetites.hint")}</p>
      {appetites.length === 0 && (
        <p className="section-hint" data-testid="appetites-empty">
          {t("appetites.none")}
        </p>
      )}
      {appetites.map((appetite) => (
        <AppetiteCard
          key={`${appetite.id}:${appetite.version}`}
          appetite={appetite}
          canManage={canManage}
          tasks={tasks}
        />
      ))}
      {canManage && open.length > 0 && (
        <NewAppetite projectId={projectId} open={open} />
      )}
    </section>
  );
}

function NewAppetite({
  projectId,
  open,
}: {
  projectId: string;
  open: { id: string; name: string }[];
}) {
  const { t } = useTranslation();
  const target = useId();
  const field = useId();
  const [scope, setScope] = useState(open[0]?.id ?? "");
  const [days, setDays] = useState("");
  const change = useAppetiteChange(projectId);
  const chosen = open.some((item) => item.id === scope)
    ? scope
    : (open[0]?.id ?? "");
  const value = Number(days);
  const valid = Number.isInteger(value) && value >= 1 && value <= 1000;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    change.mutate(
      {
        path: "/api/appetites",
        method: "POST",
        body: { projectId, phaseId: chosen || null, days: value },
      },
      { onSuccess: () => setDays("") },
    );
  };
  return (
    <form className="plan-appetites-new" onSubmit={submit}>
      <label htmlFor={target}>{t("appetites.for")}</label>
      <select
        id={target}
        data-testid="appetite-target"
        value={chosen}
        onChange={(event) => setScope(event.target.value)}
      >
        {open.map((item) => (
          <option key={item.id || "project"} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      <label htmlFor={field}>{t("appetites.days")}</label>
      <Input
        id={field}
        data-testid="appetite-days"
        type="number"
        inputMode="numeric"
        min={1}
        max={1000}
        value={days}
        onChange={(event) => setDays(event.target.value)}
      />
      <Button
        type="submit"
        data-testid="appetite-create"
        disabled={!valid || change.isPending}
      >
        {t("appetites.set")}
      </Button>
      {change.isError && (
        <p className="alert" role="alert">
          {t(errorKey(change.error))}
        </p>
      )}
    </form>
  );
}

function AppetiteCard({
  appetite,
  canManage,
  tasks,
}: {
  appetite: Appetite;
  canManage: boolean;
  tasks: AppetiteTask[];
}) {
  const { t, i18n } = useTranslation();
  const daysField = useId();
  const addField = useId();
  const importanceField = useId();
  const [days, setDays] = useState(String(appetite.days));
  const [adding, setAdding] = useState("");
  const [importance, setImportance] = useState<ScopeImportance>("must");
  const change = useAppetiteChange(appetite.projectId);
  const dates = new Intl.DateTimeFormat(i18n.language, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const day = (value: string | null) =>
    value ? dates.format(new Date(time(value))) : t("appetites.noForecast");
  const base = `/api/appetites/${appetite.id}`;
  const inScope = new Set(appetite.tasks.map((task) => task.taskId));
  const candidates = tasks.filter((task) => !inScope.has(task.id));
  const pick = candidates.some((task) => task.id === adding)
    ? adding
    : (candidates[0]?.id ?? "");
  const value = Number(days);
  const validDays =
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 1000 &&
    value !== appetite.days;
  const over = appetite.overDays > 0;
  const name =
    appetite.phaseId === null
      ? t("appetites.wholeProject")
      : (appetite.phaseName ?? "");
  const used = appetite.forecastDays;
  const fill =
    used === null
      ? 0
      : Math.min((used / Math.max(appetite.days, used)) * 100, 100);
  const mark =
    used === null || used <= appetite.days ? 100 : (appetite.days / used) * 100;
  return (
    <article
      className={`plan-appetite${over ? " is-over" : ""}`}
      data-testid="appetite"
      data-over={appetite.overDays}
    >
      <header className="plan-appetite-head">
        <strong>{name}</strong>
        <span data-testid="appetite-budget">
          {t("appetites.budget", { count: appetite.days })}
        </span>
      </header>
      <div className="plan-appetite-meter" aria-hidden="true">
        <span className="plan-appetite-fill" style={{ width: `${fill}%` }} />
        {over && (
          <span
            className="plan-appetite-mark"
            style={{ insetInlineStart: `${mark}%` }}
          />
        )}
      </div>
      <p className="plan-appetite-summary" data-testid="appetite-summary">
        {used === null
          ? t("appetites.noForecast")
          : over
            ? t("appetites.over", { count: appetite.overDays, used })
            : t("appetites.fits", {
                count: appetite.days - used,
                used,
              })}
        {appetite.forecastEnd && (
          <>
            {" · "}
            {t("appetites.finish", { date: day(appetite.forecastEnd) })}
          </>
        )}
        {appetite.mustForecastEnd && (
          <>
            {" · "}
            {t("appetites.mustFinish", { date: day(appetite.mustForecastEnd) })}
          </>
        )}
      </p>
      {canManage && (
        <form
          className="plan-appetite-edit"
          onSubmit={(event) => {
            event.preventDefault();
            if (validDays)
              change.mutate({
                path: base,
                method: "PATCH",
                body: { version: appetite.version, days: value },
              });
          }}
        >
          <label htmlFor={daysField}>{t("appetites.days")}</label>
          <Input
            id={daysField}
            data-testid="appetite-edit-days"
            type="number"
            inputMode="numeric"
            min={1}
            max={1000}
            value={days}
            onChange={(event) => setDays(event.target.value)}
          />
          <Button
            type="submit"
            className="button-quiet"
            data-testid="appetite-save"
            disabled={!validDays || change.isPending}
          >
            {t("appetites.save")}
          </Button>
        </form>
      )}
      {appetite.tasks.length === 0 ? (
        <p className="section-hint" data-testid="appetite-no-scope">
          {appetite.phaseId === null
            ? t("appetites.noScopeProject")
            : t("appetites.noScopePhase")}
        </p>
      ) : (
        <ul className="plan-appetite-tasks">
          {appetite.tasks.map((task) => (
            <li
              key={task.taskId}
              className={`plan-appetite-task${task.review ? " is-review" : ""}`}
              data-testid="appetite-task"
              data-importance={task.importance}
              data-review={task.review}
            >
              <span className="plan-appetite-title">
                <span className="plan-appetite-number">#{task.number}</span>{" "}
                {task.title}
              </span>
              {task.review && (
                <span
                  className="plan-appetite-flag"
                  data-testid="appetite-review"
                >
                  {t("appetites.review")}
                </span>
              )}
              <span className="plan-appetite-end">{day(task.forecastEnd)}</span>
              {canManage ? (
                <>
                  <select
                    aria-label={t("appetites.importanceFor", {
                      title: task.title,
                    })}
                    data-testid="appetite-importance"
                    value={task.importance}
                    disabled={change.isPending}
                    onChange={(event) =>
                      change.mutate({
                        path: `${base}/tasks/${task.taskId}`,
                        method: "PUT",
                        body: { importance: event.target.value },
                      })
                    }
                  >
                    <option value="must">{t("appetites.must")}</option>
                    <option value="nice">{t("appetites.nice")}</option>
                  </select>
                  <Button
                    type="button"
                    className="button-quiet"
                    data-testid="appetite-remove"
                    aria-label={t("appetites.removeTask", {
                      title: task.title,
                    })}
                    disabled={change.isPending}
                    onClick={() =>
                      change.mutate({
                        path: `${base}/tasks/${task.taskId}`,
                        method: "DELETE",
                      })
                    }
                  >
                    {t("appetites.remove")}
                  </Button>
                </>
              ) : (
                <span className="plan-appetite-importance">
                  {task.importance === "must"
                    ? t("appetites.must")
                    : t("appetites.nice")}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage && candidates.length > 0 && (
        <form
          className="plan-appetite-add"
          onSubmit={(event) => {
            event.preventDefault();
            if (pick)
              change.mutate({
                path: `${base}/tasks/${pick}`,
                method: "PUT",
                body: { importance },
              });
          }}
        >
          <label className="sr-only" htmlFor={addField}>
            {t("appetites.addTask")}
          </label>
          <select
            id={addField}
            data-testid="appetite-add-task"
            value={pick}
            onChange={(event) => setAdding(event.target.value)}
          >
            {candidates.map((task) => (
              <option key={task.id} value={task.id}>
                {task.title}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor={importanceField}>
            {t("appetites.importance")}
          </label>
          <select
            id={importanceField}
            data-testid="appetite-add-importance"
            value={importance}
            onChange={(event) =>
              setImportance(event.target.value as ScopeImportance)
            }
          >
            <option value="must">{t("appetites.must")}</option>
            <option value="nice">{t("appetites.nice")}</option>
          </select>
          <Button
            type="submit"
            className="button-quiet"
            data-testid="appetite-add"
            disabled={!pick || change.isPending}
          >
            {t("appetites.add")}
          </Button>
        </form>
      )}
      {change.isError && (
        <p className="alert" role="alert">
          {t(errorKey(change.error))}
        </p>
      )}
    </article>
  );
}
