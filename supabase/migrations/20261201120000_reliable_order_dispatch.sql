begin;

create index mobile_push_driver_dispatch_order on public.mobile_push_outbox(order_id)
where role = 'driver' and kind = 'driver_dispatch';

create function public.enqueue_initial_order_dispatch(order_row public.orders)
returns void language sql security definer set search_path = '' as $$
  insert into public.mobile_push_outbox
    (event_key, role, recipient_id, order_id, kind, title, body, expires_at)
  select
    'order:' || order_row.id || case when order_row.driver_id is null
      then ':available' else ':assigned:' || order_row.driver_id end,
    'driver', order_row.driver_id, order_row.id::text, 'driver_dispatch',
    case when order_row.driver_id is null then 'New fresh order' else 'New delivery assigned' end,
    'Open your delivery desk to review the order.', now() + interval '4 hours'
  where order_row.payment_status in ('cod', 'paid')
    and order_row.order_status in ('placed', 'packed')
    and not exists (
      select 1 from public.mobile_push_outbox q
      where q.order_id = order_row.id::text and q.role = 'driver' and q.kind = 'driver_dispatch'
    )
  on conflict (event_key) do nothing;
$$;
revoke all on function public.enqueue_initial_order_dispatch(public.orders) from public, anon, authenticated;

create function public.on_order_ready_for_dispatch()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  applied_coupon text := to_jsonb(NEW) ->> 'coupon_code';
begin
  if TG_OP = 'UPDATE' then
    if OLD.payment_status is not distinct from NEW.payment_status then
      return NEW;
    end if;

    if OLD.payment_status = 'pending' and NEW.payment_status = 'paid'
        and applied_coupon is not null and starts_with(NEW.razorpay_order_id, 'cf_') then
      -- Count this transition once, even if browser and webhook confirm together.
      insert into public.settings as tracker (key, value, updated_at)
      select 'coupon_usage_tracker', jsonb_build_object(applied_coupon || ':__total', 1), now()
      where exists (
        select 1 from public.settings s
        cross join lateral jsonb_array_elements(
          case when jsonb_typeof(s.value) = 'array' then s.value else '[]'::jsonb end
        ) coupon
        where s.key = 'coupons' and coupon ->> 'code' = applied_coupon
          and case when (coupon ->> 'max_uses_per_phone') ~ '^[0-9]+$'
            then (coupon ->> 'max_uses_per_phone')::numeric > 0 else false end
      )
      on conflict (key) do update
        set value = (case when jsonb_typeof(tracker.value) = 'object' then tracker.value else '{}'::jsonb end)
          || jsonb_build_object(applied_coupon || ':__total',
            case when (tracker.value ->> (applied_coupon || ':__total')) ~ '^[0-9]+$'
              then (tracker.value ->> (applied_coupon || ':__total'))::numeric + 1 else 1 end),
          updated_at = now();
    end if;
  end if;
  perform public.enqueue_initial_order_dispatch(NEW);
  return NEW;
end;
$$;
revoke all on function public.on_order_ready_for_dispatch() from public, anon, authenticated;

create trigger orders_enqueue_initial_dispatch
after insert or update of payment_status on public.orders
for each row execute function public.on_order_ready_for_dispatch();

create function public.repair_missing_order_dispatch()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  candidate public.orders;
  repaired integer := 0;
begin
  for candidate in
    select o.* from public.orders o
    where o.payment_status in ('cod', 'paid') and o.order_status in ('placed', 'packed')
      and not exists (
        select 1 from public.mobile_push_outbox q
        where q.order_id = o.id::text and q.role = 'driver' and q.kind = 'driver_dispatch'
      )
    order by o.created_at limit 25 for update of o skip locked
  loop
    perform public.enqueue_initial_order_dispatch(candidate);
    repaired := repaired + 1;
  end loop;
  return repaired;
end;
$$;
revoke all on function public.repair_missing_order_dispatch() from public, anon, authenticated;
grant execute on function public.repair_missing_order_dispatch() to service_role;

alter table public.orders add column cashfree_checked_at timestamptz;
create index orders_cashfree_pending_check on public.orders(cashfree_checked_at nulls first, created_at)
where payment_status = 'pending' and starts_with(razorpay_order_id, 'cf_');

create function public.claim_pending_cashfree_checks(batch_size integer)
returns setof text language sql security definer set search_path = '' as $$
  with candidates as (
    select id from public.orders
    where payment_status = 'pending' and starts_with(razorpay_order_id, 'cf_')
      and order_status <> 'cancelled' and created_at >= now() - interval '30 days'
      and (cashfree_checked_at is null or cashfree_checked_at < now() - interval '2 minutes')
    order by cashfree_checked_at nulls first, created_at
    limit least(greatest(batch_size, 1), 10)
    for update skip locked
  )
  update public.orders o set cashfree_checked_at = now() from candidates c
  where o.id = c.id returning o.razorpay_order_id;
$$;
revoke all on function public.claim_pending_cashfree_checks(integer) from public, anon, authenticated;
grant execute on function public.claim_pending_cashfree_checks(integer) to service_role;

commit;
