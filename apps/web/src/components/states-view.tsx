"use client";

// Named states (plan 0005 E2, spec workflow.md WF-2). Pick a team or a
// project and see its states inside the four fixed statuses. An admin, or the
// lead of the team, adds, renames, reorders, archives and restores them;
// everyone else but a guest reads them. Tasks take a state in task detail.
import "../styles/teams.css";
import "../styles/states.css";

import {
  type ScopeStates,
  type StateCategory,
  scopeStatesSchema,
  stateCategorySchema,
  teamListSchema,
  type WorkflowState,
  workflowStateSchema,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { useProjects } from "../lib/m5-queries";
import { currentSession } from "../lib/session-cache";
import { useWorkspace } from "./app-shell";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

const path = "/api/workflow-states";
const CATEGORIES = stateCategorySchema.options;

type Scope = { kind: "team" | "project"; id: string };

function scopeValue(scope: Scope | null) {
  return scope ? `${scope.kind}:${scope.id}` : "";
}

export function StatesView() {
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
  const projects = useProjects(workspace.id);
  const [chosen, setChosen] = useState<Scope | null>(null);
  const activeTeams = teams.data ?? [];
  const activeProjects = (projects.data ?? []).filter(
    (project) => !project.archived,
  );
  const scope: Scope | null =
    chosen ??
    (activeTeams[0]
      ? { kind: "team", id: activeTeams[0].id }
      : activeProjects[0]
        ? { kind: "project", id: activeProjects[0].id }
        : null);
  const states = useQuery({
    queryKey: ["workflow-states", scope?.kind, scope?.id] as const,
    enabled: !guest && confirmed && scope !== null,
    retry: false,
    queryFn: async () =>
      scopeStatesSchema.parse(
        await request(
          `${path}?${scope?.kind === "team" ? "teamId" : "projectId"}=${encodeURIComponent(scope?.id ?? "")}`,
        ),
      ),
  });
  return (
    <main className="teams" data-testid="states">
      <header className="teams-head">
        <div>
          <Link href="/orgs" className="section-hint">
            {t("states.back")}
          </Link>
          <h1>{t("states.title")}</h1>
        </div>
      </header>
      <p className="section-hint">{t("states.hint")}</p>
      {guest && (
        <p className="alert" role="alert" data-testid="states-guest">
          {t("states.guest")}
        </p>
      )}
      {!guest && (
        <div className="teams-inline">
          <label htmlFor={picker}>{t("states.scope")}</label>
          <select
            id={picker}
            data-testid="states-scope"
            value={scopeValue(scope)}
            onChange={(event) => {
              const [kind, id] = event.target.value.split(":");
              if ((kind === "team" || kind === "project") && id)
                setChosen({ kind, id });
            }}
          >
            {scope === null && <option value="">{t("states.noScope")}</option>}
            {activeTeams.length > 0 && (
              <optgroup label={t("states.teams")}>
                {activeTeams.map((team) => (
                  <option key={team.id} value={`team:${team.id}`}>
                    {team.name}
                  </option>
                ))}
              </optgroup>
            )}
            {activeProjects.length > 0 && (
              <optgroup label={t("states.projects")}>
                {activeProjects.map((project) => (
                  <option key={project.id} value={`project:${project.id}`}>
                    {project.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
      )}
      {(states.isError || teams.isError) && (
        <p className="alert" role="alert">
          {t(errorKey(states.error ?? teams.error))}
        </p>
      )}
      {scope && states.data && (
        <ScopeBoard key={scopeValue(scope)} scope={scope} data={states.data} />
      )}
    </main>
  );
}

function ScopeBoard({ scope, data }: { scope: Scope; data: ScopeStates }) {
  const { t } = useTranslation();
  return (
    <>
      {data.canManage ? (
        <p className="section-hint" data-testid="states-manage">
          {t("states.manageHint")}
        </p>
      ) : (
        <p className="section-hint" data-testid="states-readonly">
          {t("states.readOnly")}
        </p>
      )}
      <div className="states-board">
        {CATEGORIES.map((category) => (
          <CategoryColumn
            key={category}
            scope={scope}
            category={category}
            own={data.states.filter((state) => state.category === category)}
            inherited={data.inherited.filter(
              (state) => state.category === category,
            )}
            canManage={data.canManage}
          />
        ))}
      </div>
    </>
  );
}

function CategoryColumn({
  scope,
  category,
  own,
  inherited,
  canManage,
}: {
  scope: Scope;
  category: StateCategory;
  own: WorkflowState[];
  inherited: WorkflowState[];
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const heading = useId();
  const field = useId();
  const [name, setName] = useState("");
  const active = own.filter((state) => !state.archivedAt);
  const archived = own.filter((state) => state.archivedAt);
  const add = useMutation({
    mutationFn: async (value: string) =>
      workflowStateSchema.parse(
        await request(path, {
          method: "POST",
          body: JSON.stringify({
            [scope.kind === "team" ? "teamId" : "projectId"]: scope.id,
            category,
            name: value,
          }),
        }),
      ),
    onSuccess: () => setName(""),
    onSettled: () =>
      client.invalidateQueries({ queryKey: ["workflow-states"] }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = name.trim();
    if (value) add.mutate(value);
  };
  return (
    <section
      className="states-column"
      aria-labelledby={heading}
      data-testid={`states-column-${category}`}
    >
      <h2 id={heading}>{t(`status.${category}`)}</h2>
      {inherited.length > 0 && (
        <ul className="states-inherited" aria-label={t("states.fromTeam")}>
          {inherited.map((state) => (
            <li key={state.id} data-testid="state-inherited">
              {state.name}
              <span className="section-hint"> · {t("states.team")}</span>
            </li>
          ))}
        </ul>
      )}
      {own.length === 0 && inherited.length === 0 && (
        <p className="section-hint">{t("states.none")}</p>
      )}
      <ol className="states-list">
        {active.map((state, index) => (
          <StateRow
            key={`${state.id}:${state.version}`}
            state={state}
            index={index}
            last={index === active.length - 1}
            canManage={canManage}
          />
        ))}
        {archived.map((state) => (
          <StateRow
            key={`${state.id}:${state.version}`}
            state={state}
            index={active.length}
            last
            canManage={canManage}
          />
        ))}
      </ol>
      {canManage && (
        <form className="states-add" onSubmit={submit}>
          <label className="sr-only" htmlFor={field}>
            {t("states.newLabel", { status: t(`status.${category}`) })}
          </label>
          <Input
            id={field}
            data-testid="state-new-name"
            value={name}
            maxLength={40}
            placeholder={t("states.newPlaceholder")}
            onChange={(event) => setName(event.target.value)}
          />
          <Button
            type="submit"
            data-testid="state-add"
            disabled={add.isPending || name.trim() === ""}
          >
            {t("states.add")}
          </Button>
        </form>
      )}
      {add.isError && (
        <p className="alert" role="alert">
          {t(errorKey(add.error))}
        </p>
      )}
    </section>
  );
}

function StateRow({
  state,
  index,
  last,
  canManage,
}: {
  state: WorkflowState;
  index: number;
  last: boolean;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [name, setName] = useState(state.name);
  const archived = state.archivedAt !== null;
  const edit = useMutation({
    mutationFn: async (next: {
      name: string;
      position: number;
      archived: boolean;
    }) =>
      workflowStateSchema.parse(
        await request(`${path}/${state.id}`, {
          method: "PATCH",
          body: JSON.stringify({ version: state.version, ...next }),
        }),
      ),
    onSettled: () =>
      client.invalidateQueries({ queryKey: ["workflow-states"] }),
  });
  const rename = () => {
    const value = name.trim();
    if (!value || value === state.name) return setName(state.name);
    edit.mutate({ name: value, position: index, archived });
  };
  if (!canManage)
    return (
      <li className="states-row" data-testid="state-row">
        <span>{state.name}</span>
        {archived && (
          <span className="section-hint"> · {t("states.archived")}</span>
        )}
      </li>
    );
  return (
    <li className="states-row" data-testid="state-row">
      <Input
        aria-label={t("states.rename", { name: state.name })}
        data-testid="state-name"
        value={name}
        maxLength={40}
        disabled={archived || edit.isPending}
        onChange={(event) => setName(event.target.value)}
        onBlur={rename}
        onKeyDown={(event) => {
          if (event.key === "Enter") rename();
        }}
      />
      {!archived && (
        <>
          <Button
            className="button-quiet"
            data-testid="state-up"
            aria-label={t("states.up", { name: state.name })}
            disabled={index === 0 || edit.isPending}
            onClick={() =>
              edit.mutate({ name: state.name, position: index - 1, archived })
            }
          >
            ↑
          </Button>
          <Button
            className="button-quiet"
            data-testid="state-down"
            aria-label={t("states.down", { name: state.name })}
            disabled={last || edit.isPending}
            onClick={() =>
              edit.mutate({ name: state.name, position: index + 1, archived })
            }
          >
            ↓
          </Button>
        </>
      )}
      <Button
        className="button-quiet"
        data-testid="state-archive"
        disabled={edit.isPending}
        onClick={() =>
          edit.mutate({
            name: state.name,
            position: index,
            archived: !archived,
          })
        }
      >
        {archived ? t("states.restore") : t("states.archive")}
      </Button>
      {edit.isError && (
        <span className="alert" role="alert">
          {t(errorKey(edit.error))}
        </span>
      )}
    </li>
  );
}
