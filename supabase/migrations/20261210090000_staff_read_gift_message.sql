-- The packing slip (Admin → Orders) reads the gift message. Without this grant the whole query was refused and every slip showed
-- "Page not found". Row level security still limits which orders each signed-in person can read.
grant select (gift_message) on public.orders to authenticated;
