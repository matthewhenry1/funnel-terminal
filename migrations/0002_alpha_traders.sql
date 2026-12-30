CREATE TABLE IF NOT EXISTS alpha_trader_readings (
  lane TEXT PRIMARY KEY CHECK (lane IN ('dex-robinhood', 'dex-solana', 'dex-eth', 'hyperliquid', 'solana-tracker', 'cabalspy')),
  checked_at INTEGER NOT NULL,
  summary TEXT NOT NULL CHECK (length(CAST(summary AS BLOB)) <= 262144),
  payload TEXT NOT NULL CHECK (length(CAST(payload AS BLOB)) <= 524288)
) WITHOUT ROWID;
