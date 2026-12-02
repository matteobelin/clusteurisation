CREATE TABLE orders (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number         BIGINT GENERATED ALWAYS AS IDENTITY (START WITH 10001),
  drop_id        INTEGER NOT NULL REFERENCES drops(id),
  user_id        UUID NOT NULL REFERENCES users(id),
  status         TEXT NOT NULL DEFAULT 'reserved'
                 CHECK (status IN ('reserved', 'pending', 'paid', 'expired', 'cancelled')),
  price_cents    INTEGER NOT NULL,
  shipping_cents INTEGER,
  delivery       TEXT CHECK (delivery IN ('standard', 'express')),
  size           INTEGER NOT NULL,
  address        JSONB,
  payment        TEXT,              -- simulated payment method, no card data
  payment_error  TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at     TIMESTAMPTZ NOT NULL,
  submitted_at   TIMESTAMPTZ,
  settled_at     TIMESTAMPTZ
);

-- One pair per account and per drop.
CREATE UNIQUE INDEX one_active_order ON orders (drop_id, user_id) WHERE status IN ('reserved', 'pending', 'paid');
CREATE INDEX pending_orders ON orders (submitted_at) WHERE status = 'pending';
CREATE INDEX reserved_orders ON orders (expires_at) WHERE status = 'reserved';
CREATE INDEX orders_by_user ON orders (user_id, created_at DESC);
