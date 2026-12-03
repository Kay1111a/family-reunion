use kinfolk_core::{command, db::Sqlite};
use serde_json::{json, Value};
use std::collections::BTreeSet;

fn archive() -> Sqlite {
    let d = Sqlite::open(std::path::Path::new(":memory:")).unwrap();
    run(&d, "initialize", json!({}));
    d
}
fn run(d: &Sqlite, cmd: &str, p: Value) -> Value {
    command(d, cmd, &p).unwrap()
}
fn ids(data: &Value) -> BTreeSet<&str> {
    data["persons"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["id"].as_str().unwrap())
        .collect()
}
fn relative<'a>(data: &'a Value, id: &str) -> &'a Value {
    data["persons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == id)
        .unwrap()
}
#[test]
fn siblings_share_the_start_and_all_surnames_continue() {
    let d = archive();
    let all = run(&d, "get_reunion_tree", json!({}));
    assert_eq!(
        all["stats"],
        json!({"founders":2,"descendants":6,"generations":4})
    );
    assert_eq!(all["clusters"][0]["id"], "p05");
    assert_eq!(all["clusters"][1]["id"], "p08");
    assert_eq!(relative(&all, "p05")["generation"], 0);
    assert_eq!(relative(&all, "p08")["generation"], 0);
    assert_eq!(relative(&all, "p16")["generation"], 3);
    let sister = run(&d, "get_reunion_tree", json!({"founder_id":"p08"}));
    assert_eq!(ids(&sister), BTreeSet::from(["p08", "p13", "p14"]));
    assert_eq!(relative(&sister, "p14")["surname"], "Flores");
    assert!(!ids(&all).contains("p01") && !ids(&all).contains("p06"));
    let spouses = run(&d, "get_reunion_tree", json!({"show_partners":true}));
    assert_eq!(relative(&spouses, "p06")["partner_only"], true);
    assert!(!ids(&spouses).contains("p03"));
    assert_eq!(spouses["stats"], all["stats"]);
}

#[test]
fn shared_descendants_are_unique_and_reachable_from_either_branch() {
    let d = archive();
    run(
        &d,
        "add_relationship",
        json!({"kind":"parent","a":"p13","b":"p15"}),
    );
    let all = run(&d, "get_reunion_tree", json!({}));
    assert_eq!(ids(&all).len(), all["persons"].as_array().unwrap().len());
    assert_eq!(all["stats"]["descendants"], 6);
    for id in ["p05", "p08"] {
        let single = run(&d, "get_reunion_tree", json!({"founder_id":id}));
        assert!(ids(&single).contains("p15") && ids(&single).contains("p16"));
    }
}
#[test]
fn replace_roster_add_child_and_protect_atomic_edits() {
    let d = archive();
    run(&d, "remove_sample", json!({}));
    assert_eq!(run(&d, "get_reunion_tree", json!({}))["persons"], json!([]));
    for (id, given, born) in [("s", "Eve", 1955), ("t", "Roy", 1950)] {
        run(
            &d,
            "save_person",
            json!({"id":id,"given":given,"surname":"Cruz","gender":"other","born":born,"reunion_founder":true}),
        );
    }
    let roster = run(&d, "get_reunion_founders", json!({}));
    assert_eq!(roster[0]["id"], "t");
    run(
        &d,
        "save_person",
        json!({"id":"c","given":"Kai","surname":"Torres","gender":"other","links":[{"type":"parent","id":"s"}]}),
    );
    for bad in [
        json!({"ids":["s","c"]}),
        json!({"ids":["s","s"]}),
        json!({"ids":["unknown"]}),
        json!({"ids":["s"],"expected":[]}),
    ] {
        assert!(command(&d, "set_reunion_founders", &bad).is_err());
        assert_eq!(run(&d, "get_reunion_founders", json!({})), roster);
    }
    assert!(command(
        &d,
        "add_relationship",
        &json!({"kind":"parent","a":"c","b":"t"})
    )
    .is_err());
    run(
        &d,
        "set_reunion_founders",
        json!({"ids":["t"],"expected":["s","t"]}),
    );
    assert_eq!(
        run(&d, "get_reunion_tree", json!({}))["stats"],
        json!({"founders":1,"descendants":0,"generations":1})
    );
    assert_eq!(run(&d, "archive", json!({}))["stats"]["people"], 3);
    run(&d, "set_reunion_founders", json!({"ids":[]}));
    run(&d, "initialize", json!({}));
    assert_eq!(run(&d, "get_reunion_founders", json!({})), json!([]));
}

#[test]
fn deleting_a_starting_sibling_retains_descendants_in_the_archive() {
    let d = archive();
    run(&d, "delete_person", json!({"id":"p08"}));
    let roster = run(&d, "get_reunion_founders", json!({}));
    assert_eq!(roster.as_array().unwrap().len(), 1);
    assert_eq!(roster[0]["id"], "p05");
    let reunion = run(&d, "get_reunion_tree", json!({}));
    assert!(!ids(&reunion).contains("p13"));
    let whole = run(&d, "get_whole_tree", json!({}));
    assert!(ids(&whole).contains("p13") && ids(&whole).contains("p14"));
    assert!(command(&d, "get_reunion_tree", &json!({"founder_id":"p08"})).is_err());
    run(&d, "delete_person", json!({"id":"p05"}));
    assert_eq!(run(&d, "get_reunion_tree", json!({}))["persons"], json!([]));
    assert!(
        run(&d, "archive", json!({}))["stats"]["people"]
            .as_u64()
            .unwrap()
            > 0
    );
}
