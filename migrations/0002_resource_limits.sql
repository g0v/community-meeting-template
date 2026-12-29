ALTER TABLE rooms ADD COLUMN max_duration_seconds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE rooms ADD COLUMN max_participant_identities INTEGER NOT NULL DEFAULT 0;
ALTER TABLE rooms ADD COLUMN started_at INTEGER;
ALTER TABLE rooms ADD COLUMN retry_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE rooms ADD COLUMN failures INTEGER NOT NULL DEFAULT 0;
CREATE INDEX rooms_retry ON rooms(status, retry_at);
CREATE INDEX rooms_occupied ON rooms(status) WHERE status <> 'ended';

-- A new attempt has a durable correlation ID before the participant POST.
ALTER TABLE participants ADD COLUMN attempt_id TEXT;
ALTER TABLE participants ADD COLUMN preset TEXT;

-- Stable across Worker restarts and Turnstile key rotation.
CREATE TABLE visitor_signing_key (id INTEGER PRIMARY KEY CHECK(id=1), secret TEXT NOT NULL);
INSERT INTO visitor_signing_key VALUES (1, hex(randomblob(32)));

-- Keep accounting independent of room retention. The trigger also covers legacy writers.
CREATE TABLE daily_rooms (day TEXT PRIMARY KEY NOT NULL, accepted INTEGER NOT NULL);
INSERT INTO daily_rooms
  SELECT date(created_at/1000,'unixepoch'), count(*) FROM rooms
  WHERE created_at >= unixepoch('now','start of day')*1000 GROUP BY 1;
CREATE TRIGGER count_room AFTER INSERT ON rooms BEGIN
  INSERT INTO daily_rooms VALUES (date(NEW.created_at/1000,'unixepoch'),1)
  ON CONFLICT(day) DO UPDATE SET accepted=accepted+1;
END;
