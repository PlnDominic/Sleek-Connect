-- Delivery is free: staff no longer manage delivery areas, zones or fees. Shoppers type their own area at checkout (already
-- the case), and every delivery option is priced at 0 so checkout can always total the order. place_order is unchanged:
-- it prices from these rows, so installed apps keep working.
update public.delivery_options set fee_ghs = 0, free_eligible = false;
update public.delivery_rates set fee_ghs = 0, is_available = true;
update public.store_settings set free_delivery_threshold_ghs = null;

-- Staff can still change a delivery option's name and estimates (days, cut-off), but not its fee.
create or replace function public.admin_save_delivery_option(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
begin
  perform public.require_staff(array['admin']::public.staff_role[]);
  select to_jsonb(o) into v_before from public.delivery_options o where o.id = p ->> 'id';
  if v_before is null then
    raise exception 'That delivery option no longer exists.' using errcode = '22023';
  end if;
  if coalesce(btrim(p ->> 'label'), '') = '' or length(p ->> 'label') > 40 then
    raise exception 'Enter a name for the option (up to 40 characters).' using errcode = '22023';
  end if;
  begin
    update public.delivery_options o
    set label = btrim(p ->> 'label'),
        days_min = nullif(btrim(p ->> 'days_min'), '')::smallint,
        days_max = nullif(btrim(p ->> 'days_max'), '')::smallint,
        cutoff_time = nullif(btrim(p ->> 'cutoff_time'), '')::time
    where o.id = p ->> 'id';
  exception
    when check_violation then
      raise exception 'Check the numbers: the longest estimate can''t be shorter than the shortest.' using errcode = '22023';
    when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
      raise exception 'Days must be numbers, and the cut-off a time like 14:00.' using errcode = '22023';
  end;
  perform public.audit('delivery.option_saved', 'delivery_option', p ->> 'id',
    jsonb_build_object('before', v_before, 'after', (select to_jsonb(o) from public.delivery_options o where o.id = p ->> 'id')));
end;
$$;

revoke all on function public.admin_save_delivery_option(jsonb) from public, anon;
grant execute on function public.admin_save_delivery_option(jsonb) to authenticated;
