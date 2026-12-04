// Reunion branches follow recorded parent-child links across surname changes.
use crate::{
    db::{Database, Result},
    first, string, PERSON_FIELDS,
};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, VecDeque};

pub fn founders(db: &dyn Database, rid: &Value) -> Result<Vec<Value>> {
    crate::folders::exists(db, rid)?;
    db.sql("SELECT p.id,p.given,p.middle,p.nickname,p.sibling_order,p.surname,p.born FROM reunion_roster f JOIN persons p ON p.id=f.person_id WHERE f.reunion_id=? ORDER BY p.sibling_order IS NULL,p.sibling_order,p.born IS NULL,p.born,p.given,p.surname,p.id", std::slice::from_ref(rid))
}

pub fn validate(db: &dyn Database) -> Result<()> {
    // UNION also terminates safely while a malformed import is being validated.
    let conflicts = db.sql("WITH RECURSIVE below(folder,id) AS (SELECT f.reunion_id,r.b FROM relationships r JOIN reunion_roster f ON f.person_id=r.a WHERE r.kind='parent' UNION SELECT below.folder,r.b FROM relationships r JOIN below ON r.a=below.id WHERE r.kind='parent') SELECT 1 FROM below JOIN reunion_roster f ON f.person_id=below.id AND f.reunion_id=below.folder LIMIT 1", &[])?;
    if !conflicts.is_empty() {
        return Err("Starting siblings must be in the same generation. One of these people is a descendant of another starting sibling.".into());
    }
    Ok(())
}

fn ids(value: &Value) -> Result<BTreeSet<String>> {
    let values = value
        .as_array()
        .ok_or("Choose starting siblings from the archive.")?;
    let mut selected = BTreeSet::new();
    for item in values {
        let id = item.as_str().ok_or("Invalid person.")?;
        if !selected.insert(id.to_owned()) {
            return Err("Each starting sibling can appear only once.".into());
        }
    }
    Ok(selected)
}
pub fn replace(db: &dyn Database, p: &Value) -> Result<Value> {
    let rid = crate::folders::scope(p);
    crate::folders::exists(db, &rid)?;
    let next = ids(&p["ids"])?;
    if !p["expected"].is_null() {
        let current = founders(db, &rid)?
            .iter()
            .map(|v| v["id"].as_str().unwrap().to_owned())
            .collect();
        if ids(&p["expected"])? != current {
            return Err("The starting siblings changed in another window. Reopen the list to see the latest names.".into());
        }
    }
    db.sql(
        "DELETE FROM reunion_roster WHERE reunion_id=?",
        std::slice::from_ref(&rid),
    )?;
    for id in next {
        let arg = [json!(id)];
        first(db, "SELECT id FROM persons WHERE id=?", &arg)?;
        db.sql(
            "INSERT INTO reunion_roster VALUES(?,?)",
            &[rid.clone(), arg[0].clone()],
        )?;
    }
    validate(db)?;
    Ok(Value::Null)
}

pub fn tree(db: &dyn Database, params: &Value) -> Result<Value> {
    let roster = founders(db, &crate::folders::scope(params))?;
    let selected = params["founder_id"].as_str();
    let active = roster
        .iter()
        .filter(|p| selected.is_none() || p["id"].as_str() == selected)
        .collect::<Vec<_>>();
    if selected.is_some() && active.is_empty() {
        return Err("This reunion branch is no longer in the starting generation.".into());
    }
    let with_partners = params["show_partners"] == true;
    let relations = db.sql("SELECT kind,a,b FROM relationships ORDER BY kind,a,b", &[])?;
    let mut children: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for r in &relations {
        if r["kind"] == "parent" {
            children
                .entry(r["a"].as_str().unwrap())
                .or_default()
                .push(r["b"].as_str().unwrap());
        }
    }
    let mut home = BTreeMap::new();
    let mut branches = Vec::new();
    for founder in &active {
        let id = founder["id"].as_str().unwrap();
        let mut branch = BTreeSet::new();
        let mut stack = vec![id];
        while let Some(person) = stack.pop() {
            if !branch.insert(person) {
                continue;
            }
            home.entry(person).or_insert(id);
            if let Some(kids) = children.get(person) {
                stack.extend(kids);
            }
        }
        branches.push(branch);
    }
    // Longest path within the visible DAG keeps children below both visible parents.
    let mut incoming: BTreeMap<&str, usize> = home.keys().map(|&id| (id, 0)).collect();
    for (&parent, kids) in &children {
        if home.contains_key(parent) {
            for child in kids {
                if let Some(n) = incoming.get_mut(child) {
                    *n += 1;
                }
            }
        }
    }
    let mut queue: VecDeque<&str> = incoming
        .iter()
        .filter(|(_, n)| **n == 0)
        .map(|(&id, _)| id)
        .collect();
    let mut levels: BTreeMap<&str, usize> = home.keys().map(|&id| (id, 0)).collect();
    while let Some(id) = queue.pop_front() {
        let next = levels[id] + 1;
        for &child in children.get(id).into_iter().flatten() {
            if let Some(n) = incoming.get_mut(child) {
                let level = levels.get_mut(child).unwrap();
                *level = (*level).max(next);
                *n -= 1;
                if *n == 0 {
                    queue.push_back(child);
                }
            }
        }
    }
    let groups: Vec<_> = active.iter().zip(branches).map(|(p,branch)| {
        let nickname = string(p, "nickname");
        let alias = if nickname.is_empty() { nickname } else { format!("“{nickname}”") };
        let name = [string(p,"given"),string(p,"middle"),alias,string(p,"surname")].into_iter().filter(|v| !v.is_empty()).collect::<Vec<_>>().join(" ");
        json!({"id":p["id"],"name":name,"mode":"manual","member_count":branch.len(),"generation_count":branch.iter().map(|id|levels[id]+1).max().unwrap_or(1)})
    }).collect();
    let stats = json!({"founders":active.len(),"descendants":home.len()-active.len(),"generations":levels.values().max().map(|n|n+1).unwrap_or(0)});
    let lineage: BTreeSet<&str> = home.keys().copied().collect();
    if with_partners {
        for r in relations.iter().filter(|r| r["kind"] == "spouse") {
            let a = r["a"].as_str().unwrap();
            let b = r["b"].as_str().unwrap();
            for (relative, partner) in [(a, b), (b, a)] {
                if lineage.contains(relative) && !home.contains_key(partner) {
                    home.insert(partner, home[relative]);
                    levels.insert(partner, levels[relative]);
                }
            }
        }
    }
    // Only retrieve detailed records (including portraits) for displayed people.
    let mut people = Vec::new();
    let keys: Vec<_> = home.keys().map(|id| json!(id)).collect();
    for chunk in keys.chunks(300) {
        let marks = vec!["?"; chunk.len()].join(",");
        let sql =
            format!("SELECT {PERSON_FIELDS} FROM persons p WHERE p.id IN ({marks}) ORDER BY p.id");
        for mut person in db.sql(&sql, chunk)? {
            let id = person["id"].as_str().unwrap();
            let (level, group, partner) = (levels[id], home[id], !lineage.contains(id));
            person["generation"] = json!(level);
            person["home_group"] = json!(group);
            person["partner_only"] = json!(partner);
            people.push(person);
        }
    }
    let edges: Vec<_> = relations
        .iter()
        .filter(|r| {
            let a = r["a"].as_str().unwrap();
            let b = r["b"].as_str().unwrap();
            home.contains_key(a)
                && home.contains_key(b)
                && (r["kind"] == "spouse" || lineage.contains(b))
        })
        .collect();
    Ok(
        json!({"reunion":true,"persons":people,"relationships":edges,"clusters":groups,"stats":stats,"founders":roster}),
    )
}
