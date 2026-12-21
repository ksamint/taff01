//! Deterministic, single-writer dispatch for synthetic runs. IDs refer to
//! synthetic objects, never credentials. The caller supplies current verified
//! facts on every operation, including the clock, identity and permissions.
//! No HTTP request can supply an Authority or a trusted review to this module.

use crate::{Policy, Provider};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use thiserror::Error;
use uuid::Uuid;

const LEASE_SECONDS: u64 = 30;
const MAX_DEPTH: u8 = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum Error {
    #[error("authorization or data policy changed")]
    Denied,
    #[error("no compatible executor is available")]
    Waiting,
    #[error("invalid transition or stale attempt")]
    Conflict,
    #[error("reconcile the previous external operation first")]
    Uncertain,
    #[error("budget exhausted")]
    Budget,
    #[error("workflow limit reached")]
    Limit,
}

type Result<T> = std::result::Result<T, Error>;

/// The task, definition, provider and grant revisions form a single
/// authorization snapshot. Version changes invalidate stale requests.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Task {
    pub workspace: Uuid,
    pub task: Uuid,
    pub revision: u64,
    pub agent: Uuid,
    pub category: String,
    pub executor_ids: Vec<String>,
}

/// Resolved by the trusted caller. An Agent taking an unassigned task alone
/// cannot supply human authorization. The executor list contains only
/// identities that are currently verified, enabled and reachable.
pub struct Authority<'a> {
    pub task: &'a Task,
    pub policy: &'a Policy,
    pub providers: &'a [Provider],
    pub online: &'a [String],
    pub human_authorizer: Option<Uuid>,
    pub can_request_review: bool,
    pub can_read_inputs: bool,
    pub now: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub enum Trigger {
    HumanStart,
    HumanAssignment,
    State(String),
    Label(String),
    Accepted { source: Uuid },
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Attempt {
    pub dispatch: Uuid,
    pub number: u64,
    pub executor: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub enum Status {
    Queued,
    Running,
    Paused,
    Reconcile,
    NeedsReview,
    ChangesRequested,
    Accepted,
    Cancelled,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Reservation {
    operation: Uuid,
    maximum: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Job {
    task: Task,
    trigger: Trigger,
    enabler: Uuid,
    depth: u8,
    status: Status,
    attempt: Option<Attempt>,
    generation: u64,
    expires: u64,
    pending: Option<Reservation>,
    settled: BTreeMap<Uuid, u64>,
    checkpoint: Option<Uuid>,
    artifact: Option<Uuid>,
    reviewer: Option<Uuid>,
    memory_draft: Option<Uuid>,
    memory_approver: Option<Uuid>,
}

impl Job {
    fn retire(&mut self, status: Status) {
        self.attempt = None;
        self.status = status;
    }

    fn interrupt(&mut self, status: Status) {
        self.retire(if self.pending.is_some() {
            Status::Reconcile
        } else {
            status
        });
    }
}

/// One workspace and billing period. The synthetic harness can snapshot its
/// state between events. Production must own transitions in a DB transaction
/// and persist an effect intent before permitting any external work.
#[derive(Debug, Serialize, Deserialize)]
pub struct Worker {
    workspace: Uuid,
    jobs: BTreeMap<Uuid, Job>,
    stopped: bool,
    spent: u64,
    reserved: u64,
}

impl Worker {
    pub fn new(workspace: Uuid) -> Self {
        Self {
            workspace,
            jobs: BTreeMap::new(),
            stopped: false,
            spent: 0,
            reserved: 0,
        }
    }

    pub fn usage(&self) -> (u64, u64) {
        (self.spent, self.reserved)
    }

    pub fn status(&self, id: Uuid) -> Option<&Status> {
        self.jobs.get(&id).map(|j| &j.status)
    }

    fn verify(&self, auth: &Authority<'_>) -> Result<Uuid> {
        if self.stopped
            || auth.policy.hold
            || self.workspace != auth.task.workspace
            || !auth.can_request_review
            || !auth.can_read_inputs
        {
            return Err(Error::Denied);
        }
        auth.human_authorizer
            .filter(|id| !id.is_nil() && *id != auth.task.agent)
            .ok_or(Error::Denied)
    }

    /// The event ID is stable across replays for this rule and task.
    pub fn enqueue(&mut self, id: Uuid, trigger: Trigger, auth: &Authority<'_>) -> Result<()> {
        let enabler = self.verify(auth)?;
        let task = auth.task;
        if let Some(j) = self.jobs.get(&id) {
            return if j.task == *task && j.enabler == enabler && j.trigger == trigger {
                Ok(())
            } else {
                Err(Error::Conflict)
            };
        }
        if self.jobs.values().any(|j| {
            j.task.task == task.task && !matches!(j.status, Status::Accepted | Status::Cancelled)
        }) {
            return Err(Error::Conflict);
        }
        let def = auth
            .policy
            .definitions
            .iter()
            .find(|d| d.agent_id == task.agent)
            .ok_or(Error::Denied)?;
        let depth = match &trigger {
            Trigger::HumanStart => 0,
            Trigger::HumanAssignment if def.matches_event("assignment", "") => 1,
            Trigger::State(value) if def.matches_event("state", value) => 1,
            Trigger::Label(value) if def.matches_event("label", value) => 1,
            Trigger::Accepted { source } => {
                let prior = self.jobs.get(source).ok_or(Error::Denied)?;
                if prior.status != Status::Accepted
                    || prior.task.task == task.task
                    || prior.reviewer.is_none()
                    || prior.artifact.is_none()
                    || !auth
                        .policy
                        .handoffs
                        .iter()
                        .any(|h| h.from == prior.task.agent && h.to == task.agent)
                {
                    return Err(Error::Denied);
                }
                if self
                    .jobs
                    .values()
                    .any(|j| j.trigger == trigger && j.task.agent == task.agent)
                {
                    return Err(Error::Conflict);
                }
                if prior.depth >= MAX_DEPTH {
                    return Err(Error::Limit);
                }
                prior.depth + 1
            }
            _ => return Err(Error::Denied),
        };
        self.jobs.insert(
            id,
            Job {
                task: task.clone(),
                trigger,
                enabler,
                depth,
                status: Status::Queued,
                attempt: None,
                generation: 0,
                expires: 0,
                pending: None,
                settled: BTreeMap::new(),
                checkpoint: None,
                artifact: None,
                reviewer: None,
                memory_draft: None,
                memory_approver: None,
            },
        );
        Ok(())
    }

    fn eligible(&self, id: Uuid, auth: &Authority<'_>) -> Result<Vec<String>> {
        let enabler = self.verify(auth)?;
        let j = self.jobs.get(&id).ok_or(Error::Denied)?;
        if j.task != *auth.task || enabler != j.enabler {
            return Err(Error::Denied);
        }
        self.source_route(j, auth)
    }

    // Re-evaluate every ancestor even when a job's only remaining use
    // is as the source of a previously approved note.
    fn source_route(&self, j: &Job, auth: &Authority<'_>) -> Result<Vec<String>> {
        let route = |task: &Task| {
            auth.policy.preview(
                auth.providers,
                task.agent,
                &task.executor_ids,
                &task.category,
            )
        };
        let mut eligible = route(&j.task).eligible;
        // An approved handoff cannot widen an ancestor's restrictions.
        let mut parent = j;
        while let Trigger::Accepted { source } = parent.trigger {
            let prior = self.jobs.get(&source).ok_or(Error::Denied)?;
            if !auth
                .policy
                .handoffs
                .iter()
                .any(|h| h.from == prior.task.agent && h.to == parent.task.agent)
            {
                return Err(Error::Denied);
            }
            let source_route = route(&prior.task);
            if source_route.restricted {
                eligible.retain(|e| source_route.eligible.contains(e));
            }
            // A successor's provider must also be cleared for the incoming material.
            let mut projected = j.task.clone();
            projected.category.clone_from(&prior.task.category);
            let permitted = route(&projected).eligible;
            eligible.retain(|e| permitted.contains(e));
            parent = prior;
        }
        Ok(eligible)
    }

    /// Select in administrator order, respecting the owner's subset.
    /// An expired attempt with outstanding effects cannot be taken over.
    pub fn claim(&mut self, id: Uuid, executor: &str, auth: &Authority<'_>) -> Result<Attempt> {
        let eligible = self.eligible(id, auth)?;
        if !eligible.iter().any(|e| e == executor) {
            return Err(Error::Denied);
        }
        let job = self.jobs.get_mut(&id).ok_or(Error::Denied)?;
        if job.status == Status::Running {
            if auth.now < job.expires {
                return job
                    .attempt
                    .clone()
                    .filter(|a| a.executor == executor && auth.online.contains(&a.executor))
                    .ok_or(Error::Conflict);
            }
            job.interrupt(Status::Queued);
        }
        match job.status {
            Status::Queued => (),
            Status::Reconcile => return Err(Error::Uncertain),
            _ => return Err(Error::Conflict),
        }
        let first = eligible
            .into_iter()
            .find(|e| auth.online.contains(e))
            .ok_or(Error::Waiting)?;
        if first != executor {
            return Err(Error::Waiting);
        }
        if self.spent.saturating_add(self.reserved) >= auth.policy.budget_micros {
            return Err(Error::Budget);
        }
        job.generation = job.generation.checked_add(1).ok_or(Error::Limit)?;
        let attempt = Attempt {
            dispatch: id,
            number: job.generation,
            executor: first,
        };
        job.status = Status::Running;
        job.attempt = Some(attempt.clone());
        job.expires = auth.now.saturating_add(LEASE_SECONDS);
        Ok(attempt)
    }

    fn live(&mut self, a: &Attempt, auth: &Authority<'_>) -> Result<&mut Job> {
        let allowed = self
            .eligible(a.dispatch, auth)
            .is_ok_and(|ids| ids.contains(&a.executor));
        let j = self.jobs.get_mut(&a.dispatch).ok_or(Error::Denied)?;
        if j.status != Status::Running || j.attempt.as_ref() != Some(a) {
            return Err(Error::Conflict);
        }
        if !allowed {
            j.interrupt(Status::Paused);
            return Err(Error::Denied);
        }
        if auth.now >= j.expires {
            j.interrupt(Status::Queued);
            return Err(Error::Conflict);
        }
        Ok(j)
    }

    pub fn heartbeat(&mut self, a: &Attempt, auth: &Authority<'_>) -> Result<Option<Uuid>> {
        let j = self.live(a, auth)?;
        j.expires = auth.now.saturating_add(LEASE_SECONDS);
        Ok(j.checkpoint)
    }

    /// Only a newly reserved effect can be executed. Never replay settled
    /// work, even after an interrupted response or a change of executor.
    pub fn reserve(
        &mut self,
        a: &Attempt,
        auth: &Authority<'_>,
        operation: Uuid,
        maximum: u64,
    ) -> Result<()> {
        self.live(a, auth)?;
        let max = auth
            .policy
            .definitions
            .iter()
            .find(|d| d.agent_id == auth.task.agent)
            .ok_or(Error::Denied)?
            .budget_micros;
        let used = self
            .jobs
            .values()
            .filter(|j| j.task.agent == auth.task.agent)
            .map(|j| j.settled.values().sum::<u64>() + j.pending.as_ref().map_or(0, |p| p.maximum))
            .sum::<u64>();
        if self.jobs.values().any(|j| {
            j.settled.contains_key(&operation)
                || j.pending.as_ref().is_some_and(|p| p.operation == operation)
        }) {
            return Err(Error::Conflict);
        }
        let job = self.jobs.get_mut(&a.dispatch).ok_or(Error::Denied)?;
        if job.pending.is_some() {
            return Err(Error::Uncertain);
        }
        if maximum == 0
            || maximum > max.saturating_sub(used)
            || maximum
                > auth
                    .policy
                    .budget_micros
                    .saturating_sub(self.spent)
                    .saturating_sub(self.reserved)
        {
            job.retire(Status::Paused);
            return Err(Error::Budget);
        }
        job.pending = Some(Reservation { operation, maximum });
        self.reserved += maximum;
        Ok(())
    }

    /// Provider-confirmed completion with a verified safe restart point.
    pub fn settle(
        &mut self,
        a: &Attempt,
        auth: &Authority<'_>,
        operation: Uuid,
        actual: u64,
        checkpoint: Uuid,
    ) -> Result<()> {
        self.live(a, auth)?;
        self.record(a.dispatch, operation, actual, checkpoint)
    }

    fn record(&mut self, id: Uuid, operation: Uuid, actual: u64, checkpoint: Uuid) -> Result<()> {
        let job = self.jobs.get_mut(&id).ok_or(Error::Denied)?;
        if let Some(previous) = job.settled.get(&operation) {
            return if *previous == actual {
                Ok(())
            } else {
                Err(Error::Conflict)
            };
        }
        let reservation = job
            .pending
            .as_ref()
            .filter(|p| p.operation == operation)
            .ok_or(Error::Conflict)?;
        if actual > reservation.maximum || checkpoint.is_nil() {
            job.interrupt(Status::Paused);
            return Err(Error::Uncertain);
        }
        self.reserved -= reservation.maximum;
        self.spent += actual;
        job.pending = None;
        job.settled.insert(operation, actual);
        job.checkpoint = Some(checkpoint);
        Ok(())
    }

    /// Called only after an authorized person reconciles outside effects.
    /// Never turns a cancelled run into an eligible one.
    pub fn reconcile(
        &mut self,
        id: Uuid,
        operation: Uuid,
        actual: u64,
        checkpoint: Uuid,
    ) -> Result<()> {
        let j = self.jobs.get(&id).ok_or(Error::Denied)?;
        if !matches!(j.status, Status::Reconcile | Status::Cancelled) {
            return Err(Error::Conflict);
        }
        self.record(id, operation, actual, checkpoint)?;
        let j = self.jobs.get_mut(&id).ok_or(Error::Denied)?;
        if j.status == Status::Reconcile {
            j.retire(Status::Paused);
        }
        Ok(())
    }

    pub fn submit(&mut self, a: &Attempt, auth: &Authority<'_>, artifact: Uuid) -> Result<()> {
        let job = self.live(a, auth)?;
        if job.pending.is_some() {
            return Err(Error::Uncertain);
        }
        if artifact.is_nil() || job.checkpoint.is_none() {
            return Err(Error::Conflict);
        }
        job.artifact = Some(artifact);
        job.retire(Status::NeedsReview);
        Ok(())
    }

    /// Consume a committed human review of this exact artifact. A historic
    /// label or retrospective note is not a live review event.
    pub fn review(
        &mut self,
        id: Uuid,
        artifact: Uuid,
        reviewer: Uuid,
        accepted: bool,
        lesson: Option<Uuid>,
    ) -> Result<()> {
        let job = self.jobs.get_mut(&id).ok_or(Error::Denied)?;
        if job.status != Status::NeedsReview
            || job.artifact != Some(artifact)
            || reviewer.is_nil()
            || reviewer == job.task.agent
        {
            return Err(Error::Denied);
        }
        job.reviewer = Some(reviewer);
        job.status = if accepted {
            Status::Accepted
        } else {
            Status::ChangesRequested
        };
        if let Some(note) = lesson {
            job.memory_draft = Some(note);
            job.memory_approver = None;
        }
        Ok(())
    }

    /// The trusted caller checks current supervisory authority. The content
    /// lives outside the engine; it stores a source-bound reference only.
    pub fn decide_memory(
        &mut self,
        id: Uuid,
        note: Uuid,
        supervisor: Uuid,
        approved: bool,
    ) -> Result<()> {
        let job = self.jobs.get_mut(&id).ok_or(Error::Denied)?;
        if job.memory_draft != Some(note) || supervisor == job.task.agent || supervisor.is_nil() {
            return Err(Error::Denied);
        }
        if approved {
            job.memory_approver = Some(supervisor);
        } else {
            job.memory_draft = None;
            job.memory_approver = None;
        }
        Ok(())
    }

    /// Filter both origin and target. Restrict managed providers separately
    /// for memory even when they already have permission to read task inputs.
    pub fn memories(&mut self, a: &Attempt, auth: &Authority<'_>) -> Result<BTreeSet<Uuid>> {
        self.live(a, auth)?;
        let mut notes = BTreeSet::new();
        let allows = |task: &Task, category: &str| {
            auth.policy
                .preview(auth.providers, task.agent, &task.executor_ids, category)
                .eligible
                .contains(&a.executor)
        };
        if !allows(auth.task, "memory") {
            return Ok(notes);
        }
        for j in self
            .jobs
            .values()
            .filter(|j| j.task.agent == auth.task.agent && j.memory_approver.is_some())
        {
            if let Some(note) = j.memory_draft
                && self
                    .source_route(j, auth)
                    .is_ok_and(|ids| ids.contains(&a.executor))
                && allows(&j.task, &j.task.category)
                && allows(&j.task, "memory")
            {
                notes.insert(note);
            }
        }
        Ok(notes)
    }

    /// Applied after an explicit control decision by a person or authorization
    /// service. Clearing a hold cannot restore a lease.
    pub fn pause(&mut self, id: Uuid) -> Result<()> {
        let j = self.jobs.get_mut(&id).ok_or(Error::Denied)?;
        if !matches!(j.status, Status::Queued | Status::Running) {
            return Err(Error::Conflict);
        }
        j.interrupt(Status::Paused);
        Ok(())
    }

    pub fn resume(&mut self, id: Uuid, auth: &Authority<'_>) -> Result<()> {
        if self.eligible(id, auth)?.is_empty() {
            return Err(Error::Denied);
        }
        let j = self.jobs.get_mut(&id).ok_or(Error::Denied)?;
        if !matches!(j.status, Status::Paused | Status::ChangesRequested) {
            return Err(Error::Conflict);
        }
        if j.status == Status::ChangesRequested {
            j.artifact = None;
            j.reviewer = None;
            j.checkpoint = None;
        }
        j.retire(Status::Queued);
        Ok(())
    }

    pub fn cancel(&mut self, id: Uuid) -> Result<()> {
        let j = self.jobs.get_mut(&id).ok_or(Error::Denied)?;
        if matches!(j.status, Status::Accepted | Status::NeedsReview) {
            return Err(Error::Conflict);
        }
        j.retire(Status::Cancelled);
        Ok(())
    }

    pub fn hold(&mut self, stopped: bool) {
        self.stopped = stopped;
        if stopped {
            for job in self
                .jobs
                .values_mut()
                .filter(|j| matches!(j.status, Status::Queued | Status::Running))
            {
                job.interrupt(Status::Paused);
            }
        }
    }
}
