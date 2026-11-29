-- Outstanding requests become effective under the payment reporting rules.
-- Existing settled entries and resolved requests keep their original history.
INSERT INTO entries(id,group_id,author,payload,created_at)
SELECT id,group_id,author,payload,created_at FROM settlement_requests
WHERE status='pending'
ON CONFLICT(id) DO NOTHING;

-- This also covers reports written by the previous Worker during rollout.
CREATE TRIGGER settlement_report_effective AFTER INSERT ON settlement_requests
WHEN NEW.status='pending'
BEGIN
  INSERT INTO entries(id,group_id,author,payload,created_at)
  VALUES (NEW.id,NEW.group_id,NEW.author,NEW.payload,NEW.created_at);
END;

CREATE TRIGGER settlement_report_reversed AFTER UPDATE OF status ON settlement_requests
WHEN OLD.status='pending' AND NEW.status IN ('declined','cancelled')
BEGIN
  INSERT INTO deleted_entries(entry_id) VALUES (NEW.id);
END;
