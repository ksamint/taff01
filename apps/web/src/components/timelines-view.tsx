"use client";

// One timeline over several projects (plan 0005 T2, spec planning-time.md
// PT-2). Pick a team, a collection or a set of projects; every project the
// reader may see is drawn on one shared date axis from its live plan. Read
// only: each project's own timeline is where its plan changes.
import "../styles/teams.css";
import "../styles/timelines.css";

import {
  type CombinedTimeline,
  type CombinedTimelineProject,
  collectionListSchema,
  combinedTimelineSchema,
  teamListSchema,
} from "@taff/schemas";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { type CSSProperties, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { useProjects } from "../lib/m5-queries";
import { currentSession } from "../lib/session-cache";
import { useWorkspace } from "./app-shell";

const LIMIT = 50;
const DAY = 86_400_000;

type Selection =
  | { kind: "team" | "collection"; id: string }
  | { kind: "projects"; ids: string[] };

function day(value: string) {
  const [year, month, date] = value.split("-").map(Number);
  return Math.round(Date.UTC(year ?? 0, (month ?? 1) - 1, date ?? 1) / DAY);
}

function civil(value: number) {
  return new Date(value * DAY).toISOString().slice(0, 10);
}

function query(workspaceId: string, selection: Selection) {
  const base = `workspaceId=${encodeURIComponent(workspaceId)}`;
  if (selection.kind === "projects")
    return `${base}&projectIds=${selection.ids.map(encodeURIComponent).join(",")}`;
  return `${base}&${selection.kind === "team" ? "teamId" : "collectionId"}=${encodeURIComponent(selection.id)}`;
}

function selectionValue(selection: Selection | null) {
  if (!selection) return "";
  return selection.kind === "projects"
    ? "projects"
    : `${selection.kind}:${selection.id}`;
}

export function TimelinesView() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { workspace } = useWorkspace();
  const guest = workspace.role === "guest";
  const picker = useId();
  const confirmed = currentSession(client)?.confirmed !== false;
  const teams = useQuery({
    queryKey: ["teams", workspace.id] as const,
    enabled: !guest && confirmed,
    queryFn: async () =>
      teamListSchema.parse(
        await request(`/api/teams?workspaceId=${workspace.id}`),
      ),
  });
  const collections = useQuery({
    queryKey: ["collections", workspace.id] as const,
    enabled: !guest && confirmed,
    queryFn: async () =>
      collectionListSchema.parse(
        await request(`/api/collections?workspaceId=${workspace.id}`),
      ),
  });
  const projects = useProjects(workspace.id);
  const activeProjects = (projects.data ?? []).filter(
    (project) => !project.archived,
  );
  const activeTeams = teams.data ?? [];
  const activeCollections = (collections.data ?? []).filter(
    (collection) => collection.archivedAt === null,
  );
  const [chosen, setChosen] = useState<Selection | null>(null);
  const fallback: Selection | null = activeTeams[0]
    ? { kind: "team", id: activeTeams[0].id }
    : activeCollections[0]
      ? { kind: "collection", id: activeCollections[0].id }
      : activeProjects.length > 0
        ? {
            kind: "projects",
            ids: activeProjects.slice(0, LIMIT).map((project) => project.id),
          }
        : null;
  // Wait for the lists a default could come from before choosing one.
  const listsReady =
    guest || (teams.isFetched && collections.isFetched && projects.isFetched);
  const selection = chosen ?? (listsReady ? fallback : null);
  const chosenIds = selection?.kind === "projects" ? selection.ids : [];
  const timeline = useQuery({
    queryKey: [
      "timelines",
      workspace.id,
      selection ? query(workspace.id, selection) : "",
    ] as const,
    enabled:
      confirmed &&
      selection !== null &&
      (selection.kind !== "projects" || selection.ids.length > 0),
    retry: false,
    queryFn: async () =>
      combinedTimelineSchema.parse(
        await request(
          `/api/timelines?${query(workspace.id, selection as Selection)}`,
        ),
      ),
  });
  const toggle = (id: string) => {
    const next = chosenIds.includes(id)
      ? chosenIds.filter((other) => other !== id)
      : [...chosenIds, id].slice(0, LIMIT);
    setChosen({ kind: "projects", ids: next });
  };
  const error = timeline.error ?? teams.error ?? collections.error;
  return (
    <main className="teams timelines" data-testid="timelines">
      <header className="teams-head">
        <div>
          <Link href="/orgs" className="section-hint">
            {t("timelines.back")}
          </Link>
          <h1>{t("timelines.title")}</h1>
        </div>
      </header>
      <p className="section-hint">{t("timelines.hint")}</p>
      <div className="teams-inline">
        <label htmlFor={picker}>{t("timelines.scope")}</label>
        <select
          id={picker}
          data-testid="timelines-scope"
          value={selectionValue(selection)}
          onChange={(event) => {
            const value = event.target.value;
            if (value === "projects") {
              setChosen({
                kind: "projects",
                ids: chosenIds.length > 0 ? chosenIds : [],
              });
              return;
            }
            const [kind, id] = value.split(":");
            if ((kind === "team" || kind === "collection") && id)
              setChosen({ kind, id });
          }}
        >
          {selection === null && (
            <option value="">{t("timelines.noScope")}</option>
          )}
          {activeTeams.length > 0 && (
            <optgroup label={t("timelines.teams")}>
              {activeTeams.map((team) => (
                <option key={team.id} value={`team:${team.id}`}>
                  {team.name}
                </option>
              ))}
            </optgroup>
          )}
          {activeCollections.length > 0 && (
            <optgroup label={t("timelines.collections")}>
              {activeCollections.map((collection) => (
                <option
                  key={collection.id}
                  value={`collection:${collection.id}`}
                >
                  {collection.name}
                </option>
              ))}
            </optgroup>
          )}
          <option value="projects">{t("timelines.chooseProjects")}</option>
        </select>
      </div>
      {selection?.kind === "projects" && (
        <fieldset className="timelines-picker" data-testid="timelines-projects">
          <legend>{t("timelines.projects", { limit: LIMIT })}</legend>
          {activeProjects.map((project) => (
            <label key={project.id}>
              <input
                type="checkbox"
                data-testid="timelines-project"
                checked={chosenIds.includes(project.id)}
                disabled={
                  !chosenIds.includes(project.id) && chosenIds.length >= LIMIT
                }
                onChange={() => toggle(project.id)}
              />
              {project.name}
            </label>
          ))}
        </fieldset>
      )}
      {error && (
        <p className="alert" role="alert">
          {t(errorKey(error))}
        </p>
      )}
      {selection?.kind === "projects" && selection.ids.length === 0 && (
        <p className="section-hint" data-testid="timelines-none">
          {t("timelines.noneChosen")}
        </p>
      )}
      {timeline.data && <Chart timeline={timeline.data} />}
    </main>
  );
}

function Chart({ timeline }: { timeline: CombinedTimeline }) {
  const { t, i18n } = useTranslation();
  if (timeline.projects.length === 0)
    return (
      <p className="section-hint" data-testid="timelines-empty">
        {t("timelines.empty")}
      </p>
    );
  const today = day(timeline.today);
  // The axis covers the work itself; today shows when it falls inside.
  const first = timeline.start ? day(timeline.start) : today;
  const last = timeline.end ? day(timeline.end) : today;
  const from = first - 1;
  const span = last + 2 - from;
  const showToday = today >= from && today < from + span;
  const months = new Intl.DateTimeFormat(i18n.language, {
    month: "short",
    timeZone: "UTC",
  });
  const dates = new Intl.DateTimeFormat(i18n.language, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  // The first day is labelled with its date, then each month as it starts.
  const ticks: number[] = civil(first).endsWith("-01") ? [] : [first];
  for (let value = from; value <= from + span; value += 1)
    if (civil(value).endsWith("-01")) ticks.push(value);
  const at = (value: number) => `${((value - from) / span) * 100}%`;
  // Fit the width; scroll only when that leaves under four pixels a day.
  const track = {
    "--timelines-min": `${Math.max(span * 4, 240)}px`,
  } as CSSProperties;
  return (
    <section className="timelines-chart" aria-label={t("timelines.title")}>
      {timeline.truncated && (
        <p className="section-hint" data-testid="timelines-truncated">
          {t("timelines.truncated", { limit: LIMIT })}
        </p>
      )}
      <div className="timelines-scroll" style={track}>
        <div className="timelines-row timelines-axis" aria-hidden="true">
          <span className="timelines-label" />
          <span className="timelines-track">
            {ticks.map((value) => (
              <span
                key={value}
                className="timelines-tick"
                style={{ left: at(value) }}
              >
                {(value === first && !civil(first).endsWith("-01")
                  ? dates
                  : months
                ).format(new Date(value * DAY))}
              </span>
            ))}
            {showToday && (
              <span
                className="timelines-today"
                style={{ left: at(today + 0.5) }}
                title={t("timelines.today")}
              />
            )}
          </span>
        </div>
        {timeline.projects.map((project) => (
          <ProjectRows
            key={project.id}
            project={project}
            at={at}
            today={today}
            dates={dates}
          />
        ))}
      </div>
    </section>
  );
}

function ProjectRows({
  project,
  at,
  today,
  dates,
}: {
  project: CombinedTimelineProject;
  at: (value: number) => string;
  today: number;
  dates: Intl.DateTimeFormat;
}) {
  const { t } = useTranslation();
  const label = (start: string, end: string) =>
    start === end
      ? dates.format(new Date(day(start) * DAY))
      : `${dates.format(new Date(day(start) * DAY))} – ${dates.format(new Date(day(end) * DAY))}`;
  const risk = ["low", "medium", "high"].includes(project.risk)
    ? project.risk
    : "low";
  return (
    <div
      className="timelines-project"
      data-testid="timelines-project-rows"
      data-project={project.id}
    >
      <div className="timelines-row timelines-head">
        <span className="timelines-label">
          <Link
            href={`/projects/${project.id}?view=timeline`}
            data-testid="timelines-open-project"
          >
            {project.name}
          </Link>
          <span className={`timelines-risk timelines-risk-${risk}`}>
            {t(`timeline.risk.level.${risk}`)}
          </span>
        </span>
        <span className="timelines-track">
          {project.phases.map((phase) => (
            <span
              key={phase.id}
              className="timelines-phase"
              style={{
                left: at(day(phase.start)),
                width: `calc(${at(day(phase.end) + 1)} - ${at(day(phase.start))})`,
              }}
              title={`${phase.name} · ${label(phase.start, phase.end)}`}
            >
              {phase.name}
            </span>
          ))}
        </span>
      </div>
      {project.items.length === 0 && (
        <div className="timelines-row">
          <span className="timelines-label section-hint">
            {t("timelines.noBars")}
          </span>
          <span className="timelines-track" />
        </div>
      )}
      {project.items.map((item) => {
        const start = day(item.start);
        const end = day(item.end);
        const late = item.kind === "task" && item.behindDays > 0;
        return (
          <div
            key={item.id}
            className="timelines-row"
            data-testid="timelines-item"
            data-kind={item.kind}
          >
            <span
              className="timelines-label timelines-item-label"
              style={{ paddingInlineStart: `${0.5 + item.depth * 0.75}rem` }}
              title={item.title}
            >
              {item.title}
            </span>
            <span className="timelines-track">
              {item.kind === "milestone" ? (
                <span
                  className="timelines-milestone"
                  style={{ left: at(end + 0.5) }}
                  title={`${item.title} · ${label(item.end, item.end)}`}
                />
              ) : (
                <span
                  className={[
                    "timelines-bar",
                    item.critical ? "timelines-critical" : "",
                    late ? "timelines-late" : "",
                    item.planned ? "" : "timelines-unplanned",
                    end < today && item.status !== "done"
                      ? "timelines-past"
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  style={{
                    left: at(start),
                    width: `calc(${at(end + 1)} - ${at(start)})`,
                  }}
                  title={`${item.title} · ${label(item.start, item.end)}`}
                >
                  <span
                    className="timelines-progress"
                    style={{ width: `${item.progress}%` }}
                  />
                </span>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}
