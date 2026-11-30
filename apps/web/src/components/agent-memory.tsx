"use client";

// Agent memory (plan 0006 G1, spec agent-access.md AM-1): notes the agent's
// later runs read once its supervisor or an admin approved them.
import "../styles/agent-memory.css";

import {
  agentMemoryEditSchema,
  agentMemoryInputSchema,
  agentMemoryListSchema,
  agentMemorySchema,
  type AgentMemory as Note,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { currentSession } from "../lib/session-cache";
import { useWorkspace } from "./app-shell";
import { Button } from "./ui/button";
import { Label } from "./ui/label";

const path = "/api/agent-memory";
type Change =
  | { action: "propose"; body: string }
  | { action: "edit"; id: string; body: string }
  | { action: "approve" | "forget"; id: string };

export function AgentMemory({
  agentId,
  supervisorId,
  canManage,
}: {
  agentId: string;
  supervisorId: string | null;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { workspace } = useWorkspace();
  const heading = useId();
  const field = useId();
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(
    null,
  );
  const decides = canManage || workspace.memberId === supervisorId;
  const proposes = workspace.role !== "guest";
  const queryKey = ["agent-memory", agentId] as const;
  const notes = useQuery({
    queryKey,
    enabled: currentSession(client)?.confirmed !== false,
    staleTime: 0,
    retry: false,
    queryFn: async () =>
      agentMemoryListSchema.parse(
        await request(`${path}?agentId=${encodeURIComponent(agentId)}`),
      ),
  });
  const change = useMutation({
    mutationFn: async (input: Change) => {
      switch (input.action) {
        case "propose":
          return agentMemorySchema.parse(
            await request(path, {
              method: "POST",
              body: JSON.stringify(
                agentMemoryInputSchema.parse({ agentId, body: input.body }),
              ),
            }),
          );
        case "edit":
          return agentMemorySchema.parse(
            await request(`${path}/${input.id}`, {
              method: "PATCH",
              body: JSON.stringify(
                agentMemoryEditSchema.parse({ body: input.body }),
              ),
            }),
          );
        case "approve":
          return agentMemorySchema.parse(
            await request(`${path}/${input.id}/approve`, { method: "POST" }),
          );
        case "forget":
          await request(`${path}/${input.id}`, { method: "DELETE" });
          return null;
      }
    },
    onSuccess: () => {
      setDraft("");
      setEditing(null);
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.trim()) return;
    change.mutate({ action: "propose", body: draft });
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (editing?.body.trim())
      change.mutate({ action: "edit", id: editing.id, body: editing.body });
  };
  const list: Note[] = notes.data ?? [];
  return (
    <section
      className="agent-profile-section agent-memory"
      aria-labelledby={heading}
      data-testid="agent-memory"
    >
      <h2 id={heading}>{t("agentMemory.title")}</h2>
      <p className="section-hint">{t("agentMemory.hint")}</p>
      {notes.isError && (
        <p className="alert" role="alert">
          {t(errorKey(notes.error))}
        </p>
      )}
      {change.isError && (
        <p className="alert" role="alert">
          {t(errorKey(change.error))}
        </p>
      )}
      {notes.isSuccess && list.length === 0 && (
        <p className="section-hint">{t("agentMemory.empty")}</p>
      )}
      <ul className="agent-memory-list">
        {list.map((note) => (
          <li
            key={note.id}
            data-testid="agent-memory-note"
            data-status={note.status}
          >
            {editing?.id === note.id ? (
              <form onSubmit={save} className="agent-memory-edit">
                <Label htmlFor={`${field}-${note.id}`} className="sr-only">
                  {t("agentMemory.edit")}
                </Label>
                <textarea
                  id={`${field}-${note.id}`}
                  value={editing.body}
                  maxLength={500}
                  rows={3}
                  onChange={(event) =>
                    setEditing({ id: note.id, body: event.target.value })
                  }
                />
                <div className="agent-memory-actions">
                  <Button type="submit" disabled={change.isPending}>
                    {t("agentMemory.saveApprove")}
                  </Button>
                  <Button
                    type="button"
                    className="button-quiet"
                    onClick={() => setEditing(null)}
                  >
                    {t("agentMemory.cancel")}
                  </Button>
                </div>
              </form>
            ) : (
              <>
                <p>{note.body}</p>
                <div className="agent-memory-meta">
                  <span className={`agent-memory-status is-${note.status}`}>
                    {t(`agentMemory.status.${note.status}`)}
                  </span>
                  <div className="agent-memory-actions">
                    {decides && note.status === "proposed" && (
                      <Button
                        data-testid="agent-memory-approve"
                        disabled={change.isPending}
                        onClick={() =>
                          change.mutate({ action: "approve", id: note.id })
                        }
                      >
                        {t("agentMemory.approve")}
                      </Button>
                    )}
                    {decides && (
                      <Button
                        className="button-quiet"
                        disabled={change.isPending}
                        onClick={() =>
                          setEditing({ id: note.id, body: note.body })
                        }
                      >
                        {t("agentMemory.edit")}
                      </Button>
                    )}
                    {(decides ||
                      (note.status === "proposed" &&
                        note.proposedBy === workspace.memberId)) && (
                      <Button
                        className="button-quiet"
                        data-testid="agent-memory-forget"
                        disabled={change.isPending}
                        onClick={() =>
                          change.mutate({ action: "forget", id: note.id })
                        }
                      >
                        {t(
                          decides
                            ? "agentMemory.forget"
                            : "agentMemory.withdraw",
                        )}
                      </Button>
                    )}
                  </div>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      {proposes && (
        <form className="agent-memory-add" onSubmit={submit}>
          <Label htmlFor={field}>
            {t(decides ? "agentMemory.add" : "agentMemory.propose")}
          </Label>
          <textarea
            id={field}
            data-testid="agent-memory-input"
            value={draft}
            maxLength={500}
            rows={3}
            placeholder={t("agentMemory.placeholder")}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button
            type="submit"
            data-testid="agent-memory-submit"
            disabled={change.isPending || !draft.trim()}
          >
            {t(decides ? "agentMemory.save" : "agentMemory.send")}
          </Button>
        </form>
      )}
    </section>
  );
}
