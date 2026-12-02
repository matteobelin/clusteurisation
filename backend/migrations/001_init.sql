CREATE TABLE drops (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color       TEXT NOT NULL DEFAULT '#f0b429',
  price_cents INTEGER NOT NULL CHECK (price_cents > 0),
  stock       INTEGER NOT NULL CHECK (stock > 0),
  remaining   INTEGER NOT NULL,
  opens_at    TIMESTAMPTZ NOT NULL,
  CONSTRAINT remaining_within_stock CHECK (remaining BETWEEN 0 AND stock)
);
