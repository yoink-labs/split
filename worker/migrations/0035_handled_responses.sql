-- The history event identifies a single transition to handled. A later report
-- has a different ID, so responses cannot carry forward after a reopening.
CREATE TABLE handled_responses (
  report_id INTEGER NOT NULL REFERENCES change_history(id),
  member_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approve','decline')),
  responded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (report_id, member_id)
);

CREATE TRIGGER reopen_denied_handled_expense AFTER INSERT ON handled_responses
WHEN NEW.decision='decline'
BEGIN
  UPDATE entries SET payload=json_remove(payload,'$.handled')
  WHERE id=(SELECT entity FROM change_history WHERE id=NEW.report_id);
END;
