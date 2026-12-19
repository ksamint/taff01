// Appetites of one project (plan 0005 T4, spec planning-time.md PT-4). The
// timeline reads them to flag nice-to-have bars for review; the appetite
// panel reads and changes them. Both share one query.
import { projectAppetitesSchema } from "@taff/schemas";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { request } from "./api";

export const appetitesKey = (projectId: string) =>
  ["appetites", projectId] as const;

export function useAppetites(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: appetitesKey(projectId),
    enabled,
    retry: false,
    queryFn: async () =>
      projectAppetitesSchema.parse(
        await request(
          `/api/appetites?projectId=${encodeURIComponent(projectId)}`,
        ),
      ),
  });
}

/** Task ids flagged for review in any of the project's appetites. */
export function useReviewTasks(projectId: string, enabled: boolean) {
  const query = useAppetites(projectId, enabled);
  return useMemo(
    () =>
      new Set(
        (query.data?.appetites ?? []).flatMap((appetite) =>
          appetite.tasks
            .filter((task) => task.review)
            .map((task) => task.taskId),
        ),
      ),
    [query.data],
  );
}
