"use client";

// Dashboards across projects (plan 0006 G5, spec projects.md PR-DB). Every
// figure comes from the Rust API, read with the viewer's own access.
import "../styles/dashboards.css";

import {
  type Dashboard,
  type DashboardData,
  type DashboardWidget,
  dashboardDataSchema,
  dashboardEditSchema,
  dashboardInputSchema,
  dashboardListSchema,
  dashboardSchema,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { useProjects } from "../lib/m5-queries";
import { currentSession } from "../lib/session-cache";
import { useWorkspace } from "./app-shell";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

const path = "/api/dashboards";
const WIDGETS: DashboardWidget[] = ["status", "risk", "budget", "milestones"];
const STATUSES = ["todo", "in_progress", "needs_review", "done"] as const;
type Draft = {
  id?: string;
  name: string;
  shared: boolean;
  widgets: DashboardWidget[];
  projectIds: string[];
};

export function DashboardsView() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { workspace } = useWorkspace();
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const listKey = ["dashboards", workspace.id] as const;
  const list = useQuery({
    queryKey: listKey,
    enabled: currentSession(client)?.confirmed !== false,
    queryFn: async () =>
      dashboardListSchema.parse(
        await request(`${path}?workspaceId=${workspace.id}`),
      ),
  });
  const dashboards = list.data ?? [];
  const current =
    dashboards.find((item) => item.id === selected) ?? dashboards[0] ?? null;
  const save = useMutation({
    mutationFn: async (input: Draft) => {
      const body = {
        name: input.name,
        shared: input.shared,
        widgets: input.widgets,
        projectIds: input.projectIds,
      };
      return dashboardSchema.parse(
        await request(input.id ? `${path}/${input.id}` : path, {
          method: input.id ? "PATCH" : "POST",
          body: JSON.stringify(
            input.id
              ? dashboardEditSchema.parse(body)
              : dashboardInputSchema.parse({
                  ...body,
                  workspaceId: workspace.id,
                }),
          ),
        }),
      );
    },
    onSuccess: (saved) => {
      setDraft(null);
      setSelected(saved.id);
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["dashboards"] }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) =>
      request(`${path}/${id}`, { method: "DELETE" }),
    onSuccess: () => setSelected(null),
    onSettled: () => client.invalidateQueries({ queryKey: ["dashboards"] }),
  });
  const canCreate = workspace.role !== "guest";
  const canEdit = (item: Dashboard) =>
    item.ownerId === workspace.memberId ||
    (item.shared && workspace.role === "admin");
  return (
    <main className="dashboards" data-testid="dashboards">
      <header className="dashboards-head">
        <h1>{t("dashboards.title")}</h1>
        {canCreate && (
          <Button
            data-testid="dashboard-new"
            onClick={() =>
              setDraft({
                name: "",
                shared: false,
                widgets: ["status", "risk"],
                projectIds: [],
              })
            }
          >
            {t("dashboards.new")}
          </Button>
        )}
      </header>
      {list.isError && (
        <p className="alert" role="alert">
          {t(errorKey(list.error))}
        </p>
      )}
      {dashboards.length > 0 && (
        <div className="dashboards-tabs" role="tablist">
          {dashboards.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={item.id === current?.id}
              onClick={() => setSelected(item.id)}
            >
              {item.name}
              {item.shared && (
                <span className="dashboards-shared">
                  {t("dashboards.shared")}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {draft && (
        <DashboardEditor
          draft={draft}
          onChange={setDraft}
          onCancel={() => setDraft(null)}
          onSave={() => save.mutate(draft)}
          pending={save.isPending}
          error={save.isError ? t(errorKey(save.error)) : null}
        />
      )}
      {list.isSuccess && dashboards.length === 0 && !draft && (
        <p className="section-hint">{t("dashboards.empty")}</p>
      )}
      {current && !draft && (
        <section aria-label={current.name}>
          {canEdit(current) && (
            <div className="dashboards-actions">
              <Button
                className="button-quiet"
                onClick={() => setDraft({ ...current })}
              >
                {t("dashboards.edit")}
              </Button>
              <Button
                className="button-quiet"
                disabled={remove.isPending}
                onClick={() => remove.mutate(current.id)}
              >
                {t("dashboards.delete")}
              </Button>
            </div>
          )}
          <DashboardBody dashboard={current} />
        </section>
      )}
    </main>
  );
}

function DashboardEditor({
  draft,
  onChange,
  onCancel,
  onSave,
  pending,
  error,
}: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  onCancel: () => void;
  onSave: () => void;
  pending: boolean;
  error: string | null;
}) {
  const { t } = useTranslation();
  const { workspace } = useWorkspace();
  const projects = useProjects(workspace.id);
  const id = useId();
  const toggle = <T,>(list: T[], value: T) =>
    list.includes(value)
      ? list.filter((item) => item !== value)
      : [...list, value];
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave();
  };
  return (
    <form
      className="dashboards-editor"
      onSubmit={submit}
      data-testid="dashboard-editor"
    >
      <Label htmlFor={`${id}-name`}>{t("dashboards.name")}</Label>
      <Input
        id={`${id}-name`}
        data-testid="dashboard-name"
        value={draft.name}
        maxLength={80}
        onChange={(event) => onChange({ ...draft, name: event.target.value })}
      />
      <label className="dashboards-check">
        <input
          type="checkbox"
          data-testid="dashboard-shared"
          checked={draft.shared}
          onChange={(event) =>
            onChange({ ...draft, shared: event.target.checked })
          }
        />
        {t("dashboards.shareHint")}
      </label>
      <fieldset>
        <legend>{t("dashboards.widgets")}</legend>
        {WIDGETS.map((widget) => (
          <label key={widget} className="dashboards-check">
            <input
              type="checkbox"
              data-testid={`dashboard-widget-${widget}`}
              checked={draft.widgets.includes(widget)}
              onChange={() =>
                onChange({ ...draft, widgets: toggle(draft.widgets, widget) })
              }
            />
            {t(`dashboards.widget.${widget}`)}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>{t("dashboards.projects")}</legend>
        <p className="section-hint">{t("dashboards.projectsHint")}</p>
        {(projects.data ?? [])
          .filter((project) => !project.archived)
          .map((project) => (
            <label key={project.id} className="dashboards-check">
              <input
                type="checkbox"
                checked={draft.projectIds.includes(project.id)}
                onChange={() =>
                  onChange({
                    ...draft,
                    projectIds: toggle(draft.projectIds, project.id),
                  })
                }
              />
              {project.name}
            </label>
          ))}
      </fieldset>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <div className="dashboards-actions">
        <Button
          type="submit"
          data-testid="dashboard-save"
          disabled={pending || !draft.name.trim() || draft.widgets.length === 0}
        >
          {t("dashboards.save")}
        </Button>
        <Button type="button" className="button-quiet" onClick={onCancel}>
          {t("dashboards.cancel")}
        </Button>
      </div>
    </form>
  );
}

function money(micros: number, currency: string, locale: string) {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(
    micros / 1_000_000,
  );
}

function DashboardBody({ dashboard }: { dashboard: Dashboard }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const data = useQuery({
    queryKey: ["dashboard-data", dashboard.id, dashboard.updatedAt] as const,
    enabled: currentSession(client)?.confirmed !== false,
    queryFn: async (): Promise<DashboardData> =>
      dashboardDataSchema.parse(await request(`${path}/${dashboard.id}/data`)),
  });
  if (data.isPending) return <p className="loading">{t("loading")}</p>;
  if (data.isError)
    return (
      <p className="alert" role="alert">
        {t(errorKey(data.error))}
      </p>
    );
  const show = new Set(dashboard.widgets);
  const rows = data.data.projects;
  const totals = Object.fromEntries(
    STATUSES.map((status) => [
      status,
      rows.reduce((sum, row) => sum + (row.tasks?.[status] ?? 0), 0),
    ]),
  );
  const atRisk = rows.filter(
    (row) => row.risk && row.risk.level !== "low",
  ).length;
  return (
    <div className="dashboards-body" data-testid="dashboard-body">
      <div className="dashboards-cards">
        <div className="dashboards-card">
          <b>{rows.length}</b>
          <span>{t("dashboards.projectCount")}</span>
        </div>
        {show.has("status") &&
          STATUSES.map((status) => (
            <div
              key={status}
              className="dashboards-card"
              data-testid={`dashboard-total-${status}`}
            >
              <b>{totals[status]}</b>
              <span>{t(`dashboards.status.${status}`)}</span>
            </div>
          ))}
        {show.has("risk") && (
          <div className="dashboards-card" data-testid="dashboard-at-risk">
            <b>{atRisk}</b>
            <span>{t("dashboards.atRisk")}</span>
          </div>
        )}
      </div>
      {data.data.hidden > 0 && (
        <p className="section-hint" data-testid="dashboard-hidden">
          {t("dashboards.hidden", { count: data.data.hidden })}
        </p>
      )}
      <div className="dashboards-table">
        <table>
          <thead>
            <tr>
              <th scope="col">{t("dashboards.project")}</th>
              {show.has("status") && (
                <th scope="col">{t("dashboards.widget.status")}</th>
              )}
              {show.has("risk") && (
                <th scope="col">{t("dashboards.widget.risk")}</th>
              )}
              {show.has("budget") && (
                <th scope="col">{t("dashboards.widget.budget")}</th>
              )}
              {show.has("milestones") && (
                <th scope="col">{t("dashboards.widget.milestones")}</th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.projectId} data-testid="dashboard-row">
                <th scope="row">{row.name}</th>
                {show.has("status") && (
                  <td>
                    {STATUSES.map((status) => row.tasks?.[status] ?? 0).join(
                      " · ",
                    )}
                  </td>
                )}
                {show.has("risk") && (
                  <td data-risk={row.risk?.level}>
                    {row.risk
                      ? t(`dashboards.risk.${row.risk.level}`, {
                          defaultValue: row.risk.level,
                        })
                      : "—"}
                    {row.risk?.forecastEnd && (
                      <span className="section-hint">
                        {" "}
                        · {row.risk.forecastEnd}
                      </span>
                    )}
                  </td>
                )}
                {show.has("budget") && (
                  <td>
                    {row.finance?.budget
                      ? `${money(
                          row.finance.byCurrency.find(
                            (item) =>
                              item.currency === row.finance?.budget?.currency,
                          )?.totalMicros ?? 0,
                          row.finance.budget.currency,
                          i18n.language,
                        )} / ${money(
                          row.finance.budget.amountMicros,
                          row.finance.budget.currency,
                          i18n.language,
                        )}`
                      : row.finance
                        ? t("dashboards.noBudget")
                        : "—"}
                  </td>
                )}
                {show.has("milestones") && (
                  <td>
                    {row.nextMilestone
                      ? `${row.nextMilestone.name} · ${row.nextMilestone.date}`
                      : "—"}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
