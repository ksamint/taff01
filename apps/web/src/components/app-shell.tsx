"use client";

import type { Locale, Me } from "@taff/schemas";
import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, KanbanSquare, Plus, Sun, User } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { errorKey } from "../lib/api";
import {
  browserTimeZone,
  LAST_WORKSPACE_KEY,
  readPreference,
  savePreference,
} from "../lib/i18n";
import { useSignOut, useUpdateProfile } from "../lib/mutations/session";
import { needsYouCount } from "../lib/needs-you";
import { useInbox, useMeQuery } from "../lib/queries";
import { connectWorkspace } from "../lib/realtime";
import {
  currentSession,
  sessionMatches,
  sessionVersion,
  subscribeSession,
  synchronizeSession,
  workspaceFingerprint,
} from "../lib/session-cache";
import { saveWorkspacePreference } from "../lib/workspace-preference";
import { useWorkspaceSelection } from "./providers";
import { Toaster } from "./shell/toaster";
import { Button } from "./ui/button";

const SearchDialog = dynamic(
  () => import("./search-dialog").then((module) => module.SearchDialog),
  { ssr: false },
);
const Landing = dynamic(
  () => import("./landing").then((module) => module.Landing),
  { ssr: false },
);
const Auth = dynamic(() => import("./auth").then((module) => module.Auth), {
  ssr: false,
});
const QuickAddDialog = dynamic(
  () => import("./quick-add-dialog").then((module) => module.QuickAddDialog),
  { ssr: false },
);
const EmailVerification = dynamic(
  () =>
    import("./email-verification").then((module) => module.EmailVerification),
  { ssr: false },
);
const NotificationAlerts = dynamic(
  () =>
    import("./notification-alerts").then((module) => module.NotificationAlerts),
  { ssr: false },
);
// Only a system administrator downloads the audit panel (TT-9.12).
const AuditPanel = dynamic(
  () => import("./audit-panel").then((module) => module.AuditPanel),
  { ssr: false },
);
const Sidebar = dynamic(
  () => import("./sidebar").then((module) => module.Sidebar),
  { loading: () => null },
);

type Workspace = Me["workspaces"][number];
type WorkspaceValue = {
  me: Me;
  confirmed: boolean;
  workspace: Workspace;
  setWorkspaceId: (id: string) => void;
  setLocale: (locale: Locale) => void;
  setTimeZone: (tz: string) => void;
  localePending: boolean;
  profileError: string | null;
  openSearch: () => void;
  openQuick: () => void;
  signOut: () => void;
  signOutPending: boolean;
};
const WorkspaceContext = createContext<WorkspaceValue | null>(null);

export function useWorkspace(): WorkspaceValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace needs AppShell");
  return value;
}

// Prototype v2 phone tab bar (lines 503–524): four tabs, the badge on 我的.
const NAV = [
  { href: "/", key: "today", Icon: Sun },
  { href: "/calendar", key: "calendar", Icon: CalendarDays },
  { href: "/projects", key: "projects", Icon: KanbanSquare },
  { href: "/me", key: "me", Icon: User },
] as const;
/** Screens pushed from 我的 keep the Me tab current. */
const ME_PATHS = [
  "/me",
  "/inbox",
  "/brief",
  "/agents",
  "/orgs",
  "/digests",
  "/summaries",
];

function Wordmark({ label }: { label: string }) {
  return (
    <Link className="wordmark" href="/" aria-label={label}>
      <span className="brand-mark" aria-hidden="true">
        T
      </span>
      {label}
    </Link>
  );
}

function NavItems({
  pathname,
  t,
  workspaceId,
}: {
  pathname: string;
  t: (k: string) => string;
  workspaceId?: string;
}) {
  return NAV.map(({ href, key, Icon }) => {
    const active =
      href === "/"
        ? pathname === "/"
        : href === "/me"
          ? ME_PATHS.some((path) => pathname.startsWith(path))
          : href === "/projects"
            ? /^\/(projects|companies|contacts)/.test(pathname)
            : pathname.startsWith(href);
    return (
      <Link
        key={href}
        href={href}
        prefetch={false}
        className="tab"
        aria-current={active ? "page" : undefined}
      >
        <Icon aria-hidden="true" strokeWidth={1.5} />
        {t(`nav.${key}`)}
        {key === "me" && workspaceId && (
          <InboxBadge workspaceId={workspaceId} />
        )}
      </Link>
    );
  });
}

/** Reviews and blockers waiting for this person; the same number as Today › 待你處理. */
export function InboxBadge({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const inbox = useInbox(workspaceId);
  const count = needsYouCount(inbox.data);
  return count > 0 ? (
    <span
      data-testid="inbox-badge"
      className="nav-badge"
      aria-label={t("inbox.needsYou", { count })}
    >
      {new Intl.NumberFormat(i18n.resolvedLanguage).format(count)}
    </span>
  ) : null;
}

/**
 * Share links (`/s/…`, ADR 0027) are public documents: they render bare,
 * without the signed-in shell, the landing page or workspace reads. The
 * switch is a separate component so the shell's hooks never change order.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (pathname.startsWith("/s/")) return <>{children}</>;
  return <WorkspaceShell>{children}</WorkspaceShell>;
}
function WorkspaceShell({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const pathname = usePathname();
  const router = useRouter();
  const [overlay, setOverlay] = useState<"search" | "quick" | null>(null);
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const sync = () => setDesktop(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  useEffect(() => {
    const open = (event: KeyboardEvent) => {
      if (currentSession(client)?.confirmed === false) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOverlay("search");
      }
    };
    window.addEventListener("keydown", open);
    return () => window.removeEventListener("keydown", open);
  }, [client]);
  const {
    id: workspaceId,
    setId: setWorkspaceId,
    invitation,
    setInvitation,
    emailVerificationToken,
    setEmailVerificationToken,
  } = useWorkspaceSelection();
  const [sessionError, setSessionError] = useState<string | null>(null);
  const me = useMeQuery();
  const userId = me.data?.user.id ?? null;
  const scope = me.data ? workspaceFingerprint(me.data) : "";
  const identityKey = `${userId ?? "signed-out"}:${scope}`;
  useSyncExternalStore(
    (listener) => subscribeSession(client, listener),
    () => sessionVersion(client),
    () => 0,
  );
  const identityReady = sessionMatches(client, userId, scope);
  const confirmed = currentSession(client)?.confirmed !== false;
  // The authenticated server snapshot can paint while the browser confirms.
  // The whole content remains inert and all protected reads/writes stay gated.
  const provisionalRoute =
    !confirmed &&
    identityReady &&
    !!me.data &&
    (pathname === "/" ||
      pathname.startsWith("/projects") ||
      pathname === "/calendar");
  const selectionUser = useRef<string | null>(null);
  useEffect(() => {
    if (!me.data) {
      selectionUser.current = null;
      return;
    }
    if (!identityReady || !confirmed) return;
    try {
      const key = `taff:workspace:${me.data.user.id}`;
      if (selectionUser.current !== me.data.user.id) {
        selectionUser.current = me.data.user.id;
        const saved = window.sessionStorage.getItem(key);
        if (saved && me.data.workspaces.some((item) => item.id === saved)) {
          setWorkspaceId(saved);
          saveWorkspacePreference(me.data.user.id, saved);
          window.localStorage.setItem(LAST_WORKSPACE_KEY, saved);
          return;
        }
      }
      const selected =
        me.data.workspaces.find((item) => item.id === workspaceId) ??
        me.data.workspaces[0];
      if (selected) {
        saveWorkspacePreference(me.data.user.id, selected.id);
        window.sessionStorage.setItem(key, selected.id);
        // The head boot script preloads this workspace's first reads next time.
        window.localStorage.setItem(LAST_WORKSPACE_KEY, selected.id);
      }
    } catch {
      /* The current page selection still works when storage is blocked. */
    }
  }, [me.data, identityReady, workspaceId, setWorkspaceId, confirmed]);
  const busy = useIsMutating() > 0 || !confirmed;
  useEffect(() => {
    if (me.isPending || me.isError || me.isFetching) return;
    if (!confirmed && me.dataUpdatedAt === 0) return;
    synchronizeSession(client, userId, scope);
  }, [
    client,
    userId,
    scope,
    me.isPending,
    me.isError,
    me.isFetching,
    me.dataUpdatedAt,
    confirmed,
  ]);
  useEffect(() => {
    if (me.data && confirmed) {
      if (i18n.language !== me.data.user.locale)
        void i18n.changeLanguage(me.data.user.locale);
      savePreference(me.data.user.locale);
    }
  }, [me.data?.user.locale, i18n, confirmed]);
  const profile = useUpdateProfile({
    i18n,
    onStart: () => setSessionError(null),
    onFailure: setSessionError,
  });
  const signOut = useSignOut({
    onSignedOut: () => {
      selectionUser.current = null;
      setWorkspaceId("");
      // A pending invitation belongs to the account that opened it.
      setInvitation(null);
      setEmailVerificationToken(null);
      setSessionError(null);
      router.replace("/");
    },
    onFailure: setSessionError,
  });
  const setLocale = (locale: Locale) => {
    if (me.data) profile.mutate({ locale, tz: me.data.user.tz });
    else {
      void i18n.changeLanguage(locale);
      savePreference(locale);
    }
  };
  const setTimeZone = (tz: string) => {
    if (me.data) profile.mutate({ locale: me.data.user.locale, tz });
  };
  // Accounts start on UTC because sign-up never asks; the first signed-in
  // browser sets the real zone, and the chosen language survives sign-up.
  const detected = useRef<string | null>(null);
  useEffect(() => {
    if (
      !confirmed ||
      !me.data ||
      detected.current === me.data.user.id ||
      profile.isPending
    )
      return;
    const zone = browserTimeZone(me.data.user.tz);
    const chosen = readPreference();
    const locale =
      chosen && chosen !== me.data.user.locale && me.data.user.locale === "en"
        ? chosen
        : me.data.user.locale;
    if (me.data.user.tz === "UTC" && zone !== "UTC") {
      detected.current = me.data.user.id;
      profile.mutate({ locale, tz: zone });
    } else if (locale !== me.data.user.locale) {
      detected.current = me.data.user.id;
      profile.mutate({ locale, tz: me.data.user.tz });
    }
  }, [me.data, profile, confirmed]);
  // `#task=ID` deep links always open their target once signed in (ADR 0014).
  const signedInId = me.data?.user.id;
  useEffect(() => {
    if (!signedInId) return;
    const open = () => {
      const match = /^#task=([0-9a-f-]{36})$/i.exec(window.location.hash);
      if (!match) return;
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search,
      );
      router.push(`/tasks/${match[1]}`);
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, [router, signedInId]);
  const workspace =
    me.data?.workspaces.find(({ id }) => id === workspaceId) ??
    me.data?.workspaces[0];
  useEffect(() => {
    if (confirmed && identityReady && workspace && me.data)
      return connectWorkspace(client, workspace.id, me.data.user.id);
  }, [client, workspace?.id, me.data?.user.id, identityReady, confirmed]);
  return (
    <div className={`app-shell${me.data ? " signed-in" : ""}`}>
      {(me.isPending && !provisionalRoute) ||
      ((!identityReady || !confirmed) && !provisionalRoute && !me.isError) ? (
        <main className="loading" aria-live="polite">
          {t("loading")}
        </main>
      ) : me.isError ? (
        <main className="loading">
          <p role="alert">{t(errorKey(me.error))}</p>
          <Button onClick={() => void me.refetch()}>{t("retry")}</Button>
        </main>
      ) : !me.data ? (
        <Landing
          locale={(i18n.resolvedLanguage ?? "en") as Locale}
          onLocale={setLocale}
          localeDisabled={busy || me.isPending}
        >
          {sessionError && (
            <p className="alert" role="alert">
              {t(sessionError)}
            </p>
          )}
          {invitation && (
            <p className="invite-banner">
              {t("organization.acceptHint")}{" "}
              <Button
                className="button-quiet"
                onClick={() => setInvitation(null)}
              >
                {t("organization.dismiss")}
              </Button>
            </p>
          )}
          <Auth />
          {emailVerificationToken && (
            <p className="invite-banner">{t("emailVerification.signInHint")}</p>
          )}
        </Landing>
      ) : workspace ? (
        <WorkspaceContext.Provider
          value={{
            me: me.data,
            confirmed,
            workspace,
            setWorkspaceId,
            setLocale,
            setTimeZone,
            localePending: profile.isPending,
            profileError:
              sessionError === "errors.profile" ? sessionError : null,
            openSearch: () => setOverlay("search"),
            openQuick: () => setOverlay("quick"),
            signOut: () => signOut.mutate(),
            signOutPending: busy,
          }}
        >
          {confirmed && desktop && <Sidebar />}
          <main className="content" inert={!confirmed}>
            {sessionError && (
              <p className="alert" role="alert">
                {t(sessionError)}
              </p>
            )}
            {invitation && pathname !== "/orgs" && (
              <p className="invite-banner">
                <Link href="/orgs" className="text-link">
                  {t("organization.accept")}
                </Link>
              </p>
            )}
            {children}
            {confirmed && emailVerificationToken && (
              <EmailVerification key={me.data.user.id} token />
            )}
            {confirmed && (
              <NotificationAlerts key={`${identityKey}:${workspace.id}`} />
            )}
            {overlay === "search" && (
              <SearchDialog
                key={workspace.id}
                onClose={() => setOverlay(null)}
              />
            )}
            {overlay === "quick" && (
              <QuickAddDialog
                key={workspace.id}
                onClose={() => setOverlay(null)}
              />
            )}
          </main>
          {(pathname === "/" ||
            pathname.startsWith("/calendar") ||
            pathname.startsWith("/projects")) && (
            <Button
              className="quick-fab"
              data-testid="open-quick"
              aria-label={t("quickAdd.title")}
              disabled={!confirmed}
              onClick={() => setOverlay("quick")}
            >
              <Plus size={22} aria-hidden="true" />
            </Button>
          )}
          {confirmed && me.data.user.systemAdmin === true && <AuditPanel />}
        </WorkspaceContext.Provider>
      ) : (
        <main className="loading">{t("noWorkspace")}</main>
      )}
      <Toaster />
      {me.data && <footer className="tagline">{t("tagline")}</footer>}
      {me.data && (
        <nav className="tabbar" aria-label={t("nav.label")} inert={!confirmed}>
          <NavItems
            pathname={pathname}
            t={t}
            workspaceId={confirmed ? workspace?.id : undefined}
          />
        </nav>
      )}
    </div>
  );
}
