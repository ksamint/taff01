use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub model: String,
    pub enabled: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Grant {
    pub provider_id: String,
    pub categories: Vec<String>,
    pub enabled: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Executor {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub enabled: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Definition {
    pub agent_id: Uuid,
    pub instructions: String,
    #[serde(default)]
    pub deliverable: String,
    pub tools: Vec<String>,
    pub executor_ids: Vec<String>,
    pub provider_id: Option<String>,
    pub trigger: String,
    pub condition: String,
    pub budget_micros: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Handoff {
    pub from: Uuid,
    pub to: Uuid,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Policy {
    pub hold: bool,
    pub restricted: bool,
    pub budget_micros: u64,
    pub grants: Vec<Grant>,
    pub executors: Vec<Executor>,
    pub definitions: Vec<Definition>,
    pub handoffs: Vec<Handoff>,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            hold: true,
            restricted: false,
            budget_micros: 0,
            grants: vec![],
            executors: vec![],
            definitions: vec![],
            handoffs: vec![],
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Preview {
    pub eligible: Vec<String>,
    pub restricted: bool,
    pub blocked: bool,
    pub budget_micros: u64,
}

impl Policy {
    /// Static eligibility only. The caller verifies workspace membership,
    /// actor authority and task revision. A preview cannot reserve or spend.
    pub fn preview(
        &self,
        providers: &[Provider],
        agent_id: Uuid,
        executor_ids: &[String],
        category: &str,
    ) -> Preview {
        let mut result = Preview {
            eligible: vec![],
            restricted: self.restricted || !executor_ids.is_empty(),
            blocked: true,
            budget_micros: 0,
        };
        let Some(definition) = self.definitions.iter().find(|d| d.agent_id == agent_id) else {
            return result;
        };
        result.budget_micros = definition.budget_micros.min(self.budget_micros);
        if self.hold || result.budget_micros == 0 || category.trim().is_empty() {
            return result;
        }
        let consent = definition.provider_id.as_ref().is_some_and(|id| {
            providers.iter().any(|p| p.enabled && p.id == *id)
                && self.grants.iter().any(|g| {
                    g.enabled && g.provider_id == *id && g.categories.iter().any(|c| c == category)
                })
        });
        for id in &definition.executor_ids {
            if !executor_ids.is_empty() && !executor_ids.contains(id) {
                continue;
            }
            if self.executors.iter().any(|e| {
                e.id == *id
                    && e.enabled
                    && (e.kind == "external" || (e.kind == "managed" && consent))
            }) && !result.eligible.contains(id)
            {
                result.eligible.push(id.clone());
            }
        }
        result.blocked = result.eligible.is_empty();
        result
    }
}

impl Definition {
    /// Evaluate the sample with the same checks as the worker. An explicit
    /// human start never confers authority to fire an automatic trigger.
    pub fn matches_event(&self, event: &str, value: &str) -> bool {
        match event {
            "manual" => value.is_empty(),
            "assignment" => self.trigger == event && value.is_empty(),
            "state" | "label" => {
                self.trigger == event && !value.is_empty() && self.condition == value
            }
            _ => false,
        }
    }
}
