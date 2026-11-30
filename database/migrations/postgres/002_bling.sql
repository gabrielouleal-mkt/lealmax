-- Integração privada LEAL MAX / Bling.
-- Tokens serão cifrados pela aplicação antes de serem gravados.

ALTER TABLE products
ADD COLUMN IF NOT EXISTS bling_product_id BIGINT;

CREATE UNIQUE INDEX IF NOT EXISTS ux_products_bling_id
ON products (bling_product_id)
WHERE bling_product_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS bling_accounts (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  access_token_encrypted TEXT NOT NULL,
  refresh_token_encrypted TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE bling_accounts ENABLE ROW LEVEL SECURITY;
