
ALTER TABLE products ADD COLUMN mercado_livre_item_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_ml_item_id
ON products (mercado_livre_item_id)
WHERE mercado_livre_item_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS mercado_livre_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  nickname TEXT,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  token_expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
