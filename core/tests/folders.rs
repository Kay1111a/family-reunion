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
    let db = Sqlite::open(":memory:".as_ref()).unwrap();
    run(&db, "initialize", json!({}));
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
    let db = Sqlite::open(":memory:".as_ref()).unwrap();
    run(&db, "initialize", json!({}));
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
