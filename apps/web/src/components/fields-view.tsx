"use client";

// Custom field definitions (plan 0005 W6, spec work-structure.md WS-8). An
// admin defines typed fields for tasks or projects, edits their choices and
// archives them; everyone else but a guest sees the list. Values are set on
// the task and the project themselves.
import "../styles/teams.css";

import {
  type FieldDefinition,
  type FieldTarget,
  type FieldType,
  fieldDefinitionEditSchema,
  fieldDefinitionInputSchema,
  fieldDefinitionListSchema,
  fieldDefinitionSchema,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { currentSession } from "../lib/session-cache";
import { useWorkspace } from "./app-shell";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

const path = "/api/fields";
const TYPES: FieldType[] = [
  "text",
  "number",
  "date",
  "choice",
  "person",
  "boolean",
];

type ChoiceDraft = { id?: string; label: string; archived: boolean };

function useTypeLabel() {
  const { t } = useTranslation();
  return (type: FieldType) =>
    ({
      text: t("fields.typeText"),
      number: t("fields.typeNumber"),
      date: t("fields.typeDate"),
      choice: t("fields.typeChoice"),
      person: t("fields.typePerson"),
      boolean: t("fields.typeBoolean"),
    })[type];
}

export function FieldsView() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { workspace } = useWorkspace();
  const typeLabel = useTypeLabel();
  const guest = workspace.role === "guest";
  const admin = workspace.role === "admin";
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ["fields", workspace.id] as const,
    enabled: !guest && currentSession(client)?.confirmed !== false,
    queryFn: async () =>
      fieldDefinitionListSchema.parse(
        await request(`${path}?workspaceId=${workspace.id}`),
      ),
  });
  const fields = list.data ?? [];
  const current = fields.find((item) => item.id === selected) ?? null;
  return (
    <main className="teams" data-testid="fields">
      <header className="teams-head">
        <div>
          <Link href="/orgs" className="section-hint">
            {t("fields.back")}
          </Link>
          <h1>{t("fields.title")}</h1>
        </div>
        {admin && !creating && (
          <Button data-testid="field-new" onClick={() => setCreating(true)}>
            {t("fields.new")}
          </Button>
        )}
      </header>
      <p className="section-hint">{t("fields.hint")}</p>
      {guest && (
        <p className="alert" role="alert" data-testid="fields-guest">
          {t("fields.guest")}
        </p>
      )}
      {list.isError && (
        <p className="alert" role="alert">
          {t(errorKey(list.error))}
        </p>
      )}
      {creating && (
        <FieldCreate
          onDone={(field) => {
            setCreating(false);
            if (field) setSelected(field.id);
          }}
        />
      )}
      {list.isSuccess && fields.length === 0 && !creating && (
        <p className="section-hint" data-testid="fields-empty">
          {t("fields.none")}
        </p>
      )}
      <div className="teams-layout">
        {fields.length > 0 && (
          <ul className="teams-list" aria-label={t("fields.title")}>
            {fields.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  data-testid="field-row"
                  aria-current={item.id === current?.id}
                  onClick={() => setSelected(item.id)}
                >
                  <strong>{item.name}</strong>
                  <span className="section-hint">
                    {item.target === "task"
                      ? t("fields.targetTask")
                      : t("fields.targetProject")}
                    {" · "}
                    {typeLabel(item.valueType)}
                    {item.archivedAt && ` · ${t("fields.archived")}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {current && (
          <FieldDetail
            key={`${current.id}:${current.version}`}
            field={current}
            admin={admin}
          />
        )}
      </div>
    </main>
  );
}

function useFieldWrite() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      url,
      method,
      body,
    }: {
      url: string;
      method: "POST" | "PATCH";
      body: unknown;
    }) =>
      fieldDefinitionSchema.parse(
        await request(url, { method, body: JSON.stringify(body) }),
      ),
    onSettled: () => {
      client.invalidateQueries({ queryKey: ["fields"] });
      client.invalidateQueries({ queryKey: ["field-values"] });
    },
  });
}

/** Choice labels, one per line; existing ones keep their ids. */
function ChoicesEditor({
  choices,
  onChange,
}: {
  choices: ChoiceDraft[];
  onChange: (choices: ChoiceDraft[]) => void;
}) {
  const { t } = useTranslation();
  const [label, setLabel] = useState("");
  const add = () => {
    if (!label.trim()) return;
    onChange([...choices, { label: label.trim(), archived: false }]);
    setLabel("");
  };
  return (
    <div className="teams-form" data-testid="field-choices">
      <span className="section-hint">{t("fields.choices")}</span>
      <ul className="teams-rows">
        {choices.map((choice, index) => (
          <li key={choice.id ?? `new-${index}`}>
            <Input
              aria-label={t("fields.choiceLabel")}
              data-testid="field-choice"
              value={choice.label}
              maxLength={40}
              onChange={(event) =>
                onChange(
                  choices.map((item, at) =>
                    at === index
                      ? { ...item, label: event.target.value }
                      : item,
                  ),
                )
              }
            />
            {choice.id ? (
              <label className="section-hint">
                <input
                  type="checkbox"
                  checked={choice.archived}
                  onChange={(event) =>
                    onChange(
                      choices.map((item, at) =>
                        at === index
                          ? { ...item, archived: event.target.checked }
                          : item,
                      ),
                    )
                  }
                />{" "}
                {t("fields.choiceArchived")}
              </label>
            ) : (
              <Button
                className="button-quiet"
                onClick={() =>
                  onChange(choices.filter((_, at) => at !== index))
                }
              >
                {t("fields.remove")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <div className="teams-inline">
        <Input
          aria-label={t("fields.addChoice")}
          placeholder={t("fields.addChoice")}
          data-testid="field-choice-new"
          value={label}
          maxLength={40}
          onChange={(event) => setLabel(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
        />
        <Button
          className="button-quiet"
          data-testid="field-choice-add"
          disabled={!label.trim()}
          onClick={add}
        >
          {t("fields.add")}
        </Button>
      </div>
    </div>
  );
}

function FieldCreate({
  onDone,
}: {
  onDone: (field: FieldDefinition | null) => void;
}) {
  const { t } = useTranslation();
  const { workspace } = useWorkspace();
  const typeLabel = useTypeLabel();
  const write = useFieldWrite();
  const [name, setName] = useState("");
  const [target, setTarget] = useState<FieldTarget>("task");
  const [type, setType] = useState<FieldType>("text");
  const [choices, setChoices] = useState<ChoiceDraft[]>([]);
  const id = useId();
  const ready =
    name.trim() !== "" &&
    (type !== "choice" || choices.some((choice) => choice.label.trim()));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    write.mutate(
      {
        url: path,
        method: "POST",
        body: fieldDefinitionInputSchema.parse({
          workspaceId: workspace.id,
          target,
          name,
          valueType: type,
          choices:
            type === "choice"
              ? choices.map(({ label }) => ({ label }))
              : undefined,
        }),
      },
      { onSuccess: (field) => onDone(field) },
    );
  };
  return (
    <form className="teams-form" onSubmit={submit} data-testid="field-create">
      <Label htmlFor={`${id}-name`}>{t("fields.name")}</Label>
      <Input
        id={`${id}-name`}
        data-testid="field-name"
        value={name}
        maxLength={60}
        onChange={(event) => setName(event.target.value)}
      />
      <div className="teams-inline">
        <Label htmlFor={`${id}-target`}>{t("fields.target")}</Label>
        <select
          id={`${id}-target`}
          data-testid="field-target"
          value={target}
          onChange={(event) => setTarget(event.target.value as FieldTarget)}
        >
          <option value="task">{t("fields.targetTask")}</option>
          <option value="project">{t("fields.targetProject")}</option>
        </select>
        <Label htmlFor={`${id}-type`}>{t("fields.type")}</Label>
        <select
          id={`${id}-type`}
          data-testid="field-type"
          value={type}
          onChange={(event) => setType(event.target.value as FieldType)}
        >
          {TYPES.map((item) => (
            <option key={item} value={item}>
              {typeLabel(item)}
            </option>
          ))}
        </select>
      </div>
      {type === "choice" && (
        <ChoicesEditor choices={choices} onChange={setChoices} />
      )}
      {write.isError && (
        <p className="alert" role="alert">
          {t(errorKey(write.error))}
        </p>
      )}
      <div className="teams-actions">
        <Button
          type="submit"
          data-testid="field-save"
          disabled={write.isPending || !ready}
        >
          {t("fields.create")}
        </Button>
        <Button
          type="button"
          className="button-quiet"
          onClick={() => onDone(null)}
        >
          {t("fields.cancel")}
        </Button>
      </div>
    </form>
  );
}

function FieldDetail({
  field,
  admin,
}: {
  field: FieldDefinition;
  admin: boolean;
}) {
  const { t } = useTranslation();
  const typeLabel = useTypeLabel();
  const write = useFieldWrite();
  const [name, setName] = useState(field.name);
  const [choices, setChoices] = useState<ChoiceDraft[]>(field.choices);
  const id = useId();
  const edit = (archived: boolean) =>
    write.mutate({
      url: `${path}/${field.id}`,
      method: "PATCH",
      body: fieldDefinitionEditSchema.parse({
        version: field.version,
        name,
        choices: choices.map(({ id: choiceId, label, archived: off }) => ({
          ...(choiceId ? { id: choiceId } : {}),
          label,
          archived: off,
        })),
        archived,
      }),
    });
  const summary = `${
    field.target === "task" ? t("fields.targetTask") : t("fields.targetProject")
  } · ${typeLabel(field.valueType)}`;
  return (
    <section
      className="teams-detail"
      aria-label={field.name}
      data-testid="field-detail"
    >
      {admin ? (
        <form
          className="teams-form"
          onSubmit={(event) => {
            event.preventDefault();
            edit(Boolean(field.archivedAt));
          }}
        >
          <Label htmlFor={`${id}-rename`}>{t("fields.name")}</Label>
          <Input
            id={`${id}-rename`}
            data-testid="field-rename"
            value={name}
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
          />
          <p className="section-hint">{summary}</p>
          {field.valueType === "choice" && (
            <ChoicesEditor choices={choices} onChange={setChoices} />
          )}
          <div className="teams-actions">
            <Button
              type="submit"
              className="button-quiet"
              data-testid="field-edit-save"
              disabled={write.isPending || !name.trim()}
            >
              {t("fields.save")}
            </Button>
            <Button
              type="button"
              className="button-quiet"
              data-testid="field-archive"
              disabled={write.isPending}
              onClick={() => edit(!field.archivedAt)}
            >
              {field.archivedAt ? t("fields.restore") : t("fields.archive")}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <h2>{field.name}</h2>
          <p className="section-hint">{summary}</p>
          {field.valueType === "choice" && (
            <ul className="teams-rows" data-testid="field-choices">
              {field.choices.map((choice) => (
                <li key={choice.id}>
                  {choice.label}
                  {choice.archived && (
                    <span className="section-hint">
                      {t("fields.choiceArchived")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {write.isError && (
        <p className="alert" role="alert">
          {t(errorKey(write.error))}
        </p>
      )}
    </section>
  );
}
