import { changeEventSchema } from "@taff/schemas/changes";
import type { QueryClient } from "@tanstack/react-query";
import { synchronizeSession } from "./session-cache";

const FAMILIES = [
  "tasks",
  "task",
  "runs",
  "run",
  "agent-cost",
  "project-actual",
  "project-margin",
  "review",
  "inbox",
  "agent",
  "agent-tokens",
  "mcp-calls",
  "me",
  "members",
  "calendar",
  "task-calendar",
  "task-access",
  "task-comments",
  "task-links",
  "time-entries",
  "member-rates",
  "task-criteria",
  "task-execution-policy",
  "run-reviews",
  "agent-memory",
  // Dashboards (plan 0006 G5): the list and each dashboard's figures.
  "dashboards",
  "dashboard-data",
  // Teams (plan 0005 W1): ["teams", workspaceId].
  "teams",
  // Collections (plan 0005 W2): ["collections", workspaceId]; roll-ups follow tasks.
  "collections",
  // Goals (plan 0005 W3): ["goals", workspaceId] and ["goal-updates", goalId].
  "goals",
  "goal-updates",
  // Custom fields (plan 0005 W6): ["fields", workspaceId] and
  // ["field-values", "task" | "project", targetId].
  "fields",
  "field-values",
  // Named states (plan 0005 E2): ["workflow-states", "team" | "project", id]
  // and ["task-state", taskId].
  "workflow-states",
  "task-state",
  // Saved baselines (plan 0005 T1): ["baselines", projectId] and
  // ["baseline", baselineId].
  "baselines",
  "baseline",
  // One timeline over several projects (plan 0005 T2):
  // ["timelines", workspaceId, selection].
  "timelines",
  // Appetites (plan 0005 T4): ["appetites", projectId].
  "appetites",
  // Hill positions (plan 0005 T5): ["hill", projectId].
  "hill",
  // Capacity (plan 0005 T6): ["capacity", workspaceId, from].
  "capacity",
  "scenarios",
  "scenario",
  // Cycles (plan 0005 T3): ["cycles", teamId] and ["cycle", cycleId].
  "cycles",
  "cycle",
  "projects",
  "search",
  "invites",
  "workspace-access",
  "archived-workspaces",
  "admin-workspaces",
  "notificationPreferences",
  "dailyDigests",
  "dailyDigest",
  // Planning (ADR 0015), keyed by project: ["timeline", projectId] and so on.
  "timeline",
  "project-phases",
  "project-updates",
  "milestones",
  "payments",
  // CRM (M12): lists, one record, an entity's contact links, ⌘K and audit.
  "companies",
  "company",
  "contacts",
  "contact",
  "contact-links",
  "crm-search",
  "crm-audit",
  // Relations graph (M16), keyed by workspace: ["graph", workspaceId, scope].
  "graph",
  // Brief and agent suggestions (M17): ["brief", scope, workspaceId] and
  // ["suggestions", workspaceId, filter]; the model-path switch per workspace.
  "brief",
  "suggestions",
  "workspace-ai",
  // Mind map (M18), keyed by workspace: ["mind-map", workspaceId, archived].
  "mind-map",
  // Shareholder summaries (ADR 0027); events reach admin sockets only.
  "audience-tags",
  "audience-recipients",
  "project-audience-tags",
  "summaries",
  "summary-shares",
  "access-matrix",
  "system-access-matrix",
  "access-explanation",
];

export function connectWorkspace(
  client: QueryClient,
  workspaceId: string,
  userId: string,
) {
  let stopped = false;
  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let dirty = false;
  let opened = false;
  const families = ({ queryKey }: { queryKey: readonly unknown[] }) =>
    FAMILIES.includes(String(queryKey[0]));
  // Reads that were in flight when a change arrived. They may predate it, so
  // each is refreshed once more when it settles. Tracking them per query keeps
  // one slow read (the cross-organization brief in a large organization takes
  // seconds) from holding back every other family's refresh.
  const trailing = new Set<string>();
  const flush = () => {
    if (stopped || !dirty || client.isMutating()) return;
    dirty = false;
    for (const query of client
      .getQueryCache()
      .findAll({ predicate: families, type: "active" }))
      if (query.state.fetchStatus === "fetching") trailing.add(query.queryHash);
    // Join reads already in progress instead of restarting their HTTP work.
    void client.invalidateQueries(
      { predicate: families },
      { cancelRefetch: false },
    );
  };
  const unsubscribeQueries = client.getQueryCache().subscribe((change) => {
    if (stopped) return;
    const { query } = change;
    if (change.type === "removed") {
      trailing.delete(query.queryHash);
      return;
    }
    if (
      change.type !== "updated" ||
      (change.action.type !== "success" && change.action.type !== "error") ||
      !trailing.delete(query.queryHash)
    )
      return;
    // A write in progress defers the trailing read; the next flush covers it.
    if (client.isMutating()) {
      dirty = true;
      return;
    }
    void client.invalidateQueries(
      { queryKey: query.queryKey, exact: true },
      { cancelRefetch: false },
    );
  });
  const invalidate = (options?: { refetchType: "none" }) => {
    if (options?.refetchType === "none") {
      // Stale-only marking neither queues reads nor consumes pending changes.
      void client.invalidateQueries({
        // The shell and route mount Inbox in separate renders. Keep its
        // browser-confirmed read fresh across that first connection.
        predicate: (query) => query.queryKey[0] !== "inbox" && families(query),
        ...options,
      });
      return;
    }
    dirty = true;
    flush();
  };
  const unsubscribe = client.getMutationCache().subscribe(() => flush());
  function connect() {
    if (stopped) return;
    const url = new URL("/api/realtime", window.location.origin);
    url.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("workspaceId", workspaceId);
    const current = new WebSocket(url);
    socket = current;
    current.onopen = () => {
      if (!stopped && current === socket) {
        attempt = 0;
        // The first open overlaps the page's initial reads: it only marks them
        // stale, so nothing is fetched twice and the next focus or mount
        // re-validates. Later opens follow a disconnect and refetch everything.
        // Me (the person's roles) is the exception: a role change committed
        // between the page's first read and this open reached no socket, and
        // the server only closes a connected one. Marking Me stale is not
        // enough, so a demoted member would keep views such as finance
        // (ADR 0021) until the next focus. Refetching it applies the role
        // (a new scope resets every cache); an unchanged Me changes nothing.
        if (!opened) void client.invalidateQueries({ queryKey: ["me"] });
        invalidate(opened ? undefined : { refetchType: "none" });
        opened = true;
      }
    };
    current.onmessage = (message) => {
      if (
        stopped ||
        current !== socket ||
        typeof message.data !== "string" ||
        message.data.length > 8192
      )
        return;
      let body: unknown;
      try {
        body = JSON.parse(message.data);
      } catch {
        return;
      }
      const event = changeEventSchema.safeParse(body);
      if (
        event.success &&
        (event.data.workspaceId === workspaceId || event.data.userId === userId)
      )
        invalidate();
    };
    current.onerror = () => current.close();
    current.onclose = (event) => {
      if (stopped || current !== socket) return;
      const revoked = event.code === 1012 || event.code === 1008;
      if (revoked) {
        dirty = false;
        trailing.clear();
        synchronizeSession(client, null);
      }
      // Auth revocation must be checked even while a write is pending.
      void client.invalidateQueries({ queryKey: ["me"] });
      if (!revoked) invalidate();
      if (event.code === 1008) return;
      // Jitter spreads reconnects when a server event closes many sockets at once.
      if (attempt < 8)
        timer = setTimeout(
          connect,
          Math.min(10_000, 250 * 2 ** attempt++) * (0.5 + Math.random() / 2),
        );
    };
  }
  const reconnect = () => {
    if (
      stopped ||
      socket?.readyState === WebSocket.OPEN ||
      socket?.readyState === WebSocket.CONNECTING
    )
      return;
    clearTimeout(timer);
    attempt = 0;
    connect();
  };
  window.addEventListener("online", reconnect);
  window.addEventListener("focus", reconnect);
  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    unsubscribe();
    unsubscribeQueries();
    trailing.clear();
    window.removeEventListener("online", reconnect);
    window.removeEventListener("focus", reconnect);
    socket?.close();
  };
}
