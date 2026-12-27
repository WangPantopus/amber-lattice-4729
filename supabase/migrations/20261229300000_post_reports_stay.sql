BEGIN;

-- Backwards compatible: yes. A report about a post or a reply stays when that is deleted: until now it went with it, so whoever was reported could
-- empty the admin's list (reports about items for sale: 20261229290000). The report keeps what it was about, as it was when it was reported: the title,
-- the first of its words, and its writer. Of one under a made-up name it keeps the name that was shown, never whose name it is; the record of who
-- wrote it is deleted with the post, as before.
--
-- post_id and comment_id stay as they are, without a foreign key: what is a report on a post and what one on a reply is told by comment_id everywhere,
-- so it can't be emptied, and all reports about one deleted post still belong together.
--
-- When an account is deleted, the reports about its posts and replies go with it: by writer_id, and for a made-up name in pen_name_owner_removed
-- below. The database fills everything in, so the server that runs now does too.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."PostReport" ADD COLUMN IF NOT EXISTS writer_id uuid REFERENCES public."User"(id) ON DELETE CASCADE,
 ADD COLUMN IF NOT EXISTS made_up_name text, ADD COLUMN IF NOT EXISTS reported_title text, ADD COLUMN IF NOT EXISTS reported_words text;
COMMENT ON COLUMN public."PostReport".writer_id IS 'Who wrote the reported post or reply under their own name; empty for one under a made-up name.';
COMMENT ON COLUMN public."PostReport".made_up_name IS 'The made-up name it was shown under when it was reported. Who is behind it is never kept here.';
COMMENT ON COLUMN public."PostReport".reported_title IS 'The post''s title when it was reported.';
COMMENT ON COLUMN public."PostReport".reported_words IS 'The beginning of the post''s or reply''s words when it was reported.';
COMMENT ON COLUMN public."PostReport".post_id IS 'The post; it may be deleted since.';
COMMENT ON COLUMN public."PostReport".comment_id IS 'The reply, for a report on a reply; it may be deleted since.';
CREATE INDEX IF NOT EXISTS post_report_writer ON public."PostReport" (writer_id) WHERE writer_id IS NOT NULL;

UPDATE public."PostReport" r SET writer_id = CASE WHEN p.identity_context_type IS DISTINCT FROM 'pen_name' THEN p.user_id END,
 made_up_name = (SELECT a.display_name FROM public."AudienceIdentity" a WHERE p.identity_context_type = 'pen_name' AND a.id = p.identity_context_id),
 reported_title = p.title, reported_words = left(p.content, 500)
FROM public."Post" p WHERE r.comment_id IS NULL AND p.id = r.post_id AND r.writer_id IS NULL AND r.made_up_name IS NULL;
UPDATE public."PostReport" r SET writer_id = CASE WHEN c.identity_context_type IS DISTINCT FROM 'pen_name' THEN c.user_id END,
 made_up_name = (SELECT a.display_name FROM public."AudienceIdentity" a WHERE c.identity_context_type = 'pen_name' AND a.id = c.identity_context_id),
 reported_words = left(c.comment, 500)
FROM public."PostComment" c WHERE c.id = r.comment_id AND r.writer_id IS NULL AND r.made_up_name IS NULL;

ALTER TABLE public."PostReport" DROP CONSTRAINT IF EXISTS "PostReport_post_id_fkey";
ALTER TABLE public."PostReport" DROP CONSTRAINT IF EXISTS "PostReport_comment_id_fkey";

-- A report is made about something that is there, and says itself what.
CREATE OR REPLACE FUNCTION public.post_report_says_what() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE shown_as uuid;
BEGIN
 IF NEW.comment_id IS NULL THEN
  SELECT CASE WHEN p.identity_context_type IS DISTINCT FROM 'pen_name' THEN p.user_id END,
   CASE WHEN p.identity_context_type = 'pen_name' THEN p.identity_context_id END, p.title, left(p.content, 500)
   INTO NEW.writer_id, shown_as, NEW.reported_title, NEW.reported_words FROM "Post" p WHERE p.id = NEW.post_id;
 ELSE
  SELECT CASE WHEN c.identity_context_type IS DISTINCT FROM 'pen_name' THEN c.user_id END,
   CASE WHEN c.identity_context_type = 'pen_name' THEN c.identity_context_id END, NULL, left(c.comment, 500)
   INTO NEW.writer_id, shown_as, NEW.reported_title, NEW.reported_words FROM "PostComment" c WHERE c.id = NEW.comment_id AND c.post_id = NEW.post_id;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'A report needs a post or reply that exists.' USING ERRCODE = '23503'; END IF;
 NEW.made_up_name := (SELECT a.display_name FROM "AudienceIdentity" a WHERE a.id = shown_as);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.post_report_says_what() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS post_report_says_what ON public."PostReport";
CREATE TRIGGER post_report_says_what BEFORE INSERT ON public."PostReport" FOR EACH ROW EXECUTE FUNCTION public.post_report_says_what();

-- As in 20261125083000, and when the account is gone, the reports about them go too. What is asked is whether the account is still there, not whether
-- the post or reply is: a reply may have gone long before, with the post or the reply above it that somebody else deleted. A writer who deletes one
-- post or reply is still there, so its reports stay.
CREATE OR REPLACE FUNCTION public.pen_name_owner_removed() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE account_gone boolean := NOT EXISTS (SELECT 1 FROM public."User" WHERE id = OLD.owner_user_id);
BEGIN
  IF OLD.content_kind = 'post' THEN
    DELETE FROM public."Post" WHERE id = OLD.content_id AND identity_context_type = 'pen_name';
    IF account_gone THEN DELETE FROM public."PostReport" WHERE post_id = OLD.content_id AND comment_id IS NULL; END IF;
  ELSIF OLD.content_kind = 'comment' THEN
    UPDATE public."PostComment"
    SET comment = '', is_deleted = true, is_edited = false, edited_at = NULL,
        mentioned_business_ids = '{}'::uuid[], like_count = 0,
        moderation_state = 'live', moderation_rule = NULL
    WHERE id = OLD.content_id AND identity_context_type = 'pen_name';
    IF account_gone THEN DELETE FROM public."PostReport" WHERE comment_id = OLD.content_id; END IF;
  ELSIF OLD.content_kind = 'pen_name' THEN
    UPDATE public."AudienceIdentity" SET status = 'disabled', retired_at = COALESCE(retired_at, now())
    WHERE id = OLD.content_id AND kind = 'pen_name';
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.pen_name_owner_removed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pen_name_owner_removed() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
