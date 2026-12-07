// All tree commands run here on both platforms. The WASM host provides SQLite
// statements and persistence; the native application uses the same schema.
pub mod db;
mod exchange;
mod folders;
mod grouping;
mod reunion;
#[cfg(target_arch = "wasm32")]
mod wasm;

use db::{Database, Result};
use serde_json::{json, Value};
use std::hash::{DefaultHasher, Hash, Hasher};
use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};

fn string(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or_default().trim().to_owned()
}
fn folded(s: &str) -> String {
    s.nfd()
        .filter(|c| !is_combining_mark(*c))
        .flat_map(char::to_lowercase)
        .collect()
}
fn first(db: &dyn Database, sql: &str, args: &[Value]) -> Result<Value> {
    db.sql(sql, args)?
        .into_iter()
        .next()
        .ok_or_else(|| "Record could not be found.".into())
}
fn id(db: &dyn Database) -> Result<Value> {
    Ok(first(db, "SELECT lower(hex(randomblob(12))) AS id", &[])?["id"].clone())
}
fn existing_group(db: &dyn Database, g: &Value) -> Result<()> {
    first(
        db,
        "SELECT id FROM family_groups WHERE id=?",
        std::slice::from_ref(g),
    )
    .map(|_| ())
}
fn photo(v: &Value) -> Result<String> {
    let s = v.as_str().unwrap_or_default();
    let sample = (1..=12).any(|n| s == format!("assets/portrait-{n}.webp"));
    let uploaded = [
        "data:image/jpeg;base64,",
        "data:image/webp;base64,",
        "data:image/png;base64,",
    ]
    .iter()
    .any(|p| s.starts_with(p));
    if s.is_empty() || sample || (uploaded && s.len() <= 4_000_000) {
        Ok(s.to_owned())
    } else {
        Err("Choose a JPG, PNG, or WebP image under 3 MB.".into())
    }
}
fn year(v: &Value) -> Result<Option<i64>> {
    if v.is_null() || v.as_str() == Some("") {
        return Ok(None);
    }
    v.as_i64()
        .or_else(|| v.as_str().and_then(|x| x.trim().parse().ok()))
        .filter(|n| (1..=9999).contains(n))
        .map(Some)
        .ok_or("Use a year between 1 and 9999.".into())
}

const PERSON_FIELDS:&str="p.id,p.given,p.middle,p.nickname,p.sibling_order,p.surname,p.gender,p.born,p.died,p.deceased,p.place,p.occupation,p.bio,p.photo,p.generation,p.home_group";
const FAMILIES:&str="SELECT g.*,p.given AS root_given,p.surname AS root_surname,COUNT(m.person_id) AS member_count,COUNT(DISTINCT x.generation) AS generation_count,(SELECT COUNT(*) FROM persons h WHERE h.home_group=g.id) AS primary_count FROM family_groups g LEFT JOIN persons p ON p.id=g.root_id LEFT JOIN family_members m ON m.group_id=g.id LEFT JOIN persons x ON x.id=m.person_id GROUP BY g.id ORDER BY g.created_at,g.id";
fn families(db: &dyn Database) -> Result<Vec<Value>> {
    db.sql(FAMILIES, &[])
}
fn stats(db: &dyn Database) -> Result<Value> {
    first(db,"SELECT COUNT(*) AS people,COUNT(DISTINCT generation) AS generations,(SELECT COUNT(*) FROM family_groups) AS families,(SELECT value FROM meta WHERE key='revision') AS revision,(SELECT COUNT(*) FROM sample_people) AS sample_count FROM persons",&[])
}
fn write_member(db: &dyn Database, g: &Value, p: &Value, role: &str) -> Result<()> {
    if !["member", "in-law", "linked", "excluded"].contains(&role) {
        return Err("Choose a valid membership role.".into());
    }
    db.sql(
        "INSERT OR REPLACE INTO membership_edits VALUES(?,?,?)",
        &[g.clone(), p.clone(), json!(role)],
    )?;
    Ok(())
}

fn upsert_person(db: &dyn Database, p: &Value) -> Result<Value> {
    let given = string(p, "given");
    let surname = string(p, "surname");
    if given.is_empty() || surname.is_empty() {
        return Err("Enter a given name and a surname.".into());
    }
    if given.chars().count() > 120 || surname.chars().count() > 120 {
        return Err("Names must be 120 characters or shorter.".into());
    }
    let pid = if string(p, "id").is_empty() {
        id(db)?
    } else {
        p["id"].clone()
    };
    let previous = if p.get("id").is_some() {
        db.sql(
            "SELECT middle,nickname,sibling_order FROM persons WHERE id=?",
            std::slice::from_ref(&pid),
        )?
        .into_iter()
        .next()
        .unwrap_or(Value::Null)
    } else {
        Value::Null
    };
    let optional_name = |key: &str| string(if p.get(key).is_some() { p } else { &previous }, key);
    let middle = optional_name("middle");
    let nickname = optional_name("nickname");
    if middle.chars().count() > 120 || nickname.chars().count() > 120 {
        return Err("Names must be 120 characters or shorter.".into());
    }
    let position = p.get("sibling_order").unwrap_or(&previous["sibling_order"]);
    let sibling_order = ordinal_position(position, "Sibling order")?;
    let gender = string(p, "gender");
    if !["male", "female", "other"].contains(&gender.as_str()) {
        return Err("Choose male, female, or other.".into());
    }
    let born = year(&p["born"])?;
    let died = year(&p["died"])?;
    if matches!((born,died),(Some(b),Some(d)) if d<b) {
        return Err("Death year must be on or after birth year.".into());
    }
    let deceased = died.is_some() || p["deceased"] == true || p["deceased"] == 1;
    let place = string(p, "place");
    let occupation = string(p, "occupation");
    let biography = string(p, "bio");
    let search = folded(&format!(
        "{given} {surname} {middle} {nickname} {} {} {place} {occupation}",
        born.map(|i| i.to_string()).unwrap_or_default(),
        died.map(|i| i.to_string()).unwrap_or_default()
    ));
    db.sql("INSERT INTO persons(id,given,surname,gender,born,died,deceased,place,occupation,bio,photo,search_key,middle,nickname,sibling_order) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET given=excluded.given,surname=excluded.surname,gender=excluded.gender,born=excluded.born,died=excluded.died,deceased=excluded.deceased,place=excluded.place,occupation=excluded.occupation,bio=excluded.bio,photo=excluded.photo,search_key=excluded.search_key,middle=excluded.middle,nickname=excluded.nickname,sibling_order=excluded.sibling_order",
        &[pid.clone(),json!(given),json!(surname),json!(gender),json!(born),json!(died),json!(deceased as u8),json!(place),json!(occupation),json!(biography),json!(photo(&p["photo"])?),json!(search),json!(middle),json!(nickname),json!(sibling_order)])?;
    Ok(pid)
}
// Bind every person-facing link in the same order as the relationship primary key.
fn relationship_key(kind: &str, a: &Value, b: &Value) -> Result<[Value; 3]> {
    let (mut a, mut b) = (
        a.as_str().unwrap_or_default().trim(),
        b.as_str().unwrap_or_default().trim(),
    );
    if a.is_empty() || b.is_empty() || a == b {
        return Err("Choose two different people.".into());
    }
    match kind {
        "spouse" | "sibling" | "other" if a > b => std::mem::swap(&mut a, &mut b),
        "parent" | "spouse" | "sibling" | "other" => {}
        _ => return Err("Choose a supported relationship.".into()),
    }
    Ok([json!(kind), json!(a), json!(b)])
}
fn person_link(person: &Value, link: &Value) -> Result<[Value; 3]> {
    let other = &link["id"];
    match link["type"].as_str() {
        Some("parent") => relationship_key("parent", other, person),
        Some("child") => relationship_key("parent", person, other),
        Some(kind @ ("spouse" | "sibling" | "other")) => relationship_key(kind, person, other),
        _ => Err("Choose a supported relationship.".into()),
    }
}
const INSERT_LINK: &str = "INSERT OR IGNORE INTO relationships(kind,a,b) VALUES(?,?,?)";
fn ordinal_position(value: &Value, label: &str) -> Result<Option<i64>> {
    match value {
        Value::Null => Ok(None),
        Value::String(s) if s.trim().is_empty() => Ok(None),
        v => v
            .as_i64()
            .or_else(|| v.as_str()?.trim().parse().ok())
            .filter(|n| (1..=i64::from(i32::MAX)).contains(n))
            .map(Some)
            .ok_or_else(|| format!("{label} must be a positive whole number.")),
    }
}

// A spouse has a role and position on the other person's record.
fn set_spouse(
    db: &dyn Database,
    key: &[Value; 3],
    who: &Value,
    role: &Value,
    order: &Value,
) -> Result<()> {
    let role = match role.as_str() {
        Some("husband" | "wife") => role.clone(),
        Some("") | None if role.is_null() || role == "" => Value::Null,
        _ => return Err("Choose husband or wife.".into()),
    };
    let order = ordinal_position(order, "Spouse position")?;
    if role.is_null() && order.is_some() {
        return Err("Choose husband or wife before setting a position.".into());
    }
    let side = if &key[1] == who { "a" } else { "b" };
    db.sql(
        &format!(
            "UPDATE relationships SET {side}_role=?,{side}_order=? WHERE kind=? AND a=? AND b=?"
        ),
        &[
            role,
            json!(order),
            key[0].clone(),
            key[1].clone(),
            key[2].clone(),
        ],
    )?;
    Ok(())
}

fn relate(db: &dyn Database, r: &Value) -> Result<()> {
    let key = relationship_key(&string(r, "kind"), &r["a"], &r["b"])?;
    db.sql(INSERT_LINK, &key)?;
    if key[0] == "spouse" {
        for (person, role, order) in [("a", "a_role", "a_order"), ("b", "b_role", "b_order")] {
            if r.get(role).is_some() || r.get(order).is_some() {
                let who = json!(string(r, person));
                set_spouse(db, &key, &who, &r[role], &r[order])?;
            }
        }
    }
    Ok(())
}
const SCHEMA_VERSION: u32 = 5;

fn initialize(db: &dyn Database) -> Result<()> {
    let current = first(db, "PRAGMA user_version", &[])?["user_version"]
        .as_u64()
        .unwrap_or(0);
    if current > u64::from(SCHEMA_VERSION) {
        return Err("This archive needs a newer version of Family Reunion.".into());
    }
    // The command transaction keeps old records and links intact if migration fails.
    let columns = db.sql("PRAGMA table_info(persons)", &[])?;
    if !columns.is_empty() {
        for (name, definition) in [
            ("middle", "TEXT NOT NULL DEFAULT ''"),
            ("nickname", "TEXT NOT NULL DEFAULT ''"),
            ("sibling_order", "INTEGER CHECK(sibling_order>0)"),
        ] {
            if !columns.iter().any(|c| c["name"] == name) {
                db.sql(
                    &format!("ALTER TABLE persons ADD COLUMN {name} {definition}"),
                    &[],
                )?;
            }
        }
    }
    let old_links = !db.sql("SELECT 1 FROM sqlite_master WHERE type='table' AND name='relationships' AND instr(sql,'sibling')=0", &[])?.is_empty();
    if old_links {
        db.sql(
            "ALTER TABLE relationships RENAME TO previous_relationships",
            &[],
        )?;
        db.sql("DROP INDEX IF EXISTS relationships_b", &[])?;
    }
    for s in include_str!("schema.sql")
        .split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        db.sql(s, &[])?;
    }
    if old_links {
        db.sql(
            "INSERT INTO relationships(kind,a,b) SELECT kind,a,b FROM previous_relationships",
            &[],
        )?;
        db.sql("DROP TABLE previous_relationships", &[])?;
    }
    let columns = db.sql("PRAGMA table_info(relationships)", &[])?;
    for side in ["a", "b"] {
        for (name, definition) in [
            (
                format!("{side}_role"),
                format!("TEXT CHECK({side}_role IN ('husband','wife'))"),
            ),
            (
                format!("{side}_order"),
                format!("INTEGER CHECK({side}_order>0)"),
            ),
        ] {
            if !columns.iter().any(|c| c["name"] == name) {
                db.sql(
                    &format!("ALTER TABLE relationships ADD COLUMN {name} {definition}"),
                    &[],
                )?;
            }
        }
    }
    let fresh = db
        .sql("SELECT key FROM meta WHERE key='initialized'", &[])?
        .is_empty();
    if fresh {
        db.sql(
            "INSERT INTO meta VALUES ('initialized','1'),('revision','0')",
            &[],
        )?;
    }
    folders::migrate(db, fresh)?;
    db.sql(&format!("PRAGMA user_version={SCHEMA_VERSION}"), &[])?;
    Ok(())
}
fn family_tree(db: &dyn Database, g: &Value) -> Result<Value> {
    existing_group(db, g)?;
    let args = std::slice::from_ref(g);
    let persons=db.sql(&format!("SELECT {PERSON_FIELDS},m.role FROM persons p JOIN family_members m ON p.id=m.person_id WHERE m.group_id=? ORDER BY p.id"),args)?;
    let relationships=db.sql("SELECT r.* FROM relationships r JOIN family_members x ON x.person_id=r.a JOIN family_members y ON y.person_id=r.b AND y.group_id=x.group_id WHERE x.group_id=?",args)?;
    let linked=db.sql("SELECT DISTINCT h.id,h.name FROM family_members own JOIN family_members other ON own.person_id=other.person_id AND own.group_id<>other.group_id JOIN family_groups h ON h.id=other.group_id WHERE own.group_id=? ORDER BY h.name",args)?;
    Ok(json!({"persons":persons,"relationships":relationships,"linked_families":linked}))
}
fn whole(db: &dyn Database, p: &Value) -> Result<Value> {
    let clusters = families(db)?;
    let total = stats(db)?;
    let compact = p["compact"] == true && total["people"].as_i64().unwrap_or(0) > 300;
    let loose=first(db,"SELECT COUNT(*) AS n,COUNT(DISTINCT generation) AS g FROM persons WHERE home_group IS NULL",&[])?;
    let has_ungrouped = loose["n"].as_i64().unwrap_or(0) > 0;
    let requested = &p["focus_id"];
    let can_focus = |g: &Value| !compact || g["primary_count"].as_i64().unwrap_or(0) > 0;
    let focus = if clusters
        .iter()
        .any(|g| can_focus(g) && g["id"] == *requested)
        || (requested == "__ungrouped" && has_ungrouped)
    {
        requested.clone()
    } else if let Some(group) = clusters.iter().find(|g| can_focus(g)) {
        group["id"].clone()
    } else if has_ungrouped {
        json!("__ungrouped")
    } else {
        Value::Null
    };
    let filter = "p.home_group IS ? OR (p.home_group IS NULL AND ?='__ungrouped')";
    let condition = if compact {
        format!(" WHERE {filter}")
    } else {
        String::new()
    };
    let args = if compact {
        vec![focus.clone(), focus.clone()]
    } else {
        vec![]
    };
    let persons = db.sql(
        &format!(
            "SELECT {PERSON_FIELDS},m.role FROM persons p
             LEFT JOIN family_members m ON m.group_id=p.home_group AND m.person_id=p.id
             {condition} ORDER BY p.id"
        ),
        &args,
    )?;
    let relationships = if compact {
        db.sql("SELECT r.* FROM relationships r JOIN persons x ON x.id=r.a JOIN persons y ON y.id=r.b WHERE ((x.home_group IS ? AND y.home_group IS ?) OR (?='__ungrouped' AND x.home_group IS NULL AND y.home_group IS NULL))",&[focus.clone(),focus.clone(),focus.clone()])?
    } else {
        db.sql("SELECT * FROM relationships ORDER BY kind,a,b", &[])?
    };
    let bridges=db.sql("SELECT COALESCE(x.home_group,'__ungrouped') AS ga,COALESCE(y.home_group,'__ungrouped') AS gb,r.a,r.b FROM relationships r JOIN persons x ON x.id=r.a JOIN persons y ON y.id=r.b WHERE r.kind='spouse' AND x.home_group IS NOT y.home_group",&[])?;
    Ok(
        json!({"persons":persons,"relationships":relationships,"clusters":clusters,"bridges":bridges,"compact":compact,"focus_id":focus,"ungrouped":loose,"stats":total}),
    )
}
fn person_record(db: &dyn Database, id: &Value) -> Result<Option<Value>> {
    Ok(db
        .sql(
            &format!("SELECT {PERSON_FIELDS} FROM persons p WHERE p.id=?"),
            std::slice::from_ref(id),
        )?
        .into_iter()
        .next())
}

fn person_edit_token(db: &dyn Database, person: &Value) -> Result<String> {
    let mut hash = DefaultHasher::new();
    for (key, value) in person.as_object().unwrap() {
        if key != "generation" && key != "home_group" {
            key.hash(&mut hash);
            value.hash(&mut hash);
        }
    }
    // Include the relationship rows and exclude changes to other people's profiles.
    db.sql(
        "SELECT * FROM relationships WHERE a=?1 OR b=?1 ORDER BY kind,a,b",
        std::slice::from_ref(&person["id"]),
    )?
    .hash(&mut hash);
    Ok(format!("{:016x}", hash.finish()))
}

fn member_detail(db: &dyn Database, p: &Value) -> Result<Value> {
    let person = person_record(db, p)?.ok_or("Record could not be found.")?;
    let relatives = db.sql(
        "SELECT p.id,p.given,p.middle,p.nickname,p.sibling_order,p.surname,p.photo,p.gender,p.born,p.died,p.deceased,p.home_group,
         CASE WHEN r.kind='spouse' THEN 'Spouse' WHEN r.kind='sibling' THEN 'Sibling'
              WHEN r.kind='other' THEN 'Other relative' WHEN r.a=?1 THEN 'Child' ELSE 'Parent' END AS relation,
         CASE WHEN r.a=?1 THEN r.b_role ELSE r.a_role END AS spouse_role,
         CASE WHEN r.a=?1 THEN r.b_order ELSE r.a_order END AS spouse_order
         FROM relationships r JOIN persons p ON p.id=CASE WHEN r.a=?1 THEN r.b ELSE r.a END
         WHERE r.a=?1 OR r.b=?1
         ORDER BY CASE WHEN r.kind='spouse' THEN 0 ELSE 1 END,spouse_order IS NULL,spouse_order,p.born,p.id",
        std::slice::from_ref(p),
    )?;
    let memberships=db.sql("SELECT g.id,g.name,m.role FROM family_members m JOIN family_groups g ON g.id=m.group_id WHERE m.person_id=? ORDER BY g.name",std::slice::from_ref(p))?;
    let reunions=db.sql("SELECT f.name FROM reunion_roster r JOIN reunion_folders f ON f.id=r.reunion_id WHERE r.person_id=? ORDER BY f.name", std::slice::from_ref(p))?;
    let edit_token = person_edit_token(db, &person)?;
    Ok(
        json!({"person":person,"relatives":relatives,"memberships":memberships,"reunions":reunions,"edit_token":edit_token}),
    )
}
fn import_book(db: &dyn Database, p: &Value) -> Result<Value> {
    let g = &p["group_id"];
    existing_group(db, g)?;
    let people = p["persons"]
        .as_array()
        .ok_or("The workbook needs a People sheet.")?;
    if people.is_empty() {
        return Err("The People sheet is empty.".into());
    }
    let mut seen = std::collections::HashSet::new();
    for (i, person) in people.iter().enumerate() {
        let row = i + 2;
        let pid = string(person, "id");
        if !pid.is_empty() && !seen.insert(pid.clone()) {
            return Err(format!("People row {row} repeats ID {pid}."));
        }
        let outside = if pid.is_empty() {
            None
        } else {
            db.sql("SELECT p.* FROM persons p WHERE p.id=? AND NOT EXISTS(SELECT 1 FROM family_members m WHERE m.person_id=p.id AND m.group_id=?)",&[json!(pid),g.clone()])?.into_iter().next()
        };
        let saved = if let Some(existing) = outside {
            let unchanged = [
                "given",
                "surname",
                "gender",
                "place",
                "occupation",
                "bio",
                "photo",
            ]
            .iter()
            .all(|k| string(person, k) == string(&existing, k))
                && ["middle", "nickname"]
                    .iter()
                    .all(|k| person.get(k).is_none() || string(person, k) == string(&existing, k))
                && (person.get("sibling_order").is_none()
                    || person["sibling_order"] == existing["sibling_order"]
                    || (person["sibling_order"] == "" && existing["sibling_order"].is_null()))
                && year(&person["born"])? == year(&existing["born"])?
                && year(&person["died"])? == year(&existing["died"])?
                && (person["deceased"] == true
                    || person["deceased"] == 1
                    || year(&person["died"])?.is_some())
                    == (existing["deceased"] == 1);
            if !unchanged {
                return Err(format!(
                    "People row {row} would change a person outside this family."
                ));
            }
            json!(pid)
        } else {
            upsert_person(db, person).map_err(|e| format!("People row {row}: {e}"))?
        };
        let role = person["role"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or("member");
        write_member(db, g, &saved, role).map_err(|e| format!("People row {row}: {e}"))?;
        seen.insert(saved.as_str().unwrap_or_default().to_owned());
    }
    for (i, r) in p["relationships"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
    {
        if !seen.contains(&string(r, "a")) || !seen.contains(&string(r, "b")) {
            return Err(format!(
                "Relationships row {} references an ID missing from People.",
                i + 2
            ));
        }
        relate(db, r).map_err(|e| format!("Relationships row {}: {e}", i + 2))?;
    }
    grouping::rebuild(db)?;
    Ok(json!({"count":people.len()}))
}

fn execute(db: &dyn Database, cmd: &str, p: &Value) -> Result<Value> {
    let group = &p["group_id"];
    match cmd {
        "initialize" => {
            initialize(db)?;
            if p["manual_family_groups"] == true {
                grouping::enable_manual_families(db)?;
            }
            Ok(Value::Null)
        }
        "archive" => Ok(json!({
            "version": env!("CARGO_PKG_VERSION"),
            "stats": stats(db)?,
            "families": families(db)?
        })),
        "get_preferences" => Ok(db
            .sql("SELECT value FROM meta WHERE key='preferences'", &[])?
            .first()
            .and_then(|r| r["value"].as_str())
            .and_then(|x| serde_json::from_str(x).ok())
            .unwrap_or(json!({}))),
        "save_preferences" => {
            db.sql(
                "INSERT OR REPLACE INTO meta VALUES('preferences',?)",
                &[json!(p.to_string())],
            )?;
            Ok(Value::Null)
        }
        "list_families" => Ok(json!(families(db)?)),
        "get_reunion_tree" => reunion::tree(db, p),
        "get_reunion_founders" => Ok(json!(reunion::founders(db, &folders::scope(p))?)),
        "list_reunions" => folders::list(db),
        "create_reunion" => folders::save(db, p, false),
        "update_reunion" => folders::save(db, p, true),
        "get_reunion_families" => folders::whole(db, p),
        "delete_reunion" => {
            db.sql(
                "DELETE FROM reunion_folders WHERE id=?",
                std::slice::from_ref(&p["id"]),
            )?;
            Ok(Value::Null)
        }
        "set_reunion_founders" => reunion::replace(db, p),
        "get_gedcom_tree" => exchange::export_tree(db),
        "import_gedcom" => exchange::import_tree(db, p),
        "relationship_path" => exchange::connection(db, p),
        "get_whole_tree" => whole(db, p),
        "get_family_tree" => family_tree(db, group),
        "get_person" => member_detail(db, &p["id"]),
        "search" => {
            let q = folded(&string(p, "q"));
            let mut args = Vec::new();
            let clauses: Vec<_> = q
                .split_whitespace()
                .take(12)
                .map(|word| {
                    args.push(json!(word));
                    "instr(p.search_key,?)>0"
                })
                .collect();
            let filter = if clauses.is_empty() {
                String::new()
            } else {
                format!("WHERE {}", clauses.join(" AND "))
            };
            let offset = p["offset"].as_u64().unwrap_or(0).min(1_000_000);
            let count = first(
                db,
                &format!("SELECT COUNT(*) AS n FROM persons p {filter}"),
                &args,
            )?["n"]
                .clone();
            args.push(json!(offset));
            let hits=db.sql(&format!("SELECT p.id,p.given,p.middle,p.nickname,p.sibling_order,p.surname,p.gender,p.born,p.died,p.deceased,p.photo,p.place,p.occupation,p.home_group,g.name AS family FROM persons p LEFT JOIN family_groups g ON g.id=p.home_group {filter} ORDER BY p.surname,p.given,p.id LIMIT 75 OFFSET ?"),&args)?;
            Ok(json!({"persons":hits,"total":count}))
        }
        "delete_person" => {
            let pid = string(p, "id");
            if pid.is_empty() {
                return Err("Choose a person to delete.".into());
            }
            // Foreign keys remove only this person's links, memberships and roster entries.
            let deleted = db.sql("DELETE FROM persons WHERE id=? RETURNING id", &[json!(pid)])?;
            if !deleted.is_empty() {
                grouping::rebuild(db)?;
            }
            Ok(Value::Null)
        }
        "save_person" | "update_person" => {
            if cmd == "update_person" {
                let current = person_record(db, &p["id"])?
                    .ok_or("This person has been deleted. Close the editor to refresh the tree.")?;
                if let Some(token) = p["edit_token"].as_str() {
                    if token != person_edit_token(db, &current)? {
                        return Err("This person's details or relationships changed after you opened the editor. Close and reopen it before saving.".into());
                    }
                }
            }
            let saved = upsert_person(db, p)?;
            if group.is_string() {
                write_member(db, group, &saved, p["role"].as_str().unwrap_or("member"))?;
            }
            for link in p["removed_links"].as_array().into_iter().flatten() {
                db.sql(
                    "DELETE FROM relationships WHERE kind=? AND a=? AND b=?",
                    &person_link(&saved, link)?,
                )?;
            }
            for link in p["links"].as_array().into_iter().flatten() {
                let key = person_link(&saved, link)?;
                db.sql(INSERT_LINK, &key)?;
                if key[0] == "spouse" {
                    for (who, role, order) in [
                        (&link["id"], "role", "order"),
                        (&saved, "self_role", "self_order"),
                    ] {
                        if link.get(role).is_some() || link.get(order).is_some() {
                            let who = json!(who.as_str().unwrap_or_default().trim());
                            set_spouse(db, &key, &who, &link[role], &link[order])?;
                        }
                    }
                }
            }
            if p["reunion_founder"] == true {
                db.sql(
                    "INSERT OR IGNORE INTO reunion_roster VALUES (?,?)",
                    &[folders::scope(p), saved.clone()],
                )?;
            }
            grouping::rebuild(db)?;
            Ok(json!({"id":saved}))
        }
        "add_relationship" => {
            relate(db, p)?;
            grouping::rebuild(db)?;
            Ok(Value::Null)
        }
        "create_family" | "update_family" => {
            let create = cmd == "create_family";
            let gid = if create { id(db)? } else { p["id"].clone() };
            let base = if create {
                json!({})
            } else {
                first(
                    db,
                    "SELECT * FROM family_groups WHERE id=?",
                    std::slice::from_ref(&gid),
                )?
            };
            let field = |key: &str| p.get(key).unwrap_or(&base[key]).clone();
            let name = field("name").as_str().unwrap_or_default().trim().to_owned();
            if name.is_empty() || name.chars().count() > 120 {
                return Err("Enter a family name of 1–120 characters.".into());
            }
            let description = field("description").as_str().unwrap_or_default().to_owned();
            let crest = photo(&field("crest_image"))?;
            db.sql("INSERT INTO family_groups(id,name,description,crest_image,mode,name_locked) VALUES(?,?,?,?,'manual',1) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,crest_image=excluded.crest_image,name_locked=1",&[gid.clone(),json!(name),json!(description),json!(crest)])?;
            first(db, "SELECT * FROM family_groups WHERE id=?", &[gid])
        }
        "delete_family" => {
            existing_group(db, &p["id"])?;
            db.sql("INSERT OR IGNORE INTO suppressed_lineage SELECT person_id FROM lineage WHERE group_id=?",&[p["id"].clone()])?;
            db.sql("DELETE FROM family_groups WHERE id=?", &[p["id"].clone()])?;
            grouping::refresh_memberships(db)?;
            Ok(Value::Null)
        }
        "assign_member" | "remove_member" => {
            let role = if cmd == "remove_member" {
                "excluded"
            } else {
                p["role"].as_str().unwrap_or("member")
            };
            write_member(db, group, &p["person_id"], role)?;
            grouping::refresh_memberships(db)?;
            Ok(Value::Null)
        }
        "remove_sample" => {
            db.sql(
                "DELETE FROM persons WHERE id IN (SELECT person_id FROM sample_people)",
                &[],
            )?;
            grouping::rebuild(db)?;
            Ok(Value::Null)
        }
        "import_workbook" => import_book(db, p),
        _ => Err(format!("Unknown command: {cmd}")),
    }
}

pub fn is_write(cmd: &str) -> bool {
    matches!(
        cmd,
        "initialize"
            | "save_person"
            | "update_person"
            | "delete_person"
            | "create_reunion"
            | "update_reunion"
            | "delete_reunion"
            | "set_reunion_founders"
            | "add_relationship"
            | "create_family"
            | "update_family"
            | "delete_family"
            | "assign_member"
            | "remove_member"
            | "remove_sample"
            | "save_preferences"
            | "import_workbook"
            | "import_gedcom"
    )
}

pub fn command(db: &dyn Database, cmd: &str, p: &Value) -> Result<Value> {
    let write = is_write(cmd);
    db.sql(if write { "BEGIN IMMEDIATE" } else { "BEGIN" }, &[])?;
    let result = execute(db, cmd, p).and_then(|v| {
        if matches!(
            cmd,
            "add_relationship"
                | "save_person"
                | "update_person"
                | "import_workbook"
                | "import_gedcom"
        ) {
            reunion::validate(db)?;
        }
        if write && cmd != "initialize" && cmd != "save_preferences" {
            db.sql(
                "UPDATE meta SET value=CAST(value AS INTEGER)+1 WHERE key='revision'",
                &[],
            )?;
        }
        db.sql("COMMIT", &[])?;
        Ok(v)
    });
    if result.is_err() {
        let _ = db.sql("ROLLBACK", &[]);
    }
    result
}
