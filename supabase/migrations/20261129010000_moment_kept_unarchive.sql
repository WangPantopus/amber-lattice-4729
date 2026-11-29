-- Backwards compatible: yes. Data only, no table or column change; the deployed apps answer an ended Moment the same
-- whether it is archived or not (never listed, 410 by id), and only rows carrying this build's marks change.
-- Pulse, reinvented: bring back the Moments the hourly archive job (backend/jobs/autoArchivePosts.js, step 2) archived
-- although this build keeps them after their end: My Atlas's private copy of a Moment posted with the switch on
-- (`post_metadata.moment.kept`) and a Moment kept as a post that stays (`post_metadata.moment.kept_post_at`; CONTRACT
-- 6d, 6e). The job no longer archives them (same pull request).
--
-- Data only, no schema change. Only rows the job itself archived (`archive_reason = 'expired'`): an author's Delete
-- (`'manual'`) and moderation (`moderation_state`) are left exactly as they are. The job also set `resolution` to
-- 'expired' and `state` to 'archived' on these rows; both go back to what a Moment row holds ('open', no resolution).
-- Safe to run twice: a second run finds nothing to change.
--
-- A Moment without either mark (every Moment posted with the switch off, so every Moment of a person the switch was
-- never on for) is not touched and stays archived as today. Today's reads answer an ended Moment the same whether it
-- is archived or not (it is never listed, and `GET /api/moments/:id` answers 410), so a reader with the switch off
-- and the 2.1.6 apps see nothing change.

SET lock_timeout = '5s';

UPDATE "Post"
SET archived_at = NULL,
    is_archived = FALSE,
    archive_reason = NULL,
    resolution = CASE WHEN resolution = 'expired' THEN NULL ELSE resolution END,
    state = CASE WHEN state = 'archived' THEN 'open' ELSE state END
WHERE is_story = TRUE
  AND archived_at IS NOT NULL
  AND archive_reason = 'expired'
  AND post_metadata ? 'moment'
  AND (post_metadata -> 'moment' ->> 'kept' = 'true' OR post_metadata -> 'moment' ? 'kept_post_at');
