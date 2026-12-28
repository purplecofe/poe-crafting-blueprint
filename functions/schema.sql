CREATE TABLE IF NOT EXISTS links (code TEXT PRIMARY KEY, plan TEXT NOT NULL) WITHOUT ROWID;
-- What players share from their item library. `visibility` is 'link', 'all' or 'removed' (taken down by the site owner).
CREATE TABLE IF NOT EXISTS sets (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, search TEXT NOT NULL, visibility TEXT NOT NULL, updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS items (set_id INTEGER NOT NULL, pos INTEGER NOT NULL, name TEXT NOT NULL, plan TEXT NOT NULL, stamp TEXT NOT NULL, class TEXT NOT NULL, search TEXT NOT NULL, PRIMARY KEY (set_id, pos)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS items_by_class ON items (class, set_id, pos);
