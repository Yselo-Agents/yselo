CREATE TABLE IF NOT EXISTS packages (
  name TEXT PRIMARY KEY,
  rank INTEGER NOT NULL,
  version TEXT NOT NULL,
  weekly INTEGER NOT NULL DEFAULT 0,
  npm_dependents INTEGER NOT NULL DEFAULT 0,
  description TEXT,
  repository TEXT,
  score INTEGER NOT NULL,
  classical INTEGER NOT NULL DEFAULT 0,
  pq INTEGER NOT NULL DEFAULT 0,
  worst TEXT,
  files INTEGER NOT NULL DEFAULT 0,
  findings TEXT NOT NULL,
  index_deps TEXT NOT NULL DEFAULT '[]',
  index_dependents TEXT NOT NULL DEFAULT '[]',
  scanned_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS packages_rank ON packages(rank);
CREATE INDEX IF NOT EXISTS packages_score ON packages(score);

CREATE TABLE IF NOT EXISTS history (
  date TEXT NOT NULL,
  name TEXT NOT NULL,
  score INTEGER NOT NULL,
  PRIMARY KEY (date, name)
);

CREATE TABLE IF NOT EXISTS snapshots (
  date TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  median INTEGER NOT NULL,
  mean REAL NOT NULL,
  migrated INTEGER NOT NULL,
  generated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  name TEXT NOT NULL,
  from_version TEXT,
  to_version TEXT,
  from_score INTEGER,
  to_score INTEGER,
  from_pq INTEGER,
  to_pq INTEGER,
  added TEXT NOT NULL DEFAULT '[]',
  removed TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS changes_at ON changes(at);

CREATE TABLE IF NOT EXISTS scans (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  created_at TEXT NOT NULL,
  score INTEGER,
  result TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS scans_target ON scans(target, created_at);
CREATE INDEX IF NOT EXISTS scans_created ON scans(created_at);
