CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS persons (
 id TEXT PRIMARY KEY, given TEXT NOT NULL, surname TEXT NOT NULL,
 gender TEXT NOT NULL CHECK(gender IN ('male','female','other')), born INTEGER, died INTEGER,
 deceased INTEGER NOT NULL DEFAULT 0, place TEXT NOT NULL DEFAULT '', occupation TEXT NOT NULL DEFAULT '',
 bio TEXT NOT NULL DEFAULT '', photo TEXT NOT NULL DEFAULT '', search_key TEXT NOT NULL DEFAULT '',
 middle TEXT NOT NULL DEFAULT '', nickname TEXT NOT NULL DEFAULT '', sibling_order INTEGER CHECK(sibling_order>0),
 generation INTEGER NOT NULL DEFAULT 0, home_group TEXT
);
CREATE TABLE IF NOT EXISTS relationships (
 kind TEXT NOT NULL CHECK(kind IN ('parent','spouse','sibling','other')), a TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
 b TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
 a_role TEXT CHECK(a_role IN ('husband','wife')), b_role TEXT CHECK(b_role IN ('husband','wife')),
 a_order INTEGER CHECK(a_order>0), b_order INTEGER CHECK(b_order>0),
 CHECK(a<>b), PRIMARY KEY(kind,a,b)
);
CREATE INDEX IF NOT EXISTS relationships_b ON relationships(b);
CREATE TABLE IF NOT EXISTS family_groups (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', crest_image TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, mode TEXT NOT NULL CHECK(mode IN ('auto','manual')),
 root_id TEXT, name_locked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS family_members (
 group_id TEXT NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE,
 person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role IN ('member','in-law','linked')), PRIMARY KEY(group_id,person_id)
);
CREATE INDEX IF NOT EXISTS membership_person ON family_members(person_id);
CREATE INDEX IF NOT EXISTS persons_home ON persons(home_group);
CREATE TABLE IF NOT EXISTS membership_edits (
 group_id TEXT NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE, person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role IN ('member','in-law','linked','excluded')), PRIMARY KEY(group_id,person_id)
);
CREATE TABLE IF NOT EXISTS lineage (person_id TEXT PRIMARY KEY REFERENCES persons(id) ON DELETE CASCADE, group_id TEXT NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS suppressed_lineage (person_id TEXT PRIMARY KEY REFERENCES persons(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS sample_people (person_id TEXT PRIMARY KEY REFERENCES persons(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS reunion_folders (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS reunion_roster (
 reunion_id TEXT NOT NULL REFERENCES reunion_folders(id) ON DELETE CASCADE,
 person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE, PRIMARY KEY(reunion_id,person_id)
);
CREATE INDEX IF NOT EXISTS roster_person ON reunion_roster(person_id);
CREATE TABLE IF NOT EXISTS reunion_groups (
 reunion_id TEXT NOT NULL REFERENCES reunion_folders(id) ON DELETE CASCADE,
 group_id TEXT NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE, PRIMARY KEY(reunion_id,group_id)
);
CREATE TABLE IF NOT EXISTS gedcom_import_people (
 digest TEXT NOT NULL, person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
 group_id TEXT REFERENCES family_groups(id) ON DELETE SET NULL, PRIMARY KEY(digest,person_id)
);
