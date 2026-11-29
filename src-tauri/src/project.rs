//! Project repository + Tauri commands (spec §5.1). A project is a container
//! ("folder") that holds one test plan and its test cases. It also stores the
//! per-project case id numbering config (literal prefix + zero-padding width).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
#[cfg(feature = "tauri")]
use tauri::State;
#[cfg(test)]
use ts_rs::TS;
use uuid::Uuid;

use crate::db::{ensure_workspace, Db};
use crate::journal::{self, Action, Actor, Change};
use crate::runs::derive::{RiskBands, DEFAULT_RISK_BANDS};

#[cfg_attr(test, derive(TS), ts(export))]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) case_id_prefix: String,
    case_id_digits: i64,
    plan_export_history: String,
    /// Risk bands (TRZ-04), for «Copiar ajustes de…».
    risk_band_low: i64,
    risk_band_medium: i64,
    updated_at: String,
    revision: i64,
}

#[cfg_attr(test, derive(TS), ts(export))]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    id: String,
    workspace_id: String,
    owner_id: String,
    name: String,
    case_id_prefix: String,
    case_id_digits: i64,
    /// What the exported plan shows of its history: `current` (only the
    /// version in force, the default) or `revisions` (PLN-02).
    plan_export_history: String,
    /// Risk bands (TRZ-04, ADR-0043): a level up to `risk_band_low` is low,
    /// up to `risk_band_medium` medium, above high (defaults 4 and 12).
    risk_band_low: i64,
    risk_band_medium: i64,
    created_at: String,
    updated_at: String,
    revision: i64,
}

#[cfg_attr(test, derive(TS), ts(export, optional_fields))]
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInput {
    name: String,
    case_id_prefix: Option<String>,
    case_id_digits: Option<i64>,
    /// `current` or `revisions` (PLN-02). None keeps what the project has
    /// (`current` on a create); any other value is `current`.
    plan_export_history: Option<String>,
    /// Risk bands (TRZ-04): both or neither; None keeps what the project has
    /// (4 and 12 on a create). A pair outside `1 ≤ low < medium ≤ 24` is
    /// refused.
    risk_band_low: Option<i64>,
    risk_band_medium: Option<i64>,
    /// Authenticated user that owns the project (set on create; never changed
    /// by an update).
    owner_id: Option<String>,
    /// Where a new project goes (NC-13): the workspace selected in the
    /// sidebar. A shared one keeps it there, if the account's role allows
    /// `project.manage`; none, the personal or the device's own leaves it in
    /// the local workspace, which the next sync moves to the personal one, as
    /// before. Ignored by an update: a project changes workspace only by
    /// `move-project`.
    workspace_id: Option<String>,
}

const DEFAULT_PREFIX: &str = "ATS_";
const DEFAULT_DIGITS: i64 = 3;

/// The two values of `plan_export_history`; anything else reads as the first.
pub(crate) fn plan_export_history(value: Option<&str>) -> &'static str {
    match value {
        Some("revisions") => "revisions",
        _ => "current",
    }
}

fn map_project(row: &rusqlite::Row) -> rusqlite::Result<Project> {
    Ok(Project {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        owner_id: row.get("owner_id")?,
        name: row.get("name")?,
        case_id_prefix: row.get("case_id_prefix")?,
        case_id_digits: row.get("case_id_digits")?,
        plan_export_history: row.get("plan_export_history")?,
        risk_band_low: row.get("risk_band_low")?,
        risk_band_medium: row.get("risk_band_medium")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        revision: row.get("revision")?,
    })
}

/// Only the owner sees a project (collaboration roles arrive with sync, Fase 8).
pub(crate) fn list_projects(
    conn: &Connection,
    owner_id: &str,
) -> Result<Vec<ProjectSummary>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, name, case_id_prefix, case_id_digits, plan_export_history, \
             risk_band_low, risk_band_medium, updated_at, revision \
             FROM projects WHERE owner_id = ?1 AND deleted_at IS NULL \
             ORDER BY name COLLATE NOCASE",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![owner_id], |r| {
            Ok(ProjectSummary {
                id: r.get("id")?,
                name: r.get("name")?,
                case_id_prefix: r.get("case_id_prefix")?,
                case_id_digits: r.get("case_id_digits")?,
                plan_export_history: r.get("plan_export_history")?,
                risk_band_low: r.get("risk_band_low")?,
                risk_band_medium: r.get("risk_band_medium")?,
                updated_at: r.get("updated_at")?,
                revision: r.get("revision")?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

fn get_project(conn: &Connection, id: &str, owner_id: &str) -> Result<Option<Project>, String> {
    conn.query_row(
        "SELECT id, workspace_id, owner_id, name, case_id_prefix, case_id_digits, \
         plan_export_history, risk_band_low, risk_band_medium, created_at, updated_at, \
         revision FROM projects WHERE id = ?1 AND owner_id = ?2 AND deleted_at IS NULL",
        params![id, owner_id],
        map_project,
    )
    .optional()
    .map_err(|e| e.to_string())
}

/// The input's risk bands: None when it sends neither, an error when the
/// pair is incomplete or breaks `1 ≤ low < medium ≤ 24`.
fn input_bands(input: &ProjectInput) -> Result<Option<RiskBands>, String> {
    match (input.risk_band_low, input.risk_band_medium) {
        (None, None) => Ok(None),
        (Some(low), Some(medium)) => RiskBands::checked(low, medium)
            .map(Some)
            .ok_or_else(|| "riskBands: 1 <= low < medium <= 24".to_string()),
        _ => Err("riskBands: send both thresholds".into()),
    }
}

pub(crate) fn insert_project(conn: &Connection, input: &ProjectInput) -> Result<String, String> {
    let bands = input_bands(input)?.unwrap_or(DEFAULT_RISK_BANDS);
    let id = Uuid::new_v4().to_string();
    let owner = input.owner_id.clone().unwrap_or_default();
    let workspace_id = match input.workspace_id.as_deref().filter(|w| !w.is_empty()) {
        Some(chosen) => crate::workspaces::workspace_for_new_project(conn, &owner, chosen)?,
        None => ensure_workspace(conn)?,
    };
    let prefix = input
        .case_id_prefix
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_PREFIX.to_string());
    let digits = input
        .case_id_digits
        .filter(|d| *d > 0)
        .unwrap_or(DEFAULT_DIGITS);
    conn.execute(
        "INSERT INTO projects (id, workspace_id, owner_id, name, case_id_prefix, \
         case_id_digits, plan_export_history, risk_band_low, risk_band_medium, created_by, \
         updated_by, created_at, updated_at, revision) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?3, ?3, datetime('now'), datetime('now'), 1)",
        params![
            id,
            workspace_id,
            input.owner_id.clone().unwrap_or_default(),
            input.name,
            prefix,
            digits,
            plan_export_history(input.plan_export_history.as_deref()),
            bands.low,
            bands.medium
        ],
    )
    .map_err(|e| e.to_string())?;
    journal::record(
        conn,
        Change::new(
            "project",
            &id,
            Action::Create,
            Actor::user(&owner),
            "upsert",
            1,
            &owner,
        ),
    )?;
    Ok(id)
}

/// Guards mutations: only the owner may update or delete a project. Plans,
/// cases and requirements are owner-scoped through their project (FIX-08).
pub(crate) fn owns(conn: &Connection, id: &str, owner_id: &str) -> Result<bool, String> {
    conn.query_row(
        "SELECT 1 FROM projects WHERE id = ?1 AND owner_id = ?2 AND deleted_at IS NULL",
        params![id, owner_id],
        |_| Ok(()),
    )
    .optional()
    .map_err(|e| e.to_string())
    .map(|r| r.is_some())
}

pub(crate) fn update_project(
    conn: &Connection,
    id: &str,
    input: &ProjectInput,
) -> Result<(), String> {
    let revision: i64 = conn
        .query_row(
            "SELECT revision FROM projects WHERE id = ?1 AND deleted_at IS NULL",
            params![id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or("project not found")?;
    let bands = input_bands(input)?;
    let before = journal::snapshot(conn, "project", id)?;
    let prefix = input
        .case_id_prefix
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_PREFIX.to_string());
    let digits = input
        .case_id_digits
        .filter(|d| *d > 0)
        .unwrap_or(DEFAULT_DIGITS);
    // None keeps the project's setting (a caller that does not send it).
    let history = input
        .plan_export_history
        .as_deref()
        .map(|v| plan_export_history(Some(v)));
    conn.execute(
        "UPDATE projects SET name = ?2, case_id_prefix = ?3, case_id_digits = ?4, \
         plan_export_history = COALESCE(?7, plan_export_history), \
         risk_band_low = COALESCE(?8, risk_band_low), \
         risk_band_medium = COALESCE(?9, risk_band_medium), \
         updated_at = datetime('now'), updated_by = ?6, revision = ?5 WHERE id = ?1",
        params![
            id,
            input.name,
            prefix,
            digits,
            revision + 1,
            input.owner_id.clone().unwrap_or_default(),
            history,
            bands.map(|b| b.low),
            bands.map(|b| b.medium)
        ],
    )
    .map_err(|e| e.to_string())?;
    let owner = input.owner_id.clone().unwrap_or_default();
    journal::record(
        conn,
        Change::new(
            "project",
            id,
            Action::Update,
            Actor::user(&owner),
            "upsert",
            revision + 1,
            &owner,
        )
        .before(before),
    )?;
    Ok(())
}

/// Soft-deletes a project and cascades the soft-delete to its plan, cases,
/// planner cards, requirements, custom fields, runs, run items, unlinked
/// mappings, configurations, test cycles and their items, defects and defect
/// links (the results hang from their runs) so nothing is left orphaned (the hard-delete
/// purge runs later). One audit event for the project, with how many children
/// went with it (ADR-0015: the event reflects the intent, not each row).
pub(crate) fn delete_project(conn: &Connection, id: &str, author: &str) -> Result<(), String> {
    let before = journal::snapshot(conn, "project", id)?;
    let mut children = serde_json::Map::new();
    for table in [
        "projects",
        "test_plans",
        "test_cases",
        "planner_cards",
        "requirements",
        "custom_fields",
        "runs",
        "run_items",
        "unlinked_mappings",
        "configurations",
        "test_cycles",
        "test_cycle_items",
        "defects",
        "defect_links",
        "shared_steps",
        "datasets",
    ] {
        let sql = format!(
            "UPDATE {table} SET deleted_at = datetime('now') \
             WHERE {} = ?1 AND deleted_at IS NULL",
            if table == "projects" {
                "id"
            } else {
                "project_id"
            }
        );
        let n = conn.execute(&sql, params![id]).map_err(|e| e.to_string())?;
        if table != "projects" {
            children.insert(table.to_string(), n.into());
        }
    }
    journal::record(
        conn,
        Change::new(
            "project",
            id,
            Action::Delete,
            Actor::user(author),
            "delete",
            0,
            author,
        )
        .before(before)
        .summary(serde_json::json!({ "cascade": children })),
    )?;
    Ok(())
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub fn project_list(db: State<Db>, owner_id: String) -> Result<Vec<ProjectSummary>, String> {
    db.with_conn(|conn| list_projects(conn, &owner_id))
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub fn project_get(db: State<Db>, id: String, owner_id: String) -> Result<Option<Project>, String> {
    db.with_conn(|conn| get_project(conn, &id, &owner_id))
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub fn project_create(db: State<Db>, input: ProjectInput) -> Result<Option<Project>, String> {
    let owner = input.owner_id.clone().unwrap_or_default();
    let id = db.with_tx(|conn| insert_project(conn, &input))?;
    db.with_conn(|conn| get_project(conn, &id, &owner))
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub fn project_update(
    db: State<Db>,
    id: String,
    input: ProjectInput,
) -> Result<Option<Project>, String> {
    let owner = input.owner_id.clone().unwrap_or_default();
    db.with_tx(|conn| {
        if !owns(conn, &id, &owner)? {
            return Err("project not found".to_string());
        }
        update_project(conn, &id, &input)
    })?;
    db.with_conn(|conn| get_project(conn, &id, &owner))
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub fn project_delete(db: State<Db>, id: String, owner_id: String) -> Result<(), String> {
    db.with_tx(|conn| {
        if !owns(conn, &id, &owner_id)? {
            return Err("project not found".to_string());
        }
        delete_project(conn, &id, &owner_id)
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        crate::db::run_migrations(&c).unwrap();
        c
    }

    const OWNER: &str = "user-1";

    fn input(name: &str, prefix: Option<&str>) -> ProjectInput {
        ProjectInput {
            name: name.to_string(),
            case_id_prefix: prefix.map(String::from),
            case_id_digits: None,
            plan_export_history: None,
            risk_band_low: None,
            risk_band_medium: None,
            owner_id: Some(OWNER.to_string()),
            workspace_id: None,
        }
    }

    #[test]
    fn risk_bands_default_persist_and_refuse_a_bad_pair() {
        let c = conn();
        let id = insert_project(&c, &input("Risk", None)).unwrap();
        let bands = |c: &Connection| {
            let p = get_project(c, &id, OWNER).unwrap().unwrap();
            (p.risk_band_low, p.risk_band_medium)
        };
        assert_eq!(bands(&c), (4, 12));
        let mut six = input("Risk", None);
        six.risk_band_low = Some(6);
        six.risk_band_medium = Some(14);
        update_project(&c, &id, &six).unwrap();
        assert_eq!(bands(&c), (6, 14));
        // A caller that does not send them keeps them.
        update_project(&c, &id, &input("Risk 2", None)).unwrap();
        assert_eq!(bands(&c), (6, 14));
        let mut bad = input("Risk", None);
        bad.risk_band_low = Some(14);
        bad.risk_band_medium = Some(6);
        assert!(update_project(&c, &id, &bad).is_err());
        bad.risk_band_low = Some(3);
        bad.risk_band_medium = None;
        assert!(update_project(&c, &id, &bad).is_err());
        assert!(insert_project(&c, &bad).is_err());
        assert_eq!(bands(&c), (6, 14));
    }

    #[test]
    fn plan_export_history_defaults_and_persists() {
        let c = conn();
        let id = insert_project(&c, &input("Hist", None)).unwrap();
        let read = |c: &Connection| {
            get_project(c, &id, OWNER)
                .unwrap()
                .unwrap()
                .plan_export_history
        };
        assert_eq!(read(&c), "current");
        let mut on = input("Hist", None);
        on.plan_export_history = Some("revisions".into());
        update_project(&c, &id, &on).unwrap();
        assert_eq!(read(&c), "revisions");
        // A caller that does not send it keeps the setting.
        update_project(&c, &id, &input("Hist 2", None)).unwrap();
        assert_eq!(read(&c), "revisions");
        // An unknown value reads as the default.
        let mut odd = input("Hist", None);
        odd.plan_export_history = Some("all".into());
        update_project(&c, &id, &odd).unwrap();
        assert_eq!(read(&c), "current");
    }

    #[test]
    fn creates_project_with_default_numbering() {
        let c = conn();
        let id = insert_project(&c, &input("Checkout", None)).unwrap();
        let p = get_project(&c, &id, OWNER).unwrap().unwrap();
        assert_eq!(p.name, "Checkout");
        assert_eq!(p.case_id_prefix, "ATS_");
        assert_eq!(p.case_id_digits, 3);
        assert_eq!(p.revision, 1);
    }

    #[test]
    fn stores_custom_prefix() {
        let c = conn();
        let id = insert_project(&c, &input("Billing", Some("TC-"))).unwrap();
        assert_eq!(
            get_project(&c, &id, OWNER).unwrap().unwrap().case_id_prefix,
            "TC-"
        );
    }

    #[test]
    fn update_bumps_revision() {
        let c = conn();
        let id = insert_project(&c, &input("X", None)).unwrap();
        update_project(&c, &id, &input("X renamed", Some("FT"))).unwrap();
        let p = get_project(&c, &id, OWNER).unwrap().unwrap();
        assert_eq!(p.revision, 2);
        assert_eq!(p.name, "X renamed");
        assert_eq!(p.case_id_prefix, "FT");
    }

    fn audit(c: &Connection, id: &str) -> (String, String) {
        c.query_row(
            "SELECT created_by, updated_by FROM projects WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    }

    #[test]
    fn audit_fields_record_the_user_not_the_project() {
        let c = conn();
        let id = insert_project(&c, &input("Audit", None)).unwrap();
        assert_eq!(audit(&c, &id), (OWNER.to_string(), OWNER.to_string()));
        update_project(&c, &id, &input("Audit 2", None)).unwrap();
        assert_eq!(audit(&c, &id), (OWNER.to_string(), OWNER.to_string()));
    }

    #[test]
    fn delete_hides_project() {
        let c = conn();
        let id = insert_project(&c, &input("Temp", None)).unwrap();
        delete_project(&c, &id, OWNER).unwrap();
        assert!(get_project(&c, &id, OWNER).unwrap().is_none());
        assert_eq!(list_projects(&c, OWNER).unwrap().len(), 0);
    }

    #[test]
    fn another_user_cannot_see_or_touch_the_project() {
        let c = conn();
        let id = insert_project(&c, &input("Private", None)).unwrap();
        // A different signed-in user sees nothing and is not the owner.
        assert!(get_project(&c, &id, "user-2").unwrap().is_none());
        assert_eq!(list_projects(&c, "user-2").unwrap().len(), 0);
        assert!(!owns(&c, &id, "user-2").unwrap());
        assert!(owns(&c, &id, OWNER).unwrap());
    }
}
