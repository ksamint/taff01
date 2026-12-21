//! PT-7. Pure finish-to-start simulation over an already authorized snapshot.
//! No database writes. Dates are inclusive civil days, as in weekly capacity.
use chrono::{Datelike, Duration, NaiveDate};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use taff_domain::{CoreError::InvalidInput, Result};
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: Uuid,
    pub title: String,
    pub start_date: Option<NaiveDate>,
    pub duration_days: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub member_id: Option<Uuid>,
    pub version: Option<i32>,
}

#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    pub id: Uuid,
    pub from: Uuid,
    pub to: Uuid,
    pub version: i32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Change {
    Task {
        task_id: Uuid,
        start_date: NaiveDate,
        duration_days: i32,
    },
    Dependency {
        from: Uuid,
        to: Uuid,
        remove: bool,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyLoad {
    pub member_id: Uuid,
    pub week_start: NaiveDate,
    pub planned_days: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Schedule {
    pub finish_date: Option<NaiveDate>,
    pub critical_path: Vec<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weekly_load: Option<Vec<WeeklyLoad>>,
}

#[derive(Debug, Serialize)]
pub struct Comparison {
    pub live: Schedule,
    pub proposed: Schedule,
}

type Edges = BTreeSet<(Uuid, Uuid)>;
type Tasks = BTreeMap<Uuid, Task>;

pub(crate) fn compare(tasks: &[Task], links: &[Link], changes: &[Change]) -> Result<Comparison> {
    let mut plan: Tasks = tasks.iter().map(|t| (t.id, t.clone())).collect();
    let mut edges: Edges = links.iter().map(|l| (l.from, l.to)).collect();
    let live = schedule(&plan, &edges)?;
    let mut edited = BTreeSet::new();
    let mut touched = BTreeSet::new();
    for change in changes {
        match *change {
            Change::Task {
                task_id,
                start_date,
                duration_days,
            } => {
                let task = plan.get_mut(&task_id).ok_or(InvalidInput)?;
                if !edited.insert(task_id) {
                    return Err(InvalidInput);
                }
                task.start_date = Some(start_date);
                task.duration_days = Some(duration_days);
            }
            Change::Dependency { from, to, remove } => {
                let edge = (from, to);
                if !touched.insert(edge) || edges.contains(&edge) != remove {
                    return Err(InvalidInput);
                }
                if remove {
                    edges.remove(&edge);
                } else {
                    edges.insert(edge);
                }
            }
        }
    }
    Ok(Comparison {
        live,
        proposed: schedule(&plan, &edges)?,
    })
}

// Iterate in topological order, including unplanned nodes in cycle checks.
// Ties use UUID order so SQL row order never changes the reported path.
fn schedule(tasks: &Tasks, edges: &Edges) -> Result<Schedule> {
    let mut incoming: BTreeMap<_, usize> = tasks.keys().map(|&id| (id, 0)).collect();
    let mut successors: BTreeMap<_, Vec<_>> = BTreeMap::new();
    for &(from, to) in edges {
        if !tasks.contains_key(&from) {
            return Err(InvalidInput);
        }
        *incoming.get_mut(&to).ok_or(InvalidInput)? += 1;
        successors.entry(from).or_default().push(to);
    }
    let mut ready: BTreeSet<_> = incoming
        .iter()
        .filter_map(|(&id, &n)| (n == 0).then_some(id))
        .collect();
    let mut latest: BTreeMap<Uuid, (NaiveDate, Uuid)> = BTreeMap::new();
    let mut parent = BTreeMap::new();
    let mut load = BTreeMap::new();
    let mut last = None;
    let mut visited = 0;
    while let Some(id) = ready.pop_first() {
        visited += 1;
        let task = &tasks[&id];
        let mut finish = None;
        if let (Some(mut start), Some(days)) = (task.start_date, task.duration_days) {
            if !(1970..2200).contains(&start.year()) || !(1..=3650).contains(&days) {
                return Err(InvalidInput);
            }
            if let Some(&(end, pred)) = latest.get(&id)
                && end >= start.pred_opt().ok_or(InvalidInput)?
            {
                start = end.succ_opt().ok_or(InvalidInput)?;
                parent.insert(id, pred);
            }
            let end = start
                .checked_add_signed(Duration::days(i64::from(days) - 1))
                .ok_or(InvalidInput)?;
            if end.year() >= 2200 {
                return Err(InvalidInput);
            }
            finish = Some((end, id));
            last = last.max(finish);
            if let Some(member) = task.member_id {
                let mut week =
                    start - Duration::days(i64::from(start.weekday().num_days_from_monday()));
                while week <= end {
                    let overlap = end.min(week + Duration::days(6)) - start.max(week);
                    *load.entry((week, member)).or_insert(0) += overlap.num_days() + 1;
                    week += Duration::weeks(1);
                }
            }
        }
        for &next in successors.get(&id).into_iter().flatten() {
            if let Some(bound) = finish {
                let previous = latest.entry(next).or_insert(bound);
                *previous = (*previous).max(bound);
            }
            let remaining = incoming.get_mut(&next).ok_or(InvalidInput)?;
            *remaining -= 1;
            if *remaining == 0 {
                ready.insert(next);
            }
        }
    }
    if visited != tasks.len() {
        return Err(InvalidInput);
    }
    let mut critical_path = Vec::new();
    let mut cursor = last.map(|(_, id)| id);
    while let Some(id) = cursor {
        critical_path.push(id);
        cursor = parent.get(&id).copied();
    }
    critical_path.reverse();
    let weekly_load = tasks.values().any(|t| t.member_id.is_some()).then(|| {
        load.into_iter()
            .map(|((week_start, member_id), planned_days)| WeeklyLoad {
                member_id,
                week_start,
                planned_days,
            })
            .collect()
    });
    Ok(Schedule {
        finish_date: last.map(|(end, _)| end),
        critical_path,
        weekly_load,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    const A: Uuid = Uuid::from_u128(1);
    const B: Uuid = Uuid::from_u128(2);
    fn day(d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, d).unwrap()
    }
    fn task(id: Uuid) -> Task {
        Task {
            id,
            title: id.to_string(),
            start_date: Some(day(20)),
            duration_days: Some(2),
            member_id: Some(A),
            version: Some(1),
        }
    }
    fn dependency(from: Uuid, to: Uuid) -> Change {
        Change::Dependency {
            from,
            to,
            remove: false,
        }
    }

    #[test]
    fn shifts_successor_and_splits_weeks_without_mutating_source() {
        let tasks = [task(B), task(A)];
        let changes = [
            dependency(A, B),
            Change::Task {
                task_id: A,
                start_date: day(20),
                duration_days: 3,
            },
        ];
        let result = compare(&tasks, &[], &changes).unwrap();
        assert_eq!(tasks[1].duration_days, Some(2));
        assert_eq!(result.live.finish_date, Some(day(21)));
        assert_eq!(result.live.critical_path, [B]);
        assert_eq!(result.proposed.finish_date, Some(day(24)));
        assert_eq!(result.proposed.critical_path, [A, B]);
        let load = result.proposed.weekly_load.unwrap();
        assert_eq!(load.len(), 2);
        assert_eq!((load[0].week_start, load[0].planned_days), (day(14), 1));
        assert_eq!((load[1].week_start, load[1].planned_days), (day(21), 4));
    }

    #[test]
    fn removing_dependency_recovers_original_start_and_omits_private_load() {
        let mut tasks = [task(A), task(B)];
        for t in &mut tasks {
            t.member_id = None;
        }
        let links = [Link {
            id: Uuid::nil(),
            from: A,
            to: B,
            version: 1,
        }];
        let result = compare(
            &tasks,
            &links,
            &[Change::Dependency {
                from: A,
                to: B,
                remove: true,
            }],
        )
        .unwrap();
        assert_eq!(result.live.finish_date, Some(day(23)));
        assert_eq!(result.proposed.finish_date, Some(day(21)));
        assert!(
            !serde_json::to_string(&result)
                .unwrap()
                .contains("weeklyLoad")
        );
    }

    #[test]
    fn rejects_cycles_including_unplanned_tasks_duplicates_and_invalid_spans() {
        let mut tasks = [task(A), task(B)];
        tasks[1].start_date = None;
        tasks[1].duration_days = None;
        for changes in [
            vec![dependency(A, B), dependency(B, A)],
            vec![dependency(A, B), dependency(A, B)],
            vec![dependency(A, A)],
            vec![dependency(A, Uuid::nil())],
            vec![Change::Task {
                task_id: A,
                start_date: day(1),
                duration_days: 0,
            }],
            vec![Change::Task {
                task_id: A,
                start_date: day(1),
                duration_days: 3651,
            }],
        ] {
            assert!(compare(&tasks, &[], &changes).is_err());
        }
    }

    #[test]
    fn slack_breaks_the_path_but_an_exact_handoff_does_not() {
        let mut b = task(B);
        b.start_date = Some(day(23));
        let links = [Link {
            id: Uuid::nil(),
            from: A,
            to: B,
            version: 1,
        }];
        let changes = [Change::Task {
            task_id: A,
            start_date: day(20),
            duration_days: 3,
        }];
        let result = compare(&[task(A), b], &links, &changes).unwrap();
        assert_eq!(result.live.critical_path, [B]);
        assert_eq!(result.proposed.critical_path, [A, B]);
        assert_eq!(result.live.finish_date, result.proposed.finish_date);
    }

    #[test]
    fn empty_plan_and_finish_boundary() {
        let mut a = task(A);
        a.start_date = None;
        a.duration_days = None;
        let mut changes = [Change::Task {
            task_id: A,
            start_date: NaiveDate::from_ymd_opt(2199, 12, 31).unwrap(),
            duration_days: 1,
        }];
        let tasks = [a];
        let result = compare(&tasks, &[], &changes).unwrap();
        assert_eq!(result.live.finish_date, None);
        assert!(result.live.critical_path.is_empty());
        assert_eq!(result.proposed.critical_path, [A]);
        if let Change::Task { duration_days, .. } = &mut changes[0] {
            *duration_days = 2;
        }
        assert!(compare(&tasks, &[], &changes).is_err());
    }
}
