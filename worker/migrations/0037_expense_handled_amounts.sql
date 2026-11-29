CREATE TABLE expense_handled_amounts (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES entries(id),
  debtor TEXT NOT NULL REFERENCES members(id),
  creditor TEXT NOT NULL REFERENCES members(id),
  currency TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  decision TEXT CHECK (decision IN ('approve','decline')),
  decision_actor TEXT,
  decided_at TEXT
);

CREATE INDEX expense_handled_amounts_entry ON expense_handled_amounts(entry_id);

CREATE TRIGGER notify_expense_handled_amount AFTER INSERT ON expense_handled_amounts
BEGIN
  INSERT INTO email_activity(id,user_id,group_id,kind,ref_id,data,created_at)
  SELECT 'handled-'||NEW.id, creditor.user_id, e.group_id, 'handledReports', 'amount:'||NEW.id,
    json_object('kind','handledReports','actor',debtor.name,'title',json_extract(e.payload,'$.title'),
      'amount',NEW.amount,'currency',NEW.currency),
    CAST(unixepoch('subsec')*1000 AS INTEGER)
  FROM entries e JOIN members debtor ON debtor.id=NEW.debtor
  JOIN members creditor ON creditor.id=NEW.creditor
  WHERE e.id=NEW.entry_id AND creditor.user_id IS NOT NULL AND creditor.removed_at IS NULL;
END;

CREATE TRIGGER history_expense_handled_amount_report AFTER INSERT ON expense_handled_amounts
BEGIN
  INSERT INTO history_event(group_id,type,entity,expense,action,title,previous,current)
  SELECT e.group_id,'expense',NEW.id,e.id,'handle-amount',json_extract(e.payload,'$.title'),NULL,
    json_object('amount',NEW.amount,'currency',NEW.currency,'debtor',NEW.debtor,'creditor',NEW.creditor)
  FROM entries e WHERE e.id=NEW.entry_id;
END;

CREATE TRIGGER history_expense_handled_amount_decision AFTER UPDATE OF decision ON expense_handled_amounts
WHEN OLD.decision IS NULL AND NEW.decision IS NOT NULL
BEGIN
  INSERT INTO history_event(group_id,type,entity,expense,action,title,previous,current)
  SELECT e.group_id,'expense',NEW.id,e.id,'handle-amount-'||NEW.decision,json_extract(e.payload,'$.title'),
    json_object('decision',NULL),json_object('amount',NEW.amount,'currency',NEW.currency,'decision',NEW.decision)
  FROM entries e WHERE e.id=NEW.entry_id;
END;
