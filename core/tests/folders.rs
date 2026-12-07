mod support;

use kinfolk_core::{
    command,
    db::{Database, Sqlite},
};
use serde_json::{json, Value};
use std::collections::BTreeSet;
fn run(db: &Sqlite, cmd: &str, p: Value) -> Value {
    command(db, cmd, &p).unwrap()
}
fn members(tree: &Value) -> BTreeSet<&str> {
    tree["persons"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["id"].as_str().unwrap())
        .collect()
}
#[test]
fn folders_scope_rosters_types_and_whole_families_without_copying_people() {
    let db = support::legacy_archive();
    let group = run(&db, "create_family", json!({"name":"Visiting relatives"}))["id"].clone();
    run(
        &db,
        "assign_member",
        json!({"group_id":group,"person_id":"p07","role":"member"}),
    );
    let folder = run(
        &db,
        "create_reunion",
        json!({"name":"Spring gathering","kind":"Clan reunion","group_ids":[group]}),
    )["id"]
        .clone();
    let other = run(
        &db,
        "create_reunion",
        json!({"name":"Sisters’ children","kind":"Cousins"}),
    )["id"]
        .clone();
    assert_eq!(
        run(&db, "get_reunion_tree", json!({"reunion_id":folder}))["persons"],
        json!([])
    );
    run(
        &db,
        "set_reunion_founders",
        json!({"reunion_id":folder,"ids":["p08"]}),
    );
    run(
        &db,
        "set_reunion_founders",
        json!({"reunion_id":other,"ids":["p13"]}),
    );
    assert_eq!(
        run(&db, "get_reunion_founders", json!({"reunion_id":other}))
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        run(&db, "get_reunion_founders", json!({}))
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert!(command(
        &db,
        "set_reunion_founders",
        &json!({"reunion_id":folder,"ids":["p08","p13"]})
    )
    .is_err());
    let whole = run(&db, "get_reunion_families", json!({"reunion_id":folder}));
    let ids = members(&whole);
    assert!(ids.contains("p07") && ids.contains("p08") && ids.contains("p13"));
    assert_eq!(ids.len(), whole["persons"].as_array().unwrap().len());
    assert_eq!(ids.len() as i64, whole["stats"]["people"].as_i64().unwrap());
    let empty = run(&db, "create_reunion", json!({"name":"Empty"}))["id"].clone();
    assert!(members(&run(
        &db,
        "get_reunion_families",
        json!({"reunion_id":empty})
    ))
    .is_empty());
    let lists = run(&db, "list_reunions", json!({}));
    let f = lists
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["id"] == folder)
        .unwrap();
    assert_eq!(f["member_count"], whole["stats"]["people"]);
    assert_eq!(f["kind"], "Clan reunion");
    run(
        &db,
        "update_reunion",
        json!({"id":folder,"name":"July","kind":"Homecoming","version":1,"group_ids":[]}),
    );
    assert!(command(
        &db,
        "update_reunion",
        &json!({"id":folder,"name":"Stale","version":1})
    )
    .is_err());
    assert!(command(
        &db,
        "update_reunion",
        &json!({"id":folder,"name":"Bad","group_ids":["not-real"]})
    )
    .is_err());
    run(&db, "delete_reunion", json!({"id":folder}));
    assert!(command(&db, "get_reunion_tree", &json!({"reunion_id":folder})).is_err());
    assert!(members(&run(&db, "get_reunion_tree", json!({"reunion_id":other}))).contains("p13"));
    assert_eq!(
        run(&db, "get_person", json!({"id":"p08"}))["person"]["given"],
        "Clara"
    );
}
#[test]
fn migration_copies_an_existing_custom_roster_once_and_keeps_deleted_folders_deleted() {
    let db = support::legacy_archive();
    db.sql("DELETE FROM meta WHERE key='folder_migration_1'", &[])
        .unwrap();
    db.sql("DELETE FROM reunion_folders", &[]).unwrap();
    db.sql(
        "CREATE TABLE reunion_founders(person_id TEXT PRIMARY KEY)",
        &[],
    )
    .unwrap();
    db.sql("INSERT INTO reunion_founders VALUES ('p13')", &[])
        .unwrap();
    db.sql("PRAGMA user_version=2", &[]).unwrap();
    run(&db, "initialize", json!({}));
    let old = run(&db, "get_reunion_founders", json!({}));
    assert_eq!(old.as_array().unwrap().len(), 1);
    assert_eq!(old[0]["id"], "p13");
    run(&db, "delete_reunion", json!({"id":"original"}));
    run(&db, "initialize", json!({}));
    assert_eq!(run(&db, "list_reunions", json!({})), json!([]));
    assert_eq!(run(&db, "archive", json!({}))["stats"]["people"], 16);
}

#[test]
fn merging_surname_groups_keeps_both_reunion_folders_connected() {
    let db = Sqlite::open(":memory:".as_ref()).unwrap();
    run(&db, "initialize", json!({}));
    for (id, born) in [("older", 1940), ("younger", 1970)] {
        run(
            &db,
            "save_person",
            json!({"id":id,"given":id,"surname":"Merger","gender":"other","born":born}),
        );
    }
    let create = |name, groups| {
        run(
            &db,
            "create_reunion",
            json!({"name":name,"group_ids":groups}),
        )["id"]
            .clone()
    };
    let old_group = create("One group", vec!["line-younger"]);
    let both_groups = create("Both groups", vec!["line-older", "line-younger"]);
    run(
        &db,
        "add_relationship",
        json!({"kind":"parent","a":"older","b":"younger"}),
    );
    let list = run(&db, "list_reunions", json!({}));
    for id in [old_group, both_groups] {
        let entry = list
            .as_array()
            .unwrap()
            .iter()
            .find(|f| f["id"] == id)
            .unwrap();
        assert_eq!(entry["group_ids"], json!(["line-older"]));
        assert_eq!(entry["member_count"], 2);
        assert!(command(
            &db,
            "update_reunion",
            &json!({"id":id,"name":"Stale edit","version":1,"group_ids":[]})
        )
        .is_err());
    }
}
