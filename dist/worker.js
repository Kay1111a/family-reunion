/* The database and Rust WASM instance live off the rendering thread. */
importScripts('vendor/sql-wasm.js');
const encoder = new TextEncoder(),
  decoder = new TextDecoder();
let store,
  SQL,
  db,
  wasm,
  lastSql,
  revision = -1;
const writes = new Set([
  'initialize',
  'save_person',
  'update_person',
  'delete_person',
  'set_reunion_founders',
  'create_reunion',
  'update_reunion',
  'delete_reunion',
  'add_relationship',
  'create_family',
  'update_family',
  'delete_family',
  'assign_member',
  'remove_member',
  'remove_sample',
  'save_preferences',
  'import_workbook',
  'import_gedcom'
]);
function idbRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function setup() {
  const open = indexedDB.open('family-reunion-v1', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('archive');
  store = await idbRequest(open);
  const [engine, bytes] = await Promise.all([
    initSqlJs({ locateFile: (f) => 'vendor/' + f }),
    fetch('vendor/kinfolk-core.wasm').then((r) => r.arrayBuffer())
  ]);
  SQL = engine;
  const imports = {
    sqlite: {
      query(ptr, len) {
        let statement;
        try {
          const [sql, args] = JSON.parse(
            decoder.decode(new Uint8Array(wasm.memory.buffer, ptr, len))
          );
          statement = db.prepare(sql);
          statement.bind(args);
          const rows = [];
          while (statement.step()) rows.push(statement.getAsObject());
          lastSql = encoder.encode(JSON.stringify(rows));
        } catch (e) {
          lastSql = encoder.encode(JSON.stringify(e.message));
        } finally {
          if (statement) statement.free();
        }
        return lastSql.length;
      },
      copy_result(ptr) {
        new Uint8Array(wasm.memory.buffer, ptr, lastSql.length).set(lastSql);
      }
    }
  };
  wasm = (await WebAssembly.instantiate(bytes, imports)).instance.exports;
}
function run(cmd, payload) {
  const bytes = encoder.encode(JSON.stringify({ cmd, payload }));
  const ptr = wasm.allocate(bytes.length);
  new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
  const result = wasm.run(ptr, bytes.length);
  const value = JSON.parse(
    decoder.decode(new Uint8Array(wasm.memory.buffer, result, wasm.output_len()))
  );
  if (value.error) throw Error(value.error);
  return value.value;
}
async function latest() {
  const transaction = store.transaction('archive', 'readonly'),
    table = transaction.objectStore('archive');
  const next = (await idbRequest(table.get('revision'))) || 0;
  if (next === revision && db) return;
  const bytes = await idbRequest(table.get('database'));
  if (db) db.close();
  db = new SQL.Database(bytes || undefined);
  db.run('PRAGMA foreign_keys=ON');
  revision = next;
}
function persist() {
  // Compare the revision in the same IDB transaction that writes the snapshot.
  // Concurrent tabs without Web Locks safely retry using the winning snapshot.
  const bytes = db.export();
  db.run('PRAGMA foreign_keys=ON');
  return new Promise((resolve, reject) => {
    const tx = store.transaction('archive', 'readwrite'),
      table = tx.objectStore('archive');
    const check = table.get('revision');
    let conflict = false;
    check.onsuccess = () => {
      if ((check.result || 0) !== revision) {
        conflict = true;
        tx.abort();
        return;
      }
      table.put(bytes, 'database');
      table.put(revision + 1, 'revision');
    };
    tx.oncomplete = () => {
      revision++;
      resolve();
    };
    tx.onabort = () =>
      reject(
        Error(
          conflict ? 'revision-conflict' : 'Could not save this archive. Check browser storage.'
        )
      );
    tx.onerror = () => {};
  });
}
async function invoke(cmd, payload) {
  const work = async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      await latest();
      if (
        cmd === 'initialize' &&
        revision > 0 &&
        db.exec('PRAGMA user_version')[0]?.values[0][0] === wasm.schema_version()
      )
        return null;
      const result = run(cmd, payload);
      if (!writes.has(cmd)) return result;
      try {
        await persist();
        return result;
      } catch (e) {
        revision = -1;
        if (e.message !== 'revision-conflict' || attempt === 4) throw e;
      }
    }
  };
  return navigator.locks
    ? navigator.locks.request(
        'family-reunion-db',
        { mode: writes.has(cmd) ? 'exclusive' : 'shared' },
        work
      )
    : work();
}
let queue = setup();
onmessage = ({ data }) => {
  const { id, cmd, payload } = data;
  queue = queue.then(
    async () => {
      try {
        postMessage({ id, value: await invoke(cmd, payload) });
      } catch (e) {
        postMessage({ id, error: e.message });
      }
    },
    (e) => {
      postMessage({ id, error: e.message });
      throw e;
    }
  );
};
