"use client";

// Goals (plan 0005 W3, spec work-structure.md WS-5). Anyone in the
// organization but a guest creates a goal and owns it; the owner and admins
// record values, link collections and projects and edit it; only an admin
// hands it to another owner. A goal grants nothing.
import "../styles/teams.css";

import {
  collectionListSchema,
  type Goal,
  goalEditSchema,
  goalInputSchema,
  goalListSchema,
  goalProgress,
  goalSchema,
  goalUpdateListSchema,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { useProjects } from "../lib/m5-queries";
import { useMembers } from "../lib/queries";
import { currentSession } from "../lib/session-cache";
import { useWorkspace } from "./app-shell";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

const path = "/api/goals";

/** A typed number, or null when the field does not hold one. */
function parsed(value: string) {
  const number = Number(value.trim());
  return value.trim() !== "" && Number.isFinite(number) ? number : null;
}

function useFormat() {
  const { i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language, {
    maximumFractionDigits: 2,
  });
  return (value: number, unit: string) =>
    unit ? `${format.format(value)} ${unit}` : format.format(value);
}

function Progress({ goal }: { goal: Goal }) {
  const { t } = useTranslation();
  const percent = Math.round(goalProgress(goal) * 100);
  return (
    <span
      className="goals-bar"
      role="meter"
      aria-label={t("goals.progress")}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <span style={{ inlineSize: `${percent}%` }} />
    </span>
  );
}

export function GoalsView() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { workspace } = useWorkspace();
  const format = useFormat();
  const guest = workspace.role === "guest";
  const admin = workspace.role === "admin";
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ["goals", workspace.id] as const,
    enabled: !guest && currentSession(client)?.confirmed !== false,
    queryFn: async () =>
      goalListSchema.parse(
        await request(`${path}?workspaceId=${workspace.id}`),
      ),
  });
  const goals = list.data ?? [];
  const current = goals.find((item) => item.id === selected) ?? null;
  return (
    <main className="teams" data-testid="goals">
      <header className="teams-head">
        <div>
          <Link href="/orgs" className="section-hint">
            {t("goals.back")}
          </Link>
          <h1>{t("goals.title")}</h1>
        </div>
        {!guest && !creating && (
          <Button data-testid="goal-new" onClick={() => setCreating(true)}>
            {t("goals.new")}
          </Button>
        )}
      </header>
      <p className="section-hint">{t("goals.hint")}</p>
      {guest && (
        <p className="alert" role="alert" data-testid="goals-guest">
          {t("goals.guest")}
        </p>
      )}
      {list.isError && (
        <p className="alert" role="alert">
          {t(errorKey(list.error))}
        </p>
      )}
      {creating && (
        <GoalCreate
          onDone={(goal) => {
            setCreating(false);
            if (goal) setSelected(goal.id);
          }}
        />
      )}
      {list.isSuccess && goals.length === 0 && !creating && (
        <p className="section-hint" data-testid="goals-empty">
          {t("goals.empty")}
        </p>
      )}
      <div className="teams-layout">
        {goals.length > 0 && (
          <ul className="teams-list" aria-label={t("goals.title")}>
            {goals.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  data-testid="goal-row"
                  aria-current={item.id === current?.id}
                  onClick={() => setSelected(item.id)}
                >
                  <strong>{item.name}</strong>
                  <Progress goal={item} />
                  <span className="section-hint">
                    {t("goals.summary", {
                      current: format(item.currentValue, item.unit),
                      target: format(item.targetValue, item.unit),
                      progress: Math.round(goalProgress(item) * 100),
                    })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {current && (
          <GoalDetail
            key={`${current.id}:${current.version}`}
            goal={current}
            admin={admin}
            onArchived={() => setSelected(null)}
          />
        )}
      </div>
    </main>
  );
}

function useGoalWrite() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      url,
      method,
      body,
    }: {
      url: string;
      method: "POST" | "PATCH" | "DELETE";
      body?: unknown;
    }) =>
      goalSchema.parse(
        await request(url, {
          method,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      ),
    onSettled: () => {
      client.invalidateQueries({ queryKey: ["goals"] });
      client.invalidateQueries({ queryKey: ["goal-updates"] });
    },
  });
}

function MeasureFields({
  id,
  unit,
  start,
  target,
  onUnit,
  onStart,
  onTarget,
}: {
  id: string;
  unit: string;
  start: string;
  target: string;
  onUnit: (value: string) => void;
  onStart: (value: string) => void;
  onTarget: (value: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="teams-inline goals-measure">
      <Label htmlFor={`${id}-start`}>{t("goals.start")}</Label>
      <Input
        id={`${id}-start`}
        data-testid="goal-start"
        inputMode="decimal"
        value={start}
        onChange={(event) => onStart(event.target.value)}
      />
      <Label htmlFor={`${id}-target`}>{t("goals.target")}</Label>
      <Input
        id={`${id}-target`}
        data-testid="goal-target"
        inputMode="decimal"
        value={target}
        onChange={(event) => onTarget(event.target.value)}
      />
      <Label htmlFor={`${id}-unit`}>{t("goals.unit")}</Label>
      <Input
        id={`${id}-unit`}
        data-testid="goal-unit"
        value={unit}
        maxLength={24}
        placeholder={t("goals.unitHint")}
        onChange={(event) => onUnit(event.target.value)}
      />
    </div>
  );
}

/** The measure is valid when both numbers are typed and differ. */
function measure(start: string, target: string) {
  const from = parsed(start);
  const to = parsed(target);
  return from !== null && to !== null && from !== to
    ? { startValue: from, targetValue: to }
    : null;
}

function GoalCreate({ onDone }: { onDone: (goal: Goal | null) => void }) {
  const { t } = useTranslation();
  const { workspace } = useWorkspace();
  const write = useGoalWrite();
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const [start, setStart] = useState("0");
  const [target, setTarget] = useState("");
  const id = useId();
  const values = measure(start, target);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!values) return;
    write.mutate(
      {
        url: path,
        method: "POST",
        body: goalInputSchema.parse({
          workspaceId: workspace.id,
          name,
          unit,
          ...values,
        }),
      },
      { onSuccess: (goal) => onDone(goal) },
    );
  };
  return (
    <form className="teams-form" onSubmit={submit} data-testid="goal-create">
      <Label htmlFor={`${id}-name`}>{t("goals.name")}</Label>
      <Input
        id={`${id}-name`}
        data-testid="goal-name"
        value={name}
        maxLength={120}
        onChange={(event) => setName(event.target.value)}
      />
      <MeasureFields
        id={id}
        unit={unit}
        start={start}
        target={target}
        onUnit={setUnit}
        onStart={setStart}
        onTarget={setTarget}
      />
      {write.isError && (
        <p className="alert" role="alert">
          {t(errorKey(write.error))}
        </p>
      )}
      <div className="teams-actions">
        <Button
          type="submit"
          data-testid="goal-save"
          disabled={write.isPending || !name.trim() || !values}
        >
          {t("goals.create")}
        </Button>
        <Button
          type="button"
          className="button-quiet"
          onClick={() => onDone(null)}
        >
          {t("goals.cancel")}
        </Button>
      </div>
    </form>
  );
}

function GoalDetail({
  goal,
  admin,
  onArchived,
}: {
  goal: Goal;
  admin: boolean;
  onArchived: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { workspace } = useWorkspace();
  const format = useFormat();
  const members = useMembers(workspace.id);
  const projects = useProjects(workspace.id);
  const collections = useQuery({
    queryKey: ["collections", workspace.id] as const,
    queryFn: async () =>
      collectionListSchema.parse(
        await request(`/api/collections?workspaceId=${workspace.id}`),
      ),
  });
  const updates = useQuery({
    queryKey: ["goal-updates", goal.id] as const,
    queryFn: async () =>
      goalUpdateListSchema.parse(await request(`${path}/${goal.id}/updates`)),
  });
  const write = useGoalWrite();
  const manage = admin || goal.ownerMemberId === workspace.memberId;
  const [name, setName] = useState(goal.name);
  const [unit, setUnit] = useState(goal.unit);
  const [start, setStart] = useState(String(goal.startValue));
  const [target, setTarget] = useState(String(goal.targetValue));
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [link, setLink] = useState("");
  const id = useId();
  const goalPath = `${path}/${goal.id}`;
  const memberName = (memberId: string | null) =>
    (memberId &&
      members.data?.find((member) => member.id === memberId)?.name) ||
    t("goals.nobody");
  const edit = (
    change: Partial<{
      name: string;
      unit: string;
      startValue: number;
      targetValue: number;
      ownerMemberId: string | null;
      archived: boolean;
    }>,
  ) =>
    write.mutate(
      {
        url: goalPath,
        method: "PATCH",
        body: goalEditSchema.parse({
          version: goal.version,
          name: goal.name,
          unit: goal.unit,
          startValue: goal.startValue,
          targetValue: goal.targetValue,
          ownerMemberId: goal.ownerMemberId,
          archived: false,
          ...change,
        }),
      },
      { onSuccess: (saved) => saved.archivedAt && onArchived() },
    );
  const values = measure(start, target);
  const changed =
    name.trim() !== goal.name ||
    unit.trim() !== goal.unit ||
    values?.startValue !== goal.startValue ||
    values?.targetValue !== goal.targetValue;
  const people = (members.data ?? []).filter(
    (member) => member.kind === "person" && member.role !== "guest",
  );
  const linked = new Set(
    goal.links.map((item) => item.collectionId ?? item.projectId),
  );
  const freeCollections = (collections.data ?? []).filter(
    (item) => !linked.has(item.id),
  );
  const freeProjects = (projects.data ?? []).filter(
    (project) => !project.archived && !linked.has(project.id),
  );
  const measured = parsed(value);
  const when = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <section
      className="teams-detail"
      aria-label={goal.name}
      data-testid="goal-detail"
    >
      {manage ? (
        <form
          className="teams-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (values) edit({ name, unit, ...values });
          }}
        >
          <Label htmlFor={`${id}-rename`}>{t("goals.name")}</Label>
          <Input
            id={`${id}-rename`}
            data-testid="goal-rename"
            value={name}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
          />
          <MeasureFields
            id={id}
            unit={unit}
            start={start}
            target={target}
            onUnit={setUnit}
            onStart={setStart}
            onTarget={setTarget}
          />
          <div className="teams-actions">
            <Button
              type="submit"
              className="button-quiet"
              data-testid="goal-edit-save"
              disabled={write.isPending || !name.trim() || !values || !changed}
            >
              {t("goals.save")}
            </Button>
          </div>
        </form>
      ) : (
        <h2>{goal.name}</h2>
      )}
      {write.isError && (
        <p className="alert" role="alert">
          {t(errorKey(write.error))}
        </p>
      )}
      <dl className="collections-rollup" data-testid="goal-figures">
        <div>
          <dt>{t("goals.current")}</dt>
          <dd data-testid="goal-current">
            {format(goal.currentValue, goal.unit)}
          </dd>
        </div>
        <div>
          <dt>{t("goals.target")}</dt>
          <dd data-testid="goal-target-value">
            {format(goal.targetValue, goal.unit)}
          </dd>
        </div>
        <div>
          <dt>{t("goals.progress")}</dt>
          <dd data-testid="goal-progress">
            {Math.round(goalProgress(goal) * 100)}%
          </dd>
        </div>
      </dl>
      <Progress goal={goal} />
      {admin ? (
        <div className="teams-inline">
          <Label htmlFor={`${id}-owner`}>{t("goals.owner")}</Label>
          <select
            id={`${id}-owner`}
            data-testid="goal-owner"
            value={goal.ownerMemberId ?? ""}
            disabled={write.isPending}
            onChange={(event) =>
              event.target.value && edit({ ownerMemberId: event.target.value })
            }
          >
            {!goal.ownerMemberId && (
              <option value="">{t("goals.nobody")}</option>
            )}
            {people.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <p data-testid="goal-owner-name">
          {t("goals.owner")}: <strong>{memberName(goal.ownerMemberId)}</strong>
        </p>
      )}
      {manage && (
        <form
          className="teams-inline"
          data-testid="goal-measure"
          onSubmit={(event) => {
            event.preventDefault();
            if (measured === null) return;
            write.mutate(
              {
                url: `${goalPath}/updates`,
                method: "POST",
                body: { value: measured, note },
              },
              {
                onSuccess: () => {
                  setValue("");
                  setNote("");
                },
              },
            );
          }}
        >
          <Label htmlFor={`${id}-value`}>{t("goals.record")}</Label>
          <Input
            id={`${id}-value`}
            data-testid="goal-value"
            inputMode="decimal"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          <Input
            aria-label={t("goals.note")}
            data-testid="goal-note"
            placeholder={t("goals.note")}
            value={note}
            maxLength={280}
            onChange={(event) => setNote(event.target.value)}
          />
          <Button
            type="submit"
            className="button-quiet"
            data-testid="goal-value-save"
            disabled={write.isPending || measured === null}
          >
            {t("goals.recordSave")}
          </Button>
        </form>
      )}
      <h3>{t("goals.links")}</h3>
      <ul className="teams-rows" data-testid="goal-links">
        {goal.links.map((item) => (
          <li key={item.id}>
            {item.projectId ? (
              <Link href={`/projects/${item.projectId}`}>{item.name}</Link>
            ) : (
              <Link href="/orgs/collections">{item.name}</Link>
            )}
            <span className="section-hint">
              {item.projectId ? t("goals.project") : t("goals.collection")}
            </span>
            {manage && (
              <Button
                className="button-quiet"
                aria-label={t("goals.removeLink", { name: item.name })}
                disabled={write.isPending}
                onClick={() =>
                  write.mutate({
                    url: `${goalPath}/links/${item.id}`,
                    method: "DELETE",
                  })
                }
              >
                {t("goals.remove")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {goal.links.length === 0 && (
        <p className="section-hint">{t("goals.noLinks")}</p>
      )}
      {manage && freeCollections.length + freeProjects.length > 0 && (
        <div className="teams-inline">
          <select
            aria-label={t("goals.addLink")}
            data-testid="goal-add-link"
            value={link}
            onChange={(event) => setLink(event.target.value)}
          >
            <option value="">{t("goals.addLink")}</option>
            {freeCollections.length > 0 && (
              <optgroup label={t("goals.collection")}>
                {freeCollections.map((item) => (
                  <option key={item.id} value={`collection:${item.id}`}>
                    {item.name}
                  </option>
                ))}
              </optgroup>
            )}
            {freeProjects.length > 0 && (
              <optgroup label={t("goals.project")}>
                {freeProjects.map((project) => (
                  <option key={project.id} value={`project:${project.id}`}>
                    {project.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <Button
            className="button-quiet"
            data-testid="goal-add-link-save"
            disabled={write.isPending || !link}
            onClick={() => {
              const [kind, target] = link.split(":");
              write.mutate(
                {
                  url: `${goalPath}/links`,
                  method: "POST",
                  body:
                    kind === "collection"
                      ? { collectionId: target }
                      : { projectId: target },
                },
                { onSuccess: () => setLink("") },
              );
            }}
          >
            {t("goals.add")}
          </Button>
        </div>
      )}
      <h3>{t("goals.history")}</h3>
      <ol className="teams-rows goals-history" data-testid="goal-history">
        {(updates.data ?? []).map((update) => (
          <li key={update.id}>
            <strong>{format(update.value, goal.unit)}</strong>
            <span className="section-hint">
              {when.format(new Date(update.createdAt))} ·{" "}
              {memberName(update.memberId)}
            </span>
            {update.note && <span>{update.note}</span>}
          </li>
        ))}
      </ol>
      {updates.isSuccess && updates.data.length === 0 && (
        <p className="section-hint">{t("goals.noHistory")}</p>
      )}
      {manage && (
        <div className="teams-actions">
          <Button
            className="button-quiet"
            data-testid="goal-archive"
            disabled={write.isPending}
            onClick={() => edit({ archived: true })}
          >
            {t("goals.archive")}
          </Button>
        </div>
      )}
    </section>
  );
}
