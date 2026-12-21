//! Fixed synthetic fixture for an end-to-end rehearsal. Never consult a
//! database, credential store or provider endpoint in this mode.
use crate::dispatch::{Authority, Error, Status, Task, Trigger, Worker};
use crate::{Definition, Executor, Grant, Handoff, Policy, Provider};
use serde::Serialize;
use uuid::Uuid;

pub const WORKSPACE: Uuid = Uuid::from_u128(1);
pub const OWNER: Uuid = Uuid::from_u128(2);
pub const ANALYST: Uuid = Uuid::from_u128(3);
pub const WRITER: Uuid = Uuid::from_u128(4);
pub const PRIMARY: &str = "external";
pub const FALLBACK: &str = "managed";

pub fn fixture() -> (Task, Policy, Vec<Provider>) {
    let task = Task {
        workspace: WORKSPACE,
        task: Uuid::from_u128(5),
        revision: 1,
        agent: ANALYST,
        category: "aggregates".into(),
        executor_ids: vec![],
    };
    let registry = vec![Provider {
        id: "test".into(),
        name: "Synthetic provider".into(),
        model: "fixture".into(),
        enabled: true,
    }];
    let policy = Policy {
        hold: false,
        restricted: false,
        budget_micros: 1000,
        grants: vec![Grant {
            provider_id: "test".into(),
            categories: vec!["aggregates".into(), "memory".into()],
            enabled: true,
        }],
        executors: [PRIMARY, FALLBACK]
            .map(|kind| Executor {
                id: kind.into(),
                name: kind.into(),
                kind: kind.into(),
                enabled: true,
            })
            .into(),
        definitions: [ANALYST, WRITER]
            .map(|agent_id| Definition {
                agent_id,
                instructions: "Prepare an internal report".into(),
                deliverable: "Reviewed report".into(),
                tools: vec!["files.attach".into()],
                executor_ids: vec![PRIMARY.into(), FALLBACK.into()],
                provider_id: Some("test".into()),
                trigger: "assignment".into(),
                condition: String::new(),
                budget_micros: 800,
            })
            .into(),
        handoffs: vec![Handoff {
            from: ANALYST,
            to: WRITER,
        }],
    };
    (task, policy, registry)
}

pub fn authority<'a>(
    task: &'a Task,
    policy: &'a Policy,
    providers: &'a [Provider],
    online: &'a [String],
) -> Authority<'a> {
    Authority {
        task,
        policy,
        providers,
        online,
        human_authorizer: Some(OWNER),
        can_request_review: true,
        can_read_inputs: true,
        now: 0,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub first_executor: String,
    pub recovery_executor: String,
    pub analysis: Status,
    pub report: Status,
    pub spent_micros: u64,
    pub reserved_micros: u64,
}

/// A human-approved analysis releases a report task. The simulated
/// provider returns a known charge and a synthetic artifact reference.
pub fn run() -> Result<Report, Error> {
    let id = Uuid::from_u128;
    let (analysis, policy, providers) = fixture();
    let both = [PRIMARY.to_owned(), FALLBACK.to_owned()];
    let mut auth = authority(&analysis, &policy, &providers, &both);
    let mut worker = Worker::new(WORKSPACE);
    worker.enqueue(id(100), Trigger::HumanAssignment, &auth)?;
    let first = worker.claim(id(100), PRIMARY, &auth)?;
    worker.reserve(&first, &auth, id(110), 100)?;
    worker.settle(&first, &auth, id(110), 70, id(111))?;

    // The original service disconnects after a confirmed checkpoint.
    auth.now = 60;
    auth.online = &both[1..];
    let second = worker.claim(id(100), FALLBACK, &auth)?;
    if worker.heartbeat(&second, &auth)? != Some(id(111)) {
        return Err(Error::Conflict);
    }
    worker.submit(&second, &auth, id(112))?;
    worker.review(id(100), id(112), OWNER, true, Some(id(113)))?;
    worker.decide_memory(id(100), id(113), OWNER, true)?;

    let report = Task {
        task: id(6),
        agent: WRITER,
        ..analysis.clone()
    };
    let next = authority(&report, &policy, &providers, &both[1..]);
    worker.enqueue(id(200), Trigger::Accepted { source: id(100) }, &next)?;
    let attempt = worker.claim(id(200), FALLBACK, &next)?;
    if !worker.memories(&attempt, &next)?.is_empty() {
        return Err(Error::Denied);
    }
    worker.reserve(&attempt, &next, id(210), 200)?;
    worker.settle(&attempt, &next, id(210), 120, id(211))?;
    worker.submit(&attempt, &next, id(212))?;
    let (spent_micros, reserved_micros) = worker.usage();
    Ok(Report {
        first_executor: first.executor,
        recovery_executor: second.executor,
        analysis: worker.status(id(100)).cloned().ok_or(Error::Conflict)?,
        report: worker.status(id(200)).cloned().ok_or(Error::Conflict)?,
        spent_micros,
        reserved_micros,
    })
}
