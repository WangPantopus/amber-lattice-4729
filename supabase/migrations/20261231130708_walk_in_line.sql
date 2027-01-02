-- The walk-in line of a shop: who is waiting at the door, in order. They stand in the waiting list's own table.
-- Backwards compatible: yes. Two nullable columns without a default, one partial index and one new function. No row is changed. The server that runs now never sets the columns or calls the function; where it reads whole rows, both columns are null.
--   SchedulingWaitlist.line_at    the place in the line (moved back by "Skip"). Null: an ordinary waiting-list request.
--   BookingPage.walk_in_line      for each place of the business, today's settings: closed for today, and the wait the shop set.
-- A person's row ends by itself: desired_to is the end of the line's day. A booking made from the line has the row's
-- id, and never the name. The row is deleted after that end (jobs/sweepOverdueInvoices.js).
begin;
set local lock_timeout = '5s';

alter table public."SchedulingWaitlist" add column if not exists line_at timestamptz;
comment on column public."SchedulingWaitlist".line_at is 'Place in a shop''s walk-in line; null for an ordinary waiting-list request.';
create index if not exists "SchedulingWaitlist_line" on public."SchedulingWaitlist" (owner_id, line_at) where line_at is not null and status = 'waiting';

alter table public."BookingPage" add column if not exists walk_in_line jsonb;
comment on column public."BookingPage".walk_in_line is 'The walk-in line''s settings of one day, by place: {"<location id>": {"day", "closed", "wait_min"}}. Another day''s count for nothing.';

-- Changes only what it is given, so closing the line and changing the wait at the same moment both stay.
create or replace function public.set_walk_in_line(p_page_id uuid, p_place text, p_day text, p_patch jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  update public."BookingPage" as page
     set walk_in_line = coalesce(page.walk_in_line, '{}'::jsonb) || jsonb_build_object(p_place,
           case when page.walk_in_line #>> array[p_place, 'day'] = p_day then page.walk_in_line -> p_place
                else jsonb_build_object('day', p_day) end || p_patch)
   where page.id = p_page_id
  returning page.walk_in_line;
$$;
revoke all on function public.set_walk_in_line(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.set_walk_in_line(uuid, text, text, jsonb) to service_role;

commit;
