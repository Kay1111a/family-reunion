# Family Reunion

Family Reunion is an offline-capable web and Windows app for following a generation of brothers and sisters through their descendants. Its fictional sample starts with Andrés and Clara Santos. It includes sixteen people in the full archive. The reunion opens on eight of them across four generations, including the Flores and Garcia lines.

## Start a reunion tree

1. Open **Reunion**. The starting siblings appear together in the top row, ordered by birth year. Children, grandchildren and later generations appear below. Select a sibling in the directory or click a branch heading to follow just that sibling. **All branches** restores the full reunion.
2. To use your own family, open **About the sample archive** and remove the fictional records. Use **Add starting sibling** for each brother and sister. **Choose siblings** selects people you already entered. Their parents do not need records.
3. Select any sibling or descendant, then choose **Add child** in their person record. Each child can have a different surname. Repeat for grandchildren and later generations. Use **Show spouses** to include partners. A shared descendant appears once in the overview and can be found through either parent’s branch.
4. Choose **Export tree** for a PNG or SVG of the reunion or opened branch. **Whole family**, **Families** and **Search** give access to the wider archive.

**Whole family** shows each person once. Click a canopy to open its family. Gold double lines join spouses, and curved branches connect their children at the marriage midpoint. A badge above a parent folds their descendants and displays the number hidden. Use the wheel or pinch to zoom, drag to pan, and choose Fit to restore the overview. With the canvas focused, arrow keys select people, Space folds the selected branch, and Home fits the tree.

**Families** shows group members and their direct spouses. Surname groups follow connected parent or spouse relationships, so unrelated people sharing a surname can have different groups. Each group retains a stable identity when an older ancestor is added. Create a named group from the directory. Family actions lets you edit its crest or description, assign membership roles, and remove memberships. The whole tree draws a person in a single home canopy. A person may belong to several groups.

**Search** accepts names, years, places and occupations. Choose a result to open its family and center the person. The sidebar and person record adapt to the screen width. The theme control changes the surrounding workspace while ancestry colors stay consistent.

Select a person to open their record. **Edit person** lets you change details, correct a parent, child, or spouse relationship, or choose **Unlink**. Save changes to apply the edits. **Delete person** asks for confirmation and removes that person and their links throughout the archive. Their relatives keep their own records. Deleting a starting sibling also removes their reunion branch. Their descendants remain available in **Whole family** and **Search**.

Use **About the sample archive** in the directory to remove the fictional records when you are ready. The dialog explains which records it will remove.

## Images, workbooks and storage

**Export tree** downloads an SVG or PNG of the entire current layout, including your collapsed branches and display settings. Both formats embed portrait data. SVG scales to large trees. PNG export limits the raster dimensions for browser compatibility.

Each family has its own Excel import and export. An exported workbook contains People, Relationships, and Photos sheets. People uses ID, Given name, Surname, Gender, Birth year, Death year, Deceased, Place, Occupation, Biography, Photo, and Role. Given name and Surname are required. The default gender is other. Leave ID empty to add a person who has no relationships in the workbook. To link people, supply stable IDs and reference those IDs in Relationships. Type is parent or spouse. For a parent relationship, From ID identifies the parent and To ID identifies the child.

Import validates the whole workbook before committing it. A matching ID updates that family's person. An identical person who is already in another family can be linked without duplicating them. Conflicting edits to an outside record stop the import. Relationships and records absent from the workbook are retained.

The browser stores the SQLite archive in IndexedDB in the current browser profile. The Windows app stores its archive in the user's local application data folder at FamilyReunion/archive.sqlite3. These are independent archives. Excel transfers the selected family's records between them. With the desktop app closed, copying the FamilyReunion database files preserves the native archive.

## Run or develop

Open [Family-Reunion.exe](dist/downloads/Family-Reunion.exe) on a 64-bit Windows 10 or 11 PC with the Microsoft Edge WebView2 Runtime. The single download includes the app, its local assets, SQLite, and the WebView2 loader. Its runtime files are extracted under the user's local application data folder. The desktop UI connects to an authenticated loopback endpoint.

To run the included web build locally, use the project directory and open the URL printed by the server. Modern browsers allow Web Workers and WebAssembly on localhost and HTTPS.

~~~sh
python -m http.server 8000 --directory dist
~~~

The Rust workspace contains core for the schema, grouping, search, transactions and command interface, and desktop for the Windows WebView and SQLite transport. The browser calls the same core compiled as WebAssembly. Its worker bridges SQLite through SQL.js. No external fonts or JavaScript services are required at runtime.

The reunion commands are `get_reunion_founders`, `set_reunion_founders` and `get_reunion_tree`. To filter the reunion, pass a `founder_id`. Set `show_partners` to include spouses. The selected sibling roster belongs to this archive.

The family command names are list_families, create_family, update_family, delete_family, assign_member, remove_member, get_family_tree and get_whole_tree. Commands accept a JSON payload. Family reads use group_id, family edits use id, and membership commands use group_id and person_id. The full whole-tree command returns people, relationships and clusters. The UI requests compact mode above 300 people and fetches family trees when opened.

~~~sh
cargo test --workspace
rustup target add wasm32-unknown-unknown
cargo build --locked --release -p kinfolk-core --target wasm32-unknown-unknown
~~~

Copy the resulting kinfolk_core.wasm to dist/vendor/kinfolk-core.wasm after changing the Rust core. On Windows with the MSVC Rust toolchain, run cargo build --locked --release -p kinfolk-atlas for the native executable. For a Linux cross-build, install the x86_64-pc-windows-gnu and wasm32-unknown-unknown Rust targets, MinGW-w64, Python 3 and GNU binutils. Then run scripts/build-windows-gnu.sh with an absolute output .exe path.

## Verification

The Rust tests cover sibling rosters, branches with changed surnames, shared descendants, transactional edits, genealogy, membership scope, independent surname lineages, stable roots, cycle rollback, durable storage, native commands, and large imports. Browser checks use an isolated database, generate PNG, SVG and XLSX files, verify image pixels, and exercise concurrent edits, mobile, tablet and desktop layouts. The included pan-and-zoom benchmark renders 576 portrait cards and reports both display cadence and renderer time.

To run those checks locally, execute python scripts/prepare-browser-checks.py, serve dist and open /qa.html. Open /qa-person-crud.html for the isolated two-window record editing and deletion checks. Remove the temporary test routes with python scripts/prepare-browser-checks.py --clean.
