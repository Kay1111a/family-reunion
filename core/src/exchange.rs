// External GEDCOM pointers are local to a file. Resolve every pointer before
// committing so a rejected family cannot leave people behind in the archive.
use super::{first, grouping, id, relate, string, upsert_person, write_member, Database, Result};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};

pub fn export_tree(db: &dyn Database) -> Result<Value> {
    let persons = db.sql("SELECT id,given,middle,nickname,sibling_order,surname,gender,born,died,deceased,place,occupation,bio FROM persons ORDER BY id", &[])?;
    let relationships = db.sql("SELECT * FROM relationships ORDER BY kind,a,b", &[])?;
    Ok(json!({ "persons": persons, "relationships": relationships }))
}

pub fn import_tree(db: &dyn Database, payload: &Value) -> Result<Value> {
    let name = string(payload, "name");
    let digest = string(payload, "digest");
    if name.is_empty() || name.chars().count() > 120 {
        return Err("Enter a family group name of 1–120 characters.".into());
    }
    if digest.len() != 64 || !digest.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("Read the GEDCOM file again before importing.".into());
    }
    let digest = json!(digest.to_ascii_lowercase());
    if let Some(prior) = db
        .sql(
            "SELECT group_id FROM gedcom_import_people WHERE digest=? LIMIT 1",
            std::slice::from_ref(&digest),
        )?
        .first()
    {
        return Ok(json!({"already_imported":true,"group_id":prior["group_id"]}));
    }
    let persons = payload["persons"]
        .as_array()
        .filter(|v| !v.is_empty())
        .ok_or("The file has no people.")?;
    let links = payload["relationships"]
        .as_array()
        .ok_or("Invalid GEDCOM relationships.")?;
    let group = id(db)?;
    db.sql(
        "INSERT INTO family_groups(id,name,mode,name_locked) VALUES(?,?,'manual',1)",
        &[group.clone(), json!(name)],
    )?;
    let mut ids = HashMap::new();
    for person in persons {
        let external = person["xref"]
            .as_str()
            .filter(|v| !v.is_empty())
            .ok_or("A person is missing a file identifier.")?;
        if ids.contains_key(external) {
            return Err("Duplicate person identifier in this file.".into());
        }
        let mut fields = person
            .as_object()
            .cloned()
            .ok_or("Invalid person record.")?;
        fields.remove("id");
        let saved = upsert_person(db, &Value::Object(fields))?;
        write_member(db, &group, &saved, "member")?;
        db.sql(
            "INSERT INTO gedcom_import_people VALUES(?,?,?)",
            &[digest.clone(), saved.clone(), group.clone()],
        )?;
        ids.insert(external, saved);
    }
    for link in links {
        let resolve = |side: &str| {
            ids.get(link[side].as_str().unwrap_or(""))
                .ok_or("A relationship refers to a missing person.")
        };
        let mut resolved = link.clone();
        resolved["a"] = resolve("a")?.clone();
        resolved["b"] = resolve("b")?.clone();
        relate(db, &resolved)?;
    }
    grouping::rebuild(db)?;
    Ok(json!({"already_imported":false,"group_id":group,"count":persons.len()}))
}

pub fn connection(db: &dyn Database, payload: &Value) -> Result<Value> {
    let start = string(payload, "from_id");
    let end = string(payload, "to_id");
    let person = |id: &str| {
        first(
            db,
            "SELECT id,given,middle,nickname,sibling_order,surname,born FROM persons WHERE id=?",
            &[json!(id)],
        )
    };
    person(&start)?;
    person(&end)?;
    let filter = if payload["include_spouses"] == false {
        " WHERE kind IN ('parent','sibling')"
    } else {
        ""
    };
    let rows = db.sql(
        &format!("SELECT kind,a,b FROM relationships{filter} ORDER BY kind,a,b"),
        &[],
    )?;
    let mut adjacent: HashMap<&str, Vec<(&str, &str)>> = HashMap::new();
    for row in &rows {
        let (a, b) = (row["a"].as_str().unwrap(), row["b"].as_str().unwrap());
        let (forward, reverse) = match row["kind"].as_str() {
            Some("parent") => ("child", "parent"),
            Some("spouse") => ("partner", "partner"),
            Some("sibling") => ("sibling", "sibling"),
            _ => ("other relative", "other relative"),
        };
        adjacent.entry(a).or_default().push((b, forward));
        adjacent.entry(b).or_default().push((a, reverse));
    }
    // Visiting a roster once avoids materializing every pair of starting siblings.
    let roster = db.sql("SELECT r.reunion_id,r.person_id,f.name FROM reunion_roster r JOIN reunion_folders f ON f.id=r.reunion_id ORDER BY f.name,r.reunion_id,r.person_id", &[])?;
    let mut folders = HashMap::<&str, Vec<(&str, &str)>>::new();
    let mut rosters = HashMap::<&str, Vec<&str>>::new();
    for row in &roster {
        let (folder, member, name) = (
            row["reunion_id"].as_str().unwrap(),
            row["person_id"].as_str().unwrap(),
            row["name"].as_str().unwrap(),
        );
        folders.entry(member).or_default().push((folder, name));
        rosters.entry(folder).or_default().push(member);
    }
    let mut visited_folders = HashSet::new();
    let mut previous = HashMap::from([(start.as_str(), ("", "", ""))]);
    let mut queue = VecDeque::from([start.as_str()]);
    while let Some(current) = queue.pop_front() {
        if current == end {
            break;
        }
        let mut visit = |next, role, folder| {
            if let std::collections::hash_map::Entry::Vacant(entry) = previous.entry(next) {
                entry.insert((current, role, folder));
                queue.push_back(next);
            }
        };
        for &(next, role) in adjacent.get(current).into_iter().flatten() {
            visit(next, role, "");
        }
        for &(folder, name) in folders.get(current).into_iter().flatten() {
            if visited_folders.insert(folder) {
                for &next in &rosters[folder] {
                    visit(next, "starting sibling", name);
                }
            }
        }
    }
    let mut path = Vec::new();
    if previous.contains_key(end.as_str()) {
        let mut current = end.as_str();
        loop {
            let (prior, role, folder) = previous[current];
            let mut record = person(current)?;
            record["via"] = json!(role);
            if !folder.is_empty() {
                record["reunion_name"] = json!(folder);
            }
            path.push(record);
            if current == start {
                break;
            }
            current = prior;
        }
        path.reverse();
    }
    Ok(json!(path))
}
