CREATE TABLE rooms (
  id TEXT PRIMARY KEY NOT NULL,
  room_code TEXT NOT NULL UNIQUE,
  meeting_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  host_token_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('open','closing','ended')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE INDEX rooms_expiry ON rooms(status, expires_at);
CREATE TABLE participants (
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  identity_hash TEXT NOT NULL,
  participant_id TEXT,
  lease_until INTEGER NOT NULL,
  PRIMARY KEY(room_id, identity_hash)
);
