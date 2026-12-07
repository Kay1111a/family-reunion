use kinfolk_core::{command, db::Sqlite};
use serde_json::json;

pub fn legacy_archive() -> Sqlite {
    let db = Sqlite::open(":memory:".as_ref()).unwrap();
    command(&db, "initialize", &json!({})).unwrap();
    db.0.execute_batch(include_str!("legacy-sample.sql")).unwrap();
    command(&db, "add_relationship", &json!({"kind":"spouse","a":"p01","b":"p02"})).unwrap();
    db.0.execute_batch(
        "INSERT INTO reunion_roster VALUES('original','p05'),('original','p08');
         INSERT INTO reunion_groups SELECT 'original',id FROM family_groups;",
    ).unwrap();
    db
}
