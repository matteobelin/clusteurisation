-- The simulated payment provider exchanges a card for a single-use token.
-- Neither the number nor the security code is ever stored.
CREATE TABLE card_tokens (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  outcome    TEXT NOT NULL,
  last4      TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '10 minutes',
  used_at    TIMESTAMPTZ
);

ALTER TABLE orders ADD COLUMN card_last4 TEXT;
ALTER TABLE orders ADD COLUMN payment_code TEXT;
