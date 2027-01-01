-- A business booking must still fit the crew's calendar when it takes the time.
-- Backwards compatible: yes. No change to existing rows or to the booking API.
-- Requires crew_day_busy (20261229401020). To roll back, drop booking_crew_day_time
-- on public."Booking", then drop function public.booking_guard_crew_day().
begin;
set local lock_timeout = '5s';

create function public.booking_guard_crew_day() returns trigger
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.owner_type <> 'business' or new.status not in ('pending', 'confirmed') then
    return null;
  end if;

  -- An existing hold already takes the time. Confirming it in place is safe even
  -- when a day has since opened with its capacity reduced by that very hold.
  if tg_op = 'UPDATE' and old.status in ('pending', 'confirmed') and
     (old.owner_type, old.owner_id, old.host_user_id, old.start_at, old.end_at,
      old.buffer_before_min, old.buffer_after_min, old.guard_start, old.guard_end)
     is not distinct from
     (new.owner_type, new.owner_id, new.host_user_id, new.start_at, new.end_at,
      new.buffer_before_min, new.buffer_after_min, new.guard_start, new.guard_end) then
    return null;
  end if;

  -- ON DELETE SET NULL: a host's account was deleted. The appointment stands where it
  -- was, and a day that opened since then must not keep that account from going.
  if tg_op = 'UPDATE' and old.host_user_id is not null and new.host_user_id is null
     and not exists (select from public."User" u where u.id = old.host_user_id)
     and (old.owner_type, old.owner_id, old.status, old.start_at, old.end_at,
          old.buffer_before_min, old.buffer_after_min, old.guard_start, old.guard_end)
       is not distinct from
         (new.owner_type, new.owner_id, new.status, new.start_at, new.end_at,
          new.buffer_before_min, new.buffer_after_min, new.guard_start, new.guard_end) then
    return null;
  end if;

  -- booking_guard_range_trg computes these before the write. Never accept a
  -- direct change to the bounds that could hide part of an appointment.
  if new.buffer_before_min < 0 or new.buffer_after_min < 0
     or new.guard_start is distinct from new.start_at - make_interval(mins => new.buffer_before_min)
     or new.guard_end is distinct from new.end_at + make_interval(mins => new.buffer_after_min) then
    raise exception 'Invalid booking interval' using errcode = '23514';
  end if;

  -- Also lock for services without linked units. After waiting, take a fresh
  -- snapshot in a separate statement. Never lock a day or visit row here.
  -- Older bookings used the business itself for a host, so check the whole team.
  perform pg_advisory_xact_lock(hashtextextended('booking-selection:' || new.owner_id, 0));
  if public.crew_day_busy(new.owner_id, new.guard_start, new.guard_end, nullif(new.host_user_id, new.owner_id)) then
    raise exception 'Booking_no_overlap: time unavailable' using errcode = '23P01';
  end if;
  return null;
end;
$$;
revoke all on function public.booking_guard_crew_day() from public, anon, authenticated, service_role;

-- AFTER, alongside booking_business_resources. A conflict rolls back this
-- write and its unit claims together, including a failed move or reassignment.
create trigger booking_crew_day_time
  after insert or update of owner_type, owner_id, status, host_user_id, start_at, end_at,
    buffer_before_min, buffer_after_min, guard_start, guard_end on public."Booking"
  for each row execute function public.booking_guard_crew_day();
commit;
