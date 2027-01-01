-- Backwards compatible: yes. Existing services have no links and retain their current behavior.
-- Install before the slot filter. Keep resource configuration off until the
-- private business endpoints use explicit response fields.
--
-- Resource definitions stay in the business's private record. A service links to
-- one location and lists complete alternatives per qualified host, for example
-- hosts[host_id] = [[chair_a, dryer], [chair_b, dryer]]. No client selects units.
begin;
set local lock_timeout = '5s';

alter table public."BusinessPrivate" add column booking_resources jsonb;

create table public."BusinessResourceClaim" (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid references public."Booking"(id) on delete cascade,
  crew_day_id uuid references public."CrewDay"(id) on delete cascade,
  unit_id uuid not null,
  business_id uuid not null references public."User"(id) on delete cascade,
  guard_start timestamptz not null,
  guard_end timestamptz not null,
  released_at timestamptz,
  -- An appointment holds each unit once. A route can hold it for several
  -- separate intervals. Both owners compete for the same buffered capacity.
  check (num_nonnulls(booking_id, crew_day_id) = 1),
  unique (booking_id, unit_id),
  unique (crew_day_id, unit_id, guard_start),
  check (guard_end > guard_start),
  constraint business_unit_available exclude using gist (
    business_id with =, unit_id with =, tstzrange(guard_start, guard_end, '[)') with &&
  ) where (released_at is null)
);
create index business_resource_calendar on public."BusinessResourceClaim" (business_id, released_at, guard_end);
alter table public."BusinessResourceClaim" enable row level security;
revoke all on public."BusinessResourceClaim" from public, anon, authenticated, service_role;
grant select on public."BusinessResourceClaim" to service_role;

-- Changing the set of linked services needs a clean boundary. Do not silently
-- convert a live unreserved booking, detach a service, or drop active claims.
create function public.guard_business_booking_resources() returns trigger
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
    if coalesce(prior->'services' ? service_key,false) <> coalesce(config->'services' ? service_key,false)
       and exists (select from public."Booking" b where b.event_type_id = service_key::uuid
                   and b.status in ('pending','confirmed')) then
      raise exception 'Resolve active appointments before changing resource links' using errcode = '23514';
    end if;
  end loop;
  return coalesce(new,old);
end $$;
revoke all on function public.guard_business_booking_resources() from public, anon, authenticated, service_role;
create trigger business_resource_links before insert or update of booking_resources, business_user_id or delete
on public."BusinessPrivate" for each row execute function public.guard_business_booking_resources();

-- Shared by private availability reads and final allocation. SQL NULL is an
-- ordinary service. A linked service with no valid bundle is request-only.
create function public.business_booking_options(p_business_id uuid, p_event_type_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog, pg_temp as $$
declare
  config jsonb;
  rules jsonb;
  event public."EventType"%rowtype;
  first_owner uuid;
  bundles jsonb;
begin
  select b.booking_resources into config from public."BusinessPrivate" b where b.business_user_id = p_business_id;
  rules := config->'services'->p_event_type_id::text;
  if rules is null then return null; end if;
  select e.* into event from public."EventType" e
    join public."BusinessLocation" l on l.id = e.location_id and l.business_user_id = e.owner_id and l.is_active
    where e.id = p_event_type_id and e.owner_type = 'business' and e.owner_id = p_business_id and e.is_active
      and e.buffer_before_min >= 0 and e.buffer_after_min >= 0
      and e.location_id::text = rules->>'location_id' and e.assignment_mode in ('one_on_one','round_robin');
  if not found or jsonb_typeof(rules->'hosts') is distinct from 'object' then return '{}'::jsonb; end if;
  select t.user_id into first_owner from public."BusinessTeam" t where t.business_user_id = p_business_id
    and t.is_active and t.role_base = 'owner' order by t.created_at, t.user_id limit 1;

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
  select jsonb_agg(jsonb_build_object('host',host,'units',units) order by host,ord) into bundles from valid;
  return jsonb_build_object('bundles',coalesce(bundles,'[]'::jsonb),
    'before',event.buffer_before_min,'after',event.buffer_after_min,'durations',event.durations);
exception when data_exception then
  return '{}'::jsonb;
end $$;
revoke all on function public.business_booking_options(uuid,uuid) from public, anon, authenticated;
grant execute on function public.business_booking_options(uuid,uuid) to service_role;

-- All writers pass this guard, including older clients and moves. The existing
-- Booking exclusion already owns staff conflicts. One transaction reserves all
-- the physical units or rolls the entire booking change back.
create function public.claim_business_booking_resources() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  business uuid;
  options jsonb;
  selected uuid[];
  previous uuid[];
begin
  if tg_op = 'UPDATE' then
    select array_agg(c.unit_id order by c.unit_id) into previous
      from public."BusinessResourceClaim" c where c.booking_id = old.id and c.released_at is null;
    if previous is not null and (old.event_type_id,old.owner_id,old.owner_type)
         is distinct from (new.event_type_id,new.owner_id,new.owner_type) then
      raise exception 'Cannot transfer a linked appointment' using errcode = '23514';
    end if;
  end if;
  -- ON DELETE SET NULL: a host's account was deleted. Nothing else moved, so the
  -- appointment keeps its units until the business chooses another host.
  if previous is not null and old.host_user_id is not null and new.host_user_id is null
     and new.status in ('pending','confirmed')
     and not exists (select from public."User" u where u.id = old.host_user_id)
     and (old.status,old.start_at,old.end_at,old.guard_start,old.guard_end,old.buffer_before_min,
          old.buffer_after_min,old.enforce_exclusive,old.cohost_of_booking_id,old.resource_id)
       is not distinct from
         (new.status,new.start_at,new.end_at,new.guard_start,new.guard_end,new.buffer_before_min,
          new.buffer_after_min,new.enforce_exclusive,new.cohost_of_booking_id,new.resource_id) then
    return new;
  end if;
  if new.status not in ('pending','confirmed') then
    if previous is not null then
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
create trigger booking_business_resources after insert or update of event_type_id,owner_type,owner_id,
  host_user_id,cohost_of_booking_id,resource_id,start_at,end_at,guard_start,guard_end,
  buffer_before_min,buffer_after_min,enforce_exclusive,status on public."Booking"
  for each row execute function public.claim_business_booking_resources();

commit;
