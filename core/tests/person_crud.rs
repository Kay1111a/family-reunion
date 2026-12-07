mod support;

use kinfolk_core::{
    command,
    db::{Database, Sqlite},
};
use serde_json::{json, Value};

fn run(db: &Sqlite, cmd: &str, p: Value) -> Value {
    command(db, cmd, &p).unwrap()
}
fn database() -> Sqlite {
    let db = support::legacy_archive();
    db
}
fn person(id: &str, given: &str, surname: &str) -> Value {
    json!({"id":id,"given":given,"surname":surname,"gender":"other"})
}

#[test]
fn editing_tokens_detect_record_and_spouse_changes() {
    let db = Sqlite::open(":memory:".as_ref()).unwrap();
    run(&db, "initialize", json!({}));
    let mut alex = person("alex", "Alex", "Fixture");
    let river = person("river", "River", "Fixture");
    run(&db, "save_person", alex.clone());
    run(&db, "save_person", river.clone());
    let detail = || run(&db, "get_person", json!({"id":"alex"}));

    alex["edit_token"] = detail()["edit_token"].clone();
    alex["place"] = json!("First change");
    run(&db, "update_person", alex.clone());
    alex["place"] = json!("Stale change");
    assert!(command(&db, "update_person", &alex).is_err());
    assert_eq!(detail()["person"]["place"], "First change");

    alex["edit_token"] = detail()["edit_token"].clone();
    let mut river = river;
    river["bio"] = json!("Unrelated record change");
    run(&db, "update_person", river);
    alex["place"] = json!("Second change");
    run(&db, "update_person", alex.clone());

    alex["edit_token"] = detail()["edit_token"].clone();
    run(
        &db,
        "add_relationship",
        json!({"kind":"spouse","a":"river","b":"alex","a_role":"wife","a_order":2}),
    );
    alex["removed_links"] = json!([{"id":"river","type":"spouse"}]);
    assert!(command(&db, "update_person", &alex).is_err());
    assert_eq!(detail()["relatives"][0]["spouse_order"], 2);
}

#[test]
fn removing_one_person_preserves_relatives_and_cleans_every_reference() {
    let db = database();
    let tree = run(&db, "get_whole_tree", json!({}));
    let original = tree["persons"].as_array().unwrap();
    let manual = run(&db, "create_family", json!({"name":"Reunion guests"}))["id"].clone();
    run(
        &db,
        "assign_member",
        json!({"group_id":manual,"person_id":"p05","role":"member"}),
    );
    run(
        &db,
        "assign_member",
        json!({"group_id":manual,"person_id":"p09","role":"linked"}),
    );
    let stale = run(&db, "get_person", json!({"id":"p05"}))["person"].clone();
    // Delete from all views even when the person has parents, a spouse and children.
    for _ in 0..2 {
        run(&db, "delete_person", json!({"id":"p05"}));
    }
    run(&db, "initialize", json!({}));
    assert!(command(&db, "get_person", &json!({"id":"p05"})).is_err());
    assert!(command(&db, "update_person", &stale).is_err());
    assert_eq!(run(&db, "search", json!({"q":"Andrés Santos"}))["total"], 0);
    let remaining = run(&db, "get_whole_tree", json!({}));
    assert_eq!(
        remaining["persons"].as_array().unwrap().len(),
        original.len() - 1
    );
    for p in original.iter().filter(|p| p["id"] != "p05") {
        assert!(remaining["persons"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["id"] == p["id"]));
    }
    let expected: Vec<_> = tree["relationships"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["a"] != "p05" && e["b"] != "p05")
        .cloned()
        .collect();
    assert_eq!(remaining["relationships"], json!(expected));
    let scope = run(&db, "get_family_tree", json!({"group_id":manual}));
    assert_eq!(scope["persons"].as_array().unwrap().len(), 1);
    assert_eq!(scope["persons"][0]["id"], "p09");
    for table in [
        "sample_people",
        "lineage",
        "membership_edits",
        "family_members",
        "suppressed_lineage",
    ] {
        assert!(db
            .sql(
                &format!("SELECT person_id FROM {table} WHERE person_id='p05'"),
                &[]
            )
            .unwrap()
            .is_empty());
    }
    assert!(db.sql("PRAGMA foreign_key_check", &[]).unwrap().is_empty());
}
#[test]
fn person_and_link_edits_commit_together_and_last_person_can_be_deleted() {
    let db = database();
    run(&db, "remove_sample", json!({}));
    let mut alice = person("z", "Alice", "Cruz");
    run(&db, "save_person", alice.clone());
    run(&db, "save_person", person("a", "Alex", "Dizon"));
    run(&db, "save_person", person("c", "Casey", "Cruz"));
    alice["links"] = json!([{"id":"a","type":"spouse"},{"id":"c","type":"child"}]);
    run(&db, "update_person", alice.clone());
    alice["given"] = json!("Alicia");
    alice["removed_links"] = json!([{"id":"a","type":"spouse"}]);
    alice["links"] = json!([{"id":"a","type":"parent"}]);
    run(&db, "update_person", alice.clone());
    let detail = run(&db, "get_person", json!({"id":"z"}));
    assert_eq!(detail["person"]["given"], "Alicia");
    assert!(detail["relatives"]
        .as_array()
        .unwrap()
        .iter()
        .any(|p| p["id"] == "a" && p["relation"] == "Parent"));
    let before = run(&db, "get_whole_tree", json!({}));
    alice["given"] = json!("Discarded");
    alice["removed_links"] = json!([{"id":"a","type":"parent"}]);
    alice["links"] = json!([{"id":"c","type":"parent"}]);
    assert!(command(&db, "update_person", &alice).is_err());
    assert_eq!(run(&db, "get_whole_tree", json!({})), before);
    alice["given"] = json!("Alicia");
    alice["links"] = json!([]);
    run(&db, "update_person", alice);
    assert_eq!(
        run(&db, "get_person", json!({"id":"a"}))["relatives"],
        json!([])
    );
    for id in ["a", "c", "z"] {
        run(&db, "delete_person", json!({"id":id}));
    }
    let empty = run(&db, "archive", json!({}));
    assert_eq!(empty["stats"]["people"], 0);
    assert_eq!(empty["families"], json!([]));
    run(&db, "initialize", json!({}));
    assert_eq!(run(&db, "archive", json!({}))["stats"]["people"], 0);
}
#[test]
fn unlinking_an_older_root_splits_the_two_surname_groups() {
    let db = database();
    let mut older = person("older", "Earlier", "Santos");
    older["born"] = json!(1870);
    older["links"] = json!([{"id":"p01","type":"child"}]);
    run(&db, "save_person", older.clone());
    let detail =
        |id: &str| run(&db, "get_person", json!({"id":id}))["person"]["home_group"].clone();
    assert_eq!(detail("older"), detail("p01"));
    older["links"] = json!([]);
    older["removed_links"] = json!([{"id":"p01","type":"child"}]);
    run(&db, "update_person", older);
    assert_ne!(detail("older"), detail("p01"));
    run(&db, "delete_person", json!({"id":"p01"}));
    assert!(!run(&db, "list_families", json!({}))
        .as_array()
        .unwrap()
        .iter()
        .any(|g| g["root_id"] == "p01"));
}

#[test]
fn ordered_siblings_work_without_parents_and_legacy_edits_preserve_names() {
    let db = database();
    for (id, rank) in [("late", 23), ("early", 2), ("mid", 10)] {
        let mut p = person(id, id, "Fixture");
        p["middle"] = json!("Middle");
        p["nickname"] = json!("Alias");
        p["sibling_order"] = json!(rank);
        run(&db, "save_person", p);
    }
    run(
        &db,
        "set_reunion_founders",
        json!({"ids":["late","mid","early"]}),
    );
    let founders = run(&db, "get_reunion_founders", json!({}));
    let ids: Vec<_> = founders
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["early", "mid", "late"]);
    for (a, b) in [("early", "late"), ("late", "early")] {
        run(
            &db,
            "add_relationship",
            json!({"kind":"sibling","a":a,"b":b}),
        );
    }
    run(&db, "update_person", person("late", "Changed", "Fixture"));
    let record = run(&db, "get_person", json!({"id":"late"}));
    assert_eq!(record["person"]["nickname"], "Alias");
    assert_eq!(record["person"]["middle"], "Middle");
    assert_eq!(record["person"]["sibling_order"], 23);
    assert_eq!(record["relatives"].as_array().unwrap().len(), 1);
    assert_eq!(record["relatives"][0]["relation"], "Sibling");
    let mut invalid = person("late", "Invalid", "Fixture");
    invalid["sibling_order"] = json!(1.5);
    assert!(command(&db, "update_person", &invalid).is_err());
    run(&db, "delete_person", json!({"id":"early"}));
    assert!(run(&db, "get_person", json!({"id":"late"}))["relatives"]
        .as_array()
        .unwrap()
        .is_empty());
}
