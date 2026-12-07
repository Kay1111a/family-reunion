# Family Reunion

Family Reunion is an offline family archive for Android, Windows and the web. Each gathering can follow a different group of brothers and sisters through their descendants. New archives start empty.

[Open the web app](https://kay1111a.github.io/family-reunion/) · [Download the latest Windows release](https://github.com/Kay1111a/family-reunion/releases/latest/download/Family-Reunion.exe)

## Organize reunions

Open **Reunions → New folder**, enter a name such as “Cousins’ gathering” or “Clan homecoming,” and select any participating family groups. A folder can start empty. The web app also offers an optional reunion type.

To remove a folder, select **Delete folder** on its card in **Reunions** and confirm. You can also delete it from **Folder settings** inside the folder. This removes the folder and its starting-sibling list. People, relationships, family groups and other reunion folders stay in the archive.

Each folder offers **Sibling branches** and **Whole families**. The first follows the selected brothers and sisters through their children and later generations. The second combines their family groups and any additional groups selected for that gathering. A relative can take part in several reunions and keeps one person record. **Whole family** in the main navigation opens the entire archive.

Use **Folder settings → Edit folder** to rename the gathering or choose its participating groups. **Delete folder** removes that gathering and its sibling list. The relatives and their relationships remain available in other folders and in the archive. When you update from an archive that predates folders, your existing reunion becomes the **Family reunion** folder with its saved starting siblings.

## Start a reunion tree

1. Open a reunion folder and choose **Sibling branches**. The starting siblings appear together in the top row, ordered by recorded sibling position on web and Windows, then by birth year. Children, grandchildren and later generations appear below. Select a sibling in the directory or click a branch heading to follow just that sibling. **All branches** restores the full reunion.
2. Use **Add starting sibling** for each brother and sister. **Choose siblings** selects people you already entered. Their parents do not need records.
3. Select any sibling or descendant, then choose **Add relative → Child** in their person record on web or Windows, or **Add child** on Android. Each child can have a different surname. Repeat for grandchildren and later generations. Use **Show spouses** to include partners. A shared descendant appears once in the overview and can be found through either parent’s branch.
4. Choose **Export tree** for a PNG or SVG of the reunion or opened branch. **Whole family**, **Families** and **Search** give access to the wider archive.

**Whole family** shows each person once. Click a canopy to open its family. Gold double lines join spouses, and curved branches connect their children at the marriage midpoint. A badge above a parent folds their descendants and displays the number hidden. Use the wheel or pinch to zoom, drag to pan, and choose Fit to restore the overview. With the canvas focused, arrow keys select people, Space folds the selected branch, and Home fits the tree.

**Families** shows group members and their direct spouses. Use **New family group** in the directory to create a named group. On Windows, **Add person** inside a family places the record in that family regardless of surname. People without a group appear under **Ungrouped** in **Whole family**. The web app also builds surname groups from connected relatives. **Family actions** lets you edit a group’s crest or description, assign membership roles, and remove memberships. A person may belong to several groups, with one home canopy in the whole tree.

**Search** accepts names, years, places and occupations. Choose a result to open its family and center the person. The sidebar and person record adapt to the screen width. The theme control changes the surrounding workspace while ancestry colors stay consistent.

Select a person to open their record. **Edit person** lets you change details, correct a relationship, or choose **Unlink**. Save changes to apply the edits. **Delete person** asks for confirmation and removes that person and their links throughout the archive. Their relatives keep their own records. Deleting a starting sibling also removes their reunion branch. Their descendants remain available in **Whole family** and **Search**.

For archives created by older versions, use **About the sample archive** in the directory to remove the fictional records when you are ready. The dialog explains which records it will remove.

## Relatives and GEDCOM on web and Windows

Select a person and open **Add relative** to add a parent, husband, wife, child or sibling. On web and Windows, record an optional middle name, nickname or alternate name, and sibling order. Choose 1st through 20th or select **Another position** to enter a higher number. A sibling link works even when both parents are unknown. If shared parents are known, choose them individually. You can also add a starting sibling inside a reunion folder before the parents are recorded. To link an existing person, use **Edit person → Add relationship** and choose Parent, Husband, Wife, Child, Sibling or Other relative. Husband and Wife have an optional order on the person's record, such as 1st husband or 2nd wife. Each person's order is independent. Check **Deceased** to enter an optional death year. Clearing the checkbox and saving clears the death year. A dashed green line links siblings, and a dotted line marks other relatives.

**Find connection** shows the shortest chain to another person anywhere in the archive. Each step identifies the next person's relationship. Starting siblings listed together in a reunion are labeled with the folder name. Clear **Include partners** to trace a path through parents, children and starting siblings. Select a name in the result to open its record.

On **Reunions** or **Whole family**, open **GEDCOM**. To bring in a Family Echo tree, download its GEDCOM file, choose **Import a GEDCOM file**, review the counts and confirm the family group name. The importer accepts UTF-8 GEDCOM 5.5 and 5.5.1. It creates separate people for each different file and recognizes a repeat of the same file. **Export whole archive** downloads one UTF-8 GEDCOM 5.5.1 file containing all recorded people and their recorded relationships.

Nickname uses the GEDCOM NICK field. Middle-name boundaries, sibling position, and spouse roles and positions use extension tags. Sibling and other relative links use ASSO/RELA. Other genealogy programs may omit these details. The transfer includes names, years, places, occupations and notes. Exact dates with a month or day and qualified dates are also kept as note text. A GEDCOM transfer omits photos, source citations, types of parentage, and reunion folders. Browser records are stored on the current browser profile and site address. The Windows application keeps its own local SQLite archive.

## Images, workbooks and storage

**Export tree** downloads an SVG or PNG of the entire current layout, including your collapsed branches and display settings. Both formats embed portrait data. SVG scales to large trees. PNG export limits the raster dimensions for browser compatibility.

Each family has its own Excel import and export. An exported workbook contains People, Relationships, and Photos sheets. People uses ID, Given name, Middle name, Nickname or alternate name, Sibling order, Surname, Gender, Birth year, Death year, Deceased, Place, Occupation, Biography, Photo, and Role. Given name and Surname are required. The default gender is other. Leave ID empty to add a person who has no relationships in the workbook. To link people, supply stable IDs and reference those IDs in Relationships. Type is parent, spouse, sibling or other. For a parent relationship, From ID identifies the parent and To ID identifies the child. The spouse role and order columns describe each person from their partner's perspective.

Import validates the whole workbook before committing it. A matching ID updates that family's person. An identical person who is already in another family can be linked without duplicating them. Conflicting edits to an outside record stop the import. Relationships and records absent from the workbook are retained.

Android keeps its SQLite archive in app-private WebView storage. The browser stores its archive in IndexedDB in the current browser profile. The Windows app stores its archive in the user's local application data folder at FamilyReunion/archive.sqlite3. Each installation keeps its own archive. Excel transfers the selected family's records between them. With the desktop app closed, copying the FamilyReunion database files preserves the native archive.

## Android

Download [Family-Reunion.apk](dist/downloads/Family-Reunion.apk) onto a phone running Android 10 or later and open it to install. All screens, fonts, portraits and database engines are bundled. Open a reunion folder to browse or edit offline. PNG, SVG and Excel exports use the Android file picker.

To build a signed APK from this checkout, install a JDK, Android SDK Platform 35 and Build Tools 35.0.0. Set `ANDROID_HOME` and provide the keystore password in `REUNION_STORE_PASSWORD`. Run `python android/build.py --keystore /path/to/release.p12 --alias family-reunion`. Use the same key and increase the manifest version code for future updates.

## Run or develop

Open [Family-Reunion.exe](https://github.com/Kay1111a/family-reunion/releases/latest/download/Family-Reunion.exe) on a 64-bit Windows 10 or 11 PC with the Microsoft Edge WebView2 Runtime. The single download includes the app, its local assets, SQLite, and the WebView2 loader. Its runtime files are extracted under the user's local application data folder. The desktop UI connects to an authenticated loopback endpoint.

On wide windows, the sidebar keeps reunion, family, and search navigation beside the tree and person record. At smaller sizes, open the directory from the heading or select a person to show their record over the map.

To run the included web build locally, use the project directory and open the URL printed by the server. Modern browsers allow Web Workers and WebAssembly on localhost and HTTPS.

~~~sh
python -m http.server 8000 --directory dist
~~~

The Rust workspace contains core for the schema, grouping, search, transactions and command interface, and desktop for the Windows WebView and SQLite transport. The browser calls the same core compiled as WebAssembly. Its worker bridges SQLite through SQL.js. No external fonts or JavaScript services are required at runtime.

Use `list_reunions`, `create_reunion`, `update_reunion` and `delete_reunion` for folders. Folder properties include `name`, `kind` and the selected `group_ids`. Pass `reunion_id` to `get_reunion_founders`, `set_reunion_founders`, `get_reunion_tree` and `get_reunion_families`. The sibling tree also accepts `founder_id` and `show_partners`.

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

With Playwright and its Chromium browser installed, run `python tests/web_windows.py --extended` for the full browser regression suite. The Web and Windows workflow runs the browser suite and checks the packaged Windows application before publishing.
