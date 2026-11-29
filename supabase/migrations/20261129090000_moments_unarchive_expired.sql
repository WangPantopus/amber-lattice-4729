-- Backwards compatible: yes. No table, column, function or policy changes. Rows of Moments that the hourly archive
-- job archived are set back to what a Moment is written with; the deployed server reads a Moment's end from its own
-- end time on every read (momentStore.hasEnded), so an ended Moment reads as ended either way.
--
-- Moments the hourly post archive job ended (backend/jobs/autoArchivePosts.js, step 2) come back.
--
-- That job archived every story whose time had run out, Moments included. A Moment ends by its own end time on
-- every read (momentStore.hasEnded), so archiving added nothing for the ones that end, and it took away the ones
-- that are meant to stay: My Atlas, "Keep this?", sealed Moments, retakes, pinboards and the sky strip all read
-- `archived_at IS NULL`. The job no longer touches Moments; this undoes what it did to them.
--
-- Only `archive_reason = 'expired'` on a row with `post_metadata.moment`: a Moment its author deleted
-- ('manual') or a moderator removed ('moderation') stays archived. The job also gave an open row
-- `resolution = 'expired'` and `state = 'archived'`; those go back to what a Moment is written with.

BEGIN;
SET LOCAL lock_timeout = '5s';

UPDATE public."Post"
SET is_archived = false,
    archived_at = NULL,
    archive_reason = NULL,
    resolution = CASE WHEN resolution = 'expired' THEN NULL ELSE resolution END,
    state = CASE WHEN state = 'archived' THEN 'open' ELSE state END
WHERE is_story = true
  AND archive_reason = 'expired'
  AND post_metadata -> 'moment' IS NOT NULL
  AND jsonb_typeof(post_metadata -> 'moment') = 'object';

COMMIT;
