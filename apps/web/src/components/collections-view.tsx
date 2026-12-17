"use client";

// Collections of projects (plan 0005 W2, spec work-structure.md WS-4). Admins
// create initiatives and portfolios, nest them up to three levels and choose a
// lead; the lead edits its collection and links projects. Everyone else but a
// guest reads them with their roll-ups. A collection grants nothing.
import "../styles/teams.css";

import {
  type Collection,
  type CollectionKind,
  collectionEditSchema,
  collectionInputSchema,
  collectionListSchema,
  collectionSchema,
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

const path = "/api/collections";
const MAX_LEVELS = 3;

/** Level of each collection (a top one is 1), from the parents in the list. */
function levels(collections: Collection[]) {
  const byId = new Map(collections.map((item) => [item.id, item]));
  const level = (item: Collection, seen = 0): number => {
    const parent = item.parentId ? byId.get(item.parentId) : undefined;
    return parent && seen < MAX_LEVELS ? level(parent, seen + 1) + 1 : 1;
  };
  return new Map(collections.map((item) => [item.id, level(item)]));
}

/** Depth-first order: each collection follows its parent, names sorted. */
function ordered(collections: Collection[]) {
  const ids = new Set(collections.map((item) => item.id));
  const children = new Map<string | null, Collection[]>();
  for (const item of collections) {
    const parent =
      item.parentId && ids.has(item.parentId) ? item.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), item]);
  }
  const out: Collection[] = [];
  const visit = (parent: string | null) => {
    for (const item of children.get(parent) ?? []) {
      out.push(item);
      visit(item.id);
    }
  };
  visit(null);
  return out;
}

function progress(collection: Collection) {
  const { tasks, done } = collection.rollup;
  return tasks === 0 ? 0 : Math.round((done / tasks) * 100);
}

export function CollectionsView() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { workspace } = useWorkspace();
  const guest = workspace.role === "guest";
  const admin = workspace.role === "admin";
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ["collections", workspace.id] as const,
    enabled: !guest && currentSession(client)?.confirmed !== false,
    queryFn: async () =>
      collectionListSchema.parse(
        await request(`${path}?workspaceId=${workspace.id}`),
      ),
  });
  const collections = list.data ?? [];
  const level = levels(collections);
  const current = collections.find((item) => item.id === selected) ?? null;
  return (
    <main className="teams" data-testid="collections">
      <header className="teams-head">
        <div>
          <Link href="/orgs" className="section-hint">
            {t("collections.back")}
          </Link>
          <h1>{t("collections.title")}</h1>
        </div>
        {admin && !creating && (
          <Button
            data-testid="collection-new"
            onClick={() => setCreating(true)}
          >
            {t("collections.new")}
          </Button>
        )}
      </header>
      <p className="section-hint">{t("collections.hint")}</p>
      {guest && (
        <p className="alert" role="alert" data-testid="collections-guest">
          {t("collections.guest")}
        </p>
      )}
      {list.isError && (
        <p className="alert" role="alert">
          {t(errorKey(list.error))}
        </p>
      )}
      {creating && (
        <CollectionCreate
          parents={collections.filter(
            (item) => (level.get(item.id) ?? 1) < MAX_LEVELS,
          )}
          onDone={(collection) => {
            setCreating(false);
            if (collection) setSelected(collection.id);
          }}
        />
      )}
      {list.isSuccess && collections.length === 0 && !creating && (
        <p className="section-hint" data-testid="collections-empty">
          {t("collections.empty")}
        </p>
      )}
      <div className="teams-layout">
        {collections.length > 0 && (
          <ul className="teams-list" aria-label={t("collections.title")}>
            {ordered(collections).map((item) => (
              <li
                key={item.id}
                className="collections-row"
                style={{
                  paddingInlineStart: `${((level.get(item.id) ?? 1) - 1) * 16}px`,
                }}
              >
                <button
                  type="button"
                  data-testid="collection-row"
                  aria-current={item.id === current?.id}
                  onClick={() => setSelected(item.id)}
                >
                  <strong>{item.name}</strong>
                  <span className="section-hint">
                    {item.kind === "initiative"
                      ? t("collections.kindInitiative")
                      : t("collections.kindPortfolio")}
                    {" · "}
                    {t("collections.summary", {
                      count: item.rollup.projects,
                      progress: progress(item),
                    })}
                  </span>
                  {item.rollup.atRisk + item.rollup.offTrack > 0 && (
                    <span className="collections-risk">
                      {t("collections.atRisk", {
                        count: item.rollup.atRisk + item.rollup.offTrack,
                      })}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        {current && (
          <CollectionDetail
            key={`${current.id}:${current.version}`}
            collection={current}
            collections={collections}
            levels={level}
            admin={admin}
            onArchived={() => setSelected(null)}
          />
        )}
      </div>
    </main>
  );
}

function useCollectionWrite() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      url,
      method,
      body,
    }: {
      url: string;
      method: "POST" | "PATCH" | "PUT" | "DELETE";
      body?: unknown;
    }) =>
      collectionSchema.parse(
        await request(url, {
          method,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      ),
    onSettled: () => client.invalidateQueries({ queryKey: ["collections"] }),
  });
}

function KindSelect({
  id,
  value,
  onChange,
  "data-testid": testId,
}: {
  id: string;
  value: CollectionKind;
  onChange: (kind: CollectionKind) => void;
  "data-testid": string;
}) {
  const { t } = useTranslation();
  return (
    <select
      id={id}
      data-testid={testId}
      value={value}
      onChange={(event) => onChange(event.target.value as CollectionKind)}
    >
      <option value="initiative">{t("collections.kindInitiative")}</option>
      <option value="portfolio">{t("collections.kindPortfolio")}</option>
    </select>
  );
}

function CollectionCreate({
  parents,
  onDone,
}: {
  parents: Collection[];
  onDone: (collection: Collection | null) => void;
}) {
  const { t } = useTranslation();
  const { workspace } = useWorkspace();
  const write = useCollectionWrite();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<CollectionKind>("initiative");
  const [parent, setParent] = useState("");
  const id = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    write.mutate(
      {
        url: path,
        method: "POST",
        body: collectionInputSchema.parse({
          workspaceId: workspace.id,
          kind,
          name,
          parentId: parent || null,
        }),
      },
      { onSuccess: (collection) => onDone(collection) },
    );
  };
  return (
    <form
      className="teams-form"
      onSubmit={submit}
      data-testid="collection-create"
    >
      <Label htmlFor={`${id}-name`}>{t("collections.name")}</Label>
      <Input
        id={`${id}-name`}
        data-testid="collection-name"
        value={name}
        maxLength={80}
        onChange={(event) => setName(event.target.value)}
      />
      <div className="teams-inline">
        <Label htmlFor={`${id}-kind`}>{t("collections.kind")}</Label>
        <KindSelect
          id={`${id}-kind`}
          data-testid="collection-kind"
          value={kind}
          onChange={setKind}
        />
        <Label htmlFor={`${id}-parent`}>{t("collections.parent")}</Label>
        <select
          id={`${id}-parent`}
          data-testid="collection-parent"
          value={parent}
          onChange={(event) => setParent(event.target.value)}
        >
          <option value="">{t("collections.noParent")}</option>
          {parents.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </div>
      {write.isError && (
        <p className="alert" role="alert">
          {t(errorKey(write.error))}
        </p>
      )}
      <div className="teams-actions">
        <Button
          type="submit"
          data-testid="collection-save"
          disabled={write.isPending || !name.trim()}
        >
          {t("collections.create")}
        </Button>
        <Button
          type="button"
          className="button-quiet"
          onClick={() => onDone(null)}
        >
          {t("collections.cancel")}
        </Button>
      </div>
    </form>
  );
}

function CollectionDetail({
  collection,
  collections,
  levels: level,
  admin,
  onArchived,
}: {
  collection: Collection;
  collections: Collection[];
  levels: Map<string, number>;
  admin: boolean;
  onArchived: () => void;
}) {
  const { t } = useTranslation();
  const { workspace } = useWorkspace();
  const members = useMembers(workspace.id);
  const projects = useProjects(workspace.id);
  const write = useCollectionWrite();
  const manage = admin || collection.leadMemberId === workspace.memberId;
  const [name, setName] = useState(collection.name);
  const [kind, setKind] = useState<CollectionKind>(collection.kind);
  const [parent, setParent] = useState(collection.parentId ?? "");
  const [addProject, setAddProject] = useState("");
  const id = useId();
  const collectionPath = `${path}/${collection.id}`;
  const memberName = (memberId: string) =>
    members.data?.find((member) => member.id === memberId)?.name ??
    t("collections.unknown");
  const projectName = (projectId: string) =>
    projects.data?.find((project) => project.id === projectId)?.name ??
    t("collections.unknown");
  const edit = (
    change: Partial<{
      name: string;
      kind: CollectionKind;
      parentId: string | null;
      leadMemberId: string | null;
      archived: boolean;
    }>,
  ) =>
    write.mutate(
      {
        url: collectionPath,
        method: "PATCH",
        body: collectionEditSchema.parse({
          version: collection.version,
          kind: collection.kind,
          name: collection.name,
          parentId: collection.parentId,
          leadMemberId: collection.leadMemberId,
          archived: false,
          ...change,
        }),
      },
      { onSuccess: (saved) => saved.archivedAt && onArchived() },
    );
  // A parent must not be this collection or below it, and must leave room
  // for this collection's own levels (the server checks again).
  const below = new Set<string>([collection.id]);
  let grown = true;
  while (grown) {
    grown = false;
    for (const item of collections)
      if (item.parentId && below.has(item.parentId) && !below.has(item.id)) {
        below.add(item.id);
        grown = true;
      }
  }
  const ownLevel = level.get(collection.id) ?? 1;
  const height =
    Math.max(...[...below].map((item) => level.get(item) ?? ownLevel)) -
    ownLevel +
    1;
  const parents = collections.filter(
    (item) =>
      !below.has(item.id) && (level.get(item.id) ?? 1) + height <= MAX_LEVELS,
  );
  const hasChildren = below.size > 1;
  const people = (members.data ?? []).filter(
    (member) => member.kind === "person" && member.role !== "guest",
  );
  const freeProjects = (projects.data ?? []).filter(
    (project) =>
      !project.archived && !collection.projectIds.includes(project.id),
  );
  const { rollup } = collection;
  const changed =
    name.trim() !== collection.name ||
    kind !== collection.kind ||
    (parent || null) !== collection.parentId;
  return (
    <section
      className="teams-detail"
      aria-label={collection.name}
      data-testid="collection-detail"
    >
      {manage ? (
        <form
          className="teams-form"
          onSubmit={(event) => {
            event.preventDefault();
            edit({ name, kind, parentId: parent || null });
          }}
        >
          <Label htmlFor={`${id}-rename`}>{t("collections.name")}</Label>
          <Input
            id={`${id}-rename`}
            data-testid="collection-rename"
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
          />
          <div className="teams-inline">
            <Label htmlFor={`${id}-kind`}>{t("collections.kind")}</Label>
            <KindSelect
              id={`${id}-kind`}
              data-testid="collection-edit-kind"
              value={kind}
              onChange={setKind}
            />
            <Label htmlFor={`${id}-parent`}>{t("collections.parent")}</Label>
            <select
              id={`${id}-parent`}
              data-testid="collection-edit-parent"
              value={parent}
              onChange={(event) => setParent(event.target.value)}
            >
              <option value="">{t("collections.noParent")}</option>
              {parents.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <Button
              type="submit"
              className="button-quiet"
              data-testid="collection-edit-save"
              disabled={write.isPending || !name.trim() || !changed}
            >
              {t("collections.save")}
            </Button>
          </div>
        </form>
      ) : (
        <h2>{collection.name}</h2>
      )}
      {write.isError && (
        <p className="alert" role="alert">
          {t(errorKey(write.error))}
        </p>
      )}
      {admin ? (
        <div className="teams-inline">
          <Label htmlFor={`${id}-lead`}>{t("collections.lead")}</Label>
          <select
            id={`${id}-lead`}
            data-testid="collection-lead"
            value={collection.leadMemberId ?? ""}
            disabled={write.isPending}
            onChange={(event) =>
              edit({ leadMemberId: event.target.value || null })
            }
          >
            <option value="">{t("collections.noLead")}</option>
            {people.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <p data-testid="collection-lead-name">
          {t("collections.lead")}:{" "}
          <strong>
            {collection.leadMemberId
              ? memberName(collection.leadMemberId)
              : t("collections.noLead")}
          </strong>
        </p>
      )}
      <h3>{t("collections.rollup")}</h3>
      <dl className="collections-rollup" data-testid="collection-rollup">
        <div>
          <dt>{t("collections.rollupProjects")}</dt>
          <dd data-testid="collection-rollup-projects">{rollup.projects}</dd>
        </div>
        <div>
          <dt>{t("collections.rollupDone")}</dt>
          <dd data-testid="collection-rollup-done">
            {rollup.done} / {rollup.tasks} ({progress(collection)}%)
          </dd>
        </div>
        <div>
          <dt>{t("collections.rollupOverdue")}</dt>
          <dd data-testid="collection-rollup-overdue">{rollup.overdue}</dd>
        </div>
        <div>
          <dt>{t("collections.rollupHealth")}</dt>
          <dd
            className="collections-health"
            data-testid="collection-rollup-health"
          >
            {t("collections.health", rollup)}
          </dd>
        </div>
      </dl>
      <h3>{t("collections.projects")}</h3>
      <ul className="teams-rows" data-testid="collection-projects">
        {collection.projectIds.map((projectId) => (
          <li key={projectId}>
            <Link href={`/projects/${projectId}`}>
              {projectName(projectId)}
            </Link>
            {manage && (
              <Button
                className="button-quiet"
                aria-label={t("collections.removeProject", {
                  name: projectName(projectId),
                })}
                disabled={write.isPending}
                onClick={() =>
                  write.mutate({
                    url: `${collectionPath}/projects/${projectId}`,
                    method: "DELETE",
                  })
                }
              >
                {t("collections.remove")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {collection.projectIds.length === 0 && (
        <p className="section-hint">{t("collections.noProjects")}</p>
      )}
      {manage && freeProjects.length > 0 && (
        <div className="teams-inline">
          <select
            aria-label={t("collections.addProject")}
            data-testid="collection-add-project"
            value={addProject}
            onChange={(event) => setAddProject(event.target.value)}
          >
            <option value="">{t("collections.addProject")}</option>
            {freeProjects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
          <Button
            className="button-quiet"
            data-testid="collection-add-project-save"
            disabled={write.isPending || !addProject}
            onClick={() =>
              write.mutate({
                url: `${collectionPath}/projects/${addProject}`,
                method: "PUT",
              })
            }
          >
            {t("collections.add")}
          </Button>
        </div>
      )}
      {admin && (
        <div className="teams-actions">
          <Button
            className="button-quiet"
            data-testid="collection-archive"
            disabled={write.isPending || hasChildren}
            onClick={() => edit({ archived: true })}
          >
            {t("collections.archive")}
          </Button>
          {hasChildren && (
            <span className="section-hint">{t("collections.archiveHint")}</span>
          )}
        </div>
      )}
    </section>
  );
}
