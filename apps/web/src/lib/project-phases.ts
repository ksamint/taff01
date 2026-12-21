import { projectPhaseListSchema } from "@taff/schemas";
import { useQuery } from "@tanstack/react-query";
import { request } from "./api";

export const projectPhasesKey = (projectId: string) =>
  ["project-phases", projectId] as const;

export function useProjectPhases(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: projectPhasesKey(projectId),
    enabled,
    // Like useTimeline, let the lazy scene join the pending read after
    // the first observer remounts. Consuming the signal aborts it on unmount.
    queryFn: async () =>
      projectPhaseListSchema.parse(
        await request(
          `/api/project-phases?${new URLSearchParams({ projectId })}`,
          { cache: "no-store" },
        ),
      ),
    retry: false,
  });
}
