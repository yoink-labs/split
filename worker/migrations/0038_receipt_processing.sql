-- Reviewing a receipt is metadata, independent of splits and payments.
CREATE TABLE processed_receipts (
  entry_id TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  processed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TRIGGER history_receipt_processed AFTER INSERT ON processed_receipts
BEGIN
  INSERT INTO history_event(group_id,type,entity,expense,action,title,previous,current)
  SELECT group_id,'receipt',id,id,'process',json_extract(payload,'$.title'),NULL,json_object('processed',json('true'))
  FROM entries WHERE id=NEW.entry_id;
END;

-- Check the reviewed history position inside the same transaction as the write.
CREATE VIEW cli_revision_check AS SELECT group_id,id AS version FROM change_history WHERE 0;
CREATE TRIGGER check_cli_revision INSTEAD OF INSERT ON cli_revision_check
WHEN NEW.version <> (SELECT COALESCE(MAX(id),0) FROM change_history WHERE group_id=NEW.group_id)
BEGIN SELECT RAISE(ABORT,'stale CLI revision'); END;

-- Preserve the original report and any recipient response when correcting it.
CREATE TABLE handled_amount_reversals (
  report_id TEXT PRIMARY KEY REFERENCES expense_handled_amounts(id) ON DELETE CASCADE,
  actor TEXT NOT NULL
);
CREATE TRIGGER history_handled_amount_reversed AFTER INSERT ON handled_amount_reversals
BEGIN
  INSERT INTO history_event(group_id,type,entity,expense,action,title,previous,current)
  SELECT e.group_id,'expense',h.id,e.id,'undo-handle-amount',json_extract(e.payload,'$.title'),
    json_object('amount',h.amount,'currency',h.currency,'debtor',h.debtor,'creditor',h.creditor),
    json_object('reversed',json('true'))
  FROM expense_handled_amounts h JOIN entries e ON e.id=h.entry_id WHERE h.id=NEW.report_id;
END;
