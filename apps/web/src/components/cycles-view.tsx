"use client";

// Cycles per team (plan 0005 T3, spec planning-time.md PT-3). Pick a team and
// see its cycles. An admin or a member of the team adds a cycle, puts tasks
// they may edit in it and closes it, which copies its unfinished tasks to the
// next cycle; everyone else but a guest reads. A closed cycle is history.
import "../styles/teams.css";
import "../styles/cycles.css";

import {
  type Cycle,
  type CycleDetail,
  cycleDetailSchema,
  cycleSchema,
  teamCyclesSchema,
  teamListSchema,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { currentSession } from "../lib/session-cache";
import { useWorkspace } from "./app-shell";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

const path = "/api/cycles";

function useDates() {
  const { i18n } = useTranslation();
  const format = new Intl.DateTimeFormat(i18n.language, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return (start: string, end: string) =>
    `${format.format(new Date(`${start}T00:00:00Z`))} – ${format.format(new Date(`${end}T00:00:00Z`))}`;
}

export function CyclesView() {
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
  const [chosen, setChosen] = useState<string | null>(null);
  const teamId = chosen ?? teams.data?.[0]?.id ?? null;
  const cycles = useQuery({
    queryKey: ["cycles", teamId] as const,
    enabled: !guest && confirmed && teamId !== null,
    retry: false,
    queryFn: async () =>
      teamCyclesSchema.parse(
        await request(`${path}?teamId=${encodeURIComponent(teamId ?? "")}`),
      ),
  });
  const [selected, setSelected] = useState<string | null>(null);
  const list = cycles.data?.cycles ?? [];
  const current =
    list.find((cycle) => cycle.id === selected) ??
    list.find((cycle) => !cycle.closedAt) ??
    list[0] ??
    null;
  return (
    <main className="teams" data-testid="cycles">
      <header className="teams-head">
        <div>
          <Link href="/orgs" className="section-hint">
            {t("cycles.back")}
          </Link>
          <h1>{t("cycles.title")}</h1>
        </div>
      </header>
      <p className="section-hint">{t("cycles.hint")}</p>
      {guest && (
        <p className="alert" role="alert" data-testid="cycles-guest">
          {t("cycles.guest")}
        </p>
      )}
      {!guest && teams.data && teams.data.length === 0 && (
        <p className="section-hint" data-testid="cycles-no-team">
          {t("cycles.noTeam")}
        </p>
      )}
      {!guest && (teams.data?.length ?? 0) > 0 && (
        <div className="teams-inline">
          <label htmlFor={picker}>{t("cycles.team")}</label>
          <select
            id={picker}
            data-testid="cycles-team"
            value={teamId ?? ""}
            onChange={(event) => {
              setChosen(event.target.value);
              setSelected(null);
            }}
          >
            {(teams.data ?? []).map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {(cycles.isError || teams.isError) && (
        <p className="alert" role="alert">
          {t(errorKey(cycles.error ?? teams.error))}
        </p>
      )}
      {teamId && cycles.data && (
        <div className="teams-layout">
          <section className="cycles-side">
            {cycles.data.canManage ? (
              <NewCycle key={teamId} teamId={teamId} onCreated={setSelected} />
            ) : (
              <p className="section-hint" data-testid="cycles-readonly">
                {t("cycles.readOnly")}
              </p>
            )}
            {list.length === 0 ? (
              <p className="section-hint" data-testid="cycles-empty">
                {t("cycles.empty")}
              </p>
            ) : (
              <CycleList
                cycles={list}
                current={current?.id ?? null}
                onSelect={setSelected}
              />
            )}
          </section>
          {current && (
            <CyclePanel
              key={current.id}
              id={current.id}
              openCycles={list.filter(
                (cycle) => !cycle.closedAt && cycle.id !== current.id,
              )}
            />
          )}
        </div>
      )}
    </main>
  );
}

function CycleList({
  cycles,
  current,
  onSelect,
}: {
  cycles: Cycle[];
  current: string | null;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const dates = useDates();
  return (
    <ul className="teams-list">
      {cycles.map((cycle) => (
        <li key={cycle.id}>
          <button
            type="button"
            data-testid="cycle-item"
            aria-current={cycle.id === current}
            onClick={() => onSelect(cycle.id)}
          >
            <strong>{cycle.name}</strong>
            <span className="section-hint">
              {dates(cycle.startDate, cycle.endDate)} ·{" "}
              {cycle.closedAt ? t("cycles.closed") : t("cycles.isOpen")} ·{" "}
              {t("cycles.done", {
                done: cycle.doneCount,
                total: cycle.taskCount,
              })}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function NewCycle({
  teamId,
  onCreated,
}: {
  teamId: string;
  onCreated: (id: string) => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const ids = { name: useId(), start: useId(), end: useId() };
  const [name, setName] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const create = useMutation({
    mutationFn: async () =>
      cycleSchema.parse(
        await request(path, {
          method: "POST",
          body: JSON.stringify({
            teamId,
            name: name.trim(),
            startDate: start,
            endDate: end,
          }),
        }),
      ),
    onSuccess: (cycle) => {
      setName("");
      onCreated(cycle.id);
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["cycles"] }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() && start && end) create.mutate();
  };
  return (
    <form className="cycles-form" onSubmit={submit}>
      <h2>{t("cycles.new")}</h2>
      <label htmlFor={ids.name}>{t("cycles.name")}</label>
      <Input
        id={ids.name}
        data-testid="cycle-name"
        value={name}
        maxLength={80}
        onChange={(event) => setName(event.target.value)}
      />
      <div className="cycles-dates">
        <span>
          <label htmlFor={ids.start}>{t("cycles.start")}</label>
          <Input
            id={ids.start}
            type="date"
            data-testid="cycle-start"
            value={start}
            onChange={(event) => setStart(event.target.value)}
          />
        </span>
        <span>
          <label htmlFor={ids.end}>{t("cycles.end")}</label>
          <Input
            id={ids.end}
            type="date"
            data-testid="cycle-end"
            value={end}
            min={start || undefined}
            onChange={(event) => setEnd(event.target.value)}
          />
        </span>
      </div>
      <Button
        type="submit"
        data-testid="cycle-create"
        disabled={create.isPending || !name.trim() || !start || !end}
      >
        {t("cycles.create")}
      </Button>
      {create.isError && (
        <p className="alert" role="alert">
          {t(errorKey(create.error))}
        </p>
      )}
    </form>
  );
}

function CyclePanel({ id, openCycles }: { id: string; openCycles: Cycle[] }) {
  const { t } = useTranslation();
  const detail = useQuery({
    queryKey: ["cycle", id] as const,
    retry: false,
    queryFn: async () =>
      cycleDetailSchema.parse(await request(`${path}/${id}`)),
  });
  if (detail.isError)
    return (
      <p className="alert" role="alert">
        {t(errorKey(detail.error))}
      </p>
    );
  if (!detail.data) return null;
  return (
    <CycleBody
      key={`${id}:${detail.data.cycle.version}`}
      data={detail.data}
      openCycles={openCycles}
    />
  );
}

function CycleBody({
  data,
  openCycles,
}: {
  data: CycleDetail;
  openCycles: Cycle[];
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const dates = useDates();
  const { cycle } = data;
  const ids = {
    name: useId(),
    start: useId(),
    end: useId(),
    add: useId(),
    next: useId(),
  };
  const [name, setName] = useState(cycle.name);
  const [start, setStart] = useState(cycle.startDate);
  const [end, setEnd] = useState(cycle.endDate);
  const [candidate, setCandidate] = useState("");
  const [next, setNext] = useState(openCycles[0]?.id ?? "");
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["cycles"] }),
      client.invalidateQueries({ queryKey: ["cycle"] }),
    ]);
  const write = useMutation({
    mutationFn: async (input: { url: string; method: string; body?: object }) =>
      cycleSchema.parse(
        await request(input.url, {
          method: input.method,
          body: input.body ? JSON.stringify(input.body) : undefined,
        }),
      ),
    onSuccess: () => setCandidate(""),
    onSettled: refresh,
  });
  const unfinished = data.tasks.filter((task) => task.status !== "done").length;
  const save = (event: FormEvent) => {
    event.preventDefault();
    write.mutate({
      url: `${path}/${cycle.id}`,
      method: "PATCH",
      body: {
        version: cycle.version,
        name: name.trim(),
        startDate: start,
        endDate: end,
      },
    });
  };
  return (
    <section className="teams-detail" data-testid="cycle-detail">
      <h2>{cycle.name}</h2>
      <p className="section-hint" data-testid="cycle-summary">
        {dates(cycle.startDate, cycle.endDate)} ·{" "}
        {cycle.closedAt ? t("cycles.closed") : t("cycles.isOpen")} ·{" "}
        {t("cycles.done", { done: cycle.doneCount, total: cycle.taskCount })}
      </p>
      {data.canManage && (
        <form className="cycles-form cycles-edit" onSubmit={save}>
          <label htmlFor={ids.name}>{t("cycles.name")}</label>
          <Input
            id={ids.name}
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
          />
          <div className="cycles-dates">
            <span>
              <label htmlFor={ids.start}>{t("cycles.start")}</label>
              <Input
                id={ids.start}
                type="date"
                value={start}
                onChange={(event) => setStart(event.target.value)}
              />
            </span>
            <span>
              <label htmlFor={ids.end}>{t("cycles.end")}</label>
              <Input
                id={ids.end}
                type="date"
                value={end}
                min={start || undefined}
                onChange={(event) => setEnd(event.target.value)}
              />
            </span>
          </div>
          <Button
            type="submit"
            className="button-quiet"
            data-testid="cycle-save"
            disabled={write.isPending || !name.trim() || !start || !end}
          >
            {t("cycles.save")}
          </Button>
        </form>
      )}
      <h3>{t("cycles.tasks")}</h3>
      {data.tasks.length === 0 ? (
        <p className="section-hint" data-testid="cycle-no-tasks">
          {t("cycles.noTasks")}
        </p>
      ) : (
        <ul className="teams-rows">
          {data.tasks.map((task) => (
            <li
              key={task.id}
              className="cycles-task"
              data-testid="cycle-task"
              data-status={task.status}
            >
              <span>
                <span className="section-hint">#{task.number}</span>{" "}
                {task.title}
                {task.projectName && (
                  <span className="section-hint"> · {task.projectName}</span>
                )}
                <span className="section-hint">
                  {" "}
                  · {t(`status.${task.status}`)}
                </span>
              </span>
              {data.canManage && task.canEdit && (
                <Button
                  type="button"
                  className="button-quiet"
                  data-testid="cycle-task-remove"
                  aria-label={t("cycles.removeTask", { title: task.title })}
                  disabled={write.isPending}
                  onClick={() =>
                    write.mutate({
                      url: `${path}/${cycle.id}/tasks/${task.id}`,
                      method: "DELETE",
                    })
                  }
                >
                  {t("cycles.remove")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.canManage && (
        <div className="cycles-inline">
          <label htmlFor={ids.add}>{t("cycles.addTask")}</label>
          <select
            id={ids.add}
            data-testid="cycle-add-select"
            value={candidate}
            onChange={(event) => setCandidate(event.target.value)}
          >
            <option value="">
              {data.candidates.length === 0
                ? t("cycles.noCandidates")
                : t("cycles.pickTask")}
            </option>
            {data.candidates.map((task) => (
              <option key={task.id} value={task.id}>
                #{task.number} {task.title}
                {task.projectName ? ` · ${task.projectName}` : ""}
              </option>
            ))}
          </select>
          <Button
            type="button"
            className="button-quiet"
            data-testid="cycle-add"
            disabled={write.isPending || !candidate}
            onClick={() =>
              write.mutate({
                url: `${path}/${cycle.id}/tasks/${candidate}`,
                method: "PUT",
              })
            }
          >
            {t("cycles.add")}
          </Button>
        </div>
      )}
      {data.canManage && (
        <div className="cycles-close" data-testid="cycle-close-form">
          <h3>{t("cycles.closeTitle")}</h3>
          <p className="section-hint">
            {t("cycles.closeHint", { count: unfinished })}
          </p>
          {unfinished > 0 && (
            <div className="cycles-inline">
              <label htmlFor={ids.next}>{t("cycles.next")}</label>
              <select
                id={ids.next}
                data-testid="cycle-next"
                value={next}
                onChange={(event) => setNext(event.target.value)}
              >
                {openCycles.length === 0 && (
                  <option value="">{t("cycles.noNext")}</option>
                )}
                {openCycles.map((other) => (
                  <option key={other.id} value={other.id}>
                    {other.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <Button
            type="button"
            className="button-quiet"
            data-testid="cycle-close"
            disabled={write.isPending || (unfinished > 0 && !next)}
            onClick={() =>
              write.mutate({
                url: `${path}/${cycle.id}/close`,
                method: "POST",
                body: {
                  version: cycle.version,
                  nextCycleId: unfinished > 0 ? next : null,
                },
              })
            }
          >
            {t("cycles.close")}
          </Button>
        </div>
      )}
      {cycle.closedAt && cycle.carriedToId && (
        <p className="section-hint" data-testid="cycle-carried">
          {t("cycles.carried")}
        </p>
      )}
      {write.isError && (
        <p className="alert" role="alert">
          {t(errorKey(write.error))}
        </p>
      )}
    </section>
  );
}
