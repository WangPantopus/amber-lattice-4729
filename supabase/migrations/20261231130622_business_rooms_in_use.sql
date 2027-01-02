-- Rooms, chairs and equipment a business can really use. Functions only.
-- Backwards compatible: yes. No row is changed, and no business has a list yet. A
-- service without one is booked as before, and lists made per person ("hosts") keep
-- their rules. An older server offers no times for a service that says what it "needs".
-- Requires 20261229401010 and 20261229401080.
--
-- "BusinessPrivate".booking_resources:
--   things    { id: { name, kind, location_id } }              what the business calls it
--   units     { id: { thing, n, kind, location_id, enabled } } three chairs are three units
--   services  { service: { location_id, needs: [{ thing, count }] } }
begin;
set local lock_timeout = '5s';

-- What a service needs, for the free times and for the booking itself.
create or replace function public.business_booking_options(p_business_id uuid, p_event_type_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog, pg_temp as $$
declare
  config jsonb;
  rules jsonb;
  event public."EventType"%rowtype;
  first_owner uuid;
  bundles jsonb;
  team uuid[];
  needs jsonb;
begin
  select b.booking_resources into config from public."BusinessPrivate" b where b.business_user_id = p_business_id;
  rules := config->'services'->p_event_type_id::text;
  if rules is null then return null; end if;
  -- What the service needs, each thing with how many of it. Whoever does the service
  -- needs the same, so somebody who joins the team isn't left out. Length, gaps and
  -- whether new bookings are open are the booking's business, not the room's.
  if rules ? 'needs' then
    select e.* into event from public."EventType" e
      join public."BusinessLocation" l on l.id::text = rules->>'location_id' and l.business_user_id = e.owner_id and l.is_active
      where e.id = p_event_type_id and e.owner_type = 'business' and e.owner_id = p_business_id
        and (e.location_id is null or e.location_id = l.id)
        and e.assignment_mode in ('one_on_one','round_robin','collective');
    if not found or jsonb_typeof(rules->'needs') is distinct from 'array' then return '{}'::jsonb; end if;
    select jsonb_agg(jsonb_build_object('count',n.count,'units',n.units) order by n.ord) into needs from (
      select want.ord, (want.need->>'count')::int as count, coalesce((
        select jsonb_agg(u.key order by (u.value->>'n')::int, u.key) from jsonb_each(config->'units') u
        where u.value->>'thing' = want.need->>'thing' and u.value->'enabled' = 'true'::jsonb
          and u.value->>'location_id' = rules->>'location_id'), '[]'::jsonb) as units
      from jsonb_array_elements(rules->'needs') with ordinality want(need, ord)
    ) n;
    if needs is null or exists (select from jsonb_array_elements(needs) n
        where coalesce((n->>'count')::int,0) < 1 or jsonb_array_length(n->'units') < (n->>'count')::int) then
      return '{}'::jsonb;
    end if;
    if event.assignment_mode = 'collective' then
      select t.user_id into first_owner from public."BusinessTeam" t where t.business_user_id = p_business_id
        and t.is_active and t.role_base = 'owner' order by t.created_at, t.user_id limit 1;
      select array_agg(distinct case when a.subject_id = p_business_id then first_owner else a.subject_id end) into team
        from public."EventTypeAssignee" a where a.event_type_id = event.id and a.is_active;
      return jsonb_build_object('needs',needs,'team',coalesce(to_jsonb(team),'[]'::jsonb));
    end if;
    return jsonb_build_object('needs',needs);
  end if;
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

-- Saving the list. Whether the visits still fit is decided below, once the list is written.
create or replace function public.guard_business_booking_resources() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  config jsonb;
  prior jsonb;
  business uuid;
  service_key text;
begin
  if tg_op <> 'DELETE' then
    config := new.booking_resources;
    business := new.business_user_id;
  end if;
  if tg_op <> 'INSERT' then
    prior := old.booking_resources;
    business := old.business_user_id;
    if tg_op = 'UPDATE' and old.business_user_id <> new.business_user_id and prior is not null then
      raise exception 'Cannot transfer linked resources' using errcode = '23514';
    end if;
  end if;
  -- The account itself is being deleted. Its services and appointments go with it.
  if tg_op = 'DELETE' and not exists (select from public."User" u where u.id = old.business_user_id) then
    return old;
  end if;
  if prior is not distinct from config then return coalesce(new,old); end if;
  if config is not null and (jsonb_typeof(config->'services') is distinct from 'object'
                     or jsonb_typeof(config->'units') is distinct from 'object') then
    raise exception 'Invalid resource definitions' using errcode = '23514';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('booking-resources:' || business, 0));
  for service_key in
    select jsonb_object_keys(prior->'services') union select jsonb_object_keys(config->'services')
    order by 1
  loop
    if service_key::uuid::text <> service_key or
       (config->'services' ? service_key and not exists (
          select from public."EventType" e where e.id = service_key::uuid
            and e.owner_type = 'business' and e.owner_id = business
       )) then
      raise exception 'Invalid resource service' using errcode = '23514';
    end if;
    -- Lists made per person: no visit is given a room, or loses one, by a change of the list.
    if (coalesce(prior->'services'->service_key ? 'hosts',false) or coalesce(config->'services'->service_key ? 'hosts',false))
       and coalesce(prior->'services'->service_key ? 'hosts',false) <> coalesce(config->'services'->service_key ? 'hosts',false)
       and exists (select from public."Booking" b where b.event_type_id = service_key::uuid
                   and b.status in ('pending','confirmed')) then
      raise exception 'Resolve active appointments before changing resource links' using errcode = '23514';
    end if;
  end loop;
  return coalesce(new,old);
end $$;
revoke all on function public.guard_business_booking_resources() from public, anon, authenticated, service_role;

-- The visits to come, once the list is written. All of it, or the list isn't saved:
--   one that needs nothing now    its visits let go of what they held
--   a service that needs other
--   things than it did            its visits get those instead, first come first
--   a unit that left the list     its visits go to another free one of the same thing
-- A visit that doesn't fit is named in the error's detail (ids, the business's own).
-- New bookings wait for the lock the guard took, and then read the new list.
create function public.settle_business_booking_resources() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  config jsonb;
  prior jsonb;
  business uuid;
  held record;
  visit record;
  need jsonb;
  options jsonb;
  part uuid[];
  selected uuid[];
  next_unit uuid;
  missed uuid[] := '{}';
begin
  if tg_op <> 'DELETE' then config := new.booking_resources; business := new.business_user_id; end if;
  if tg_op <> 'INSERT' then prior := old.booking_resources; business := old.business_user_id; end if;
  if prior is not distinct from config
     or (tg_op = 'DELETE' and not exists (select from public."User" u where u.id = old.business_user_id)) then
    return null;
  end if;

  for held in
    select c.id from public."BusinessResourceClaim" c
      join public."Booking" b on b.id = c.booking_id
      where c.business_id = business and c.released_at is null
        and prior->'services'->(b.event_type_id::text) ? 'needs'
        and (not coalesce(config->'services' ? b.event_type_id::text, false)
          or (c.guard_end > transaction_timestamp()
            and config->'services'->(b.event_type_id::text) is distinct from prior->'services'->(b.event_type_id::text)))
  loop
    update public."BusinessResourceClaim" set released_at = transaction_timestamp() where id = held.id;
  end loop;

  for held in
    select c.id, c.booking_id, c.unit_id, c.guard_start, c.guard_end, prior->'units'->(c.unit_id::text)->>'thing' as thing
      from public."BusinessResourceClaim" c
      where c.business_id = business and c.released_at is null and c.guard_end > transaction_timestamp()
        and prior->'units' ? c.unit_id::text
        and (config->'units'->(c.unit_id::text)->'enabled' is distinct from 'true'::jsonb
          or config->'units'->(c.unit_id::text)->>'location_id' is distinct from prior->'units'->(c.unit_id::text)->>'location_id')
      order by c.guard_start, c.id
  loop
    next_unit := null;
    if held.booking_id is not null and held.thing is not null then
      select u.key::uuid into next_unit from jsonb_each(config->'units') u
        where u.value->>'thing' = held.thing and u.value->'enabled' = 'true'::jsonb
          and u.value->>'location_id' = prior->'units'->(held.unit_id::text)->>'location_id'
          and not exists (select from public."BusinessResourceClaim" c where c.business_id = business
            and c.released_at is null and c.unit_id = u.key::uuid
            and c.guard_start < held.guard_end and c.guard_end > held.guard_start)
        order by (u.value->>'n')::int, u.key limit 1;
    end if;
    if next_unit is null then
      missed := missed || coalesce(held.booking_id, held.id);
    else
      delete from public."BusinessResourceClaim" c
        where c.booking_id = held.booking_id and c.unit_id = next_unit and c.released_at is not null;
      update public."BusinessResourceClaim" set unit_id = next_unit where id = held.id;
    end if;
  end loop;
  if cardinality(missed) > 0 then
    raise exception 'RESOURCE_IN_USE' using errcode = '23514', detail = array_to_string(missed[1:20], ',');
  end if;

  -- Somebody canceling or moving one of these at this moment goes first; the list is then saved again.
  for visit in
    select b.id, b.event_type_id, b.guard_start, b.guard_end from public."Booking" b
      where b.owner_type = 'business' and b.owner_id = business and b.cohost_of_booking_id is null
        and b.status in ('pending','confirmed') and b.guard_end > transaction_timestamp()
        and config->'services'->(b.event_type_id::text) ? 'needs'
        and config->'services'->(b.event_type_id::text) is distinct from prior->'services'->(b.event_type_id::text)
      order by b.guard_start, b.id for share nowait
  loop
    options := public.business_booking_options(business, visit.event_type_id);
    selected := '{}';
    for need in select value from jsonb_array_elements(coalesce(options->'needs','[]'::jsonb)) loop
      part := array(select u::uuid from jsonb_array_elements_text(need->'units') with ordinality free(u, ord)
        where not u::uuid = any(selected) and not exists (
          select from public."BusinessResourceClaim" c where c.business_id = business and c.released_at is null
            and c.booking_id is distinct from visit.id and c.unit_id = u::uuid
            and c.guard_start < visit.guard_end and c.guard_end > visit.guard_start)
        order by ord limit (need->>'count')::int);
      if cardinality(part) < (need->>'count')::int then selected := null; exit; end if;
      selected := selected || part;
    end loop;
    if coalesce(cardinality(selected),0) = 0 then
      missed := missed || visit.id;
    else
      insert into public."BusinessResourceClaim" as c (booking_id,unit_id,business_id,guard_start,guard_end)
        select visit.id, u, business, visit.guard_start, visit.guard_end from unnest(selected) u order by u
        on conflict (booking_id,unit_id) do update set
          guard_start = excluded.guard_start, guard_end = excluded.guard_end, released_at = null;
    end if;
  end loop;
  if cardinality(missed) > 0 then
    raise exception 'RESOURCE_VISITS_CROSS' using errcode = '23514', detail = array_to_string(missed[1:20], ',');
  end if;
  return null;
end $$;
revoke all on function public.settle_business_booking_resources() from public, anon, authenticated, service_role;
-- Never called for a business without a list, nor when anything else of this record is saved.
create trigger business_resource_visits_added after insert on public."BusinessPrivate" for each row
  when (new.booking_resources is not null) execute function public.settle_business_booking_resources();
create trigger business_resource_visits after update of booking_resources on public."BusinessPrivate" for each row
  when (old.booking_resources is distinct from new.booking_resources) execute function public.settle_business_booking_resources();
create trigger business_resource_visits_gone after delete on public."BusinessPrivate" for each row
  when (old.booking_resources is not null) execute function public.settle_business_booking_resources();

-- As in 20261229401080, and: a visit in place keeps its room; what a service needs is
-- taken from whatever is free, one unit per count.
create or replace function public.claim_business_booking_resources() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  business uuid;
  options jsonb;
  selected uuid[];
  previous uuid[];
  required_hosts uuid[];
  need jsonb;
  part uuid[];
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
          -- Somebody already on the visit stays on it when it is confirmed, also after the team changed.
          and (new.status not in ('pending','confirmed') or
            (tg_op = 'UPDATE' and old.status in ('pending','confirmed')
             and (old.cohost_of_booking_id,old.host_user_id,old.guard_start,old.guard_end)
               is not distinct from (new.cohost_of_booking_id,new.host_user_id,new.guard_start,new.guard_end)) or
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
  -- A yes, or another person at the same time: the visit keeps what it holds. Only a new
  -- time asks for a room again. The older per-person lists are still read below.
  if tg_op = 'UPDATE' and previous is not null
     and (old.start_at,old.end_at,old.guard_start,old.guard_end,old.buffer_before_min,old.buffer_after_min,
          old.enforce_exclusive,old.cohost_of_booking_id,old.resource_id)
       is not distinct from
         (new.start_at,new.end_at,new.guard_start,new.guard_end,new.buffer_before_min,new.buffer_after_min,
          new.enforce_exclusive,new.cohost_of_booking_id,new.resource_id)
     and new.host_user_id is not null
     and exists (select from public."BusinessPrivate" p where p.business_user_id = new.owner_id
       and p.booking_resources->'services'->(new.event_type_id::text) ? 'needs') then
    update public."Booking" set status = new.status, updated_at = transaction_timestamp()
      where cohost_of_booking_id = new.id and status in ('pending','confirmed') and status <> new.status;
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
  -- A visit that is over, and never had a room, doesn't ask for one now.
  if previous is null and options ? 'needs' and new.guard_end <= transaction_timestamp() then return new; end if;
  if options is null or new.owner_type <> 'business' or new.owner_id <> business
     or new.cohost_of_booking_id is not null or new.resource_id is not null
     or new.enforce_exclusive is not true or new.host_user_id is null
     or (not options ? 'needs' and (new.buffer_before_min is distinct from (options->>'before')::int
       or new.buffer_after_min is distinct from (options->>'after')::int))
     or new.guard_start is distinct from new.start_at - make_interval(mins => new.buffer_before_min)
     or new.guard_end is distinct from new.end_at + make_interval(mins => new.buffer_after_min)
     or (not options ? 'needs' and not exists (select from jsonb_array_elements_text(options->'durations') d(mins)
                    where new.end_at - new.start_at = make_interval(mins => d.mins::int))) then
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

  if options ? 'needs' then
    selected := '{}';
    for need in select value from jsonb_array_elements(options->'needs') loop
      part := array(select u::uuid from jsonb_array_elements_text(need->'units') with ordinality free(u, ord)
        where not u::uuid = any(selected) and not exists (
          select from public."BusinessResourceClaim" c where c.business_id = business and c.released_at is null
            and c.booking_id is distinct from new.id and c.unit_id = u::uuid
            and c.guard_start < new.guard_end and c.guard_end > new.guard_start)
        order by ord limit (need->>'count')::int);
      if cardinality(part) < (need->>'count')::int then
        raise exception 'Service resources unavailable' using errcode = '23P01';
      end if;
      selected := selected || part;
    end loop;
  else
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
  end if;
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

commit;
