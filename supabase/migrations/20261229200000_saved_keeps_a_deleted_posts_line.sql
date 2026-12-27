BEGIN;

-- Backwards compatible: yes. A saved post that its writer deletes keeps its line in Saved.
--
-- The line says "This post isn't available any more", as for a private or archived one (services/saved/savedList.js).
-- Until now the save went with the post. What stays is that this person saved something then: the link to the post is
-- emptied, and nothing of the post is kept. The link itself stays, since GET /api/posts/saved joins through it; a save
-- without a post is simply not in that answer. A server from before shows the line already, but can't take it off.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."PostSave" ALTER COLUMN post_id DROP NOT NULL;
ALTER TABLE public."PostSave" DROP CONSTRAINT IF EXISTS "PostSave_post_fk";
ALTER TABLE public."PostSave" ADD CONSTRAINT "PostSave_post_fk"
  FOREIGN KEY (post_id) REFERENCES public."Post"(id) ON DELETE SET NULL;

COMMENT ON COLUMN public."PostSave".post_id IS 'The post saved; null once that post is deleted.';

NOTIFY pgrst, 'reload schema';
COMMIT;
