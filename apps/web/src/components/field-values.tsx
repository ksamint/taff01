"use client";

// Custom field values on a task or a project (plan 0005 W6, spec
// work-structure.md WS-8). Anyone in the organization but a guest reads them;
// a person who may edit the task, or an admin for a project, sets them. The
// server checks every value against its definition again.
import "../styles/field-values.css";

import {
  type FieldDefinition,
  type FieldTarget,
  fieldValueSchema,
  targetFieldsSchema,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { useMembers } from "../lib/queries";
import { currentSession } from "../lib/session-cache";
import { useWorkspace } from "./app-shell";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

type Stored = string | number | boolean;

/** The typed draft as the value to store, or null to clear, or undefined when invalid. */
function stored(definition: FieldDefinition, draft: string) {
  const text = draft.trim();
  if (definition.valueType === "boolean") return draft === "true";
  if (text === "") return null;
  if (definition.valueType === "number") {
    const number = Number(text);
    return Number.isFinite(number) && Math.abs(number) <= 1e12
      ? number
      : undefined;
  }
  return text;
}

function draftOf(value: unknown) {
  return value === undefined || value === null ? "" : String(value);
}

export function FieldValues({
  target,
  targetId,
  canEdit,
}: {
  target: FieldTarget;
  targetId: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const heading = useId();
  const query = useQuery({
    queryKey: ["field-values", target, targetId] as const,
    enabled: currentSession(client)?.confirmed !== false,
    retry: false,
    queryFn: async () =>
      targetFieldsSchema.parse(
        await request(
          `/api/fields/values?${target === "task" ? "taskId" : "projectId"}=${encodeURIComponent(targetId)}`,
        ),
      ),
  });
  const definitions = query.data?.definitions ?? [];
  if (definitions.length === 0) return null;
  const values = new Map(
    (query.data?.values ?? []).map((item) => [item.definitionId, item.value]),
  );
  return (
    <section
      className="field-values"
      aria-labelledby={heading}
      data-testid={`field-values-${target}`}
    >
      <h3 id={heading}>{t("fields.values")}</h3>
      <dl>
        {definitions.map((definition) => (
          <FieldRow
            key={`${definition.id}:${definition.version}:${draftOf(values.get(definition.id))}`}
            definition={definition}
            value={values.get(definition.id)}
            target={target}
            targetId={targetId}
            canEdit={canEdit && !definition.archivedAt}
          />
        ))}
      </dl>
    </section>
  );
}

function FieldRow({
  definition,
  value,
  target,
  targetId,
  canEdit,
}: {
  definition: FieldDefinition;
  value: unknown;
  target: FieldTarget;
  targetId: string;
  canEdit: boolean;
}) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const { workspace } = useWorkspace();
  const members = useMembers(workspace.id);
  const id = useId();
  const [draft, setDraft] = useState(draftOf(value));
  const valuePath = `/api/fields/${definition.id}/values/${targetId}`;
  const save = useMutation({
    mutationFn: async (next: Stored | null) =>
      next === null
        ? request(valuePath, { method: "DELETE" })
        : fieldValueSchema.parse(
            await request(valuePath, {
              method: "PUT",
              body: JSON.stringify({ value: next }),
            }),
          ),
    onSettled: () =>
      client.invalidateQueries({
        queryKey: ["field-values", target, targetId],
      }),
  });
  const commit = (nextDraft: string) => {
    const next = stored(definition, nextDraft);
    if (next === undefined || nextDraft === draftOf(value)) return;
    if (next === null && (value === undefined || value === null)) return;
    save.mutate(next);
  };
  const people = (members.data ?? []).filter(
    (member) => member.kind === "person",
  );
  const choiceLabel = (choiceId: string) =>
    definition.choices.find((choice) => choice.id === choiceId)?.label ??
    t("fields.unknown");
  const shown = () => {
    if (value === undefined || value === null) return t("fields.empty");
    switch (definition.valueType) {
      case "boolean":
        return value ? t("fields.yes") : t("fields.no");
      case "choice":
        return choiceLabel(String(value));
      case "person":
        return (
          people.find((member) => member.id === value)?.name ??
          t("fields.unknown")
        );
      case "number":
        return new Intl.NumberFormat(i18n.language, {
          maximumFractionDigits: 6,
        }).format(Number(value));
      case "date":
        return new Intl.DateTimeFormat(i18n.language, {
          dateStyle: "medium",
          timeZone: "UTC",
        }).format(new Date(`${String(value)}T00:00:00Z`));
      default:
        return String(value);
    }
  };
  const input = () => {
    switch (definition.valueType) {
      case "boolean":
        return (
          <input
            id={id}
            type="checkbox"
            data-testid="field-input"
            checked={draft === "true"}
            disabled={save.isPending}
            onChange={(event) => {
              const next = String(event.target.checked);
              setDraft(next);
              commit(next);
            }}
          />
        );
      case "choice":
      case "person": {
        const options =
          definition.valueType === "choice"
            ? definition.choices
                .filter((choice) => !choice.archived || choice.id === draft)
                .map((choice) => ({ id: choice.id, label: choice.label }))
            : people.map((member) => ({ id: member.id, label: member.name }));
        return (
          <select
            id={id}
            data-testid="field-input"
            value={draft}
            disabled={save.isPending}
            onChange={(event) => {
              setDraft(event.target.value);
              commit(event.target.value);
            }}
          >
            <option value="">{t("fields.empty")}</option>
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        );
      }
      case "date":
        return (
          <Input
            id={id}
            type="date"
            data-testid="field-input"
            value={draft}
            disabled={save.isPending}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => commit(draft)}
          />
        );
      default:
        return (
          <Input
            id={id}
            data-testid="field-input"
            inputMode={definition.valueType === "number" ? "decimal" : "text"}
            maxLength={definition.valueType === "text" ? 500 : undefined}
            value={draft}
            disabled={save.isPending}
            aria-invalid={stored(definition, draft) === undefined}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => commit(draft)}
            onKeyDown={(event) => {
              if (event.key === "Enter") commit(draft);
            }}
          />
        );
    }
  };
  return (
    <div className="field-values-row">
      <dt>
        <label htmlFor={canEdit ? id : undefined}>{definition.name}</label>
        {definition.archivedAt && (
          <span className="section-hint"> · {t("fields.archived")}</span>
        )}
      </dt>
      <dd>
        {canEdit ? (
          <>
            {input()}
            {definition.valueType !== "boolean" && draft !== "" && (
              <Button
                className="button-quiet"
                aria-label={t("fields.clear", { name: definition.name })}
                disabled={save.isPending}
                onClick={() => {
                  setDraft("");
                  save.mutate(null);
                }}
              >
                ×
              </Button>
            )}
          </>
        ) : (
          <span data-testid="field-shown">{shown()}</span>
        )}
        {save.isError && (
          <span className="alert" role="alert">
            {t(errorKey(save.error))}
          </span>
        )}
      </dd>
    </div>
  );
}
