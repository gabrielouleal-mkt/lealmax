-- Integração privada LEAL MAX / Bling.
-- Tokens serão cifrados pela aplicação antes de serem gravados.

ALTER TABLE products ADD COLUMN bling_product_id INTEGER;

CREATE UNIQUE INDEX ux_products_bling_id
ON products (bling_product_id)
WHERE bling_product_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS bling_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  access_token_encrypted TEXT NOT NULL,
  refresh_token_encrypted TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
