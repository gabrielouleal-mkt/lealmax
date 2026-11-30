
ALTER TABLE products
ADD COLUMN IF NOT EXISTS mercado_livre_item_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_ml_item_id
ON products (mercado_livre_item_id)
WHERE mercado_livre_item_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS mercado_livre_accounts (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE,
  nickname TEXT,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  token_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
