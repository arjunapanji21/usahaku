-- UsahaKu schema v2: indexes for dashboard aggregation and item history.
-- Forward-only; never edit 0001 after a device has used it.
CREATE INDEX idx_transactions_created_kind ON transactions(created_at, kind);
CREATE INDEX idx_stock_ledger_item ON stock_ledger(item_id, id);
CREATE INDEX idx_transaction_lines_item ON transaction_lines(item_id, id);
CREATE INDEX idx_stock_ledger_tx ON stock_ledger(transaction_id);
CREATE INDEX idx_cash_ledger_tx ON cash_ledger(transaction_id);
