"use client";

import {
  type OrganizationSettings,
  organizationSettingsSchema,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { restoreQueries, snapshotQueries } from "../lib/query-snapshot";
import { timeEntriesFamily } from "../lib/time-queries";
import { useWorkspace } from "./app-shell";
import { Label } from "./ui/label";

/** Every named zone the browser knows, with the saved one first when it is unknown here. */
function namedZones(current: string): string[] {
  let known: string[] = [];
  try {
    known = Intl.supportedValuesOf("timeZone");
  } catch {
    known = [];
  }
  const zones = known.includes("UTC") ? known : ["UTC", ...known];
  return zones.includes(current) ? zones : [current, ...zones];
}

/**
 * The organization's time zone (spec workspaces.md WS-TZ). Members read it, an
 * admin chooses it; a guest is not shown it.
 */
export function OrganizationTimeZone() {
  const { workspace } = useWorkspace();
  const { t } = useTranslation();
  const id = useId();
  const client = useQueryClient();
  const admin = workspace.role === "admin";
  const key = ["organization-settings", workspace.id] as const;
  const settings = useQuery({
    queryKey: key,
    enabled: workspace.role !== "guest",
    retry: false,
    queryFn: async () =>
      organizationSettingsSchema.parse(
        await request(`/api/organization-settings/${workspace.id}`),
      ),
  });
  const save = useMutation({
    mutationFn: async (timeZone: string) =>
      organizationSettingsSchema.parse(
        await request(`/api/organization-settings/${workspace.id}`, {
          method: "PATCH",
          body: JSON.stringify({ timeZone }),
        }),
      ),
    onMutate: async (timeZone) => {
      const snapshot = (await snapshotQueries(client, [key])).start();
      client.setQueryData<OrganizationSettings>(key, (current) =>
        current ? { ...current, timeZone } : current,
      );
      return snapshot.capture();
    },
    onError: (_, __, snapshot) => restoreQueries(client, snapshot),
    onSuccess: (saved) => client.setQueryData(key, saved),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: key });
      void client.invalidateQueries({ queryKey: timeEntriesFamily });
    },
  });
  if (workspace.role === "guest") return null;
  const zone = settings.data?.timeZone;
  return (
    <section
      className="field org-time-zone"
      data-testid="organization-time-zone"
    >
      <Label htmlFor={id}>{t("organization.timeZone")}</Label>
      {admin ? (
        <select
          id={id}
          data-testid="organization-time-zone-select"
          value={zone ?? ""}
          disabled={!zone || save.isPending}
          aria-describedby={`${id}-hint`}
          onChange={(event) => save.mutate(event.target.value)}
        >
          {zone === undefined && <option value="" />}
          {zone !== undefined &&
            namedZones(zone).map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
        </select>
      ) : (
        <output
          id={id}
          data-testid="organization-time-zone-value"
          aria-describedby={`${id}-hint`}
        >
          {zone ?? "…"}
        </output>
      )}
      <p className="field-hint" id={`${id}-hint`}>
        {t("organization.timeZoneHint")}
        {!admin && ` ${t("organization.timeZoneAdminOnly")}`}
      </p>
      {(settings.error || save.error) && (
        <p className="alert" role="alert">
          {t(errorKey(settings.error ?? save.error))}
        </p>
      )}
    </section>
  );
}
