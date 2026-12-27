BEGIN;

-- Backwards compatible: yes. A Support Train can be reported, and Pantopus can take it down (Admin > Reports), as an item for sale can
-- (20261229210000). Such a report is one about its organizer that names the train, as a review's is one about its writer
-- (UserReport.review_id). When the train is deleted the report stays, as one about its organizer.
-- Nothing is reported or taken down by this step; the released apps read a train that was taken down as one that has ended.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."UserReport" ADD COLUMN IF NOT EXISTS support_train_id uuid REFERENCES public."SupportTrain"(id) ON DELETE SET NULL;
COMMENT ON COLUMN public."UserReport".support_train_id IS 'The Support Train this report is about; reported_user_id is its organizer.';
-- One open report for each person and train; the foreign key's own lookups use it too.
CREATE UNIQUE INDEX IF NOT EXISTS user_report_one_open_per_train ON public."UserReport" (support_train_id, reported_by)
 WHERE support_train_id IS NOT NULL AND status IN ('pending', 'reviewed');
CREATE INDEX IF NOT EXISTS user_report_support_train ON public."UserReport" (support_train_id) WHERE support_train_id IS NOT NULL;

ALTER TABLE public."SupportTrain" ADD COLUMN IF NOT EXISTS taken_down_at timestamptz;
COMMENT ON COLUMN public."SupportTrain".taken_down_at IS 'When a Pantopus admin took it down after a report; only its organizers, its recipient and whoever signed up still see it.';

NOTIFY pgrst, 'reload schema';
COMMIT;
