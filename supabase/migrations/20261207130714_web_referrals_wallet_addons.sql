begin;

-- Wallet balances depend on trusted order and account writes. Keep existing read
-- access for the storefront and Realtime subscribers, and use service-role routes
-- for writes, as the checkout, OTP, driver and admin APIs already do.
revoke insert, update, delete on public.orders, public.profiles from anon, authenticated, public;


create table public.web_referral_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  discount_paise integer not null default 10000 check (discount_paise between 100 and 1000000),
  reward_paise integer not null default 10000 check (reward_paise between 100 and 1000000)
);
insert into public.web_referral_settings default values;

create table public.web_referral_codes (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  code text unique not null default ('BFREF-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 12)))
);

create table public.web_addons (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  price_paise integer not null check (price_paise between 0 and 1000000),
  max_quantity integer not null default 1 check (max_quantity between 1 and 10),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists web_orders_gateway_reference on public.orders (razorpay_order_id)
  where razorpay_order_id is not null;

create table public.web_order_benefits (
  order_id uuid primary key references public.orders(id) on delete cascade,
  request_id uuid not null,
  customer_id uuid not null,
  created_at timestamptz not null default now(),
  gateway_order_id text unique,
  referrer_id uuid,
  referral_code text,
  referral_discount_paise integer not null default 0 check (referral_discount_paise >= 0),
  reward_paise integer not null default 0 check (reward_paise >= 0),
  wallet_used_paise integer not null default 0 check (wallet_used_paise >= 0),
  unique (customer_id, request_id)
);
create index web_order_benefits_referrer on public.web_order_benefits (referrer_id);

alter table public.web_referral_settings enable row level security;
alter table public.web_referral_codes enable row level security;
alter table public.web_addons enable row level security;
alter table public.web_order_benefits enable row level security;
revoke all on public.web_referral_settings, public.web_referral_codes, public.web_addons, public.web_order_benefits from public, anon, authenticated;
grant select, update on public.web_referral_settings to service_role;
grant select, insert on public.web_referral_codes to service_role;
grant select, insert, update on public.web_addons to service_role;
grant select, insert on public.web_order_benefits to service_role;

-- Pending online checkouts hold wallet credit until the provider reports a terminal state.
-- Cancelled COD orders release credit. A paid online order keeps its debit until reconciled.
create function public.web_wallet_balance(customer uuid)
returns bigint language sql stable set search_path = '' as $$
  select coalesce(sum(
    case when b.referrer_id = customer and o.payment_status in ('cod','paid')
      and o.order_status <> 'cancelled' then b.reward_paise else 0 end
    - case when b.customer_id = customer and (
      o.payment_status in ('pending','paid') or (o.payment_status = 'cod' and o.order_status <> 'cancelled')
    ) then b.wallet_used_paise else 0 end
  ), 0)::bigint
  from public.web_order_benefits b join public.orders o on o.id = b.order_id
  where b.referrer_id = customer or b.customer_id = customer
$$;

create function public.web_referral_offer(customer uuid, entered_code text)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  offer public.web_referral_settings%rowtype;
  owner_id uuid;
begin
  select * into offer from public.web_referral_settings where id;
  if not offer.enabled then raise exception 'Referral codes are currently unavailable'; end if;
  select user_id into owner_id from public.web_referral_codes where code = entered_code;
  if owner_id is null then raise exception 'Invalid referral code'; end if;
  if owner_id = customer then raise exception 'You cannot use your own referral code'; end if;
  if exists (select 1 from public.orders where user_id = customer and payment_status in ('cod','paid')) then
    raise exception 'Referral codes are available on your first order only';
  end if;
  if exists (
    select 1 from public.orders
    where user_id = customer and payment_status = 'pending' and starts_with(razorpay_order_id, 'cf_')
  ) then raise exception 'Finish or let your pending payment expire before using a referral'; end if;
  return jsonb_build_object('owner_id', owner_id, 'discount_paise', offer.discount_paise, 'reward_paise', offer.reward_paise);
end
$$;

-- Serializes checkout for each customer, including simultaneous tabs. All money and
-- benefit records for a checkout commit in the same transaction as the order.
create function public.web_create_order(
  draft jsonb, request_id uuid, add_on_quantities jsonb, referral_code text,
  use_wallet boolean, expected_paise integer, subtotal_paise integer
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  customer uuid := (draft->>'user_id')::uuid;
  saved public.orders%rowtype;
  extra public.web_addons%rowtype;
  selection record;
  quantity integer;
  extras jsonb := '[]';
  offer jsonb;
  referral_discount integer := 0;
  wallet_debit integer := 0;
  base_amount integer := round((draft->>'total_amount')::numeric * 100);
  amount integer := base_amount;
begin
  if customer is null or request_id is null or expected_paise is null
    or draft->>'payment_status' not in ('cod', 'pending') then raise exception 'Invalid checkout'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(customer::text, 73612));
  select o.* into saved from public.web_order_benefits b join public.orders o on o.id = b.order_id
  where b.customer_id = customer and b.request_id = web_create_order.request_id;
  if found then
    if saved.razorpay_order_id is distinct from draft->>'razorpay_order_id' then
      raise exception 'Payment session changed. Start checkout again.';
    end if;
    return to_jsonb(saved) || jsonb_build_object('duplicate', true);
  end if;

  for selection in select key, value from jsonb_each_text(add_on_quantities) order by key loop
    quantity := selection.value::integer;
    select * into extra from public.web_addons where id = selection.key::uuid and active for share;
    if not found or quantity < 1 or quantity > extra.max_quantity then
      raise exception 'An add-on changed. Review your cart before ordering.';
    end if;
    amount := amount + extra.price_paise * quantity;
    extras := extras || jsonb_build_array(jsonb_build_object(
      'productId', 'addon-' || extra.id, 'name', extra.name, 'quantity', quantity,
      'pricePerKg', extra.price_paise / 100.0, 'addOn', true
    ));
  end loop;
  if referral_code is not null then
    offer := public.web_referral_offer(customer, referral_code);
    referral_discount := least((offer->>'discount_paise')::integer, subtotal_paise, greatest(0, amount - 100));
    if referral_discount <= 0 then raise exception 'This cart does not qualify for a referral discount'; end if;
    amount := amount - referral_discount;
  end if;
  if use_wallet then
    wallet_debit := least(greatest(0, public.web_wallet_balance(customer)), greatest(0, amount - 100));
    amount := amount - wallet_debit;
  end if;
  if draft->>'payment_status' = 'pending' and not starts_with(coalesce(draft->>'razorpay_order_id', ''), 'cf_') then
    raise exception 'A valid payment session is required';
  end if;
  if amount <> expected_paise then raise exception 'Your order total changed. Review your cart before paying.'; end if;

  insert into public.orders (user_id, items, total_amount, payment_status, order_status, delivery_address,
    notes, customer_phone, customer_name, razorpay_order_id)
  values (customer, (draft->'items') || extras, amount / 100.0, draft->>'payment_status', 'placed',
    draft->'delivery_address', draft->>'notes', draft->>'customer_phone', draft->>'customer_name',
    draft->>'razorpay_order_id')
  returning * into saved;

  insert into public.web_order_benefits
    (order_id, request_id, customer_id, gateway_order_id, referrer_id, referral_code, referral_discount_paise, reward_paise, wallet_used_paise)
  values (saved.id, request_id, customer, saved.razorpay_order_id, (offer->>'owner_id')::uuid, referral_code,
    referral_discount, coalesce((offer->>'reward_paise')::integer, 0), wallet_debit);
  return to_jsonb(saved);
end
$$;

-- Existing order writers share the same per-customer lock as the referral checkout.
-- While a first-order referral is pending, a second checkout must wait for that payment.
create schema if not exists web_commerce_private;
revoke all on schema web_commerce_private from public, anon, authenticated;
create function web_commerce_private.guard_first_referral_order()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.user_id is null then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text, 73612));
  if starts_with(new.razorpay_order_id, 'cf_') then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.razorpay_order_id, 73613));
    if exists (select 1 from public.orders where razorpay_order_id = new.razorpay_order_id) then
      raise exception 'That payment session is already in use';
    end if;
  end if;
  if exists (
    select 1 from public.web_order_benefits b join public.orders o on o.id = b.order_id
    where b.customer_id = new.user_id and b.referrer_id is not null and o.payment_status = 'pending'
  ) then raise exception 'Finish or let your pending referral payment expire before ordering again'; end if;
  return new;
end
$$;
revoke all on function web_commerce_private.guard_first_referral_order() from public, anon, authenticated;
create trigger web_guard_first_referral_order before insert on public.orders
  for each row execute function web_commerce_private.guard_first_referral_order();

revoke all on function public.web_wallet_balance(uuid), public.web_referral_offer(uuid,text),
  public.web_create_order(jsonb,uuid,jsonb,text,boolean,integer,integer) from public, anon, authenticated;
grant execute on function public.web_wallet_balance(uuid), public.web_referral_offer(uuid,text),
  public.web_create_order(jsonb,uuid,jsonb,text,boolean,integer,integer) to service_role;

commit;
