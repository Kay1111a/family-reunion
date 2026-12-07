// Folder membership is a view over the shared archive. Each person keeps one record.
use crate::{
    db::{Database, Result},
    existing_group, families, first, id, string, PERSON_FIELDS,
};
use serde_json::{json, Value};
use std::collections::BTreeSet;

pub const ORIGINAL: &str = "original";
pub fn scope(p: &Value) -> Value {
    p.get("reunion_id")
        .cloned()
        .unwrap_or_else(|| json!(ORIGINAL))
}
pub fn exists(db: &dyn Database, rid: &Value) -> Result<()> {
    first(
        db,
        "SELECT id FROM reunion_folders WHERE id=?",
        std::slice::from_ref(rid),
    )
    .map(|_| ())
    .map_err(|_| "This reunion folder no longer exists.".into())
}

pub fn migrate(db: &dyn Database, fresh: bool) -> Result<()> {
    if !db
        .sql("SELECT key FROM meta WHERE key='folder_migration_1'", &[])?
        .is_empty()
    {
        return Ok(());
    }
    db.sql("INSERT INTO reunion_folders(id,name,kind) VALUES('original','Family reunion','Sibling reunion')", &[])?;
    if !fresh && !db
        .sql(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='reunion_founders'",
            &[],
        )?
        .is_empty()
    {
        db.sql(
            "INSERT INTO reunion_roster SELECT 'original',person_id FROM reunion_founders",
            &[],
        )?;
        db.sql("DROP TABLE reunion_founders", &[])?;
    }
    db.sql(
        "INSERT INTO reunion_groups SELECT 'original',id FROM family_groups",
        &[],
    )?;
    db.sql("INSERT INTO meta VALUES('folder_migration_1','1')", &[])?;
    Ok(())
}

// Siblings and their descendants bring their home families. Explicit groups may also stand alone.
const SCOPE: &str = "WITH RECURSIVE
 folders AS (SELECT * FROM reunion_folders WHERE ?1 IS NULL OR id=?1),
 branch(rid,pid) AS (
   SELECT r.reunion_id,r.person_id FROM reunion_roster r JOIN folders f ON f.id=r.reunion_id
   UNION SELECT b.rid,l.b FROM branch b JOIN relationships l ON l.a=b.pid AND l.kind='parent'),
 groupset(rid,gid) AS (
   SELECT g.reunion_id,g.group_id FROM reunion_groups g JOIN folders f ON f.id=g.reunion_id
   UNION SELECT b.rid,p.home_group FROM branch b JOIN persons p ON p.id=b.pid WHERE p.home_group IS NOT NULL),
 visible(rid,pid) AS (SELECT rid,pid FROM branch UNION SELECT s.rid,m.person_id FROM groupset s JOIN family_members m ON m.group_id=s.gid),
 homes(rid,pid,gid,gen) AS (
   SELECT v.rid,p.id,COALESCE((SELECT s.gid FROM groupset s WHERE s.rid=v.rid AND s.gid=p.home_group),
   (SELECT MIN(s.gid) FROM groupset s JOIN family_members m ON m.group_id=s.gid WHERE s.rid=v.rid AND m.person_id=v.pid)),p.generation
   FROM visible v JOIN persons p ON p.id=v.pid) ";
fn query(db: &dyn Database, sql: &str, args: &[Value]) -> Result<Vec<Value>> {
    db.sql(&format!("{SCOPE}{sql}"), args)
}
pub fn list(db: &dyn Database) -> Result<Value> {
    let mut rows=query(db,"SELECT f.*,(SELECT COUNT(*) FROM reunion_roster r WHERE r.reunion_id=f.id) AS founder_count,
       (SELECT COUNT(*) FROM groupset g WHERE g.rid=f.id) AS family_count,
       (SELECT COUNT(*) FROM visible v WHERE v.rid=f.id) AS member_count
       FROM folders f ORDER BY f.name COLLATE NOCASE,f.id",&[Value::Null])?;
    let assigned = db.sql(
        "SELECT reunion_id,group_id FROM reunion_groups ORDER BY group_id",
        &[],
    )?;
    for row in &mut rows {
        row["group_ids"] = json!(assigned
            .iter()
            .filter(|r| r["reunion_id"] == row["id"])
            .map(|r| &r["group_id"])
            .collect::<Vec<_>>());
    }
    Ok(json!(rows))
}
pub fn save(db: &dyn Database, p: &Value, edit: bool) -> Result<Value> {
    let name = string(p, "name");
    let kind = string(p, "kind");
    if name.is_empty() || name.chars().count() > 100 || kind.chars().count() > 80 {
        return Err(
            "Enter a folder name up to 100 characters and a reunion type up to 80 characters."
                .into(),
        );
    }
    let key = if edit { p["id"].clone() } else { id(db)? };
    let kind = if kind.is_empty() {
        "Family reunion".to_string()
    } else {
        kind
    };
    if edit {
        let row = first(
            db,
            "SELECT version FROM reunion_folders WHERE id=?",
            std::slice::from_ref(&key),
        )?;
        if !p["version"].is_null() && p["version"] != row["version"] {
            return Err("This folder changed. Reopen it to see the latest settings.".into());
        }
        db.sql(
            "UPDATE reunion_folders SET name=?,kind=?,version=version+1 WHERE id=?",
            &[json!(name), json!(kind), key.clone()],
        )?;
    } else {
        db.sql(
            "INSERT INTO reunion_folders(id,name,kind) VALUES(?,?,?)",
            &[key.clone(), json!(name), json!(kind)],
        )?;
    }
    if let Some(items) = p.get("group_ids") {
        let values = items
            .as_array()
            .ok_or("Choose family groups from this archive.")?;
        db.sql(
            "DELETE FROM reunion_groups WHERE reunion_id=?",
            std::slice::from_ref(&key),
        )?;
        for group in values {
            existing_group(db, group)?;
            db.sql(
                "INSERT OR IGNORE INTO reunion_groups VALUES(?,?)",
                &[key.clone(), group.clone()],
            )?;
        }
    }
    Ok(json!({"id":key}))
}
pub fn whole(db: &dyn Database, p: &Value) -> Result<Value> {
    let rid = scope(p);
    exists(db, &rid)?;
    let args = std::slice::from_ref(&rid);
    let groups = query(db, "SELECT gid FROM groupset", args)?;
    let group_ids: BTreeSet<_> = groups.iter().filter_map(|r| r["gid"].as_str()).collect();
    let homes = query(
        db,
        "SELECT gid,COUNT(*) AS n,COUNT(DISTINCT gen) AS g FROM homes GROUP BY gid",
        args,
    )?;
    let mut clusters: Vec<_> = families(db)?
        .into_iter()
        .filter(|r| group_ids.contains(r["id"].as_str().unwrap_or("")))
        .collect();
    for c in &mut clusters {
        c["home_count"] = homes
            .iter()
            .find(|h| h["gid"] == c["id"])
            .map(|h| h["n"].clone())
            .unwrap_or(json!(0));
    }
    let loose = homes
        .iter()
        .find(|h| h["gid"].is_null())
        .cloned()
        .unwrap_or(json!({"n":0,"g":0}));
    let count: i64 = homes.iter().filter_map(|h| h["n"].as_i64()).sum();
    let compact = p["compact"] == true && count > 300;
    let requested = &p["focus_id"];
    let focus = if homes
        .iter()
        .any(|h| h["gid"] == *requested && !requested.is_null())
        || (requested == "__ungrouped" && loose["n"].as_i64().unwrap_or(0) > 0)
    {
        requested.clone()
    } else {
        clusters
            .iter()
            .find(|g| g["home_count"].as_i64().unwrap_or(0) > 0)
            .map(|g| g["id"].clone())
            .unwrap_or(json!("__ungrouped"))
    };
    let mut params = vec![rid.clone()];
    let (nodes, edges) = if compact {
        params.push(if focus == "__ungrouped" {
            Value::Null
        } else {
            focus.clone()
        });
        (" WHERE h.gid IS ?2", " WHERE x.gid IS ?2 AND y.gid IS ?2")
    } else {
        ("", "")
    };
    let mut persons = query(
        db,
        &format!(
            "SELECT {PERSON_FIELDS},h.gid AS folder_home,m.role FROM homes h
             JOIN persons p ON p.id=h.pid
             LEFT JOIN family_members m ON m.group_id=h.gid AND m.person_id=p.id
             {nodes} ORDER BY p.id"
        ),
        &params,
    )?;
    for person in &mut persons {
        person["home_group"] = person
            .as_object_mut()
            .unwrap()
            .remove("folder_home")
            .unwrap_or(Value::Null);
    }
    let joins = "FROM relationships r JOIN homes x ON x.pid=r.a JOIN homes y ON y.pid=r.b";
    let relationships = query(
        db,
        &format!("SELECT r.* {joins}{edges} ORDER BY r.kind,r.a,r.b"),
        &params,
    )?;
    let bridges=query(db,&format!("SELECT COALESCE(x.gid,'__ungrouped') AS ga,COALESCE(y.gid,'__ungrouped') AS gb,r.a,r.b {joins} WHERE r.kind='spouse' AND x.gid IS NOT y.gid"),args)?;
    Ok(
        json!({"persons":persons,"relationships":relationships,"clusters":clusters,"compact":compact,"focus_id":focus,"bridges":bridges,"ungrouped":loose,"stats":{"people":count,"families":group_ids.len()}}),
    )
}
