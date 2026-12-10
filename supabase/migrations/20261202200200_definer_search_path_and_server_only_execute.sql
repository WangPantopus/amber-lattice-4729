-- Backwards compatible: yes. Privileges and function settings only: no function body, signature, owner, table,
-- column, policy or row changes. The backend and the seeder call every function below through the server's own role
-- (service_role), which keeps EXECUTE on all of them, and the apps never call the Data API directly, so every request
-- answers as before, from the old backend and the new one alike.
--
-- 1. Each SECURITY DEFINER function in public runs with a fixed search_path that ends in pg_temp, so the names in its
--    body resolve only to the schemas listed, never to a session's temporary objects. Each function keeps the schemas
--    it resolves today, in the same order, with pg_temp added last: "public" becomes "public, pg_temp"; "pg_catalog,
--    public" becomes "pg_catalog, public, pg_temp"; "" (fully qualified bodies) becomes "pg_catalog, pg_temp"; and the
--    six that had none, which ran with the caller's path (the Data API's "public, extensions"), get
--    "public, extensions, pg_temp", as does find_nearest_activity_center, the one ordinary function the map uses
--    that had none.
-- 2. The functions below that no client role uses are executable only by the server: EXECUTE is revoked from PUBLIC,
--    anon and authenticated, and service_role keeps it. Client roles hold no table privileges in public (anon since
--    20260930181000, authenticated since 20260930182000), so these could not read or write anything for them; this
--    takes them off the Data API's RPC list for those roles. Trigger functions are included: a trigger runs its
--    function without checking EXECUTE, so they fire exactly as before. Left executable, unchanged: the reviewed
--    caller-bound helpers pinned in supabase/tests/client-rpc-surface.test.sql; the functions row-level-security
--    policies call (business_has_permission, can_proxy_post, can_view_mail, home_has_scoped_grant,
--    is_business_team_member) and is_friends, which can_proxy_post calls; and find_gigs_nearby and
--    get_gigs_by_distance, which backend code calls with the anon key.
-- 3. Functions made later by the migration role (postgres), in any schema, are executable only by postgres and
--    service_role until a migration grants more: the default privileges no longer give EXECUTE to PUBLIC, anon or
--    authenticated. SECURITY DEFINER functions are already revoked and granted explicitly
--    (scripts/db/check-migrations.cjs, since 20260930176000) and no client role calls an ordinary one; a function
--    meant for client roles (a new policy helper) needs an explicit GRANT.
-- 4. The seven views without it run with the querying role's rights (security_invoker). Only postgres and service_role
--    hold privileges on them; both bypass row-level security and can read every table and column the views read, and
--    none of those tables forces row-level security, so each view returns the same rows and columns as before.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. search_path on every SECURITY DEFINER function that lacked pg_temp last.
ALTER FUNCTION public.apply_home_role_preset(uuid, uuid, text, timestamptz, timestamptz) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.auto_archive_expired_posts() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.get_user_chat_rooms(uuid, integer) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.increment_unread_count(uuid, uuid) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.trim_recent_locations() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.update_user_rating() SET search_path = public, extensions, pg_temp;

ALTER FUNCTION public.clear_inactive_catalog_category_items() SET search_path = pg_catalog, pg_temp;
ALTER FUNCTION public.require_active_catalog_item_category() SET search_path = pg_catalog, pg_temp;

ALTER FUNCTION public.admit_one_card_per_morning() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.admit_personal_mail_unblocked() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.lock_personal_mail_pair(uuid, uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.personal_mail_contact_user(text) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.withdraw_mail_on_personal_block() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.withdraw_pending_personal_mail(uuid, uuid) SET search_path = pg_catalog, public, pg_temp;

ALTER FUNCTION public.enforce_local_profile_account_search_visibility() SET search_path = public, pg_temp;
ALTER FUNCTION public.enforce_post_comment_rate_limit() SET search_path = public, pg_temp;
ALTER FUNCTION public.get_seeder_tapering_metrics(float8, float8, integer) SET search_path = public, pg_temp;
ALTER FUNCTION public.mail_stamp_balance(uuid) SET search_path = public, pg_temp;
ALTER FUNCTION public.mail_stamp_card_accounting() SET search_path = public, pg_temp;
ALTER FUNCTION public.mail_stamp_purchase(uuid, text, text, text, integer, boolean) SET search_path = public, pg_temp;
ALTER FUNCTION public.plan_bring_swap(uuid, integer, jsonb) SET search_path = public, pg_temp;
ALTER FUNCTION public.plan_extra_swap(uuid, text, integer, jsonb) SET search_path = public, pg_temp;
ALTER FUNCTION public.plan_gift_draw(uuid, integer, jsonb, jsonb) SET search_path = public, pg_temp;
ALTER FUNCTION public.plan_gift_mine(uuid, text) SET search_path = public, pg_temp;
ALTER FUNCTION public.set_home_pickup_rules(text, jsonb) SET search_path = public, pg_temp;
ALTER FUNCTION public.sync_local_profile_search_visibility_from_privacy() SET search_path = public, pg_temp;

-- The map's nearest-content lookup (SECURITY INVOKER) had no search_path either.
ALTER FUNCTION public.find_nearest_activity_center(float8, float8, text) SET search_path = public, extensions, pg_temp;

-- 2. Server-only EXECUTE. Callable functions first, then trigger functions.
REVOKE EXECUTE ON FUNCTION
  public.add_chat_participant(uuid, uuid, varchar),
  public.batch_endorsement_counts(uuid[], uuid, integer),
  public.browse_listings_by_distance(float8, float8, float8, float8, float8, float8, text, text, boolean, boolean, text, numeric, numeric, text, boolean, text, timestamptz, float8, uuid, integer),
  public.bump_assignee_rotation(uuid, uuid),
  public.calculate_platform_fee(integer, numeric),
  public.calculate_stripe_fee(integer, varchar),
  public.can_upload_file(uuid, bigint),
  public.claim_inventory_slot(uuid, text, integer),
  public.cleanup_expired_typing(),
  public.cleanup_old_deleted_files(integer),
  public.compute_user_avg_rating(uuid),
  public.count_category_completions(uuid[], text),
  public.count_nearby_seeded_businesses(float8, float8, float8),
  public.count_neighbors_within(float8, float8, integer),
  public.create_business_full(text, text, text, text, text[], text, text, text, uuid, text, text, text, text, text, text, jsonb),
  public.create_business_transaction(text, text, text, text, text[], text, text, text, uuid),
  public.detect_trust_anomalies(timestamptz, timestamptz, integer, integer),
  public.find_businesses_in_bounds(float8, float8, float8, float8, text[], boolean, integer),
  public.find_businesses_nearby(float8, float8, integer, uuid, text[], numeric, integer, text[]),
  public.find_gigs_by_category_nearby(float8, float8, varchar, integer),
  public.find_gigs_in_bounds(float8, float8, float8, float8, varchar),
  public.find_gigs_in_bounds_v2(float8, float8, float8, float8, varchar, boolean, text, integer),
  public.find_gigs_nearby_v2(float8, float8, integer, text, numeric, numeric, text, text, integer, integer, boolean, varchar),
  public.find_listings_in_bounds(float8, float8, float8, float8, text, integer),
  public.find_listings_nearby(float8, float8, integer, integer, integer, text, numeric, numeric, boolean, text, text, text),
  public.find_listings_nearby_v2(float8, float8, integer, integer, integer, text, text, text, numeric, numeric, boolean, text, text, text, boolean, boolean),
  public.find_nearest_activity_center(float8, float8, text),
  public.get_building_trust_count(uuid, uuid, text),
  public.get_endorsement_count(uuid, uuid, integer, text),
  public.get_home_profile_with_media(uuid, varchar),
  public.get_listing_carousel(float8, float8, integer, text, integer),
  public.get_neighbor_trust_count(uuid, uuid, integer, text),
  public.get_or_create_home_chat(uuid),
  public.get_or_create_user_quota(uuid),
  public.get_room_previews(uuid[]),
  public.get_user_business_locations(uuid),
  public.get_user_earnings(uuid, timestamptz, timestamptz),
  public.get_user_home_locations(uuid),
  public.get_user_inbox(uuid, varchar, boolean, boolean, integer, integer),
  public.get_user_pending_earnings(uuid),
  public.get_user_profile_with_media(uuid),
  public.get_user_spending(uuid, timestamptz, timestamptz),
  public.get_user_storage_stats(uuid),
  public.get_user_stripe_account(uuid),
  public.get_user_total_earned(uuid),
  public.home_bill_geohash(public.geography, float8, float8),
  public.home_role_rank(public.home_role_base),
  public.identity_search_visibility_rank(text),
  public.list_support_trains_nearby(float8, float8, float8, integer),
  public.mark_messages_read(uuid, uuid),
  public.normalize_address_hash(text, text, text, text, text, text),
  public.pen_name_system_account(),
  public.release_inventory_slot(uuid, text),
  public.soft_delete_file(uuid, uuid),
  public.support_train_local_today(text),
  public.toggle_comment_like(uuid, uuid),
  public.toggle_post_like(uuid, uuid),
  public.update_user_profile_picture(uuid, uuid),
  public.enforce_local_profile_account_search_visibility(),
  public.retire_gig_completion_file_parent(),
  public.sync_local_profile_search_visibility_from_privacy(),
  public.trim_recent_locations(),
  public.update_user_rating(),
  public.admin_access_log_block_modify(),
  public.audience_identity_validate(),
  public.bind_gig_completion_files(),
  public.booking_enforce_daily_cap(),
  public.booking_enforce_group_cap(),
  public.booking_set_guard_range(),
  public.decrement_comment_count(),
  public.enforce_mail_update_columns(),
  public.increment_comment_count(),
  public.increment_file_access(),
  public.listing_set_location_geog(),
  public.post_set_location_geog(),
  public.protect_gig_completion_file(),
  public.public_persona_audience_handle_validate(),
  public.resource_predelete_cleanup(),
  public.set_updated_at(),
  public.sync_followers_count(),
  public.sync_home_issue_sensitive(),
  public.sync_post_comment_count(),
  public.sync_post_share_count(),
  public.touch_updated_at(),
  public.update_gig_share_count(),
  public.update_listing_share_count(),
  public.update_payment_timestamp(),
  public.update_post_not_helpful_count(),
  public.update_post_save_count(),
  public.update_quota_after_delete(),
  public.update_quota_after_upload()
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.add_chat_participant(uuid, uuid, varchar),
  public.batch_endorsement_counts(uuid[], uuid, integer),
  public.browse_listings_by_distance(float8, float8, float8, float8, float8, float8, text, text, boolean, boolean, text, numeric, numeric, text, boolean, text, timestamptz, float8, uuid, integer),
  public.bump_assignee_rotation(uuid, uuid),
  public.calculate_platform_fee(integer, numeric),
  public.calculate_stripe_fee(integer, varchar),
  public.can_upload_file(uuid, bigint),
  public.claim_inventory_slot(uuid, text, integer),
  public.cleanup_expired_typing(),
  public.cleanup_old_deleted_files(integer),
  public.compute_user_avg_rating(uuid),
  public.count_category_completions(uuid[], text),
  public.count_nearby_seeded_businesses(float8, float8, float8),
  public.count_neighbors_within(float8, float8, integer),
  public.create_business_full(text, text, text, text, text[], text, text, text, uuid, text, text, text, text, text, text, jsonb),
  public.create_business_transaction(text, text, text, text, text[], text, text, text, uuid),
  public.detect_trust_anomalies(timestamptz, timestamptz, integer, integer),
  public.find_businesses_in_bounds(float8, float8, float8, float8, text[], boolean, integer),
  public.find_businesses_nearby(float8, float8, integer, uuid, text[], numeric, integer, text[]),
  public.find_gigs_by_category_nearby(float8, float8, varchar, integer),
  public.find_gigs_in_bounds(float8, float8, float8, float8, varchar),
  public.find_gigs_in_bounds_v2(float8, float8, float8, float8, varchar, boolean, text, integer),
  public.find_gigs_nearby_v2(float8, float8, integer, text, numeric, numeric, text, text, integer, integer, boolean, varchar),
  public.find_listings_in_bounds(float8, float8, float8, float8, text, integer),
  public.find_listings_nearby(float8, float8, integer, integer, integer, text, numeric, numeric, boolean, text, text, text),
  public.find_listings_nearby_v2(float8, float8, integer, integer, integer, text, text, text, numeric, numeric, boolean, text, text, text, boolean, boolean),
  public.find_nearest_activity_center(float8, float8, text),
  public.get_building_trust_count(uuid, uuid, text),
  public.get_endorsement_count(uuid, uuid, integer, text),
  public.get_home_profile_with_media(uuid, varchar),
  public.get_listing_carousel(float8, float8, integer, text, integer),
  public.get_neighbor_trust_count(uuid, uuid, integer, text),
  public.get_or_create_home_chat(uuid),
  public.get_or_create_user_quota(uuid),
  public.get_room_previews(uuid[]),
  public.get_user_business_locations(uuid),
  public.get_user_earnings(uuid, timestamptz, timestamptz),
  public.get_user_home_locations(uuid),
  public.get_user_inbox(uuid, varchar, boolean, boolean, integer, integer),
  public.get_user_pending_earnings(uuid),
  public.get_user_profile_with_media(uuid),
  public.get_user_spending(uuid, timestamptz, timestamptz),
  public.get_user_storage_stats(uuid),
  public.get_user_stripe_account(uuid),
  public.get_user_total_earned(uuid),
  public.home_bill_geohash(public.geography, float8, float8),
  public.home_role_rank(public.home_role_base),
  public.identity_search_visibility_rank(text),
  public.list_support_trains_nearby(float8, float8, float8, integer),
  public.mark_messages_read(uuid, uuid),
  public.normalize_address_hash(text, text, text, text, text, text),
  public.pen_name_system_account(),
  public.release_inventory_slot(uuid, text),
  public.soft_delete_file(uuid, uuid),
  public.support_train_local_today(text),
  public.toggle_comment_like(uuid, uuid),
  public.toggle_post_like(uuid, uuid),
  public.update_user_profile_picture(uuid, uuid),
  public.enforce_local_profile_account_search_visibility(),
  public.retire_gig_completion_file_parent(),
  public.sync_local_profile_search_visibility_from_privacy(),
  public.trim_recent_locations(),
  public.update_user_rating(),
  public.admin_access_log_block_modify(),
  public.audience_identity_validate(),
  public.bind_gig_completion_files(),
  public.booking_enforce_daily_cap(),
  public.booking_enforce_group_cap(),
  public.booking_set_guard_range(),
  public.decrement_comment_count(),
  public.enforce_mail_update_columns(),
  public.increment_comment_count(),
  public.increment_file_access(),
  public.listing_set_location_geog(),
  public.post_set_location_geog(),
  public.protect_gig_completion_file(),
  public.public_persona_audience_handle_validate(),
  public.resource_predelete_cleanup(),
  public.set_updated_at(),
  public.sync_followers_count(),
  public.sync_home_issue_sensitive(),
  public.sync_post_comment_count(),
  public.sync_post_share_count(),
  public.touch_updated_at(),
  public.update_gig_share_count(),
  public.update_listing_share_count(),
  public.update_payment_timestamp(),
  public.update_post_not_helpful_count(),
  public.update_post_save_count(),
  public.update_quota_after_delete(),
  public.update_quota_after_upload()
TO service_role;

-- 3. Default privileges for functions the migration role makes later: postgres and service_role only, in every
--    schema (before, PUBLIC everywhere, plus anon, authenticated and service_role in public).
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO service_role;

-- 4. Views read with the querying role's rights.
ALTER VIEW public."GigPublic" SET (security_invoker = true);
ALTER VIEW public."MailAnalyticsSummary" SET (security_invoker = true);
ALTER VIEW public."PersonaFollow" SET (security_invoker = true);
ALTER VIEW public."PublicAudienceProfileView" SET (security_invoker = true);
ALTER VIEW public."PublicBroadcastMessageView" SET (security_invoker = true);
ALTER VIEW public."PublicLocalProfileView" SET (security_invoker = true);
ALTER VIEW public.active_sports_events SET (security_invoker = true);

COMMIT;
