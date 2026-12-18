"use client";

// Saved baselines on the project timeline (plan 0005 T1, spec
// planning-time.md PT-1). The project's lead or an admin saves the Gantt as
// it stands; everyone who reads the timeline picks a baseline and sees each
// bar's saved and live dates side by side, with the variance in days.
import "../styles/plan-baselines.css";

import {
  type BaselineChange,
  type BaselineComparison,
  type BaselineVariance,
  baselineComparisonSchema,
  planBaselineSchema,
  projectBaselinesSchema,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { currentSession } from "../lib/session-cache";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

const DAY = 86_400_000;
const time = (date: string) => Date.parse(`${date}T00:00:00Z`);

export function PlanBaselines({ projectId }: { projectId: string }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const heading = useId();
  const field = useId();
  const picker = useId();
  const confirmed = currentSession(client)?.confirmed !== false;
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [onlyChanges, setOnlyChanges] = useState(true);
  const list = useQuery({
    queryKey: ["baselines", projectId] as const,
    enabled: confirmed,
    retry: false,
    queryFn: async () =>
      projectBaselinesSchema.parse(
        await request(
          `/api/baselines?projectId=${encodeURIComponent(projectId)}`,
        ),
      ),
  });
  const baselines = list.data?.baselines ?? [];
  const selected =
    baselines.find((item) => item.id === chosen) ?? baselines[0] ?? null;
  const comparison = useQuery({
    queryKey: ["baseline", selected?.id] as const,
    enabled: confirmed && selected !== null,
    retry: false,
    queryFn: async () =>
      baselineComparisonSchema.parse(
        await request(`/api/baselines/${selected?.id}`),
      ),
  });
  const save = useMutation({
    mutationFn: async (value: string) =>
      planBaselineSchema.parse(
        await request("/api/baselines", {
          method: "POST",
          body: JSON.stringify({ projectId, name: value }),
        }),
      ),
    onSuccess: (saved) => {
      setName("");
      setChosen(saved.id);
    },
    onSettled: () =>
      client.invalidateQueries({ queryKey: ["baselines", projectId] }),
  });
  if (!list.data || (baselines.length === 0 && !list.data.canSave)) return null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = name.trim();
    if (value) save.mutate(value);
  };
  const saved = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
  });
  return (
    <section
      className="plan-baselines"
      aria-labelledby={heading}
      data-testid="plan-baselines"
    >
      <h3 id={heading}>{t("baselines.title")}</h3>
      {list.data.canSave && (
        <form className="plan-baselines-save" onSubmit={submit}>
          <label className="sr-only" htmlFor={field}>
            {t("baselines.name")}
          </label>
          <Input
            id={field}
            data-testid="baseline-name"
            value={name}
            maxLength={80}
            placeholder={t("baselines.namePlaceholder")}
            onChange={(event) => setName(event.target.value)}
          />
          <Button
            type="submit"
            data-testid="baseline-save"
            disabled={save.isPending || name.trim() === ""}
          >
            {t("baselines.save")}
          </Button>
        </form>
      )}
      {save.isError && (
        <p className="alert" role="alert">
          {t(errorKey(save.error))}
        </p>
      )}
      {baselines.length === 0 ? (
        <p className="section-hint" data-testid="baselines-empty">
          {t("baselines.none")}
        </p>
      ) : (
        <div className="plan-baselines-pick">
          <label htmlFor={picker}>{t("baselines.compare")}</label>
          <select
            id={picker}
            data-testid="baseline-select"
            value={selected?.id ?? ""}
            onChange={(event) => setChosen(event.target.value)}
          >
            {baselines.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {saved.format(new Date(item.createdAt))}
              </option>
            ))}
          </select>
          <label className="plan-baselines-only">
            <input
              type="checkbox"
              data-testid="baseline-only-changes"
              checked={onlyChanges}
              onChange={(event) => setOnlyChanges(event.target.checked)}
            />
            {t("baselines.onlyChanges")}
          </label>
        </div>
      )}
      {comparison.isError && (
        <p className="alert" role="alert">
          {t(errorKey(comparison.error))}
        </p>
      )}
      {comparison.data && comparison.data.baseline.id === selected?.id && (
        <Variance data={comparison.data} onlyChanges={onlyChanges} />
      )}
    </section>
  );
}

function signed(days: number) {
  return days > 0 ? `+${days}` : String(days);
}

function Variance({
  data,
  onlyChanges,
}: {
  data: BaselineComparison;
  onlyChanges: boolean;
}) {
  const { t, i18n } = useTranslation();
  const dates = new Intl.DateTimeFormat(i18n.language, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const label = (change: BaselineChange) =>
    ({
      unchanged: t("baselines.unchanged"),
      moved: t("baselines.moved"),
      scheduled: t("baselines.scheduled"),
      unscheduled: t("baselines.unscheduled"),
      added: t("baselines.added"),
      removed: t("baselines.removed"),
    })[change];
  const all = data.items.flatMap((item) =>
    [
      item.baselineStart,
      item.baselineFinish,
      item.liveStart,
      item.liveFinish,
    ].filter((value): value is string => value !== null),
  );
  const from = all.length ? Math.min(...all.map(time)) : 0;
  const to = all.length ? Math.max(...all.map(time)) + DAY : DAY;
  const span = Math.max(to - from, DAY);
  const bar = (start: string | null, finish: string | null) =>
    start && finish
      ? {
          insetInlineStart: `${((time(start) - from) / span) * 100}%`,
          width: `${Math.max(((time(finish) + DAY - time(start)) / span) * 100, 0.8)}%`,
        }
      : undefined;
  const range = (start: string | null, finish: string | null) =>
    start && finish
      ? start === finish
        ? dates.format(new Date(time(start)))
        : `${dates.format(new Date(time(start)))} – ${dates.format(new Date(time(finish)))}`
      : t("baselines.noDates");
  const rows = onlyChanges
    ? data.items.filter((item) => item.change !== "unchanged")
    : data.items;
  const finish = data.summary.finishVarianceDays;
  return (
    <>
      <p className="plan-baselines-summary" data-testid="baseline-summary">
        {finish === null
          ? t("baselines.finishUnknown")
          : finish === 0
            ? t("baselines.finishSame")
            : t("baselines.finish", { days: signed(finish) })}
        {" · "}
        {t("baselines.counts", {
          moved: data.summary.moved,
          added: data.summary.added,
          removed: data.summary.removed,
          unscheduled: data.summary.unscheduled,
        })}
      </p>
      {rows.length === 0 ? (
        <p className="section-hint" data-testid="baseline-no-changes">
          {t("baselines.noChanges")}
        </p>
      ) : (
        <ul className="plan-baselines-rows">
          {rows.map((item: BaselineVariance) => (
            <li
              key={`${item.kind}:${item.sourceId}`}
              className="plan-baselines-row"
              data-testid="baseline-row"
              data-change={item.change}
            >
              <div className="plan-baselines-label">
                <strong>{item.label}</strong>
                <span className={`plan-baselines-change is-${item.change}`}>
                  {label(item.change)}
                  {item.finishVarianceDays !== null &&
                    item.finishVarianceDays !== 0 &&
                    ` ${t("baselines.days", { days: signed(item.finishVarianceDays) })}`}
                </span>
              </div>
              <div className="plan-baselines-track" aria-hidden="true">
                {bar(item.baselineStart, item.baselineFinish) && (
                  <span
                    className="plan-baselines-bar is-saved"
                    style={bar(item.baselineStart, item.baselineFinish)}
                  />
                )}
                {bar(item.liveStart, item.liveFinish) && (
                  <span
                    className="plan-baselines-bar is-live"
                    style={bar(item.liveStart, item.liveFinish)}
                  />
                )}
              </div>
              <dl className="plan-baselines-dates">
                <div>
                  <dt>{t("baselines.saved")}</dt>
                  <dd>{range(item.baselineStart, item.baselineFinish)}</dd>
                </div>
                <div>
                  <dt>{t("baselines.live")}</dt>
                  <dd>{range(item.liveStart, item.liveFinish)}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
