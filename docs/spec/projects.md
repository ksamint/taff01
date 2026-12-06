# Spec: Project profiles

Living product specification for project profiles ([ADR 0021](../adr/0021-project-stage-lead-and-shared-finance.md)).
This file states the current contract; the ADR holds the decisions. Change this
file in the same commit as the behaviour it describes.

Status: introduced in v0.2.24 (`ff411c6`) and retained in deployed v0.2.25 (`e5a42c5`); exact-source gate and live acceptance passed. Tag verified; closeout checks 7–8 passed ([milestone 128](../milestones/128-v0.2.25.md)).

## Users and roles

| Role | Can |
| --- | --- |
| Workspace admin | Create and edit the project profile, including due date and delivery progress |
| Non-guest person in charge | Read profile metadata and change the stage; cannot edit due date or delivery progress |
| Member or guest | Read project profile metadata; cannot edit the profile |
| Agent | Read through existing authorized project tools; proposal/approval rules remain in ADR 0025 |

## Requirements

### Profile fields (PR-1)

- PR-1.1 When an admin opens the project dialog, the form shall initialize the stored name, stage, person in charge, due date and delivery progress; a new project shall start with no date and progress zero.
- PR-1.2 When an admin changes a date, the form shall convert that civil date to the end of the day in the user's saved time zone; clearing it shall store `null`.
- PR-1.3 When the displayed date is unchanged from opening the dialog, saving another field shall preserve the exact stored due timestamp, including seconds and milliseconds.
- PR-1.4 The delivery progress shall be an integer from 0 through 100; blank, fractional and out-of-range values shall not save.
- PR-1.5 When a project is selected, its phone title menu and desktop header
  shall show delivery progress, including zero, and its due date when present,
  using the viewer's language and saved time zone.
- PR-1.6 When a profile is saved, the client shall update it optimistically through the existing versioned project mutation and restore cached data if the request fails.
- PR-1.7 When another writer advances the project version after the dialog opens, saving the stale form shall return a conflict and show a localized toast; the dialog shall remain open and the latest project metadata shall replace the rejected optimistic values.
- PR-1.8 When an authorized person exports the project after its date or progress changes, the PNG shall use the saved fields and its content hash shall change with the export snapshot.
- PR-1.9 The timeline and AI Brief shall label the calculated, duration-weighted progress of leaf tasks as Task completion. The project profile shall label its saved value as Delivery progress.

- PR-1.10 The three project timeline, milestone and payment GETs shall
  preserve the saved profile time zone, stable ordering and finance
  authority. Taff's Caddy matcher dispatches only those GETs to Rust.

### Authority (PR-2)

- PR-2.1 When the user lacks `project:manage`, the client shall hide the project profile editor and the API shall refuse due-date or delivery-progress updates, including updates by a project lead.
- PR-2.2 When a person loses admin authority with a profile dialog open, the client shall remove the editor after the confirmed access state updates.
- PR-2.3 When a non-guest project lead has stage authority, the existing stage-only control shall remain available without granting profile-edit authority.

### Board cards (PR-3)

- PR-3.1 The board card shall place its drag handle and status menu on
  the first row. Both targets shall be at least 44 × 44 CSS px.
- PR-3.2 On a 412 × 915 phone viewport, a card with a one-line title, a
  due date and one owner shall be at most 120 CSS px tall when closed.

### Health updates (PR-4)

- PR-4.1 A project reader shall see the latest stated health beside the
  computed risk and may page through updates newest first, 20 per page.
- PR-4.2 The project lead or a workspace admin shall be able to post a
  health update. Agent credentials and foreign origins shall be refused.
- PR-4.3 A health update shall record the member who posted it, the time,
  one of `on_track`, `at_risk` or `off_track`, and up to 2,000 characters
  of text. Updates are append-only.

### Project phases (PR-5)

- PR-5.1 Project readers shall see named phase spans on the project timeline
  in persisted position order. The timeline shall show phases even when the
  project has no scheduled tasks.
- PR-5.2 A person with project management authority shall create and edit
  phase names and inclusive civil-date spans on active projects. Archived
  project phases shall be read-only. A phase bar shall open its editor on
  click or tap. New phases append. The start date shall be on or before the
  end date. The phase list and audit shall be workspace scoped.

- PR-5.3 When a person exports a project Gantt, the PNG shall include the
  project’s saved phase spans in the same order and with the same inclusive
  dates as the screen, within the export row and image caps.

## Non-functional

- The existing `POST /api/projects` and versioned `PATCH /api/projects/:id`
  contracts remain authoritative; `packages/schemas` validates ISO instants
  and bounded integer progress.
- English, Simplified Chinese and Traditional Chinese (Hong Kong) labels ship
  together.
- Export limits and privacy remain specified in [view export](view-export.md).

### Dashboards across projects (PR-DB, plan 0006 G5)

- PR-DB.1 A member or admin shall save a dashboard: a name (1–80
  characters), one to four widgets (tasks by status, risk and forecast,
  actual against budget, next milestone) and up to 50 projects of the
  organization, or none for every project the viewer can read. A guest shall
  not create one.
- PR-DB.2 A private dashboard shall be visible only to its owner. A shared
  one shall be visible to everyone in the organization; its owner, or an
  admin, shall edit or delete it. Anyone else gets not found or forbidden.
- PR-DB.3 Every figure shall be read with the viewer's own access, through
  the same Rust reads as the project screens. A chosen project the viewer
  cannot read shall be counted as hidden and never shown. Actual against
  budget shall appear only for a viewer who may read the project's finance.
- PR-DB.4 Dashboards are closed to agents: an agent already has each
  per-project read. The Rust API serves `/api/dashboards` (Caddy routes it to
  api-rs); writes are audited. The screen is its own lazy route.
- PR-DB.5 In Chinese a dashboard is 数据面板 (zh-CN) or 數據面板 (zh-HK), so it
  never shares a name with 看板, the project Board view.

## Out of scope in v1

- Deriving delivery progress from task completion counts.
- Editing a project deadline's clock time in this date-only dialog.
- New project finance, stage or agent-approval permissions.

## Acceptance

| Requirement | Evidence |
| --- | --- |
| PR-DB | backend/crates/taff-api/tests/dashboards.rs (roles, sharing, hidden projects, finance visibility, audit); e2e/dashboards.spec.ts (create, share, view, three locales) |
| PR-1.1–1.5 | `e2e/project-profile.spec.ts` project profile and delivery-field cases, three locales; `apps/web/src/lib/task-date.test.ts`; `packages/core/src/project-delivery.test.ts` |
| PR-1.5 | `e2e/project-header.spec.ts` and `e2e/project-profile.spec.ts` in three locales |
| PR-1.6–1.7 | `e2e/project-profile.spec.ts` rejected stage rollback and stale delivery edit; `apps/web/src/lib/mutations/cache-updates.test.ts` |
| PR-1.8 | `e2e/project-profile.spec.ts` real PNG/header-hash before/after; `packages/core/src/summary-model.test.ts`; `packages/core/src/view-export.integration.test.ts` |
| PR-1.10 | `scripts/replay/timeline-parity.mts` and `backend/crates/taff-api/tests/timeline_read.rs` |
| PR-1.9 | `e2e/timeline.spec.ts`, distinct progress labels in three locales |
| PR-3 | `e2e/board-access.spec.ts`, card height, target sizes and controls in three locales |
| PR-2.1–2.3 | `e2e/project-profile.spec.ts` member/lead reads, rejected field writes, stage control and open-editor authority loss; `packages/core/src/permissions.test.ts` |
| PR-5 | `backend/crates/taff-api/tests/project_phases.rs` and `e2e/project-phases.spec.ts`; `scripts/replay/timeline-parity.mts --image` for phase exports |
| PR-4 | `backend/crates/taff-api/tests/project_health.rs`, `e2e/project-health-updates.spec.ts` |

## Open decisions

None for A2.

## Sources

- [ADR 0021](../adr/0021-project-stage-lead-and-shared-finance.md)
- [v0.2.24 goal, A2](../agent-goal-v0.2.24-view-export-and-alignment.md)
- [Milestone 120](../milestones/120-project-due-date-and-delivery-progress.md)
- [View export](view-export.md)
- [Changelog](../../CHANGELOG.md)
