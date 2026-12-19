-- Production PostgreSQL / Supabase Row-Level Security (RLS) Reference Schema
-- Enforces strict single-owner write access and customer-scoped order privacy.

CREATE TABLE IF NOT EXISTS owner_account (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  auth_user_id UUID UNIQUE NOT NULL,
  username TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Helper function checking whether the current DB session belongs to the designated single owner
CREATE OR REPLACE FUNCTION is_designated_owner() RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM owner_account
    WHERE id = 1 AND auth_user_id = auth.uid()
  );
$$ LANGUAGE sql SECURITY DEFINER STABLE;

ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE vegetables ENABLE ROW LEVEL SECURITY;
ALTER TABLE price_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE combos ENABLE ROW LEVEL SECURITY;
ALTER TABLE combo_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE weekly_schedule ENABLE ROW LEVEL SECURITY;
ALTER TABLE offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- Public catalogue read policies (only active/available items visible to customers)
CREATE POLICY "Public read active categories" ON categories
  FOR SELECT USING (is_active = TRUE OR is_designated_owner());

CREATE POLICY "Public read available vegetables" ON vegetables
  FOR SELECT USING (is_available = TRUE OR is_designated_owner());

CREATE POLICY "Public read active combos" ON combos
  FOR SELECT USING (is_active = TRUE OR is_designated_owner());

CREATE POLICY "Public read active offers" ON offers
  FOR SELECT USING (
    (is_active = TRUE AND NOW() BETWEEN start_date AND end_date)
    OR is_designated_owner()
  );

-- Owner-only full management policies
CREATE POLICY "Owner full control categories" ON categories
  FOR ALL USING (is_designated_owner()) WITH CHECK (is_designated_owner());

CREATE POLICY "Owner full control vegetables" ON vegetables
  FOR ALL USING (is_designated_owner()) WITH CHECK (is_designated_owner());

CREATE POLICY "Owner full control price_history" ON price_history
  FOR ALL USING (is_designated_owner()) WITH CHECK (is_designated_owner());

CREATE POLICY "Owner full control inventory_movements" ON inventory_movements
  FOR ALL USING (is_designated_owner()) WITH CHECK (is_designated_owner());

CREATE POLICY "Owner full control combos" ON combos
  FOR ALL USING (is_designated_owner()) WITH CHECK (is_designated_owner());

CREATE POLICY "Owner full control offers" ON offers
  FOR ALL USING (is_designated_owner()) WITH CHECK (is_designated_owner());

CREATE POLICY "Owner read audit_logs" ON audit_logs
  FOR SELECT USING (is_designated_owner());

-- Customer-scoped order privacy: customers only see their own orders; owner sees all
CREATE POLICY "Customer read own orders" ON orders
  FOR SELECT USING (
    customer_token = current_setting('app.customer_token', TRUE)
    OR is_designated_owner()
  );
