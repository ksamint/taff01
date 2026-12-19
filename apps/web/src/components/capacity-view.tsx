"use client";

// Capacity and weekly workload (plan 0005 T6, spec planning-time.md PT-6).
// One row per person, one column per organization-local week. Each cell keeps
// its units apart: hours available, task-days planned, hours logged. An
// admin sets the hours and sees everyone; anyone else sees only their own.
import "../styles/teams.css";
import "../styles/capacity.css";

import {
  type CapacityWeek,
  capacityViewSchema,
  memberCapacitySchema,
  type PersonCapacity,
  type CapacityView as View,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { currentSession } from "../lib/session-cache";
import { useWorkspace } from "./app-shell";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

const WEEKS = 6;

function shift(day: string, weeks: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + weeks * 7);
  return date.toISOString().slice(0, 10);
}

function useWeekLabel() {
  const { i18n } = useTranslation();
  const format = new Intl.DateTimeFormat(i18n.language, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return (day: string) => format.format(new Date(`${day}T00:00:00Z`));
}

function useHours() {
  const { i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language, {
    maximumFractionDigits: 2,
  });
  return (hours: number) => format.format(hours);
}

export function CapacityView() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { workspace } = useWorkspace();
  const confirmed = currentSession(client)?.confirmed !== false;
  const [from, setFrom] = useState<string | null>(null);
  const capacity = useQuery({
    queryKey: ["capacity", workspace.id, from] as const,
    enabled: confirmed,
    retry: false,
    queryFn: async () => {
      const query = new URLSearchParams({
        workspaceId: workspace.id,
        weeks: String(WEEKS),
      });
      if (from) query.set("from", from);
      return capacityViewSchema.parse(
        await request(`/api/capacity?${query.toString()}`),
      );
    },
  });
  const label = useWeekLabel();
  const view = capacity.data;
  const first = view?.weeks[0];
  return (
    <main className="teams" data-testid="capacity">
      <header className="teams-head">
        <div>
          <Link href="/orgs" className="section-hint">
            {t("capacity.back")}
          </Link>
          <h1>{t("capacity.title")}</h1>
        </div>
        {first && (
          <div className="capacity-nav">
            <Button
              type="button"
              className="button-quiet"
              data-testid="capacity-earlier"
              onClick={() => setFrom(shift(first, -WEEKS))}
            >
              {t("capacity.earlier")}
            </Button>
            <Button
              type="button"
              className="button-quiet"
              data-testid="capacity-this-week"
              disabled={from === null}
              onClick={() => setFrom(null)}
            >
              {t("capacity.thisWeek")}
            </Button>
            <Button
              type="button"
              className="button-quiet"
              data-testid="capacity-later"
              onClick={() => setFrom(shift(first, WEEKS))}
            >
              {t("capacity.later")}
            </Button>
          </div>
        )}
      </header>
      <p className="section-hint">
        {t(view?.canManage ? "capacity.hintAdmin" : "capacity.hint")}
      </p>
      <p className="section-hint" data-testid="capacity-units">
        {t("capacity.units")}
      </p>
      {capacity.isError && (
        <p className="alert" role="alert">
          {t(errorKey(capacity.error))}
        </p>
      )}
      {view && view.people.length === 0 && (
        <p className="section-hint">{t("capacity.empty")}</p>
      )}
      {view && view.people.length > 0 && (
        <div className="capacity-scroll">
          <table className="capacity-table" data-testid="capacity-table">
            <thead>
              <tr>
                <th scope="col">{t("capacity.person")}</th>
                {view.weeks.map((week) => (
                  <th
                    scope="col"
                    key={week}
                    aria-current={
                      week <= view.today && view.today < shift(week, 1)
                        ? "date"
                        : undefined
                    }
                  >
                    {t("capacity.week", { date: label(week) })}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.people.map((person) => (
                <tr key={person.memberId} data-testid="capacity-person">
                  <th scope="row">{person.name}</th>
                  {person.weeks.map((week) => (
                    <td key={week.weekStart}>
                      <Cell view={view} person={person} week={week} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

function Cell({
  view,
  person,
  week,
}: {
  view: View;
  person: PersonCapacity;
  week: CapacityWeek;
}) {
  const { t } = useTranslation();
  const hours = useHours();
  const label = useWeekLabel();
  const over =
    week.availableHours !== null && week.loggedHours > week.availableHours;
  return (
    <div
      className="capacity-cell"
      data-testid="capacity-cell"
      data-week={week.weekStart}
    >
      {person.canEdit ? (
        <HoursEditor
          key={`${week.weekStart}:${week.version ?? 0}`}
          workspaceId={view.workspaceId}
          memberId={person.memberId}
          week={week}
          label={t("capacity.hoursLabel", {
            name: person.name,
            date: label(week.weekStart),
          })}
        />
      ) : (
        <span data-testid="capacity-available">
          {week.availableHours === null
            ? t("capacity.notSet")
            : t("capacity.availableHours", {
                hours: hours(week.availableHours),
              })}
        </span>
      )}
      <span data-testid="capacity-planned">
        {t("capacity.planned", { count: week.plannedDays })}
      </span>
      {week.plannedTasks > 0 && (
        <span className="capacity-tasks">
          {t("capacity.tasks", { count: week.plannedTasks })}
        </span>
      )}
      <span
        data-testid="capacity-logged"
        className={over ? "capacity-over" : undefined}
      >
        {t("capacity.logged", { hours: hours(week.loggedHours) })}
      </span>
    </div>
  );
}

function HoursEditor({
  workspaceId,
  memberId,
  week,
  label,
}: {
  workspaceId: string;
  memberId: string;
  week: CapacityWeek;
  label: string;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const saved = week.availableHours === null ? "" : String(week.availableHours);
  const [value, setValue] = useState(saved);
  const save = useMutation({
    mutationFn: async () =>
      memberCapacitySchema.parse(
        await request(
          `/api/capacity/${encodeURIComponent(memberId)}/weeks/${week.weekStart}`,
          {
            method: "PUT",
            body: JSON.stringify({
              availableHours: Number(value),
              ...(week.version === null ? {} : { version: week.version }),
            }),
          },
        ),
      ),
    onSettled: () =>
      client.invalidateQueries({ queryKey: ["capacity", workspaceId] }),
  });
  const number = Number(value);
  const valid =
    value.trim() !== "" &&
    Number.isFinite(number) &&
    number >= 0 &&
    number <= 168 &&
    Math.round(number * 100) === number * 100;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid && value !== saved) save.mutate();
  };
  return (
    <form className="capacity-hours" onSubmit={submit}>
      <span className="capacity-input">
        <Input
          aria-label={label}
          data-testid="capacity-hours"
          inputMode="decimal"
          type="number"
          min={0}
          max={168}
          step={0.5}
          placeholder="—"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <span aria-hidden="true">{t("capacity.hoursUnit")}</span>
      </span>
      {value !== saved && (
        <Button
          type="submit"
          className="button-quiet"
          data-testid="capacity-save"
          disabled={!valid || save.isPending}
        >
          {t("capacity.save")}
        </Button>
      )}
      {save.isError && (
        <span className="alert" role="alert">
          {t(errorKey(save.error))}
        </span>
      )}
    </form>
  );
}
