use crate::{
    db::{Database, Result},
    folded, string,
};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};

struct Sets(Vec<usize>);
impl Sets {
    fn new(n: usize) -> Self {
        Self((0..n).collect())
    }
    fn root(&mut self, mut i: usize) -> usize {
        while i != self.0[i] {
            self.0[i] = self.0[self.0[i]];
            i = self.0[i];
        }
        i
    }
    fn join(&mut self, a: usize, b: usize) {
        let a = self.root(a);
        let b = self.root(b);
        self.0[b] = a;
    }
}

// Longest parent path on sibling and spouse components, falling back to the ancestry DAG if
// a pedigree spans incompatible spouse generations.
fn levels(edges: &[(usize, usize)], sets: &mut Sets, n: usize) -> Option<Vec<usize>> {
    let roots: Vec<_> = (0..n).map(|i| sets.root(i)).collect();
    let mut next = vec![Vec::new(); n];
    let mut incoming = vec![0; n];
    let mut rank = vec![0; n];
    for &(a, b) in edges {
        let (a, b) = (roots[a], roots[b]);
        next[a].push(b);
        incoming[b] += 1;
    }
    let mut queue: VecDeque<_> = (0..n).filter(|i| incoming[*i] == 0).collect();
    let mut seen = 0;
    while let Some(a) = queue.pop_front() {
        seen += 1;
        for &b in &next[a] {
            rank[b] = rank[b].max(rank[a] + 1);
            incoming[b] -= 1;
            if incoming[b] == 0 {
                queue.push_back(b);
            }
        }
    }
    (seen == n).then(|| roots.into_iter().map(|r| rank[r]).collect())
}

pub fn rebuild(db: &dyn Database) -> Result<()> {
    let people = db.sql("SELECT id,surname,born FROM persons ORDER BY id", &[])?;
    let n = people.len();
    let ids: Vec<_> = people.iter().map(|v| string(v, "id")).collect();
    let index: HashMap<_, _> = ids
        .iter()
        .enumerate()
        .map(|(i, s)| (s.as_str(), i))
        .collect();
    let relationships = db.sql("SELECT * FROM relationships", &[])?;
    let edges: Vec<_> = relationships
        .iter()
        .map(|r| {
            (
                r["kind"].as_str().unwrap(),
                index[r["a"].as_str().unwrap()],
                index[r["b"].as_str().unwrap()],
            )
        })
        .collect();
    let mut peers = Sets::new(n);
    let mut parents = Vec::new();
    for &(kind, a, b) in &edges {
        if kind == "spouse" || kind == "sibling" {
            peers.join(a, b);
        } else if kind == "parent" {
            parents.push((a, b));
        }
    }
    let ranks = levels(&parents, &mut peers, n)
        .or_else(|| levels(&parents, &mut Sets::new(n), n))
        .ok_or("An ancestry cycle is not allowed.")?;
    if db
        .sql("SELECT 1 FROM meta WHERE key='manual_family_groups'", &[])?
        .is_empty()
    {
        rebuild_lineages(db, &people, &ids, &edges)?;
    }
    for (i, rank) in ranks.iter().enumerate() {
        db.sql(
            "UPDATE persons SET generation=? WHERE id=? AND generation<>?",
            &[json!(rank), json!(ids[i]), json!(rank)],
        )?;
    }
    refresh_memberships(db)
}

fn rebuild_lineages(
    db: &dyn Database,
    people: &[Value],
    ids: &[String],
    edges: &[(&str, usize, usize)],
) -> Result<()> {
    let surnames: Vec<_> = people
        .iter()
        .map(|p| folded(&string(p, "surname")))
        .collect();
    let mut line = Sets::new(people.len());
    let mut surname_parent = vec![false; people.len()];
    for &(kind, a, b) in edges {
        if kind != "other" && surnames[a] == surnames[b] {
            line.join(a, b);
            if kind == "parent" {
                surname_parent[b] = true;
            }
        }
    }
    let old = db.sql(
        "SELECT id,root_id FROM family_groups WHERE mode='auto' ORDER BY created_at,id",
        &[],
    )?;
    let previous: HashMap<_, _> = db
        .sql("SELECT * FROM lineage", &[])?
        .into_iter()
        .map(|r| (string(&r, "person_id"), string(&r, "group_id")))
        .collect();
    let suppressed: BTreeSet<_> = db
        .sql("SELECT person_id FROM suppressed_lineage", &[])?
        .into_iter()
        .map(|r| string(&r, "person_id"))
        .collect();
    let mut components: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for i in 0..people.len() {
        components.entry(line.root(i)).or_default().push(i);
    }
    let mut components: Vec<_> = components.into_values().collect();
    let prior_roots: BTreeSet<_> = old.iter().map(|r| string(r, "root_id")).collect();
    components.sort_by_key(|members| !members.iter().any(|&i| prior_roots.contains(&ids[i])));
    db.sql("DELETE FROM lineage", &[])?;
    let mut used = BTreeSet::new();
    let mut reserved: BTreeSet<_> = old.iter().map(|g| string(g, "id")).collect();
    for members in components {
        let &root = members
            .iter()
            .min_by_key(|&&i| {
                (
                    surname_parent[i],
                    people[i]["born"].as_i64().unwrap_or(i64::MAX),
                    &ids[i],
                )
            })
            .unwrap();
        let present: BTreeSet<_> = members.iter().map(|&i| ids[i].as_str()).collect();
        let mut candidates: Vec<_> = old
            .iter()
            .filter(|g| {
                !used.contains(&string(g, "id")) && present.contains(string(g, "root_id").as_str())
            })
            .collect();
        let mut retained: HashMap<&str, usize> = HashMap::new();
        for &i in &members {
            if let Some(prior) = previous.get(&ids[i]) {
                *retained.entry(prior.as_str()).or_default() += 1;
            }
        }
        candidates.sort_by_key(|g| {
            (
                std::cmp::Reverse(
                    *retained
                        .get(g["id"].as_str().unwrap_or_default())
                        .unwrap_or(&0),
                ),
                g["root_id"] != ids[root],
                string(g, "id"),
            )
        });
        let prior = candidates.first().map(|g| string(g, "id")).or_else(|| {
            members
                .iter()
                .filter_map(|&i| previous.get(&ids[i]))
                .find(|g| !used.contains(*g))
                .cloned()
        });
        if prior.is_none() && members.iter().any(|&i| suppressed.contains(&ids[i])) {
            continue;
        }
        let gid = prior.unwrap_or_else(|| {
            let base = format!("line-{}", ids[root]);
            let mut candidate = base.clone();
            let mut suffix = 2;
            while !reserved.insert(candidate.clone()) {
                candidate = format!("{base}-{suffix}");
                suffix += 1;
            }
            candidate
        });
        let name = &people[root]["surname"];
        db.sql("INSERT INTO family_groups(id,name,mode,root_id) VALUES(?,?,'auto',?) ON CONFLICT(id) DO UPDATE SET root_id=excluded.root_id,name=CASE WHEN name_locked=0 THEN excluded.name ELSE name END",&[json!(gid),name.clone(),json!(ids[root])])?;
        for &i in &members {
            db.sql(
                "INSERT INTO lineage VALUES(?,?)",
                &[json!(ids[i]), json!(gid)],
            )?;
        }
        used.insert(gid);
    }
    // Keep member and reunion assignments when an automatic group merges into another.
    for old_group in old {
        let gid = string(&old_group, "id");
        if used.contains(&gid) {
            continue;
        }
        db.sql("INSERT OR IGNORE INTO membership_edits SELECT l.group_id,e.person_id,e.role FROM membership_edits e JOIN lineage l ON l.person_id=? WHERE e.group_id=?",&[old_group["root_id"].clone(),json!(gid)])?;
        db.sql(
            "UPDATE reunion_folders SET version=version+1 WHERE id IN
             (SELECT reunion_id FROM reunion_groups WHERE group_id=?)",
            &[json!(gid)],
        )?;
        db.sql(
            "INSERT OR IGNORE INTO reunion_groups
             SELECT r.reunion_id,l.group_id FROM reunion_groups r
             JOIN lineage l ON l.person_id=? WHERE r.group_id=?",
            &[old_group["root_id"].clone(), json!(gid)],
        )?;
        db.sql("DELETE FROM family_groups WHERE id=?", &[json!(gid)])?;
    }
    Ok(())
}

pub fn enable_manual_families(db: &dyn Database) -> Result<()> {
    db.sql(
        "INSERT OR IGNORE INTO meta VALUES('manual_family_groups','1')",
        &[],
    )?;
    if db
        .sql("SELECT 1 FROM family_groups WHERE mode='auto' LIMIT 1", &[])?
        .is_empty()
    {
        return Ok(());
    }
    // Preserve IDs and memberships of groups with edits or participating reunion folders.
    db.sql(
        "UPDATE family_groups SET mode='manual'
         WHERE mode='auto' AND (
           name_locked=1 OR description<>'' OR crest_image<>'' OR
           id IN (SELECT group_id FROM membership_edits) OR
           id IN (SELECT group_id FROM reunion_groups)
         )",
        &[],
    )?;
    db.sql(
        "INSERT OR IGNORE INTO membership_edits(group_id,person_id,role)
         SELECT l.group_id,l.person_id,'member' FROM lineage l
         JOIN family_groups g ON g.id=l.group_id WHERE g.mode='manual'",
        &[],
    )?;
    db.sql("DELETE FROM family_groups WHERE mode='auto'", &[])?;
    db.sql("DELETE FROM lineage", &[])?;
    refresh_memberships(db)?;
    db.sql(
        "UPDATE meta SET value=CAST(value AS INTEGER)+1 WHERE key='revision'",
        &[],
    )?;
    Ok(())
}

pub fn refresh_memberships(db: &dyn Database) -> Result<()> {
    let statements=[
        "DELETE FROM family_members",
        "INSERT INTO family_members SELECT group_id,person_id,'member' FROM lineage",
        "INSERT OR REPLACE INTO family_members SELECT group_id,person_id,role FROM membership_edits WHERE role<>'excluded'",
        "DELETE FROM family_members WHERE EXISTS(SELECT 1 FROM membership_edits e WHERE e.group_id=family_members.group_id AND e.person_id=family_members.person_id AND e.role='excluded')",
        "INSERT OR IGNORE INTO family_members SELECT m.group_id, CASE WHEN r.a=m.person_id THEN r.b ELSE r.a END,'in-law' FROM family_members m JOIN relationships r ON r.kind='spouse' AND (r.a=m.person_id OR r.b=m.person_id) WHERE m.role IN ('member','linked')",
        "DELETE FROM family_members WHERE EXISTS(SELECT 1 FROM membership_edits e WHERE e.group_id=family_members.group_id AND e.person_id=family_members.person_id AND e.role='excluded')",
        "UPDATE persons SET home_group=(SELECT m.group_id FROM family_members m JOIN family_groups g ON g.id=m.group_id WHERE m.person_id=persons.id ORDER BY CASE m.role WHEN 'member' THEN 0 WHEN 'linked' THEN 1 ELSE 2 END,CASE g.mode WHEN 'manual' THEN 0 ELSE 1 END,g.created_at,g.id LIMIT 1)"
    ];
    for sql in statements {
        db.sql(sql, &[])?;
    }
    Ok(())
}
