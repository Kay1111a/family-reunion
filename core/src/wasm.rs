use crate::{
    command,
    db::{Database, Result},
};
use serde_json::{json, Value};
use std::{cell::RefCell, slice};

#[link(wasm_import_module = "sqlite")]
extern "C" {
    fn query(ptr: *const u8, len: usize) -> usize;
    fn copy_result(ptr: *mut u8);
}

struct Host;
impl Database for Host {
    fn sql(&self, s: &str, p: &[Value]) -> Result<Vec<Value>> {
        let request = serde_json::to_vec(&json!([s, p])).map_err(|e| e.to_string())?;
        let n = unsafe { query(request.as_ptr(), request.len()) };
        let mut result = vec![0; n];
        unsafe {
            copy_result(result.as_mut_ptr());
        }
        let value: Value = serde_json::from_slice(&result).map_err(|e| e.to_string())?;
        if let Some(e) = value.as_str() {
            Err(e.into())
        } else {
            serde_json::from_value(value).map_err(|e| e.to_string())
        }
    }
}
thread_local! {static OUTPUT:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};}
#[no_mangle]
pub extern "C" fn allocate(n: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; n].into_boxed_slice()) as *mut u8
}
#[no_mangle]
pub unsafe extern "C" fn run(ptr: *mut u8, n: usize) -> *const u8 {
    let input = Box::from_raw(slice::from_raw_parts_mut(ptr, n));
    let result = serde_json::from_slice::<Value>(&input)
        .map_err(|e| e.to_string())
        .and_then(|r| command(&Host, r["cmd"].as_str().unwrap_or_default(), &r["payload"]));
    let response = match result {
        Ok(v) => json!({"value":v}),
        Err(e) => json!({"error":e}),
    };
    OUTPUT.with(|cell| {
        let mut out = cell.borrow_mut();
        *out = serde_json::to_vec(&response).unwrap();
        out.as_ptr()
    })
}
#[no_mangle]
pub extern "C" fn output_len() -> usize {
    OUTPUT.with(|c| c.borrow().len())
}

#[no_mangle]
pub extern "C" fn schema_version() -> u32 {
    crate::SCHEMA_VERSION
}
