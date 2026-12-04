use kinfolk_core::{command, db::Sqlite};
use serde_json::{json, Value};

fn run(db: &Sqlite, cmd: &str, p: Value) -> Value {
    command(db, cmd, &p).unwrap()
}
fn sample() -> (Sqlite, Value) {
    let db = Sqlite::open(":memory:".as_ref()).unwrap();
    run(&db, "initialize", json!({}));
    let p = json!({"digest":"a".repeat(64),"name":"Visiting family","persons":[
        {"xref":"@I1@","id":"p01","given":"Rain","surname":"Test","gender":"other"},
        {"xref":"@I2@","given":"Tala","surname":"Test","gender":"female"}],
        "relationships":[{"kind":"parent","a":"@I1@","b":"@I2@"}]});
    (db, p)
}
#[test]
fn transfer_is_atomic_file_local_and_safe_to_repeat() {
    let (db, p) = sample();
    let before = run(&db, "get_gedcom_tree", json!({}));
    let mut bad = p.clone();
    bad["relationships"][0]["b"] = json!("@missing@");
    assert!(command(&db, "import_gedcom", &bad).is_err());
    bad["relationships"] =
        json!([{"kind":"parent","a":"@I1@","b":"@I2@"},{"kind":"parent","a":"@I2@","b":"@I1@"}]);
    assert!(command(&db, "import_gedcom", &bad).is_err());
    assert_eq!(run(&db, "get_gedcom_tree", json!({})), before);
    let group = run(&db, "import_gedcom", p.clone())["group_id"].clone();
    assert_eq!(
        run(&db, "get_person", json!({"id":"p01"}))["person"]["given"],
        "Mateo"
    );
    let members = run(&db, "get_family_tree", json!({"group_id":group}))["persons"].clone();
    assert_eq!(members.as_array().unwrap().len(), 2);
    assert_eq!(
        run(&db, "import_gedcom", p.clone())["already_imported"],
        true
    );
    let mut other = p.clone();
    other["digest"] = json!("b".repeat(64));
    assert_ne!(run(&db, "import_gedcom", other)["group_id"], group);
    run(&db, "delete_family", json!({"id":group}));
    assert!(run(&db, "import_gedcom", p.clone())["group_id"].is_null());
    for person in members.as_array().unwrap() {
        run(&db, "delete_person", json!({"id":person["id"]}));
    }
    assert_eq!(run(&db, "import_gedcom", p)["count"], 2);
}
#[test]
fn paths_preserve_direction_and_identify_reunion_and_partner_links() {
    let (db, p) = sample();
    let path = |a: &str, b: &str, spouses: bool| {
        run(
            &db,
            "relationship_path",
            json!({"from_id":a,"to_id":b,"include_spouses":spouses}),
        )
    };
    assert_eq!(path("p01", "p05", true)[1]["via"], "child");
    assert_eq!(path("p05", "p01", true)[1]["via"], "parent");
    assert_eq!(
        path("p05", "p08", true)[1]["reunion_name"],
        "Family reunion"
    );
    assert_eq!(path("p01", "p02", true)[1]["via"], "partner");
    assert!(path("p01", "p02", false)
        .as_array()
        .unwrap()
        .iter()
        .all(|e| e["via"] != "partner"));
    assert_eq!(path("p01", "p01", true).as_array().unwrap().len(), 1);
    let group = run(&db, "import_gedcom", p)["group_id"].clone();
    let unrelated =
        run(&db, "get_family_tree", json!({"group_id":group}))["persons"][0]["id"].clone();
    assert_eq!(path("p01", unrelated.as_str().unwrap(), true), json!([]));
    assert!(command(
        &db,
        "relationship_path",
        &json!({"from_id":"missing","to_id":"p01"})
    )
    .is_err());
}
