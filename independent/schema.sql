CREATE TABLE auth(id INTEGER PRIMARY KEY, salt TEXT, hash TEXT, setup TEXT, until INTEGER);
CREATE TABLE sessions(token TEXT PRIMARY KEY, expires INTEGER);
CREATE TABLE attempts(ip TEXT PRIMARY KEY, hits INTEGER, until INTEGER);
CREATE TABLE records(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL,title TEXT NOT NULL, data TEXT NOT NULL, parent INTEGER REFERENCES records(id), fingerprint TEXT UNIQUE, archived INTEGER DEFAULT 0, rev INTEGER DEFAULT 1);
CREATE INDEX records_kind ON records(kind,archived);
CREATE INDEX records_parent ON records(parent);
CREATE TABLE chunks(record INTEGER REFERENCES records(id), n INTEGER, body TEXT, PRIMARY KEY(record,n));