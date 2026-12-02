use serde_json::Value;

pub type Result<T> = std::result::Result<T, String>;

pub trait Database {
    fn sql(&self, statement: &str, params: &[Value]) -> Result<Vec<Value>>;
}

#[cfg(not(target_arch = "wasm32"))]
pub struct Sqlite(pub rusqlite::Connection);

#[cfg(not(target_arch = "wasm32"))]
impl Sqlite {
    pub fn open(path: &std::path::Path) -> Result<Self> {
        let connection = rusqlite::Connection::open(path).map_err(|e| e.to_string())?;
        connection
            .busy_timeout(std::time::Duration::from_secs(8))
            .map_err(|e| e.to_string())?;
        connection
            .execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;")
            .map_err(|e| e.to_string())?;
        Ok(Self(connection))
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl Database for Sqlite {
    fn sql(&self, statement: &str, args: &[Value]) -> Result<Vec<Value>> {
        use rusqlite::types::{Value as SqlValue, ValueRef};
        let values: Vec<SqlValue> = args
            .iter()
            .map(|v| match v {
                Value::Null => SqlValue::Null,
                Value::Bool(b) => SqlValue::Integer(*b as i64),
                Value::Number(n) => SqlValue::Integer(n.as_i64().unwrap_or_default()),
                _ => SqlValue::Text(v.as_str().unwrap_or_default().into()),
            })
            .collect();
        let action = || -> rusqlite::Result<Vec<Value>> {
            let mut stmt = self.0.prepare(statement)?;
            let cols: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
            let mut cur = stmt.query(rusqlite::params_from_iter(values.iter()))?;
            let mut rows = Vec::new();
            while let Some(row) = cur.next()? {
                let mut obj = serde_json::Map::new();
                for (i, col) in cols.iter().enumerate() {
                    let value = match row.get_ref(i)? {
                        ValueRef::Null => Value::Null,
                        ValueRef::Integer(x) => x.into(),
                        ValueRef::Real(x) => x.into(),
                        ValueRef::Text(x) => String::from_utf8_lossy(x).into_owned().into(),
                        ValueRef::Blob(_) => {
                            return Err(rusqlite::Error::InvalidColumnType(
                                i,
                                col.clone(),
                                rusqlite::types::Type::Blob,
                            ))
                        }
                    };
                    obj.insert(col.clone(), value);
                }
                rows.push(Value::Object(obj));
            }
            Ok(rows)
        };
        action().map_err(|e| e.to_string())
    }
}
