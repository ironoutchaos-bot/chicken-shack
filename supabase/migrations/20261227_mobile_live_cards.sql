-- Additive. The iPhone's live order card has its own address per order and phone; the store needs it to move the card.
create table if not exists public.mobile_live_cards (
  order_id text not null,
  device_token text not null,
  user_id uuid not null,
  card_token text not null,
  arrives_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (order_id, device_token)
);
alter table public.mobile_live_cards enable row level security;
revoke all on public.mobile_live_cards from anon, authenticated;
grant all on public.mobile_live_cards to service_role;
