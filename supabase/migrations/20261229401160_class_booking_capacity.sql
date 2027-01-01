-- Backwards compatible: yes. Existing booking writers handle 23P01 and
-- GROUP_SLOT_FULL. No new table, column, or change to an existing reservation.
begin;
set local lock_timeout = '5s';

create or replace function public.booking_enforce_group_cap() returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  seats integer;
  occupied_from timestamptz;
  occupied_until timestamptz;
  taken bigint;
  incompatible boolean;
begin
  if new.event_type_id is null or new.status not in ('pending', 'confirmed') then
    return new;
  end if;

  -- Confirmation and a new instructor occupy no new time. Seats are handed
  -- over one by one: the class is mixed until the last one follows, and no
  -- new seat can join it before. The staff guards still check that person's
  -- own calendar. An instructor's account can also be deleted: ON DELETE
  -- SET NULL leaves a seat nobody can share until somebody takes it over.
  if tg_op = 'UPDATE' and old.status in ('pending', 'confirmed')
    and (old.event_type_id, old.start_at, old.end_at, old.buffer_before_min,
         old.buffer_after_min, old.enforce_exclusive, old.cohost_of_booking_id)
      is not distinct from
        (new.event_type_id, new.start_at, new.end_at, new.buffer_before_min,
         new.buffer_after_min, new.enforce_exclusive, new.cohost_of_booking_id) then
    return new;
  end if;

  -- Keep the class settings stable. The resource check after a write
  -- also uses FOR SHARE, so neither check waits on the other's row lock.
  select e.seat_cap into seats from public."EventType" e
    where e.id = new.event_type_id and e.assignment_mode = 'group'
    for share;
  if not found then
    if not new.enforce_exclusive then
      raise exception 'Booking_no_overlap: class changed' using errcode = '23P01';
    end if;
    return new;
  end if;

  -- A fixed transaction snapshot cannot see a reservation made by a
  -- writer we waited for. In that case, decline the change.
  if current_setting('transaction_isolation') in ('repeatable read', 'serializable')
    or new.host_user_id is null or new.cohost_of_booking_id is not null
    or (tg_op = 'INSERT' and seats = 1 and not new.enforce_exclusive)
    or new.buffer_before_min < 0 or new.buffer_after_min < 0 then
    raise exception 'Booking_no_overlap: class changed' using errcode = '23P01';
  end if;

  -- Classes can overlap through their buffers even with different starts
  -- and instructors. Lock the whole class before the staff triggers run.
  perform pg_advisory_xact_lock(hashtextextended('booking-class:' || new.event_type_id, 0));

  -- booking_guard_range_trg runs next, so NEW.guard_* may still describe
  -- the original visit. Re-read the destination after any wait above.
  occupied_from := new.start_at - make_interval(mins => new.buffer_before_min);
  occupied_until := new.end_at + make_interval(mins => new.buffer_after_min);
  select count(*), bool_or((
    not new.enforce_exclusive and not b.enforce_exclusive
    and b.cohost_of_booking_id is null and b.host_user_id = new.host_user_id
    and b.start_at = new.start_at and b.end_at = new.end_at
  ) is not true) into taken, incompatible
  from public."Booking" b
  where b.event_type_id = new.event_type_id and b.id <> new.id
    and b.status in ('pending', 'confirmed')
    -- The original guard columns are nullable. Read the actual interval
    -- with its saved buffers, just as the booking calendar does.
    and b.start_at - make_interval(mins => greatest(0, b.buffer_before_min)) < occupied_until
    and b.end_at + make_interval(mins => greatest(0, b.buffer_after_min)) > occupied_from;

  if incompatible then
    raise exception 'Booking_no_overlap: class changed' using errcode = '23P01';
  end if;
  if taken >= seats then
    raise exception 'GROUP_SLOT_FULL' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.booking_enforce_group_cap() from public, anon, authenticated;

create or replace trigger booking_group_cap_trg
  before insert or update of event_type_id, host_user_id, status, start_at, end_at,
    buffer_before_min, buffer_after_min, enforce_exclusive, cohost_of_booking_id
  on public."Booking" for each row execute function public.booking_enforce_group_cap();
commit;
