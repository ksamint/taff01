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
import english from "../../locales/en/audit.json";
import simplified from "../../locales/zh-CN/audit.json";
import traditional from "../../locales/zh-HK/audit.json";
import {
  AUDIT_COMMAND_EVENT,
  type AuditMode,
  isAuditShortcut,
} from "../lib/audit-command";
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

// The panel's strings travel with this admin-only chunk, not in common.json.
const NS = "audit";
function useAuditStrings() {
  const { i18n } = useTranslation();
  for (const [lng, strings] of [
    ["en", english],
    ["zh-CN", simplified],
    ["zh-HK", traditional],
  ] as const)
    if (!i18n.hasResourceBundle(lng, NS))
      i18n.addResourceBundle(lng, NS, strings);
  return useTranslation(NS);
}

const MODE_KEY = "taff-audit-mode";
const TAB_KEY = "taff-audit-tab";
const TABS = ["page", "modules", "ontology", "flows"] as const;
type Tab = (typeof TABS)[number];

function read<T extends string>(
  storage: () => Storage,
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  try {
    const value = storage().getItem(key) as T | null;
    if (value && allowed.includes(value)) return value;
  } catch {}
  return fallback;
}
function write(storage: () => Storage, key: string, value: string) {
  try {
    storage().setItem(key, value);
  } catch {}
}

/**
 * Audit mode is off until a system administrator commands it: the search
 * command "Audit mode" or Ctrl/Cmd+Shift+A. This component mounts only for a
 * system administrator, so nobody else has a listener for either command.
 * The mode lasts for the browser tab; the chosen tab is remembered.
 */
export function AuditPanel() {
  const pathname = usePathname();
  const [mode, setModeState] = useState<AuditMode>("off");
  useEffect(
    () =>
      setModeState(
        read<AuditMode>(
          () => sessionStorage,
          MODE_KEY,
          ["off", "folded", "open"],
          "off",
        ),
      ),
    [],
  );
  const setMode = (next: AuditMode) => {
    setModeState(next);
    write(() => sessionStorage, MODE_KEY, next);
  };
  useEffect(() => {
    const toggle = () =>
      setModeState((current) => {
        const next: AuditMode = current === "off" ? "open" : "off";
        write(() => sessionStorage, MODE_KEY, next);
        return next;
      });
    const key = (event: KeyboardEvent) => {
      if (!isAuditShortcut(event)) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener(AUDIT_COMMAND_EVENT, toggle);
    window.addEventListener("keydown", key);
    document.body.dataset.auditMode = "ready";
    return () => {
      delete document.body.dataset.auditMode;
      window.removeEventListener(AUDIT_COMMAND_EVENT, toggle);
      window.removeEventListener("keydown", key);
    };
  }, []);
  const map = useQuery({
    queryKey: ["audit-map"],
    enabled: mode !== "off",
    queryFn: async (): Promise<AuditMap> => {
      const response = await fetch("/api/admin/audit-map", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`audit map ${response.status}`);
      return response.json();
    },
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  if (mode === "off" || !map.data) return null;
  return (
    <AuditPanelView
      map={map.data}
      pathname={pathname}
      mode={mode}
      onMode={setMode}
    />
  );
}

export function AuditPanelView({
  map,
  pathname,
  mode,
  onMode,
}: {
  map: AuditMap;
  pathname: string;
  mode: Exclude<AuditMode, "off">;
  onMode: (mode: AuditMode) => void;
}) {
  const { t } = useAuditStrings();
  const titleId = useId();
  const [tab, setTabState] = useState<Tab>("page");
  const [inspected, setInspected] = useState<string | null>(null);
  useEffect(
    () => setTabState(read(() => localStorage, TAB_KEY, TABS, "page")),
    [],
  );
  // A new page resets what was inspected, so the panel follows navigation.
  useEffect(() => setInspected(null), [pathname]);
  const setTab = (next: Tab) => {
    setTabState(next);
    write(() => localStorage, TAB_KEY, next);
  };
  useEffect(() => {
    if (mode !== "open") return;
    const fold = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onMode("folded");
    };
    window.addEventListener("keydown", fold);
    return () => window.removeEventListener("keydown", fold);
  }, [mode, onMode]);

  const page = useMemo(() => pageOf(map, pathname), [map, pathname]);
  const focusId = inspected ?? page?.module ?? null;
  const focus = useMemo(() => focusOf(map, focusId), [map, focusId]);
  const byId = useMemo(
    () => new Map(map.modules.map((module) => [module.id, module])),
    [map],
  );
  const current = focusId ? byId.get(focusId) : undefined;
  const pageModule = page ? byId.get(page.module) : undefined;

  if (mode === "folded")
    return (
      <div className="audit-toggle" data-testid="audit-folded">
        <button
          type="button"
          data-testid="audit-unfold"
          aria-expanded={false}
          onClick={() => onMode("open")}
          title={t("unfold")}
        >
          <ScanSearch size={16} aria-hidden="true" />
          <span>{t("short")}</span>
          {pageModule && <em>{pageModule.title}</em>}
        </button>
        <button
          type="button"
          className="audit-toggle-close"
          aria-label={t("close")}
          title={t("close")}
          onClick={() => onMode("off")}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
    );

  return (
    <aside
      className="audit-panel"
      data-testid="audit-panel"
      aria-labelledby={titleId}
    >
      <header className="audit-head">
        <div>
          <h2 id={titleId}>{t("title")}</h2>
          <p>{t("adminOnly")}</p>
        </div>
        <div className="audit-head-actions">
          <button
            type="button"
            className="audit-icon"
            data-testid="audit-fold"
            aria-label={t("fold")}
            title={t("fold")}
            aria-expanded={true}
            onClick={() => onMode("folded")}
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="audit-icon"
            data-testid="audit-close"
            aria-label={t("close")}
            title={t("close")}
            onClick={() => onMode("off")}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      </header>

      <section className="audit-here" aria-label={t("thisPage")}>
        <span className="audit-eyebrow">{t("thisPage")}</span>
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
          <p className="audit-muted">{t("noModule")}</p>
        )}
        {inspected && inspected !== page?.module && current && (
          <p className="audit-inspecting">
            {t("inspecting", { module: current.title })}
            <button type="button" onClick={() => setInspected(null)}>
              <X size={14} aria-hidden="true" />
              {t("backToPage")}
            </button>
          </p>
        )}
        <Legend />
      </section>

      <div className="audit-tabs" role="tablist">
        {TABS.map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
          >
            {t(`tabs.${value}`)}
          </button>
        ))}
      </div>

      <div className="audit-body" role="tabpanel">
        {tab === "page" &&
          (current ? (
            <ModuleDetail
              module={current}
              byId={byId}
              onInspect={setInspected}
            />
          ) : (
            <p className="audit-muted">{t("noModule")}</p>
          ))}
        {tab === "modules" && (
          <Modules map={map} focus={focus} onInspect={setInspected} />
        )}
        {tab === "ontology" && <Ontology map={map} focus={focus} />}
        {tab === "flows" && <Flows map={map} focus={focus} byId={byId} />}
      </div>
      <footer className="audit-foot">{t("counts", map.counts)}</footer>
    </aside>
  );
}

function Legend() {
  const { t } = useAuditStrings();
  return (
    <ul className="audit-legend">
      {(["current", "uses", "usedBy"] as const).map((mark) => (
        <li key={mark} data-mark={mark}>
          {t(`marks.${mark}`)}
        </li>
      ))}
    </ul>
  );
}

function Roles({ roles }: { roles: string[] }) {
  const { t } = useAuditStrings();
  return (
    <span className="audit-roles">
      {(["admin", "member", "guest", "agent"] as const).map((role) => (
        <abbr
          key={role}
          title={t(`roles.${role}`)}
          data-on={roles.includes(role)}
        >
          {t(`roleShort.${role}`)}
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
  const { t } = useAuditStrings();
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
      <p className="audit-muted">{t("none")}</p>
    );
  return (
    <div className="audit-detail">
      <p>{module.summary}</p>
      <h3>
        {t("functions")} <span>{module.functions.length}</span>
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
        <p className="audit-muted">{t("noFunctions")}</p>
      )}
      <h3>{t("connections")}</h3>
      <h4>{t("marks.uses")}</h4>
      {links("uses")}
      <h4>{t("marks.usedBy")}</h4>
      {links("usedBy")}
      <h3>{t("surface")}</h3>
      <dl className="audit-facts">
        <dt>{t("pages")}</dt>
        <dd>{[...module.pages, ...module.screens].join(", ") || t("none")}</dd>
        <dt>{t("tables")}</dt>
        <dd>{module.tables.join(", ") || t("none")}</dd>
        <dt>{t("interfaces")}</dt>
        <dd>
          {t("interfaceCounts", {
            routes: module.routes,
            tools: module.tools,
          })}
        </dd>
        <dt>{t("specs")}</dt>
        <dd>{module.specs.join(", ") || t("none")}</dd>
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
  const { t } = useAuditStrings();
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
                        {t("functionCount", {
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
                        {t("inspect")}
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
  const { t } = useAuditStrings();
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
                    {t(`kinds.${thing.kind}`, {
                      defaultValue: thing.kind,
                    })}
                    {thing.state !== "stored" &&
                      ` · ${t(`states.${thing.state}`)}`}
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
  const { t } = useAuditStrings();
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
          {takesPart(flow) && <p className="audit-badge">{t("takesPart")}</p>}
          <ol>
            {flow.steps.map((step, index) => (
              <li
                key={`${flow.id}-${index}`}
                data-mark={markOf(focus, step.module)}
              >
                <span className="audit-lane" data-lane={step.lane}>
                  {t(`lanes.${step.lane}`, {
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
