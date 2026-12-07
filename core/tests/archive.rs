mod support;

use kinfolk_core::{
    command,
    db::{Database, Sqlite},
};
use serde_json::{json, Value};
fn db() -> Sqlite {
    support::legacy_archive()
}
fn run(d: &Sqlite, cmd: &str, p: Value) -> Value {
    command(d, cmd, &p).unwrap()
}
fn person(id: &str, given: &str, surname: &str, born: i32) -> Value {
    json!({"id":id,"given":given,"surname":surname,"gender":"other","born":born})
}
#[test]
fn archive_scope_and_search() {
    let d = db();
    let w = run(&d, "get_whole_tree", json!({}));
    assert_eq!(w["persons"].as_array().unwrap().len(), 16);
    assert_eq!(w["bridges"].as_array().unwrap().len(), 1);
    for g in ["line-p01", "line-p03"] {
        let f = run(&d, "get_family_tree", json!({"group_id":g}));
        assert_eq!(f["persons"].as_array().unwrap().len(), 7);
        assert_eq!(f["linked_families"].as_array().unwrap().len(), 1);
    }
    for q in ["andres", "1930", "schoolteacher", "Baguio teacher"] {
        assert_eq!(run(&d, "search", json!({"q":q}))["persons"][0]["id"], "p05");
    }
    let roles = run(&d, "get_person", json!({"id":"p06"}));
    assert!(roles["memberships"]
        .as_array()
        .unwrap()
        .iter()
        .any(|m| m["id"] == "line-p01" && m["role"] == "in-law"));
}
#[test]
fn manual_membership_and_direct_spouses_only() {
    let d = db();
    let g = run(
        &d,
        "create_family",
        json!({"name":"Mountain archive","description":"Manual"}),
    )["id"]
        .clone();
    run(
        &d,
        "assign_member",
        json!({"group_id":g,"person_id":"p05","role":"member"}),
    );
    let f = run(&d, "get_family_tree", json!({"group_id":g}));
    assert_eq!(f["persons"].as_array().unwrap().len(), 2);
    run(&d, "update_family", json!({"id":g,"name":"Archive"}));
    run(&d, "remove_member", json!({"group_id":g,"person_id":"p06"}));
    assert_eq!(
        run(&d, "get_family_tree", json!({"group_id":g}))["persons"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    run(
        &d,
        "save_person",
        person("new", "Unrelated", "Santos", 1980),
    );
    assert_eq!(
        run(&d, "list_families", json!({}))
            .as_array()
            .unwrap()
            .len(),
        6
    );
    run(&d, "delete_family", json!({"id":g}));
    assert_eq!(run(&d, "archive", json!({}))["stats"]["people"], 17);
}

#[test]
fn manual_archive_adds_people_only_to_chosen_families() {
    let d = Sqlite::open(":memory:".as_ref()).unwrap();
    run(&d, "initialize", json!({"manual_family_groups":true}));
    run(&d, "initialize", json!({}));
    let family = run(&d, "create_family", json!({"name":"Cedar family"}))["id"].clone();
    let mut member = person("member", "Rowan", "Vale", 1960);
    member["group_id"] = family.clone();
    run(&d, "save_person", member);
    let mut child = person("child", "Juniper", "Hill", 1990);
    child["links"] = json!([{"type":"parent","id":"member"}]);
    run(&d, "save_person", child.clone());

    let tree = run(&d, "get_whole_tree", json!({}));
    assert_eq!(tree["clusters"].as_array().unwrap().len(), 1);
    assert_eq!(tree["clusters"][0]["id"], family);
    assert_eq!(tree["ungrouped"]["n"], 1);
    assert_eq!(tree["relationships"][0]["kind"], "parent");
    let detail = run(&d, "get_person", json!({"id":"child"}));
    assert_eq!(detail["person"]["generation"], 1);
    assert!(detail["person"]["home_group"].is_null());

    let next = run(&d, "create_family", json!({"name":"Hill family"}))["id"].clone();
    run(
        &d,
        "assign_member",
        json!({"group_id":next,"person_id":"child"}),
    );
    let detail = run(&d, "get_person", json!({"id":"child"}));
    assert_eq!(detail["person"]["home_group"], next);
    assert_eq!(
        run(&d, "list_families", json!({}))
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn windows_upgrade_retires_generated_duplicates_and_keeps_used_families() {
    let d = Sqlite::open(":memory:".as_ref()).unwrap();
    run(&d, "initialize", json!({}));
    let chosen = run(&d, "create_family", json!({"name":"Cedar family"}))["id"].clone();
    let mut member = person("member", "Rowan", "Vale", 1960);
    member["group_id"] = chosen.clone();
    run(&d, "save_person", member);
    let mut child = person("child", "Juniper", "Hill", 1990);
    child["links"] = json!([{"type":"parent","id":"member"}]);
    run(&d, "save_person", child);
    run(
        &d,
        "update_family",
        json!({"id":"line-child","name":"Hill household"}),
    );
    run(&d, "save_person", person("selected", "Blair", "Lake", 1970));
    let folder = run(
        &d,
        "create_reunion",
        json!({"name":"Homecoming","group_ids":["line-selected"]}),
    )["id"]
        .clone();
    run(&d, "save_person", person("assigned", "Casey", "Pine", 1980));
    run(
        &d,
        "assign_member",
        json!({"group_id":"line-assigned","person_id":"selected","role":"linked"}),
    );
    run(&d, "save_person", person("loose", "Morgan", "Fern", 1985));
    let before = run(&d, "get_whole_tree", json!({}));
    assert!(before["clusters"]
        .as_array()
        .unwrap()
        .iter()
        .any(|g| g["id"] == "line-member"));

    run(&d, "initialize", json!({"manual_family_groups":true}));
    run(&d, "initialize", json!({"manual_family_groups":true}));
    let after = run(&d, "get_whole_tree", json!({}));
    assert_eq!(after["stats"]["people"], before["stats"]["people"]);
    assert_eq!(after["relationships"], before["relationships"]);
    let groups = after["clusters"].as_array().unwrap();
    let ids: std::collections::BTreeSet<_> =
        groups.iter().map(|g| g["id"].as_str().unwrap()).collect();
    assert_eq!(
        ids,
        std::collections::BTreeSet::from([
            chosen.as_str().unwrap(),
            "line-child",
            "line-selected",
            "line-assigned"
        ])
    );
    assert!(groups.iter().all(|g| g["mode"] == "manual"));
    assert_eq!(
        run(&d, "get_person", json!({"id":"member"}))["person"]["home_group"],
        chosen
    );
    assert_eq!(
        run(&d, "get_person", json!({"id":"child"}))["person"]["home_group"],
        "line-child"
    );
    assert!(run(&d, "get_person", json!({"id":"loose"}))["person"]["home_group"].is_null());
    let kept = run(&d, "get_family_tree", json!({"group_id":"line-assigned"}));
    assert!(kept["persons"]
        .as_array()
        .unwrap()
        .iter()
        .any(|p| p["id"] == "selected" && p["role"] == "linked"));
    let folders = run(&d, "list_reunions", json!({}));
    assert_eq!(
        folders
            .as_array()
            .unwrap()
            .iter()
            .find(|f| f["id"] == folder)
            .unwrap()["group_ids"],
        json!(["line-selected"])
    );
    assert!(d.sql("PRAGMA foreign_key_check", &[]).unwrap().is_empty());
}
#[test]
fn root_stability_cycle_rollback_and_multiparent_dates() {
    let d = db();
    run(&d, "save_person", person("old", "Older", "Santos", 1875));
    run(
        &d,
        "add_relationship",
        json!({"kind":"parent","a":"old","b":"p01"}),
    );
    let g = run(&d, "list_families", json!({}));
    assert!(g
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v["id"] == "line-p01" && v["root_id"] == "old"));
    assert_eq!(g.as_array().unwrap().len(), 4);
    let before = run(&d, "archive", json!({}));
    assert!(command(
        &d,
        "add_relationship",
        &json!({"kind":"parent","a":"p09","b":"old"})
    )
    .is_err());
    assert_eq!(run(&d, "archive", json!({})), before);
    let tree = run(&d, "get_whole_tree", json!({}));
    let all = tree["persons"].as_array().unwrap();
    for r in tree["relationships"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["kind"] == "parent")
    {
        let rank = |k: &str| {
            all.iter().find(|p| p["id"] == r[k]).unwrap()["generation"]
                .as_u64()
                .unwrap()
        };
        assert!(rank("a") < rank("b"));
    }
}
#[test]
fn scope_import_retries_and_compact_mode() {
    let d = db();
    let g = run(&d, "create_family", json!({"name":"Test archive"}))["id"].clone();
    let people: Vec<_> = (0..302)
        .map(|i| person(&format!("a{i}"), "Test", "Cruz", 1800 + i))
        .collect();
    let rels: Vec<_> = (1..302)
        .map(|i| json!({"kind":"parent","a":format!("a{}",i-1),"b":format!("a{i}")}))
        .collect();
    let payload = json!({"group_id":g,"persons":people,"relationships":rels});
    run(&d, "import_workbook", payload.clone());
    run(&d, "import_workbook", payload);
    assert_eq!(run(&d, "archive", json!({}))["stats"]["people"], 318);
    let compact = run(
        &d,
        "get_whole_tree",
        json!({"compact":true,"focus_id":"line-p01"}),
    );
    assert_eq!(compact["compact"], true);
    assert_eq!(compact["persons"].as_array().unwrap().len(), 6);
    let manual = run(&d, "get_family_tree", json!({"group_id":g}));
    assert_eq!(manual["persons"].as_array().unwrap().len(), 302);
    assert_eq!(manual["relationships"].as_array().unwrap().len(), 301);
    let n = run(&d, "archive", json!({}));
    let bad = json!({"group_id":g,"persons":[person("tmp","Temp","Oops",1970),person("p01","Overwrite","Santos",1900)],"relationships":[]});
    assert!(command(&d, "import_workbook", &bad).is_err());
    assert_eq!(run(&d, "archive", json!({})), n);
}

#[test]
fn compact_mode_expands_a_family_with_visible_people() {
    let d = Sqlite::open(":memory:".as_ref()).unwrap();
    run(&d, "initialize", json!({}));
    let empty = run(&d, "create_family", json!({"name":"Empty family"}))["id"].clone();
    d.sql(
        "UPDATE family_groups SET created_at='2000-01-01' WHERE id=?",
        std::slice::from_ref(&empty),
    )
    .unwrap();
    let populated = run(&d, "create_family", json!({"name":"Large family"}))["id"].clone();
    let people: Vec<_> = (0..301)
        .map(|i| person(&format!("guest-{i}"), "Guest", "Fixture", 1960))
        .collect();
    run(
        &d,
        "import_workbook",
        json!({"group_id":populated,"persons":people}),
    );
    for focus in [Value::Null, empty] {
        let tree = run(
            &d,
            "get_whole_tree",
            json!({"compact":true,"focus_id":focus}),
        );
        assert_eq!(tree["focus_id"], populated);
        assert_eq!(tree["persons"].as_array().unwrap().len(), 301);
    }
}
#[test]
fn remove_starters_and_suppress_deleted_line() {
    let d = db();
    run(&d, "delete_family", json!({"id":"line-p01"}));
    run(
        &d,
        "save_person",
        person("external", "Nora", "Delgado", 1920),
    );
    assert!(!run(&d, "list_families", json!({}))
        .as_array()
        .unwrap()
        .iter()
        .any(|g| g["name"] == "Santos"));
    run(&d, "remove_sample", json!({}));
    run(&d, "initialize", json!({}));
    assert_eq!(run(&d, "archive", json!({}))["stats"]["people"], 1);
    assert!(d.sql("PRAGMA foreign_key_check", &[]).unwrap().is_empty());
}
