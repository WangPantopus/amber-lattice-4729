-- Backwards compatible: yes. No backfill. Requires the business resource
-- ledger (1010) and the two calendar guards (1020, 1030). A collective
-- service remains request-only unless its private rules explicitly set
-- collective to true and name the exact team with a common unit bundle.
-- A booking owns the room once. Its cohosts only reserve staff time.
begin;
set local lock_timeout = '5s';

create or replace function public.business_booking_options(p_business_id uuid, p_event_type_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog, pg_temp as $$
declare
  config jsonb;
  rules jsonb;
  event public."EventType"%rowtype;
  first_owner uuid;
  bundles jsonb;
  team uuid[];
begin
  select b.booking_resources into config from public."BusinessPrivate" b where b.business_user_id = p_business_id;
  rules := config->'services'->p_event_type_id::text;
  if rules is null then return null; end if;
  select e.* into event from public."EventType" e
    join public."BusinessLocation" l on l.id = e.location_id and l.business_user_id = e.owner_id and l.is_active
    where e.id = p_event_type_id and e.owner_type = 'business' and e.owner_id = p_business_id and e.is_active
      and e.buffer_before_min >= 0 and e.buffer_after_min >= 0
      and e.location_id::text = rules->>'location_id' and e.assignment_mode in ('one_on_one','round_robin','collective');
  if not found or jsonb_typeof(rules->'hosts') is distinct from 'object' then return '{}'::jsonb; end if;
  select t.user_id into first_owner from public."BusinessTeam" t where t.business_user_id = p_business_id
    and t.is_active and t.role_base = 'owner' order by t.created_at, t.user_id limit 1;

  -- Only explicitly configured teams may share units. No substitutions if
  -- the people assigned to the service changed since the owner reviewed it.
  if event.assignment_mode = 'collective' then
    if rules->'collective' is distinct from 'true'::jsonb then return '{}'::jsonb; end if;
    select array_agg(h order by h) into team from (
      select case when a.subject_id = p_business_id then first_owner else a.subject_id end h
        from public."EventTypeAssignee" a where a.event_type_id = event.id and a.is_active
    ) members;
    if coalesce(cardinality(team),0) < 2 or team is distinct from
        array(select key::uuid from jsonb_object_keys(rules->'hosts') key order by key::uuid)
      then return '{}'::jsonb; end if;
  elsif rules ? 'collective' then
    return '{}'::jsonb;
  end if;

  with assigned as (
    select case when a.subject_id = p_business_id then first_owner else a.subject_id end as host
    from public."EventTypeAssignee" a where a.event_type_id = event.id and a.is_active
  ), candidates as (
    select t.user_id as host, choice.ids, choice.ord
    from public."BusinessTeam" t
    cross join lateral jsonb_array_elements(rules->'hosts'->t.user_id::text)
      with ordinality as choice(ids, ord)
    where t.business_user_id = p_business_id and t.is_active and t.role_base <> 'viewer'
      and (t.user_id in (select host from assigned)
           or (t.user_id = first_owner and not exists (select from assigned)))
  ), valid as (
    select c.host, c.ord, array_agg(u.id::uuid order by u.id) as units
    from candidates c cross join lateral jsonb_array_elements_text(c.ids) as u(id)
    group by c.host, c.ord
    having count(*) = count(distinct u.id) and bool_and(coalesce(
      u.id = u.id::uuid::text and config->'units'->u.id->'enabled' = 'true'::jsonb
      and config->'units'->u.id->>'location_id' = event.location_id::text
      and config->'units'->u.id->>'kind' in ('room','chair','bay','equipment','vehicle'),false))
  )
  select jsonb_agg(jsonb_build_object('host',host,'units',units) order by host,ord) into bundles from valid v
  where team is null or (select count(distinct a.host) from valid a where a.units = v.units) = cardinality(team);
  if team is not null then
    return jsonb_build_object('bundles',coalesce(bundles,'[]'::jsonb),'team',team,
      'before',event.buffer_before_min,'after',event.buffer_after_min,'durations',event.durations);
  end if;
  return jsonb_build_object('bundles',coalesce(bundles,'[]'::jsonb),
    'before',event.buffer_before_min,'after',event.buffer_after_min,'durations',event.durations);
exception when data_exception then
  return '{}'::jsonb;
end $$;
revoke all on function public.business_booking_options(uuid,uuid) from public, anon, authenticated;
grant execute on function public.business_booking_options(uuid,uuid) to service_role;

-- Moving a linked team updates the cohosts inside the primary's AFTER
-- trigger, by then holding booking-selection. Take all staff locks first
-- in the same order as insertTeam, including when the lead sorts last.
create function public.booking_lock_linked_team() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  member_id uuid;
begin
  if not exists (select from public."BusinessResourceClaim" c
      where c.booking_id = old.id and c.released_at is null)
    or not exists (select from public."Booking" b where b.cohost_of_booking_id = old.id) then
    return new;
  end if;

  -- A previous writer may still be syncing copies in a separate request.
  -- Never wait for its row while it can be waiting for a staff lock.
  begin
    perform from public."Booking" b where b.cohost_of_booking_id = old.id
      order by b.id for update nowait;
  exception when lock_not_available then
    raise exception 'Service resources unavailable' using errcode = '23P01';
  end;
  for member_id in
    select new.host_user_id
    union
    select b.host_user_id from public."Booking" b where b.cohost_of_booking_id = old.id
      and b.status in ('pending','confirmed')
    order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended('booking-host:' || member_id, 0));
  end loop;
  return new;
end $$;
revoke all on function public.booking_lock_linked_team() from public, anon, authenticated, service_role;
-- Runs before booking_guard_staff_trg and booking_guard_time_trg.
create trigger booking_guard_linked_team before update of status,start_at,end_at,buffer_before_min,buffer_after_min
  on public."Booking" for each row
  when (old.owner_type = 'business' and old.cohost_of_booking_id is null
        and new.status in ('pending','confirmed'))
  execute function public.booking_lock_linked_team();

-- All writers pass this guard, including older clients and moves. The existing
-- Booking exclusion already owns staff conflicts. One transaction reserves all
-- the physical units or rolls the entire booking change back.
create or replace function public.claim_business_booking_resources() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  business uuid;
  options jsonb;
  selected uuid[];
  previous uuid[];
  required_hosts uuid[];
begin
  if tg_op = 'UPDATE' then
    select array_agg(c.unit_id order by c.unit_id) into previous
      from public."BusinessResourceClaim" c where c.booking_id = old.id and c.released_at is null;
    if previous is not null and (old.event_type_id,old.owner_id,old.owner_type)
         is distinct from (new.event_type_id,new.owner_id,new.owner_type) then
      raise exception 'Cannot transfer a linked appointment' using errcode = '23514';
    end if;
  end if;
  -- ON DELETE SET NULL: the account of a host, or of a person on the team, was deleted.
  -- Nothing else moved, so the appointment keeps its units until the business decides.
  if tg_op = 'UPDATE' and old.host_user_id is not null and new.host_user_id is null
     and new.status in ('pending','confirmed')
     and not exists (select from public."User" u where u.id = old.host_user_id)
     and (old.event_type_id,old.owner_id,old.owner_type,old.status,old.start_at,old.end_at,old.guard_start,old.guard_end,
          old.buffer_before_min,old.buffer_after_min,old.enforce_exclusive,old.cohost_of_booking_id,old.resource_id)
       is not distinct from
         (new.event_type_id,new.owner_id,new.owner_type,new.status,new.start_at,new.end_at,new.guard_start,new.guard_end,
          new.buffer_before_min,new.buffer_after_min,new.enforce_exclusive,new.cohost_of_booking_id,new.resource_id) then
    return new;
  end if;
  -- One primary owns the units. A cohost blocks only that person's time.
  -- A multi-row INSERT is visible in full when its AFTER triggers run.
  if new.cohost_of_booking_id is not null or (tg_op = 'UPDATE' and old.cohost_of_booking_id is not null) then
    if previous is not null then
      raise exception 'Cannot transfer a linked appointment' using errcode = '23514';
    end if;
    if tg_op = 'UPDATE' and old.cohost_of_booking_id is not null
       and (old.cohost_of_booking_id, old.host_user_id, old.event_type_id, old.owner_id)
           is distinct from (new.cohost_of_booking_id,new.host_user_id,new.event_type_id,new.owner_id)
       and exists (select from public."BusinessResourceClaim" c
         where c.booking_id = old.cohost_of_booking_id and c.released_at is null) then
      raise exception 'Service resources unavailable' using errcode = '23P01';
    end if;
    if exists (
      select from public."Booking" p join public."BusinessPrivate" b on b.business_user_id = p.owner_id
      where p.id = new.cohost_of_booking_id and p.owner_type = 'business'
        and b.booking_resources->'services' ? p.event_type_id::text
    ) then
      if not exists (
        select from public."Booking" p
        where p.id = new.cohost_of_booking_id and p.cohost_of_booking_id is null
          and (p.owner_type,p.owner_id,p.event_type_id,p.status,p.start_at,p.end_at,p.guard_start,p.guard_end,
               p.buffer_before_min,p.buffer_after_min,p.enforce_exclusive)
            is not distinct from
              (new.owner_type,new.owner_id,new.event_type_id,new.status,new.start_at,new.end_at,new.guard_start,new.guard_end,
               new.buffer_before_min,new.buffer_after_min,new.enforce_exclusive)
          and new.resource_id is null
          and (new.status not in ('pending','confirmed') or
            (public.business_booking_options(p.owner_id,p.event_type_id)->'team') ? new.host_user_id::text)
      ) or exists (
        select from public."Booking" other
        where (other.cohost_of_booking_id = new.cohost_of_booking_id or other.id = new.cohost_of_booking_id)
          and other.id <> new.id and other.host_user_id = new.host_user_id
      ) then
        raise exception 'Service resources unavailable' using errcode = '23P01';
      end if;
      return new;
    end if;
  end if;

  if new.status not in ('pending','confirmed') then
    if previous is not null then
      update public."Booking" set status = new.status, updated_at = transaction_timestamp()
        where cohost_of_booking_id = new.id and status in ('pending','confirmed');
      update public."BusinessResourceClaim" set released_at = transaction_timestamp()
        where booking_id = new.id and released_at is null;
    end if;
    return new;
  end if;
  select e.owner_id into business from public."EventType" e
    where e.id = new.event_type_id and e.owner_type = 'business';
  if business is not null then
    perform pg_advisory_xact_lock_shared(hashtextextended('booking-resources:' || business, 0));
    -- Serialize selection for this business so a waiter can use the next free bundle.
    if exists (select from public."BusinessPrivate" p where p.business_user_id = business
               and p.booking_resources->'services' ? new.event_type_id::text) then
      perform pg_advisory_xact_lock(hashtextextended('booking-selection:' || business, 0));
      perform from public."EventType" e where e.id = new.event_type_id for share;
      perform from public."BusinessLocation" l join public."EventType" e on e.location_id = l.id
        where e.id = new.event_type_id for share of l;
      perform from public."BusinessTeam" t where t.business_user_id = business order by t.user_id for share;
      perform from public."EventTypeAssignee" a where a.event_type_id = new.event_type_id order by a.id for share;
      options := public.business_booking_options(business,new.event_type_id);
    end if;
  end if;
  if options is null and previous is null then return new; end if;
  if options is null or new.owner_type <> 'business' or new.owner_id <> business
     or new.cohost_of_booking_id is not null or new.resource_id is not null
     or new.enforce_exclusive is not true or new.host_user_id is null
     or new.buffer_before_min is distinct from (options->>'before')::int
     or new.buffer_after_min is distinct from (options->>'after')::int
     or new.guard_start is distinct from new.start_at - make_interval(mins => new.buffer_before_min)
     or new.guard_end is distinct from new.end_at + make_interval(mins => new.buffer_after_min)
     or not exists (select from jsonb_array_elements_text(options->'durations') d(mins)
                    where new.end_at - new.start_at = make_interval(mins => d.mins::int)) then
    raise exception 'Service resources unavailable' using errcode = '23P01';
  end if;

  if options ? 'team' then
    required_hosts := array(select h::uuid from jsonb_array_elements_text(options->'team') h order by h::uuid);
    if tg_op = 'UPDATE' and previous is not null then
      update public."Booking" set start_at = new.start_at, end_at = new.end_at, status = new.status,
        buffer_before_min = new.buffer_before_min, buffer_after_min = new.buffer_after_min,
        updated_at = transaction_timestamp()
      where cohost_of_booking_id = new.id and status in ('pending','confirmed')
        and (start_at,end_at,status,buffer_before_min,buffer_after_min)
          is distinct from (new.start_at,new.end_at,new.status,new.buffer_before_min,new.buffer_after_min);
    end if;
    if required_hosts is distinct from array(
      select b.host_user_id from public."Booking" b
        where (b.id = new.id or b.cohost_of_booking_id = new.id)
          and (b.owner_type,b.owner_id,b.event_type_id,b.status,b.guard_start,b.guard_end,b.enforce_exclusive)
            is not distinct from (new.owner_type,new.owner_id,new.event_type_id,new.status,new.guard_start,new.guard_end,true)
        order by b.host_user_id
    ) then
      raise exception 'Service resources unavailable' using errcode = '23P01';
    end if;
  elsif exists (select from public."Booking" b where b.cohost_of_booking_id = new.id) then
    raise exception 'Service resources unavailable' using errcode = '23P01';
  end if;

  with alternatives as (
    select array(select u::uuid from jsonb_array_elements_text(bundle->'units') u) as ids, ord
    from jsonb_array_elements(options->'bundles') with ordinality b(bundle,ord)
    where bundle->>'host' = new.host_user_id::text
  )
  select a.ids into selected from alternatives a where cardinality(a.ids) > 0 and not exists (
    select from public."BusinessResourceClaim" c where c.business_id = business and c.released_at is null
      and c.booking_id is distinct from new.id and c.unit_id = any(a.ids)
      and c.guard_start < new.guard_end and c.guard_end > new.guard_start
  ) order by (a.ids = previous) desc, a.ord limit 1;
  if selected is null then
    raise exception 'Service resources unavailable' using errcode = '23P01';
  end if;

  update public."BusinessResourceClaim" set released_at = transaction_timestamp()
    where booking_id = new.id and released_at is null and not (unit_id = any(selected));
  insert into public."BusinessResourceClaim" as c (booking_id,unit_id,business_id,guard_start,guard_end)
    select new.id, u, business, new.guard_start, new.guard_end from unnest(selected) u order by u
    on conflict (booking_id,unit_id) do update set
      guard_start = excluded.guard_start, guard_end = excluded.guard_end, released_at = null
      where (c.guard_start,c.guard_end) is distinct from (excluded.guard_start,excluded.guard_end)
         or c.released_at is not null;
  return new;
end $$;
revoke all on function public.claim_business_booking_resources() from public, anon, authenticated, service_role;

-- Deleting a primary cascades normally. A single person cannot be removed
-- independently while that appointment still holds the shared room.
create function public.guard_linked_cohost_delete() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select from public."Booking" p join public."BusinessResourceClaim" c on c.booking_id = p.id
       where p.id = old.cohost_of_booking_id and c.released_at is null) then
    raise exception 'Service resources unavailable' using errcode = '23P01';
  end if;
  return null;
end $$;
revoke all on function public.guard_linked_cohost_delete() from public, anon, authenticated, service_role;
create trigger booking_keep_linked_cohost after delete on public."Booking"
  for each row when (old.cohost_of_booking_id is not null)
  execute function public.guard_linked_cohost_delete();

commit;
