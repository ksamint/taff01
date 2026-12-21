"use client";

import "../styles/teams.css";
import "../styles/agent-operations.css";
import {
  type AgentOperations,
  type AgentPolicy,
  agentOperationsSchema,
  agentPreviewSchema,
  agentRevisionsSchema,
  saveAgentOperationsSchema,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { AgentRehearsal } from "./agent-rehearsal";
import { useWorkspace } from "./app-shell";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Switch } from "./ui/switch";

const path = "/api/agent-operations";
const sections = [
  "policy",
  "providers",
  "executors",
  "definitions",
  "handoffs",
  "preview",
  "rehearse",
] as const;
type Section = (typeof sections)[number];
type Definition = AgentPolicy["definitions"][number];
const categories = ["aggregates", "task", "attachments", "memory"] as const;
const triggers = ["manual", "assignment", "label", "state"] as const;
type Edit = (update: (copy: AgentOperations) => void) => void;
type EditorProps = { data: AgentOperations; change: Edit };

function toggle(items: string[], id: string) {
  return items.includes(id)
    ? items.filter((item) => item !== id)
    : [...items, id];
}

function useLabels() {
  const { t } = useTranslation();
  return (key: string) => t(`agentOperations.${key}`);
}

// Keep budgets in integer microdollars on the wire. Never round a seventh decimal.
function Budget({
  value,
  onChange,
}: {
  value: number;
  onChange: (amount: number) => void;
}) {
  const label = useLabels();
  return (
    <label>
      {label("budget")}
      <Input
        type="number"
        min={0}
        step={0.000001}
        data-testid="operations-budget"
        value={Number.isFinite(value) ? value / 1_000_000 : ""}
        onChange={(e) => {
          const n = e.currentTarget.valueAsNumber;
          const micros = Math.round(n * 1_000_000);
          onChange(micros / 1_000_000 === n ? micros : Number.NaN);
        }}
      />
    </label>
  );
}

export function AgentOperationsView() {
  const { t } = useTranslation();
  const { workspace, confirmed } = useWorkspace();
  const admin = workspace.role === "admin";
  const result = useQuery({
    queryKey: ["agent-operations", workspace.id],
    gcTime: 0,
    enabled: confirmed && admin,
    retry: false,
    queryFn: async ({ signal }) =>
      agentOperationsSchema.parse(
        await request(`${path}?workspaceId=${workspace.id}`, {
          signal,
          cache: "no-store",
        }),
      ),
  });
  return (
    <main className="teams agent-operations" data-testid="agent-operations">
      <header className="teams-head">
        <div>
          <Link className="section-hint" href="/orgs">
            {t("capacity.back")}
          </Link>
          <h1>{t("agentOperations.title")}</h1>
        </div>
        <strong>{workspace.name}</strong>
      </header>
      {!admin || result.isError ? (
        <p role="alert" className="alert">
          {t(!admin ? "errors.forbidden" : errorKey(result.error))}
        </p>
      ) : confirmed && result.data ? (
        <Console key={workspace.id} saved={result.data} />
      ) : (
        <p role="status">{t("working")}</p>
      )}
    </main>
  );
}

function Console({ saved }: { saved: AgentOperations }) {
  const { t } = useTranslation();
  const label = useLabels();
  const client = useQueryClient();
  const [section, select] = useState<Section>("policy");
  const [draft, setDraft] = useState<AgentOperations | null>(null);
  const data = draft ?? saved;
  const key = ["agent-operations", saved.workspaceId];
  const stale =
    data.version !== saved.version ||
    data.registryVersion !== saved.registryVersion ||
    data.systemAdmin !== saved.systemAdmin;
  const save = useMutation({
    mutationFn: async () => {
      const {
        workspaceId,
        version,
        registryVersion,
        policy,
        providers,
        systemAdmin,
      } = data;
      const body = saveAgentOperationsSchema.parse({
        workspaceId,
        version,
        registryVersion,
        policy,
        ...(systemAdmin &&
        JSON.stringify(providers) !== JSON.stringify(saved.providers)
          ? { providers }
          : {}),
      });
      return agentOperationsSchema.parse(
        await request(path, { method: "PUT", body: JSON.stringify(body) }),
      );
    },
    onSuccess: (next) => {
      client.setQueryData(key, next);
      setDraft(null);
    },
  });
  const change: Edit = (update) => {
    const copy = structuredClone(data);
    update(copy);
    setDraft(copy);
    save.reset();
  };
  const props = { data, change, saved };
  const invalid = problem(data);
  return (
    <>
      <p className="ops-banner">{label("simulation")}</p>
      <nav className="ops-tabs" aria-label={label("title")}>
        {sections.map((id) => (
          <Button
            key={id}
            type="button"
            className="button-quiet"
            data-testid={`operations-nav-${id}`}
            aria-current={section === id ? "page" : undefined}
            onClick={() => select(id)}
          >
            {label(id)}
          </Button>
        ))}
      </nav>
      <fieldset className="ops-panel" disabled={save.isPending || stale}>
        <legend>{label(section)}</legend>
        <div hidden={section !== "rehearse"}>
          <AgentRehearsal workspaceId={saved.workspaceId} />
        </div>
        {section === "policy" && (
          <div className="teams-detail">
            <label className="ops-check">
              <Switch
                data-testid="operations-hold"
                checked={data.policy.hold}
                onChange={() =>
                  change(({ policy: p }) => {
                    p.hold = !p.hold;
                  })
                }
              />
              {label("hold")}
            </label>
            <label className="ops-check">
              <Switch
                data-testid="operations-restricted"
                checked={data.policy.restricted}
                onChange={() =>
                  change(({ policy: p }) => {
                    p.restricted = !p.restricted;
                  })
                }
              />
              {label("restricted")}
            </label>
            <p className="section-hint">{label("restrictedHint")}</p>
            <Budget
              value={data.policy.budgetMicros}
              onChange={(value) =>
                change(({ policy: p }) => {
                  p.budgetMicros = value;
                })
              }
            />
          </div>
        )}
        {section === "providers" && <Providers {...props} />}
        {section === "executors" && <Executors {...props} />}
        {section === "definitions" && <Definitions {...props} />}
        {section === "handoffs" && <Handoffs {...props} />}
        {section === "preview" &&
          (draft ? (
            <p>{label("saveFirst")}</p>
          ) : (
            <Preview
              key={`${saved.version}-${saved.registryVersion}`}
              data={saved}
            />
          ))}
      </fieldset>
      <footer className="ops-footer">
        {save.error || stale ? (
          <p className="alert" role="alert">
            {t(stale ? "errors.conflict" : errorKey(save.error))}
          </p>
        ) : (
          <span role="status">
            {draft ? label("unsaved") : save.isSuccess ? label("saved") : null}
          </span>
        )}
        {invalid && draft && (
          <Button
            type="button"
            className="button-link"
            onClick={() => select(invalid.section)}
          >
            {label(invalid.message)}
          </Button>
        )}
        <div className="teams-actions">
          <Button
            type="button"
            disabled={save.isPending || !draft}
            onClick={() => {
              setDraft(null);
              save.reset();
              void client.invalidateQueries({ queryKey: key });
            }}
          >
            {label("discard")}
          </Button>
          <Button
            type="button"
            className="button-primary"
            data-testid="operations-save"
            disabled={!draft || !!invalid || save.isPending || stale}
            onClick={() => save.mutate()}
          >
            {save.isPending ? t("working") : label("save")}
          </Button>
        </div>
      </footer>
    </>
  );
}

function problem(
  data: AgentOperations,
): { section: Section; message: string } | undefined {
  const p = data.policy;
  const budget = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (!budget(p.budgetMicros))
    return { section: "policy", message: "invalidBudget" };
  if (data.providers.some((v) => !v.name.trim() || !v.model.trim()))
    return { section: "providers", message: "invalidProvider" };
  if (p.grants.some((g) => g.enabled && !g.categories.length))
    return { section: "providers", message: "invalidGrant" };
  if (p.executors.some((x) => !x.name.trim()))
    return { section: "executors", message: "invalidExecutor" };
  for (const d of p.definitions) {
    if (
      !d.instructions.trim() ||
      !d.executorIds.length ||
      !budget(d.budgetMicros) ||
      ((d.trigger === "label" || d.trigger === "state") && !d.condition.trim())
    )
      return { section: "definitions", message: "invalidDefinition" };
    if (
      p.executors.some(
        (x) => x.kind === "managed" && d.executorIds.includes(x.id),
      ) &&
      !p.grants.some((g) => g.providerId === d.providerId)
    )
      return { section: "definitions", message: "missingModel" };
  }
}

function Providers({
  data,
  change,
  saved,
}: EditorProps & { saved: AgentOperations }) {
  const label = useLabels();
  return (
    <>
      <p className="section-hint">
        {label(data.systemAdmin ? "registryHint" : "grantHint")}
      </p>
      {!data.providers.length && <p>{label("noProviders")}</p>}
      {data.providers.map(({ id, name, model, enabled }, i) => {
        const existing = saved.providers.some((p) => p.id === id);
        const grant = data.policy.grants.find((v) => v.providerId === id);
        const assigned = data.policy.definitions.some(
          (d) => d.providerId === id,
        );
        return (
          <section className="teams-detail" key={id}>
            {data.systemAdmin ? (
              <div className="ops-grid">
                <label>
                  {label("name")}
                  <Input
                    value={name}
                    maxLength={80}
                    onChange={(e) =>
                      change((c) => {
                        c.providers[i].name = e.target.value;
                      })
                    }
                  />
                </label>
                <label>
                  {label("model")}
                  <Input
                    readOnly={existing}
                    value={model}
                    maxLength={128}
                    onChange={(e) =>
                      change((c) => {
                        c.providers[i].model = e.target.value;
                      })
                    }
                  />
                </label>
                <label className="ops-check">
                  <Switch
                    checked={enabled}
                    onChange={() =>
                      change((c) => {
                        c.providers[i].enabled = !enabled;
                      })
                    }
                  />
                  {label("registered")}
                </label>
              </div>
            ) : (
              <h3>
                {name} · {model} {!enabled && label("disabled")}
              </h3>
            )}
            <label className="ops-check">
              <Switch
                checked={!!grant?.enabled}
                onChange={() =>
                  change(({ policy: p }) => {
                    const g = p.grants.find((v) => v.providerId === id);
                    if (g) g.enabled = !g.enabled;
                    else
                      p.grants.push({
                        providerId: id,
                        enabled: true,
                        categories: [],
                      });
                  })
                }
              />
              {label("grant")}
            </label>
            {grant && (
              <>
                <div className="teams-actions">
                  {categories.map((cat) => (
                    <label className="ops-check" key={cat}>
                      <input
                        type="checkbox"
                        checked={grant.categories.includes(cat)}
                        onChange={() =>
                          change(({ policy: p }) => {
                            const g = p.grants.find((v) => v.providerId === id);
                            if (g) g.categories = toggle(g.categories, cat);
                          })
                        }
                      />
                      {label(cat)}
                    </label>
                  ))}
                </div>
                <Button
                  type="button"
                  className="button-quiet"
                  disabled={assigned}
                  onClick={() =>
                    change(({ policy: p }) => {
                      p.grants = p.grants.filter((g) => g.providerId !== id);
                    })
                  }
                >
                  {label("removeGrant")}
                </Button>
              </>
            )}
            {data.systemAdmin && !existing && !grant && !assigned && (
              <Button
                type="button"
                className="button-quiet"
                onClick={() =>
                  change((c) => {
                    c.providers.splice(i, 1);
                  })
                }
              >
                {label("removeProvider")}
              </Button>
            )}
          </section>
        );
      })}
      {data.systemAdmin && (
        <Button
          type="button"
          onClick={() =>
            change((c) =>
              c.providers.push({
                id: crypto.randomUUID(),
                name: "",
                model: "",
                enabled: false,
              }),
            )
          }
        >
          {label("addProvider")}
        </Button>
      )}
    </>
  );
}

function Executors({
  data,
  change,
  saved,
}: EditorProps & { saved: AgentOperations }) {
  const label = useLabels();
  return (
    <>
      {!data.policy.executors.length && <p>{label("noExecutors")}</p>}
      {data.policy.executors.map((x, i) => {
        const used = data.policy.definitions.some((d) =>
          d.executorIds.includes(x.id),
        );
        return (
          <section key={x.id} className="teams-detail">
            <div className="ops-grid">
              <label>
                {label("name")}
                <Input
                  data-testid="operations-worker-name"
                  value={x.name}
                  maxLength={80}
                  onChange={(e) =>
                    change((c) => {
                      c.policy.executors[i].name = e.target.value;
                    })
                  }
                />
              </label>
              <label>
                {label("kind")}
                <select
                  disabled={
                    used || saved.policy.executors.some((v) => v.id === x.id)
                  }
                  value={x.kind}
                  onChange={(e) =>
                    change((c) => {
                      c.policy.executors[i].kind =
                        e.target.value === "managed" ? "managed" : "external";
                    })
                  }
                >
                  <option value="external">{label("external")}</option>
                  <option value="managed">{label("managed")}</option>
                </select>
              </label>
            </div>
            <div className="teams-inline">
              <label className="ops-check">
                <Switch
                  data-testid="operations-executor-enabled"
                  checked={x.enabled}
                  onChange={() =>
                    change((c) => {
                      c.policy.executors[i].enabled = !x.enabled;
                    })
                  }
                />
                {label("enabled")}
              </label>
              <Button
                type="button"
                className="button-quiet"
                disabled={used}
                onClick={() =>
                  change((c) => {
                    c.policy.executors.splice(i, 1);
                  })
                }
              >
                {label("remove")}
              </Button>
              {used && <span className="section-hint">{label("inUse")}</span>}
            </div>
          </section>
        );
      })}
      <Button
        type="button"
        data-testid="operations-add-executor"
        onClick={() =>
          change((c) =>
            c.policy.executors.push({
              id: crypto.randomUUID(),
              name: "",
              kind: "external",
              enabled: false,
            }),
          )
        }
      >
        {label("addExecutor")}
      </Button>
    </>
  );
}

function agentName(data: AgentOperations, id: string) {
  return data.agents.find((a) => a.id === id)?.name ?? id;
}

function executorName(data: AgentOperations, id: string) {
  return data.policy.executors.find((a) => a.id === id)?.name || id;
}

function Revisions({
  data,
  definition,
  update,
}: {
  data: AgentOperations;
  definition: Definition;
  update: (patch: Partial<Definition>) => void;
}) {
  const label = useLabels();
  const { t } = useTranslation();
  const [before, setBefore] = useState(data.version);
  const history = useQuery({
    queryKey: ["agent-revisions", data.workspaceId, definition.agentId, before],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      agentRevisionsSchema.parse(
        await request(
          `${path}/revisions?workspaceId=${data.workspaceId}&agentId=${definition.agentId}&before=${before}`,
          { signal, cache: "no-store" },
        ),
      ),
  });
  if (history.isError) return <p role="alert">{t(errorKey(history.error))}</p>;
  if (!history.data?.length)
    return before < data.version ? (
      <Button type="button" onClick={() => setBefore(data.version)}>
        {label("history")}
      </Button>
    ) : null;
  return (
    <details>
      <summary>{label("history")}</summary>
      {history.data.map((row) => (
        <div key={row.version} className="teams-detail">
          <strong>v{row.version}</strong>
          <p dir="auto">{row.instructions}</p>
          {row.deliverable && <p dir="auto">{row.deliverable}</p>}
          <Button
            type="button"
            data-testid="operations-restore-text"
            disabled={
              definition.instructions === row.instructions &&
              (definition.deliverable ?? "") === row.deliverable
            }
            onClick={() =>
              update({
                instructions: row.instructions,
                deliverable: row.deliverable,
              })
            }
          >
            {label("restoreText")}
          </Button>
        </div>
      ))}
      {history.data.length === 20 && (
        <Button
          type="button"
          onClick={() => setBefore(history.data.at(-1)!.version)}
        >
          {label("older")}
        </Button>
      )}
      {before < data.version && (
        <Button type="button" onClick={() => setBefore(data.version)}>
          {label("history")}
        </Button>
      )}
    </details>
  );
}

function Definitions({ data, change }: EditorProps) {
  const label = useLabels();
  const { policy } = data;
  const [selected, setSelected] = useState("");
  if (!data.agents.length) return <p>{label("noAgents")}</p>;
  const agentId = selected || data.agents[0].id;
  const i = policy.definitions.findIndex((d) => d.agentId === agentId);
  const d = policy.definitions[i];
  const update = (patch: Partial<Definition>) =>
    change((c) => {
      Object.assign(c.policy.definitions[i], patch);
    });
  const ordered = d
    ? [
        ...d.executorIds,
        ...policy.executors
          .map((x) => x.id)
          .filter((id) => !d.executorIds.includes(id)),
      ]
    : [];
  const move = (id: string, direction: number) => {
    const ids = [...d.executorIds];
    const position = ids.indexOf(id);
    ids.splice(position, 1);
    ids.splice(position + direction, 0, id);
    update({ executorIds: ids });
  };
  return (
    <>
      <label>
        {label("agent")}
        <select
          value={agentId}
          data-testid="operations-agent"
          onChange={(e) => setSelected(e.target.value)}
        >
          {data.agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      {!d ? (
        <Button
          type="button"
          data-testid="operations-define"
          onClick={() =>
            change((c) =>
              c.policy.definitions.push({
                agentId,
                instructions: "",
                deliverable: "",
                tools: [],
                executorIds: [],
                providerId: null,
                trigger: "manual",
                condition: "",
                budgetMicros: policy.budgetMicros,
              }),
            )
          }
        >
          {label("define")}
        </Button>
      ) : (
        <>
          <section className="teams-detail">
            <label>
              {label("instructions")}
              <textarea
                data-testid="operations-instructions"
                className="input"
                rows={4}
                maxLength={4000}
                value={d.instructions}
                onChange={(e) => update({ instructions: e.target.value })}
              />
            </label>
            <label>
              {label("deliverable")}
              <Input
                maxLength={500}
                value={d.deliverable ?? ""}
                onChange={(e) => update({ deliverable: e.target.value })}
              />
            </label>
            {data.version > 1 && (
              <Revisions
                key={agentId + data.version}
                data={data}
                definition={d}
                update={update}
              />
            )}
            <div className="ops-grid">
              <Budget
                value={d.budgetMicros}
                onChange={(budgetMicros) => update({ budgetMicros })}
              />
              <label>
                {label("trigger")}
                <select
                  value={d.trigger}
                  onChange={(e) =>
                    update({
                      trigger: e.target.value as Definition["trigger"],
                      condition: "",
                    })
                  }
                >
                  {triggers.map((trigger) => (
                    <option key={trigger} value={trigger}>
                      {label(trigger)}
                    </option>
                  ))}
                </select>
              </label>
              {(d.trigger === "label" || d.trigger === "state") && (
                <label>
                  {label("condition")}
                  <Input
                    maxLength={80}
                    value={d.condition}
                    onChange={(e) => update({ condition: e.target.value })}
                  />
                </label>
              )}
              <label>
                {label("model")}
                <select
                  value={d.providerId ?? ""}
                  onChange={(e) =>
                    update({ providerId: e.target.value || null })
                  }
                >
                  <option value="">{label("noModel")}</option>
                  {policy.grants.map((g) => {
                    const p = data.providers.find((v) => v.id === g.providerId);
                    return (
                      <option key={g.providerId} value={g.providerId}>
                        {p?.name} · {p?.model}{" "}
                        {(!g.enabled || !p?.enabled) && label("disabled")}
                      </option>
                    );
                  })}
                </select>
              </label>
            </div>
          </section>
          <section className="teams-detail">
            <h3>{label("executors")}</h3>
            <p className="section-hint">
              {label(ordered.length ? "executorHint" : "noExecutors")}
            </p>
            {ordered.map((id, index) => {
              const chosen = d.executorIds.includes(id);
              const name = executorName(data, id);
              return (
                <div className="teams-inline" key={id}>
                  <label className="ops-check">
                    <input
                      type="checkbox"
                      data-testid="operations-select-executor"
                      checked={chosen}
                      onChange={() =>
                        update({ executorIds: toggle(d.executorIds, id) })
                      }
                    />
                    {name}{" "}
                    {!policy.executors.find((x) => x.id === id)?.enabled &&
                      label("disabled")}
                  </label>
                  {chosen && (
                    <>
                      <Button
                        type="button"
                        className="button-quiet"
                        disabled={index === 0}
                        aria-label={`${label("up")} · ${name}`}
                        onClick={() => move(id, -1)}
                      >
                        {label("up")}
                      </Button>
                      <Button
                        type="button"
                        className="button-quiet"
                        disabled={index === d.executorIds.length - 1}
                        aria-label={`${label("down")} · ${name}`}
                        onClick={() => move(id, 1)}
                      >
                        {label("down")}
                      </Button>
                    </>
                  )}
                </div>
              );
            })}
          </section>
          <details className="teams-detail">
            <summary>
              {label("tools")} ({d.tools.length})
            </summary>
            <p className="section-hint">{label("toolHint")}</p>
            <div className="ops-grid">
              {data.tools.map((tool) => (
                <label key={tool} className="ops-check">
                  <input
                    type="checkbox"
                    checked={d.tools.includes(tool)}
                    onChange={() => update({ tools: toggle(d.tools, tool) })}
                  />
                  {tool}
                </label>
              ))}
            </div>
          </details>
          <Button
            type="button"
            className="button-quiet"
            disabled={policy.handoffs.some(
              (h) => h.from === agentId || h.to === agentId,
            )}
            onClick={() =>
              change((c) => {
                c.policy.definitions.splice(i, 1);
              })
            }
          >
            {label("removeDefinition")}
          </Button>
        </>
      )}
    </>
  );
}

// A workflow may have at most three automatic transitions per chain.
function allowsHandoff(
  edges: AgentPolicy["handoffs"],
  from: string,
  to: string,
) {
  if (
    !from ||
    !to ||
    edges.length >= 100 ||
    edges.some((h) => h.from === from && h.to === to)
  )
    return false;
  const next = [...edges, { from, to }];
  const exceeds = (source: string, depth: number): boolean =>
    depth > 3 ||
    next.some((h) => h.from === source && exceeds(h.to, depth + 1));
  return !next.some((h) => exceeds(h.from, 0));
}

function Handoffs({ data, change }: EditorProps) {
  const label = useLabels();
  const { definitions, handoffs } = data.policy;
  const [from, start] = useState("");
  const [to, finish] = useState("");
  const options = definitions.map((d) => (
    <option key={d.agentId} value={d.agentId}>
      {agentName(data, d.agentId)}
    </option>
  ));
  return (
    <>
      <p className="section-hint">{label("handoffHint")}</p>
      {handoffs.length > 0 && (
        <ul className="teams-rows">
          {handoffs.map(({ from, to }, i) => (
            <li key={`${from}:${to}`}>
              <span>
                {agentName(data, from)} → {agentName(data, to)}
              </span>
              <Button
                type="button"
                className="button-quiet"
                onClick={() =>
                  change((c) => {
                    c.policy.handoffs.splice(i, 1);
                  })
                }
              >
                {label("remove")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {definitions.length < 2 ? (
        <p>{label("needAgents")}</p>
      ) : (
        <>
          <div className="ops-grid">
            <label>
              {label("from")}
              <select value={from} onChange={(e) => start(e.target.value)}>
                <option value="">—</option>
                {options}
              </select>
            </label>
            <label>
              {label("to")}
              <select value={to} onChange={(e) => finish(e.target.value)}>
                <option value="">—</option>
                {options}
              </select>
            </label>
          </div>
          <Button
            type="button"
            disabled={!allowsHandoff(handoffs, from, to)}
            onClick={() => {
              change((c) => c.policy.handoffs.push({ from, to }));
              start(to);
              finish("");
            }}
          >
            {label("addHandoff")}
          </Button>
        </>
      )}
    </>
  );
}

function Preview({ data }: { data: AgentOperations }) {
  const label = useLabels();
  const { i18n, t } = useTranslation();
  const { workspaceId, version, registryVersion, policy } = data;
  const [agentId, pick] = useState(policy.definitions[0]?.agentId ?? "");
  const [category, choose] = useState<string>(categories[0]);
  const [executorIds, narrow] = useState<string[]>([]);
  const [sample, setSample] = useState("manual");
  const [value, setValue] = useState("");
  const preview = useMutation({
    mutationFn: async () =>
      agentPreviewSchema.parse(
        await request(`${path}/preview`, {
          method: "POST",
          body: JSON.stringify({
            workspaceId,
            version,
            registryVersion,
            agentId,
            category,
            executorIds,
            event: sample,
            value,
          }),
        }),
      ),
  });
  const result = preview.data;
  const definition = policy.definitions.find((d) => d.agentId === agentId);
  if (!definition) return <p>{label("needDefinition")}</p>;
  return (
    <>
      <div className="ops-grid">
        <label>
          {label("agent")}
          <select
            value={agentId}
            onChange={(e) => {
              pick(e.target.value);
              narrow([]);
              setSample("manual");
              setValue("");
              preview.reset();
            }}
          >
            {policy.definitions.map((d) => (
              <option key={d.agentId} value={d.agentId}>
                {agentName(data, d.agentId)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {label("category")}
          <select
            value={category}
            onChange={(e) => {
              choose(e.target.value);
              preview.reset();
            }}
          >
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {label(cat)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="ops-grid">
        <label>
          {label("sampleEvent")}
          <select
            data-testid="operations-event"
            value={sample}
            onChange={(e) => {
              setSample(e.target.value);
              setValue("");
              preview.reset();
            }}
          >
            {triggers.map((id) => (
              <option value={id} key={id}>
                {label(id)}
              </option>
            ))}
          </select>
        </label>
        {(sample === "state" || sample === "label") && (
          <label>
            {label("condition")}
            <Input
              value={value}
              maxLength={80}
              onChange={(e) => {
                setValue(e.target.value);
                preview.reset();
              }}
            />
          </label>
        )}
      </div>
      <p className="section-hint">{label("pinHint")}</p>
      <div className="teams-actions">
        {definition.executorIds.map((id) => (
          <label key={id} className="ops-check">
            <input
              type="checkbox"
              data-testid="operations-pin"
              checked={executorIds.includes(id)}
              onChange={() => {
                narrow(toggle(executorIds, id));
                preview.reset();
              }}
            />
            {executorName(data, id)}
          </label>
        ))}
      </div>
      <Button
        type="button"
        className="button-primary"
        disabled={preview.isPending}
        onClick={() => preview.mutate()}
        data-testid="operations-preview"
      >
        {label("simulate")}
      </Button>
      {preview.error && (
        <p role="alert" className="alert">
          {t(errorKey(preview.error))}
        </p>
      )}
      {result && (
        <section
          className="teams-detail"
          role="status"
          data-testid="operations-result"
        >
          <h3>{label(result.blocked ? "blocked" : "ready")}</h3>
          <p>{label(result.reason)}</p>
          <span>
            {label(result.restricted ? "restrictedLevel" : "standardLevel")}
          </span>
          <span>
            {label("executors")} ·{" "}
            {result.eligible.map((id) => executorName(data, id)).join(" → ") ||
              "—"}
          </span>
          <span>
            {label("budget")} ·{" "}
            {new Intl.NumberFormat(i18n.language, {
              style: "currency",
              currency: "USD",
              maximumFractionDigits: 6,
            }).format(result.budgetMicros / 1_000_000)}
          </span>
        </section>
      )}
    </>
  );
}
