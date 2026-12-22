//! Step-by-step replay of the fixed report fixture. Its only inputs are
//! commands. No operator-supplied models, identities, artifacts or charges.
use crate::{
    dispatch::{Attempt, Error, Status, Trigger, Worker},
    simulation::{FALLBACK, OWNER, PRIMARY, WORKSPACE, WRITER, authority, fixture},
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

const ANALYSIS: Uuid = Uuid::from_u128(100);
const REPORT: Uuid = Uuid::from_u128(200);
const OPERATION: Uuid = Uuid::from_u128(110);
const CHECKPOINT: Uuid = Uuid::from_u128(111);
const ARTIFACT: Uuid = Uuid::from_u128(112);
const LESSON: Uuid = Uuid::from_u128(113);

#[derive(Serialize, Deserialize, Debug, Clone, Copy, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Command {
    Start,
    Claim,
    Reserve,
    Settle,
    Disconnect,
    Reconcile,
    Pause,
    Resume,
    Cancel,
    Submit,
    Approve,
    ApproveMemory,
    RejectMemory,
    Finish,
    AcceptReport,
    Read,
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    worker: Worker,
    now: u64,
    last: Command,
    attempt: Option<Attempt>,
    memory_pending: bool,
    checked: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub id: Uuid,
    pub version: i32,
    pub status: &'static str,
    pub executor: Option<String>,
    pub attempt: u64,
    pub spent_micros: u64,
    pub reserved_micros: u64,
    pub actions: Vec<Command>,
}

impl Snapshot {
    pub fn start() -> Result<Self, Error> {
        let (task, policy, providers) = fixture();
        let mut worker = Worker::new(WORKSPACE);
        worker.enqueue(
            ANALYSIS,
            Trigger::HumanAssignment,
            &authority(&task, &policy, &providers, &[]),
        )?;
        Ok(Self {
            worker,
            now: 0,
            last: Command::Start,
            attempt: None,
            memory_pending: false,
            checked: false,
        })
    }

    fn actions(&self) -> (&'static str, Vec<Command>) {
        use Command::*;
        match self.worker.status(ANALYSIS) {
            Some(Status::Queued) => ("queued", vec![Claim, Cancel]),
            Some(Status::Running) => {
                let mut actions = if self.checked {
                    vec![Submit, Pause]
                } else if self.worker.usage().1 > 0 {
                    vec![Settle]
                } else {
                    vec![Reserve, Pause]
                };
                if self.now == 0 {
                    actions.push(Disconnect);
                }
                if self.worker.usage().1 == 0 {
                    actions.push(Cancel);
                }
                ("running", actions)
            }
            Some(Status::Paused) => ("paused", vec![Resume, Cancel]),
            Some(Status::Reconcile) => ("reconcile", vec![Reconcile]),
            Some(Status::NeedsReview) => ("needsReview", vec![Approve]),
            Some(Status::Accepted) => match self.worker.status(REPORT) {
                Some(Status::Queued) => {
                    let mut actions = vec![Finish];
                    if self.memory_pending {
                        actions.extend([ApproveMemory, RejectMemory]);
                    }
                    ("reportQueued", actions)
                }
                Some(Status::NeedsReview) => ("reportReview", vec![AcceptReport]),
                Some(Status::Accepted) => ("completed", vec![]),
                _ => ("accepted", vec![]),
            },
            _ => ("cancelled", vec![]),
        }
    }

    pub fn view(&self, id: Uuid, version: i32) -> View {
        let (spent_micros, reserved_micros) = self.worker.usage();
        let (status, actions) = self.actions();
        View {
            id,
            version,
            status,
            executor: self.attempt.as_ref().map(|a| a.executor.clone()),
            attempt: self.attempt.as_ref().map_or(0, |a| a.number),
            spent_micros,
            reserved_micros,
            actions,
        }
    }

    /// Consume the snapshot. A failed transition cannot leave a partially
    /// applied handoff in a caller's transaction.
    pub fn step(mut self, command: Command) -> Result<Self, Error> {
        use Command::*;
        if !self.actions().1.contains(&command) {
            return Err(Error::Conflict);
        }
        let (task, policy, providers) = fixture();
        let report = crate::dispatch::Task {
            task: Uuid::from_u128(6),
            agent: WRITER,
            ..task.clone()
        };
        let both = [PRIMARY.to_owned(), FALLBACK.to_owned()];
        let mut auth = authority(
            &task,
            &policy,
            &providers,
            if self.now == 0 { &both } else { &both[1..] },
        );
        auth.now = self.now;
        let mut next = authority(&report, &policy, &providers, &both[1..]);
        next.now = self.now;
        let current = || self.attempt.as_ref().ok_or(Error::Conflict);
        match command {
            Start | Read => return Err(Error::Conflict),
            Claim => {
                let executor = if self.now == 0 { PRIMARY } else { FALLBACK };
                self.attempt = Some(self.worker.claim(ANALYSIS, executor, &auth)?);
            }
            Reserve => self.worker.reserve(current()?, &auth, OPERATION, 100)?,
            Settle => {
                self.worker
                    .settle(current()?, &auth, OPERATION, 70, CHECKPOINT)?;
                self.checked = true;
            }
            Disconnect => {
                self.now += 60;
                auth.now = self.now;
                auth.online = &both[1..];
                match self.worker.claim(ANALYSIS, FALLBACK, &auth) {
                    Ok(attempt) => self.attempt = Some(attempt),
                    Err(Error::Uncertain) => (),
                    Err(e) => return Err(e),
                }
            }
            Reconcile => {
                self.worker.reconcile(ANALYSIS, OPERATION, 70, CHECKPOINT)?;
                self.checked = true;
            }
            Pause => self.worker.pause(ANALYSIS)?,
            Resume => self.worker.resume(ANALYSIS, &auth)?,
            Cancel => self.worker.cancel(ANALYSIS)?,
            Submit => self.worker.submit(current()?, &auth, ARTIFACT)?,
            Approve => {
                self.worker
                    .review(ANALYSIS, ARTIFACT, OWNER, true, Some(LESSON))?;
                self.memory_pending = true;
                self.worker
                    .enqueue(REPORT, Trigger::Accepted { source: ANALYSIS }, &next)?;
            }
            ApproveMemory | RejectMemory => {
                self.worker
                    .decide_memory(ANALYSIS, LESSON, OWNER, command == ApproveMemory)?;
                self.memory_pending = false;
            }
            Finish => {
                let attempt = self.worker.claim(REPORT, FALLBACK, &next)?;
                if !self.worker.memories(&attempt, &next)?.is_empty() {
                    return Err(Error::Denied);
                }
                self.worker
                    .reserve(&attempt, &next, Uuid::from_u128(210), 200)?;
                self.worker.settle(
                    &attempt,
                    &next,
                    Uuid::from_u128(210),
                    120,
                    Uuid::from_u128(211),
                )?;
                self.worker.submit(&attempt, &next, Uuid::from_u128(212))?;
                self.attempt = Some(attempt);
            }
            AcceptReport => self
                .worker
                .review(REPORT, Uuid::from_u128(212), OWNER, true, None)?,
        }
        self.last = command;
        Ok(self)
    }
}
