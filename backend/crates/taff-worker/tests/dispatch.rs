use taff_worker::{
    Policy,
    dispatch::{Error, Status, Task, Trigger, Worker},
    rehearsal::{Command, Snapshot},
    simulation::{self, FALLBACK, OWNER, PRIMARY, WORKSPACE, WRITER, authority, fixture},
};
use uuid::Uuid;

const ID: Uuid = Uuid::from_u128(100);
const OP: Uuid = Uuid::from_u128(101);
const CHECK: Uuid = Uuid::from_u128(102);
const NOTE: Uuid = Uuid::from_u128(103);
const NEXT: Uuid = Uuid::from_u128(104);

#[test]
fn defaults_hold_and_authority_narrows_across_destinations() {
    let (mut task, mut policy, mut providers) = fixture();
    let preview = |p: &Policy| p.preview(&providers, task.agent, &[], "aggregates");
    assert!(Policy::default().hold);
    assert!(preview(&Policy::default()).blocked);
    let both = preview(&policy);
    assert_eq!(both.eligible, [PRIMARY, FALLBACK]);
    assert!(!both.restricted);
    assert_eq!(both.budget_micros, 800);
    policy.budget_micros = 90;
    assert_eq!(preview(&policy).budget_micros, 90);
    policy.grants[0].enabled = false;
    assert_eq!(preview(&policy).eligible, [PRIMARY]);
    policy.grants[0].enabled = true;
    providers[0].enabled = false;
    task.executor_ids.push(FALLBACK.into());
    let denied = policy.preview(&providers, task.agent, &task.executor_ids, "aggregates");
    assert!(denied.blocked && denied.restricted);
    providers[0].enabled = true;
    assert!(
        policy
            .preview(&providers, task.agent, &task.executor_ids, "task")
            .blocked
    );
    assert!(
        policy
            .preview(&providers, task.agent, &["missing".into()], "aggregates")
            .blocked
    );
}

#[test]
fn missing_permissions_and_self_assignment_do_not_authorize_a_claim() {
    let (task, policy, providers) = fixture();
    let online = [PRIMARY.to_string()];
    let mut auth = authority(&task, &policy, &providers, &online);
    let mut worker = Worker::new(WORKSPACE);
    auth.human_authorizer = None;
    assert_eq!(
        worker.enqueue(ID, Trigger::HumanAssignment, &auth),
        Err(Error::Denied)
    );
    auth.human_authorizer = Some(task.agent);
    assert_eq!(
        worker.enqueue(ID, Trigger::HumanAssignment, &auth),
        Err(Error::Denied)
    );
    auth.human_authorizer = Some(OWNER);
    assert_eq!(
        worker.enqueue(ID, Trigger::Label("not-enabled".into()), &auth),
        Err(Error::Denied)
    );
    worker.enqueue(ID, Trigger::HumanAssignment, &auth).unwrap();
    worker.enqueue(ID, Trigger::HumanAssignment, &auth).unwrap();
    assert_eq!(
        worker.enqueue(NEXT, Trigger::HumanAssignment, &auth),
        Err(Error::Conflict)
    );
    auth.can_request_review = false;
    assert_eq!(worker.claim(ID, PRIMARY, &auth), Err(Error::Denied));
    auth.can_request_review = true;
    let revised = Task {
        revision: task.revision + 1,
        ..task.clone()
    };
    auth.task = &revised;
    assert_eq!(worker.claim(ID, PRIMARY, &auth), Err(Error::Denied));
    auth.task = &task;
    let attempt = worker.claim(ID, PRIMARY, &auth).unwrap();
    auth.can_read_inputs = false;
    assert_eq!(worker.heartbeat(&attempt, &auth), Err(Error::Denied));
    assert_eq!(worker.status(ID), Some(&Status::Paused));
}

#[test]
fn pin_waits_for_offline_executor_without_fallback() {
    let (mut task, policy, providers) = fixture();
    task.executor_ids = vec![PRIMARY.into()];
    let online = [FALLBACK.to_string()];
    let auth = authority(&task, &policy, &providers, &online);
    let mut worker = Worker::new(WORKSPACE);
    worker.enqueue(ID, Trigger::HumanStart, &auth).unwrap();
    assert_eq!(worker.claim(ID, PRIMARY, &auth), Err(Error::Waiting));
    assert_eq!(worker.claim(ID, FALLBACK, &auth), Err(Error::Denied));
    assert_eq!(worker.status(ID), Some(&Status::Queued));
}

#[test]
fn uncertain_effect_stays_reserved_after_crash_and_late_writes_fail() {
    let (task, policy, providers) = fixture();
    let online = [PRIMARY.to_string(), FALLBACK.to_string()];
    let mut auth = authority(&task, &policy, &providers, &online);
    let mut worker = Worker::new(WORKSPACE);
    worker.enqueue(ID, Trigger::HumanStart, &auth).unwrap();
    let first = worker.claim(ID, PRIMARY, &auth).unwrap();
    assert_eq!(first, worker.claim(ID, PRIMARY, &auth).unwrap());
    assert_eq!(worker.claim(ID, FALLBACK, &auth), Err(Error::Conflict));
    worker.reserve(&first, &auth, OP, 200).unwrap();
    let snapshot = serde_json::to_vec(&worker).unwrap();
    let mut worker: Worker = serde_json::from_slice(&snapshot).unwrap();
    auth.now = 60;
    auth.online = &online[1..];
    assert_eq!(worker.claim(ID, FALLBACK, &auth), Err(Error::Uncertain));
    assert_eq!(worker.usage(), (0, 200));
    assert_eq!(
        worker.settle(&first, &auth, OP, 90, CHECK),
        Err(Error::Conflict)
    );
    worker.reconcile(ID, OP, 90, CHECK).unwrap();
    assert_eq!(worker.claim(ID, FALLBACK, &auth), Err(Error::Conflict));
    worker.resume(ID, &auth).unwrap();
    let second = worker.claim(ID, FALLBACK, &auth).unwrap();
    assert_eq!(second.number, 2);
    assert_eq!(worker.heartbeat(&second, &auth), Ok(Some(CHECK)));
    assert_eq!(worker.submit(&first, &auth, CHECK), Err(Error::Conflict));
    assert_eq!(
        worker.reserve(&second, &auth, OP, 200),
        Err(Error::Conflict)
    );
    assert_eq!(worker.usage(), (90, 0));
    worker.cancel(ID).unwrap();
    assert_eq!(worker.submit(&second, &auth, CHECK), Err(Error::Conflict));
}

#[test]
fn concurrent_reservations_share_the_workspace_limit_and_a_hold_invalidates_attempts() {
    let (task, policy, providers) = fixture();
    let next = Task {
        task: NEXT,
        agent: WRITER,
        ..task.clone()
    };
    let online = [PRIMARY.to_string()];
    let auth = authority(&task, &policy, &providers, &online);
    let other = authority(&next, &policy, &providers, &online);
    let mut worker = Worker::new(WORKSPACE);
    worker.enqueue(ID, Trigger::HumanStart, &auth).unwrap();
    worker.enqueue(NEXT, Trigger::HumanStart, &other).unwrap();
    let first = worker.claim(ID, PRIMARY, &auth).unwrap();
    let second = worker.claim(NEXT, PRIMARY, &other).unwrap();
    worker.reserve(&first, &auth, OP, 700).unwrap();
    assert_eq!(
        worker.reserve(&second, &other, CHECK, 301),
        Err(Error::Budget)
    );
    assert_eq!(worker.usage(), (0, 700));
    worker.hold(true);
    assert_eq!(worker.status(ID), Some(&Status::Reconcile));
    assert_eq!(worker.status(NEXT), Some(&Status::Paused));
    assert_eq!(worker.resume(NEXT, &other), Err(Error::Denied));
    worker.hold(false);
    assert_eq!(worker.claim(NEXT, PRIMARY, &other), Err(Error::Conflict));
    worker.cancel(ID).unwrap();
    worker.reconcile(ID, OP, 200, CHECK).unwrap();
    assert_eq!(worker.status(ID), Some(&Status::Cancelled));
    assert_eq!(worker.usage(), (200, 0));
}

#[test]
fn handoff_and_memory_require_separate_decisions_and_retain_the_source_pin() {
    let (mut task, policy, providers) = fixture();
    task.executor_ids = vec![PRIMARY.into()];
    let next = Task {
        task: NEXT,
        agent: WRITER,
        executor_ids: vec![],
        ..task.clone()
    };
    let repeat = Task {
        task: NOTE,
        executor_ids: vec![],
        ..task.clone()
    };
    let online = [PRIMARY.to_string(), FALLBACK.to_string()];
    let auth = authority(&task, &policy, &providers, &online);
    let other = authority(&next, &policy, &providers, &online);
    let mut worker = Worker::new(WORKSPACE);
    worker.enqueue(ID, Trigger::HumanAssignment, &auth).unwrap();
    let first = worker.claim(ID, PRIMARY, &auth).unwrap();
    assert_eq!(worker.submit(&first, &auth, CHECK), Err(Error::Conflict));
    worker.reserve(&first, &auth, OP, 100).unwrap();
    worker.settle(&first, &auth, OP, 70, CHECK).unwrap();
    worker.settle(&first, &auth, OP, 70, CHECK).unwrap();
    assert_eq!(worker.usage(), (70, 0));
    worker.submit(&first, &auth, CHECK).unwrap();
    let handoff = Trigger::Accepted { source: ID };
    assert_eq!(
        worker.enqueue(NEXT, handoff.clone(), &other),
        Err(Error::Denied)
    );
    assert_eq!(
        worker.review(ID, CHECK, task.agent, true, None),
        Err(Error::Denied)
    );
    worker.review(ID, CHECK, OWNER, true, Some(NOTE)).unwrap();
    worker.enqueue(NEXT, handoff.clone(), &other).unwrap();
    worker.enqueue(NEXT, handoff, &other).unwrap();
    assert_eq!(worker.claim(NEXT, FALLBACK, &other), Err(Error::Denied));
    let writer = worker.claim(NEXT, PRIMARY, &other).unwrap();
    let mut later = authority(&repeat, &policy, &providers, &online);
    worker.enqueue(NOTE, Trigger::HumanStart, &later).unwrap();
    let current = worker.claim(NOTE, PRIMARY, &later).unwrap();
    assert!(worker.memories(&current, &later).unwrap().is_empty());
    worker.decide_memory(ID, NOTE, OWNER, true).unwrap();
    assert!(worker.memories(&current, &later).unwrap().contains(&NOTE));
    assert!(worker.memories(&writer, &other).unwrap().is_empty());
    later.now = 60;
    later.online = &online[1..];
    let fallback = worker.claim(NOTE, FALLBACK, &later).unwrap();
    assert!(worker.memories(&fallback, &later).unwrap().is_empty());
}

#[test]
fn fixed_cli_fixture_and_step_commands_agree() {
    use Command::*;
    let report = simulation::run().unwrap();
    assert_eq!(report.report, Status::NeedsReview);
    assert_eq!(report.analysis, Status::Accepted);
    let mut rehearsal = Snapshot::start().unwrap();
    for action in [
        Claim,
        Reserve,
        Settle,
        Disconnect,
        Submit,
        Approve,
        RejectMemory,
        Finish,
    ] {
        rehearsal = rehearsal.step(action).unwrap();
    }
    let view = rehearsal.view(ID, 9);
    assert_eq!(view.spent_micros, report.spent_micros);
    assert_eq!(view.status, "reportReview");
    assert_eq!(view.actions, [AcceptReport]);
    assert!(
        rehearsal
            .step(AcceptReport)
            .unwrap()
            .view(ID, 10)
            .actions
            .is_empty()
    );
}
