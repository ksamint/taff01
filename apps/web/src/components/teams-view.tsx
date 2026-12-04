"use client";

// Teams (plan 0005 W1, spec work-structure.md WS-3). Admins create teams, set a
// lead and choose members and projects; everyone else but a guest reads them.
// A team hides nothing and grants nothing. Every read and write is Rust's.
import "../styles/teams.css";

import {
  type Team,
  teamEditSchema,
  teamInputSchema,
  teamListSchema,
  teamSchema,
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

const path = "/api/teams";

export function TeamsView() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { workspace } = useWorkspace();
  const guest = workspace.role === "guest";
  const manage = workspace.role === "admin";
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ["teams", workspace.id] as const,
    enabled: !guest && currentSession(client)?.confirmed !== false,
    queryFn: async () =>
      teamListSchema.parse(
        await request(`${path}?workspaceId=${workspace.id}`),
      ),
  });
  const teams = list.data ?? [];
  const current = teams.find((team) => team.id === selected) ?? null;
  return (
    <main className="teams" data-testid="teams">
      <header className="teams-head">
        <div>
          <Link href="/orgs" className="section-hint">
            {t("teams.back")}
          </Link>
          <h1>{t("teams.title")}</h1>
        </div>
        {manage && !creating && (
          <Button data-testid="team-new" onClick={() => setCreating(true)}>
            {t("teams.new")}
          </Button>
        )}
      </header>
      <p className="section-hint">{t("teams.hint")}</p>
      {guest && (
        <p className="alert" role="alert" data-testid="teams-guest">
          {t("teams.guest")}
        </p>
      )}
      {list.isError && (
        <p className="alert" role="alert">
          {t(errorKey(list.error))}
        </p>
      )}
      {creating && (
        <TeamCreate
          onDone={(team) => {
            setCreating(false);
            if (team) setSelected(team.id);
          }}
        />
      )}
      {list.isSuccess && teams.length === 0 && !creating && (
        <p className="section-hint" data-testid="teams-empty">
          {t("teams.empty")}
        </p>
      )}
      <div className="teams-layout">
        {teams.length > 0 && (
          <ul className="teams-list" aria-label={t("teams.title")}>
            {teams.map((team) => (
              <li key={team.id}>
                <button
                  type="button"
                  data-testid="team-row"
                  aria-current={team.id === current?.id}
                  onClick={() => setSelected(team.id)}
                >
                  <strong>{team.name}</strong>
                  <span className="section-hint">
                    {t("teams.counts", {
                      members: team.memberIds.length,
                      projects: team.projectIds.length,
                    })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {current && (
          <TeamDetail
            key={`${current.id}:${current.version}`}
            team={current}
            manage={manage}
            onArchived={() => setSelected(null)}
          />
        )}
      </div>
    </main>
  );
}

function useTeamWrite() {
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
      teamSchema.parse(
        await request(url, {
          method,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      ),
    onSettled: () => client.invalidateQueries({ queryKey: ["teams"] }),
  });
}

function TeamCreate({ onDone }: { onDone: (team: Team | null) => void }) {
  const { t } = useTranslation();
  const { workspace } = useWorkspace();
  const write = useTeamWrite();
  const [name, setName] = useState("");
  const id = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    write.mutate(
      {
        url: path,
        method: "POST",
        body: teamInputSchema.parse({ workspaceId: workspace.id, name }),
      },
      { onSuccess: (team) => onDone(team) },
    );
  };
  return (
    <form className="teams-form" onSubmit={submit} data-testid="team-create">
      <Label htmlFor={`${id}-name`}>{t("teams.name")}</Label>
      <Input
        id={`${id}-name`}
        data-testid="team-name"
        value={name}
        maxLength={80}
        onChange={(event) => setName(event.target.value)}
      />
      {write.isError && (
        <p className="alert" role="alert">
          {t(errorKey(write.error))}
        </p>
      )}
      <div className="teams-actions">
        <Button
          type="submit"
          data-testid="team-save"
          disabled={write.isPending || !name.trim()}
        >
          {t("teams.create")}
        </Button>
        <Button
          type="button"
          className="button-quiet"
          onClick={() => onDone(null)}
        >
          {t("teams.cancel")}
        </Button>
      </div>
    </form>
  );
}

function TeamDetail({
  team,
  manage,
  onArchived,
}: {
  team: Team;
  manage: boolean;
  onArchived: () => void;
}) {
  const { t } = useTranslation();
  const { workspace } = useWorkspace();
  const members = useMembers(workspace.id);
  const projects = useProjects(workspace.id);
  const write = useTeamWrite();
  const [name, setName] = useState(team.name);
  const [addMember, setAddMember] = useState("");
  const [addProject, setAddProject] = useState("");
  const id = useId();
  const teamPath = `${path}/${team.id}`;
  const memberName = (memberId: string) =>
    members.data?.find((member) => member.id === memberId)?.name ??
    t("teams.unknown");
  const projectName = (projectId: string) =>
    projects.data?.find((project) => project.id === projectId)?.name ??
    t("teams.unknown");
  const edit = (
    change: Partial<{
      name: string;
      leadMemberId: string | null;
      archived: boolean;
    }>,
  ) =>
    write.mutate(
      {
        url: teamPath,
        method: "PATCH",
        body: teamEditSchema.parse({
          version: team.version,
          name: team.name,
          leadMemberId: team.leadMemberId,
          archived: false,
          ...change,
        }),
      },
      { onSuccess: (saved) => saved.archivedAt && onArchived() },
    );
  const candidates = (members.data ?? []).filter(
    (member) => member.role !== "guest" && !team.memberIds.includes(member.id),
  );
  const people = new Set(
    (members.data ?? [])
      .filter((member) => member.kind === "person" && member.role !== "guest")
      .map((member) => member.id),
  );
  const freeProjects = (projects.data ?? []).filter(
    (project) => !project.archived && !team.projectIds.includes(project.id),
  );
  return (
    <section
      className="teams-detail"
      aria-label={team.name}
      data-testid="team-detail"
    >
      {manage ? (
        <form
          className="teams-form"
          onSubmit={(event) => {
            event.preventDefault();
            edit({ name });
          }}
        >
          <Label htmlFor={`${id}-rename`}>{t("teams.name")}</Label>
          <div className="teams-inline">
            <Input
              id={`${id}-rename`}
              data-testid="team-rename"
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
            />
            <Button
              type="submit"
              className="button-quiet"
              disabled={write.isPending || !name.trim() || name === team.name}
            >
              {t("teams.rename")}
            </Button>
          </div>
        </form>
      ) : (
        <h2>{team.name}</h2>
      )}
      {write.isError && (
        <p className="alert" role="alert">
          {t(errorKey(write.error))}
        </p>
      )}
      <p data-testid="team-lead">
        {t("teams.lead")}:{" "}
        <strong>
          {team.leadMemberId
            ? memberName(team.leadMemberId)
            : t("teams.noLead")}
        </strong>
      </p>
      <h3>{t("teams.members")}</h3>
      <ul className="teams-rows" data-testid="team-members">
        {team.memberIds.map((memberId) => (
          <li key={memberId}>
            <span>{memberName(memberId)}</span>
            {manage && (
              <span className="teams-actions">
                {people.has(memberId) && memberId !== team.leadMemberId && (
                  <Button
                    className="button-quiet"
                    data-testid="team-make-lead"
                    disabled={write.isPending}
                    onClick={() => edit({ leadMemberId: memberId })}
                  >
                    {t("teams.makeLead")}
                  </Button>
                )}
                <Button
                  className="button-quiet"
                  aria-label={t("teams.removeMember", {
                    name: memberName(memberId),
                  })}
                  disabled={write.isPending}
                  onClick={() =>
                    write.mutate({
                      url: `${teamPath}/members/${memberId}`,
                      method: "DELETE",
                    })
                  }
                >
                  {t("teams.remove")}
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {team.memberIds.length === 0 && (
        <p className="section-hint">{t("teams.noMembers")}</p>
      )}
      {manage && candidates.length > 0 && (
        <div className="teams-inline">
          <select
            aria-label={t("teams.addMember")}
            data-testid="team-add-member"
            value={addMember}
            onChange={(event) => setAddMember(event.target.value)}
          >
            <option value="">{t("teams.addMember")}</option>
            {candidates.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
          <Button
            className="button-quiet"
            data-testid="team-add-member-save"
            disabled={write.isPending || !addMember}
            onClick={() =>
              write.mutate({
                url: `${teamPath}/members/${addMember}`,
                method: "PUT",
              })
            }
          >
            {t("teams.add")}
          </Button>
        </div>
      )}
      <h3>{t("teams.projects")}</h3>
      <ul className="teams-rows" data-testid="team-projects">
        {team.projectIds.map((projectId) => (
          <li key={projectId}>
            <Link href={`/projects/${projectId}`}>
              {projectName(projectId)}
            </Link>
            {manage && (
              <Button
                className="button-quiet"
                aria-label={t("teams.removeProject", {
                  name: projectName(projectId),
                })}
                disabled={write.isPending}
                onClick={() =>
                  write.mutate({
                    url: `${teamPath}/projects/${projectId}`,
                    method: "DELETE",
                  })
                }
              >
                {t("teams.remove")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {team.projectIds.length === 0 && (
        <p className="section-hint">{t("teams.noProjects")}</p>
      )}
      {manage && freeProjects.length > 0 && (
        <div className="teams-inline">
          <select
            aria-label={t("teams.addProject")}
            data-testid="team-add-project"
            value={addProject}
            onChange={(event) => setAddProject(event.target.value)}
          >
            <option value="">{t("teams.addProject")}</option>
            {freeProjects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
          <Button
            className="button-quiet"
            data-testid="team-add-project-save"
            disabled={write.isPending || !addProject}
            onClick={() =>
              write.mutate({
                url: `${teamPath}/projects/${addProject}`,
                method: "PUT",
              })
            }
          >
            {t("teams.add")}
          </Button>
        </div>
      )}
      {manage && (
        <>
          <p className="section-hint">{t("teams.moveHint")}</p>
          <div className="teams-actions">
            <Button
              className="button-quiet"
              data-testid="team-archive"
              disabled={write.isPending}
              onClick={() => edit({ archived: true })}
            >
              {t("teams.archive")}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
