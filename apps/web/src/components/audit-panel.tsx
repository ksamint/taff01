"use client";

// The system-admin audit panel (spec architecture-tooling.md TT-9.12): every
// module and function, the ontology, the connections and the sample flows,
// with the current page's module highlighted. It reads a generated snapshot
// and changes nothing.
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, ScanSearch, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type AuditFocus,
  type AuditMap,
  type AuditMark,
  type AuditModule,
  focusOf,
  markOf,
  pageOf,
} from "../lib/audit-map";
import "../styles/audit-panel.css";

const STORAGE_KEY = "taff-audit-panel";
const TABS = ["page", "modules", "ontology", "flows"] as const;
type Tab = (typeof TABS)[number];
type Saved = { open: boolean; tab: Tab };

function readSaved(): Saved {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (value && TABS.includes(value.tab))
      return { open: value.open === true, tab: value.tab };
  } catch {}
  return { open: false, tab: "page" };
}
function save(value: Saved) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {}
}

export function AuditPanel() {
  const pathname = usePathname();
  const map = useQuery({
    queryKey: ["audit-map"],
    queryFn: async (): Promise<AuditMap> => {
      const response = await fetch("/admin/audit-map", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`audit map ${response.status}`);
      return response.json();
    },
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  if (!map.data) return null;
  return <AuditPanelView map={map.data} pathname={pathname} />;
}

export function AuditPanelView({
  map,
  pathname,
}: {
  map: AuditMap;
  pathname: string;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const [saved, setSaved] = useState<Saved>({ open: false, tab: "page" });
  const [inspected, setInspected] = useState<string | null>(null);
  useEffect(() => setSaved(readSaved()), []);
  // A new page resets what was inspected, so the panel follows navigation.
  useEffect(() => setInspected(null), [pathname]);
  const update = (next: Partial<Saved>) =>
    setSaved((current) => {
      const value = { ...current, ...next };
      save(value);
      return value;
    });
  useEffect(() => {
    if (!saved.open) return;
    const fold = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented)
        update({ open: false });
    };
    window.addEventListener("keydown", fold);
    return () => window.removeEventListener("keydown", fold);
  });

  const page = useMemo(() => pageOf(map, pathname), [map, pathname]);
  const focusId = inspected ?? page?.module ?? null;
  const focus = useMemo(() => focusOf(map, focusId), [map, focusId]);
  const byId = useMemo(
    () => new Map(map.modules.map((module) => [module.id, module])),
    [map],
  );
  const current = focusId ? byId.get(focusId) : undefined;
  const pageModule = page ? byId.get(page.module) : undefined;

  if (!saved.open)
    return (
      <button
        type="button"
        className="audit-toggle"
        data-testid="audit-toggle"
        aria-expanded={false}
        onClick={() => update({ open: true })}
        title={t("auditPanel.open")}
      >
        <ScanSearch size={16} aria-hidden="true" />
        <span>{t("auditPanel.short")}</span>
        {pageModule && <em>{pageModule.title}</em>}
      </button>
    );

  return (
    <aside
      className="audit-panel"
      data-testid="audit-panel"
      aria-labelledby={titleId}
    >
      <header className="audit-head">
        <div>
          <h2 id={titleId}>{t("auditPanel.title")}</h2>
          <p>{t("auditPanel.adminOnly")}</p>
        </div>
        <button
          type="button"
          className="audit-icon"
          aria-label={t("auditPanel.fold")}
          title={t("auditPanel.fold")}
          aria-expanded={true}
          onClick={() => update({ open: false })}
        >
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </header>

      <section className="audit-here" aria-label={t("auditPanel.thisPage")}>
        <span className="audit-eyebrow">{t("auditPanel.thisPage")}</span>
        <code>{page?.route ?? pathname}</code>
        {pageModule ? (
          <p>
            <strong>{pageModule.title}</strong>
            <span className="audit-muted">
              {" · "}
              {map.groups.find((group) => group.id === pageModule.group)
                ?.title ?? pageModule.group}
            </span>
          </p>
        ) : (
          <p className="audit-muted">{t("auditPanel.noModule")}</p>
        )}
        {inspected && inspected !== page?.module && current && (
          <p className="audit-inspecting">
            {t("auditPanel.inspecting", { module: current.title })}
            <button type="button" onClick={() => setInspected(null)}>
              <X size={14} aria-hidden="true" />
              {t("auditPanel.backToPage")}
            </button>
          </p>
        )}
        <Legend />
      </section>

      <div className="audit-tabs" role="tablist">
        {TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={saved.tab === tab}
            onClick={() => update({ tab })}
          >
            {t(`auditPanel.tabs.${tab}`)}
          </button>
        ))}
      </div>

      <div className="audit-body" role="tabpanel">
        {saved.tab === "page" &&
          (current ? (
            <ModuleDetail
              module={current}
              byId={byId}
              onInspect={setInspected}
            />
          ) : (
            <p className="audit-muted">{t("auditPanel.noModule")}</p>
          ))}
        {saved.tab === "modules" && (
          <Modules map={map} focus={focus} onInspect={setInspected} />
        )}
        {saved.tab === "ontology" && <Ontology map={map} focus={focus} />}
        {saved.tab === "flows" && <Flows map={map} focus={focus} byId={byId} />}
      </div>
      <footer className="audit-foot">
        {t("auditPanel.counts", map.counts)}
      </footer>
    </aside>
  );
}

function Legend() {
  const { t } = useTranslation();
  return (
    <ul className="audit-legend">
      {(["current", "uses", "usedBy"] as const).map((mark) => (
        <li key={mark} data-mark={mark}>
          {t(`auditPanel.marks.${mark}`)}
        </li>
      ))}
    </ul>
  );
}

function Roles({ roles }: { roles: string[] }) {
  const { t } = useTranslation();
  return (
    <span className="audit-roles">
      {(["admin", "member", "guest", "agent"] as const).map((role) => (
        <abbr
          key={role}
          title={t(`auditPanel.roles.${role}`)}
          data-on={roles.includes(role)}
        >
          {t(`auditPanel.roleShort.${role}`)}
        </abbr>
      ))}
    </span>
  );
}

function ModuleDetail({
  module,
  byId,
  onInspect,
}: {
  module: AuditModule;
  byId: Map<string, AuditModule>;
  onInspect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const links = (kind: "uses" | "usedBy") =>
    module[kind].length ? (
      <ul className="audit-links">
        {module[kind].map((link) => (
          <li key={link.id} data-mark={kind}>
            <button type="button" onClick={() => onInspect(link.id)}>
              {byId.get(link.id)?.title ?? link.id}
            </button>
            <span className="audit-muted">×{link.count}</span>
          </li>
        ))}
      </ul>
    ) : (
      <p className="audit-muted">{t("auditPanel.none")}</p>
    );
  return (
    <div className="audit-detail">
      <p>{module.summary}</p>
      <h3>
        {t("auditPanel.functions")} <span>{module.functions.length}</span>
      </h3>
      {module.functions.length ? (
        <ul className="audit-functions">
          {module.functions.map((fn) => (
            <li key={fn.action}>
              <code>{fn.action}</code>
              <Roles roles={fn.roles} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="audit-muted">{t("auditPanel.noFunctions")}</p>
      )}
      <h3>{t("auditPanel.connections")}</h3>
      <h4>{t("auditPanel.marks.uses")}</h4>
      {links("uses")}
      <h4>{t("auditPanel.marks.usedBy")}</h4>
      {links("usedBy")}
      <h3>{t("auditPanel.surface")}</h3>
      <dl className="audit-facts">
        <dt>{t("auditPanel.pages")}</dt>
        <dd>
          {[...module.pages, ...module.screens].join(", ") ||
            t("auditPanel.none")}
        </dd>
        <dt>{t("auditPanel.tables")}</dt>
        <dd>{module.tables.join(", ") || t("auditPanel.none")}</dd>
        <dt>{t("auditPanel.interfaces")}</dt>
        <dd>
          {t("auditPanel.interfaceCounts", {
            routes: module.routes,
            tools: module.tools,
          })}
        </dd>
        <dt>{t("auditPanel.specs")}</dt>
        <dd>{module.specs.join(", ") || t("auditPanel.none")}</dd>
      </dl>
    </div>
  );
}

function Modules({
  map,
  focus,
  onInspect,
}: {
  map: AuditMap;
  focus: AuditFocus;
  onInspect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const byId = new Map(map.modules.map((module) => [module.id, module]));
  return (
    <div className="audit-lanes">
      {map.groups.map((group) => (
        <section key={group.id}>
          <h3>{group.title}</h3>
          <ul>
            {group.modules.flatMap((id) => {
              const module = byId.get(id);
              if (!module) return [];
              const mark: AuditMark = markOf(focus, id);
              return (
                <li key={id} data-mark={mark}>
                  <details open={mark === "current"}>
                    <summary>
                      <span>{module.title}</span>
                      <span className="audit-muted">
                        {t("auditPanel.functionCount", {
                          count: module.functions.length,
                        })}
                      </span>
                    </summary>
                    <p>{module.summary}</p>
                    {module.functions.length > 0 && (
                      <ul className="audit-functions">
                        {module.functions.map((fn) => (
                          <li key={fn.action}>
                            <code>{fn.action}</code>
                            <Roles roles={fn.roles} />
                          </li>
                        ))}
                      </ul>
                    )}
                    {mark !== "current" && (
                      <button
                        type="button"
                        className="audit-inspect"
                        onClick={() => onInspect(id)}
                      >
                        {t("auditPanel.inspect")}
                      </button>
                    )}
                  </details>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Ontology({ map, focus }: { map: AuditMap; focus: AuditFocus }) {
  const { t } = useTranslation();
  const markOfThing = (modules: string[]): AuditMark => {
    const marks = modules.map((id) => markOf(focus, id));
    return (
      (["current", "uses", "usedBy"] as const).find((mark) =>
        marks.includes(mark),
      ) ?? "none"
    );
  };
  return (
    <div className="audit-tiers">
      {map.tiers.map((tier) => {
        const things = map.things.filter((thing) => thing.tier === tier.id);
        if (!things.length) return null;
        return (
          <section key={tier.id}>
            <h3>
              {tier.id}. {tier.title}
            </h3>
            <ul>
              {things.map((thing) => (
                <li
                  key={thing.id}
                  data-mark={markOfThing(thing.modules)}
                  data-state={thing.state}
                  title={thing.summary}
                >
                  <span>{thing.title}</span>
                  <small>
                    {t(`auditPanel.kinds.${thing.kind}`, {
                      defaultValue: thing.kind,
                    })}
                    {thing.state !== "stored" &&
                      ` · ${t(`auditPanel.states.${thing.state}`)}`}
                  </small>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Flows({
  map,
  focus,
  byId,
}: {
  map: AuditMap;
  focus: AuditFocus;
  byId: Map<string, AuditModule>;
}) {
  const { t } = useTranslation();
  const takesPart = (flow: AuditMap["flows"][number]) =>
    flow.steps.some((step) => step.module === focus.module);
  const flows = [...map.flows].sort(
    (a, b) => Number(takesPart(b)) - Number(takesPart(a)),
  );
  return (
    <div className="audit-flows">
      {flows.map((flow) => (
        <section key={flow.id} data-active={takesPart(flow)}>
          <h3>{flow.title}</h3>
          {takesPart(flow) && (
            <p className="audit-badge">{t("auditPanel.takesPart")}</p>
          )}
          <ol>
            {flow.steps.map((step, index) => (
              <li
                key={`${flow.id}-${index}`}
                data-mark={markOf(focus, step.module)}
              >
                <span className="audit-lane" data-lane={step.lane}>
                  {t(`auditPanel.lanes.${step.lane}`, {
                    defaultValue: step.lane,
                  })}
                </span>
                <div>
                  <strong>{step.title}</strong>
                  <span className="audit-muted">
                    {" · "}
                    {byId.get(step.module)?.title ?? step.module}
                  </span>
                  <p>{step.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
