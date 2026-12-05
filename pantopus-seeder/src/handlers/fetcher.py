"""Lambda handler for the content fetcher — pulls from RSS, APIs, and seasonal engine into the queue."""

from __future__ import annotations

import logging
import os
import random
from datetime import datetime, timedelta, timezone
from typing import Any

from src.config.constants import (
    QUEUE_PURGE_DAYS,
    QUEUE_STALE_HOURS,
    QUEUE_STALE_HOURS_BY_CATEGORY,
)
from src.config.region_registry import load_active_regions, load_sources_for_region
from src.config.secrets import get_secrets
from src.pipeline.dedup import compute_dedup_hash, find_duplicate_hashes
from src.pipeline.relevance_filter import AROUND_YOU_ONLY, calm_editorial_check, filter_item
from src.pipeline.topic_dedup import (
    find_duplicate_topic,
    load_recent_topics,
    normalize_title,
)
from src.sources.registry import get_sources_from_db
from src.utils.grafana_metrics import put_metric_data
from src.utils.run_metrics import publish_run_outcome, report_run
from src.utils.supabase_errors import is_unique_violation_error

# Configure logging for Lambda (root logger must be set to INFO)
logging.basicConfig(level=logging.INFO, force=True)
# httpx logs every request URL at INFO, and Supabase filters carry full user
# ids; keep them out of CloudWatch.
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("seeder.handlers.fetcher")

INSERT_BATCH_SIZE = 100
# A run stops starting regions this long before the Lambda's time limit, so it always finishes and reports (a timed-out
# run reports nothing and is retried twice from the start).
RUN_RESERVE_MS = 90_000
# Regions fetched after the local ones: each state's one capitol outlet (Around you tiers, 2026-12-03). Shuffled each
# run, so if a run ever runs short of time, a different few wait for the next run.
_LATER_TIERS = frozenset({"state"})
# News items are kept when a second outlet reports the same event (Around you clusters them into one story with both
# credited, AYM 2026-12-02); only one outlet re-titling its own story is a topic duplicate. Other categories keep the
# cross-source topic dedup.
_SAME_SOURCE_TOPIC_DEDUP_CATEGORIES = frozenset({"local_news", "community_resource", "safety"})
# Set once a database answers that seeder_content_queue has no published_at column yet (a Lambda deployed before the
# migration): the rest of the run inserts rows without it.
_queue_has_published_at = True


@report_run
def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    """Fetcher Lambda entry point. Triggered every 2 hours by EventBridge."""
    try:
        result = _run(event, context)
    except Exception:
        log.exception("Fetcher handler failed with unhandled exception")
        result = {"error": "unhandled_exception", "regions_processed": 0}
    publish_run_outcome(result, "total_errors")
    log.info("Run summary: %s", result)
    return result


def _run(event: dict[str, Any], context: Any) -> dict[str, Any]:
    """Core fetcher logic, separated for testability."""
    try:
        secrets = get_secrets()
    except Exception:
        log.exception("Failed to load or validate seeder secrets")
        return {"error": "secrets_load_failed", "regions_processed": 0}

    try:
        from supabase import create_client

        supabase = create_client(secrets.supabase_url, secrets.supabase_service_role_key)
    except Exception:
        log.exception("Failed to initialize Supabase client")
        return {"error": "supabase_init_failed", "regions_processed": 0}

    # Load regions dynamically from the database
    regions = load_active_regions(supabase)
    if not regions:
        log.warning("No active regions found in seeder_config")
        return {"error": "no_active_regions", "regions_processed": 0}

    # Run hygiene BEFORE fetching so a slow source or Lambda timeout never leaves
    # stale queued items or expired rows uncleaned.
    _run_queue_hygiene(supabase)

    grand_totals = {
        "regions_processed": 0,
        "total_queued": 0,
        "total_filtered": 0,
        "total_deduped": 0,
        "total_errors": 0,
    }

    # Each region's state, for the calm editorial policy's state angle (fail-open: no state, no state angle), and its
    # tier, for the order below.
    meta = _region_meta(supabase)
    states = {region: state for region, (state, _tier) in meta.items() if state}
    regions = _fetch_order(regions, meta)

    for index, region_cfg in enumerate(regions):
        if _out_of_time(context):
            grand_totals["regions_left"] = len(regions) - index
            log.warning(
                "Time limit near: %d of %d regions not fetched this run",
                len(regions) - index,
                len(regions),
            )
            break
        # Load sources for this region from the database
        source_configs = load_sources_for_region(supabase, region_cfg.region)
        sources = get_sources_from_db(
            source_configs,
            region_lat=region_cfg.lat,
            region_lng=region_cfg.lng,
        )

        stats = _process_region(region_cfg.region, sources, supabase, state=states.get(region_cfg.region))
        grand_totals["regions_processed"] += 1
        grand_totals["total_queued"] += stats["queued"]
        grand_totals["total_filtered"] += stats["filtered"]
        grand_totals["total_deduped"] += stats["deduped"]
        grand_totals["total_errors"] += stats["errors"]

    queue_depth = _get_queue_depth(supabase)
    grand_totals["queue_depth"] = queue_depth

    _publish_metric(queue_depth)

    return grand_totals


def _region_meta(supabase) -> dict[str, tuple[str | None, str | None]]:
    """region id -> (two-letter state, geo tier), from seeder_config. {} when it can't be read.

    A database from before the tiers has no geo_tier column: read the states alone.
    """
    for columns in ("region, state, geo_tier", "region, state"):
        try:
            result = supabase.table("seeder_config").select(columns).eq("active", True).execute()
            return {
                row["region"]: (
                    str(row["state"]).upper() if isinstance(row.get("state"), str) else None,
                    row.get("geo_tier") if isinstance(row.get("geo_tier"), str) else None,
                )
                for row in (result.data or [])
                if isinstance(row, dict) and row.get("region")
            }
        except Exception:  # noqa: BLE001 — the state angle and the order are niceties; the run goes on without them
            log.warning("Could not read the regions' %s", columns, exc_info=True)
    return {}


def _fetch_order(regions: list, meta: dict[str, tuple[str | None, str | None]]) -> list:
    """Local regions first, in their own order; then the state regions, shuffled."""
    later = [region for region in regions if meta.get(region.region, (None, None))[1] in _LATER_TIERS]
    if not later:
        return regions
    random.shuffle(later)
    later_ids = {region.region for region in later}
    return [region for region in regions if region.region not in later_ids] + later


def _out_of_time(context: Any) -> bool:
    """Whether the Lambda has too little time left to start another region."""
    remaining = getattr(context, "get_remaining_time_in_millis", None)
    if not callable(remaining):
        return False
    try:
        return remaining() < RUN_RESERVE_MS
    except Exception:  # noqa: BLE001 — no clock, no limit
        return False


def _process_region(region: str, sources, supabase, state: str | None = None) -> dict[str, int]:
    """Fetch, filter, batch-dedup, and bulk-enqueue content for one region."""
    stats = {"fetched": 0, "queued": 0, "filtered": 0, "deduped": 0, "errors": 0}

    # Load token sets of recent posted/queued items so we can reject retellings
    # of the same story even when the URL hash differs.  Loaded once per region
    # and extended in-memory as this pass queues new items.
    recent_topics = load_recent_topics(supabase, region)
    # Track dedup hashes already accepted for queuing in this run so two sources
    # cannot collide on idx_seeder_queue_dedup during bulk insert.
    seen_active_hashes: set[str] = set()

    for source in sources:
        try:
            items = source.fetch()
        except Exception:
            log.exception("Source %s failed during fetch", source.source_id)
            stats["errors"] += 1
            continue

        fetch_error = getattr(source, "last_fetch_error", None)
        if isinstance(fetch_error, str) and fetch_error:
            log.warning("Source %s completed with fetch error: %s", source.source_id, fetch_error)
            stats["errors"] += 1

        if not items:
            continue

        hashed_items: list[tuple[Any, str]] = []
        for item in items:
            stats["fetched"] += 1
            try:
                dedup_hash = compute_dedup_hash(item)
                hashed_items.append((item, dedup_hash))
            except Exception:
                log.exception(
                    "Failed to compute dedup hash for item '%s' from %s",
                    item.title[:60],
                    item.source_id,
                )
                stats["errors"] += 1

        if not hashed_items:
            continue

        # Batch duplicate check once per source (chunked .in_()) instead of per item.
        hashes_to_check = [h for _, h in hashed_items if h not in seen_active_hashes]
        existing_hashes = find_duplicate_hashes(hashes_to_check, supabase)

        rows_to_insert: list[dict[str, Any]] = []
        fetched_at = datetime.now(timezone.utc).isoformat()

        for item, dedup_hash in hashed_items:
            try:
                if dedup_hash in existing_hashes or dedup_hash in seen_active_hashes:
                    stats["deduped"] += 1
                    continue

                topic_match = find_duplicate_topic(
                    item.title,
                    recent_topics,
                    candidate_body=item.body,
                    candidate_source=item.source_id,
                    same_source_only=item.category in _SAME_SOURCE_TOPIC_DEDUP_CATEGORIES,
                )
                if topic_match is not None:
                    matched_id, score = topic_match
                    log.info(
                        "Topic dedup: skipping %r (matched %s, score=%.2f)",
                        item.title[:80],
                        matched_id,
                        score,
                    )
                    stats["deduped"] += 1
                    continue

                passed, reason = filter_item(item)

                row: dict[str, Any] = {
                    "source": item.source_id,
                    "source_url": item.source_url,
                    "raw_title": item.title,
                    "raw_body": item.body,
                    "region": item.region,
                    "category": item.category,
                    "fetched_at": fetched_at,
                    "dedup_hash": dedup_hash,
                    "media_urls": item.media_urls,
                    "media_types": item.media_types,
                    "source_priority": source.priority,
                    # The outlet's own publish time (Around you shows it; fetched_at is only when we saw it).
                    "published_at": _published_at(item),
                }

                # Local crime and local/state politics the Pulse filter turns down are still news for Around you,
                # read in a calm tone: kept out of the poster's queue (status 'skipped').
                around_you_only = None if passed else calm_editorial_check(item, reason, state=state)
                if passed or around_you_only:
                    if passed:
                        row["status"] = "queued"
                    else:
                        row["status"] = "skipped"
                        row["failure_reason"] = f"{AROUND_YOU_ONLY}:{around_you_only}"
                    seen_active_hashes.add(dedup_hash)
                    # Track newly-queued items so later items/sources in the same pass
                    # can't re-queue the same story under a different URL.
                    tokens = normalize_title(item.title, item.body)
                    if tokens:
                        recent_topics.append((dedup_hash, tokens, item.source_id))
                else:
                    row["status"] = "filtered_out"
                    row["failure_reason"] = reason

                rows_to_insert.append(row)
            except Exception:
                log.exception(
                    "Failed to process item '%s' from %s",
                    item.title[:60],
                    item.source_id,
                )
                stats["errors"] += 1

        if rows_to_insert:
            _bulk_insert_queue_rows(supabase, rows_to_insert, stats)

    log.info(
        "Region %s: fetched=%d queued=%d filtered=%d deduped=%d errors=%d",
        region,
        stats["fetched"],
        stats["queued"],
        stats["filtered"],
        stats["deduped"],
        stats["errors"],
    )
    return stats


def _published_at(item) -> str | None:
    """The item's publish time as ISO-8601 UTC, or None. A time in the future is a feed's mistake and is dropped."""
    published = getattr(item, "published_at", None)
    if not isinstance(published, datetime):
        return None
    if published.tzinfo is None:
        published = published.replace(tzinfo=timezone.utc)
    if published > datetime.now(timezone.utc) + timedelta(hours=1):
        return None
    return published.astimezone(timezone.utc).isoformat()


def _missing_published_at(exc: Exception) -> bool:
    text = str(exc)
    return "published_at" in text and ("column" in text or "PGRST204" in text or "schema cache" in text)


def _bulk_insert_queue_rows(
    supabase,
    rows: list[dict[str, Any]],
    stats: dict[str, int],
) -> None:
    """Bulk-insert queue rows in chunks, falling back per-row only if a batch collides/errors."""
    global _queue_has_published_at
    if not _queue_has_published_at:
        rows = [{k: v for k, v in row.items() if k != "published_at"} for row in rows]
    for offset in range(0, len(rows), INSERT_BATCH_SIZE):
        batch = rows[offset:offset + INSERT_BATCH_SIZE]
        try:
            try:
                supabase.table("seeder_content_queue").insert(batch).execute()
            except Exception as exc:
                # A database from before the published_at migration: the same rows without it.
                if not _missing_published_at(exc):
                    raise
                log.warning("seeder_content_queue has no published_at yet; inserting rows without it")
                _queue_has_published_at = False
                rows = [{k: v for k, v in row.items() if k != "published_at"} for row in rows]
                batch = rows[offset:offset + INSERT_BATCH_SIZE]
                supabase.table("seeder_content_queue").insert(batch).execute()
            for row in batch:
                if row["status"] == "queued":
                    stats["queued"] += 1
                else:
                    stats["filtered"] += 1
        except Exception:  # noqa: BLE001 — the per-row fallback below sorts duplicates from failures
            log.warning(
                "Bulk insert of %d queue rows failed; falling back to per-row inserts",
                len(batch),
                exc_info=True,
            )
            for row in batch:
                try:
                    supabase.table("seeder_content_queue").insert(row).execute()
                    if row["status"] == "queued":
                        stats["queued"] += 1
                    else:
                        stats["filtered"] += 1
                except Exception as exc:
                    if is_unique_violation_error(exc):
                        stats["deduped"] += 1
                    else:
                        log.exception(
                            "Failed to insert item '%s' from %s",
                            str(row.get("raw_title") or "")[:60],
                            row.get("source"),
                        )
                        stats["errors"] += 1


def _run_queue_hygiene(supabase) -> None:
    """Purge old rows and mark stale queued items."""
    now = datetime.now(timezone.utc)

    for status, days in QUEUE_PURGE_DAYS.items():
        cutoff = (now - timedelta(days=days)).isoformat()
        try:
            result = (
                supabase.table("seeder_content_queue")
                .delete()
                .eq("status", status)
                .lt("created_at", cutoff)
                .execute()
            )
            count = len(result.data) if result.data else 0
            if count:
                log.info("Purged %d rows with status=%s older than %d days", count, status, days)
        except Exception:
            log.warning("Failed to purge status=%s rows", status, exc_info=True)

    # Mark stale queued items. Windows are per-category so time-sensitive
    # categories (weather, AQI, earthquake, history) are never kept past
    # their useful life while evergreen enrichment (sports, community_resource,
    # seasonal) can survive busy news cycles.
    #
    # Group categories that share a window so we emit one UPDATE per bucket.
    buckets: dict[int, list[str]] = {}
    for category, hours in QUEUE_STALE_HOURS_BY_CATEGORY.items():
        buckets.setdefault(hours, []).append(category)

    for hours in sorted(buckets):
        cats = sorted(buckets[hours])
        cutoff = (now - timedelta(hours=hours)).isoformat()
        cats_filter = f"({','.join(cats)})"
        try:
            result = (
                supabase.table("seeder_content_queue")
                .update({"status": "skipped", "failure_reason": "stale"})
                .eq("status", "queued")
                .lt("fetched_at", cutoff)
                .filter("category", "in", cats_filter)
                .execute()
            )
            count = len(result.data) if result.data else 0
            if count:
                log.info(
                    "Marked %d items as stale (>%dh, categories=%s)",
                    count, hours, ",".join(cats),
                )
        except Exception:
            log.warning(
                "Failed to mark stale items (categories=%s)", cats, exc_info=True
            )

    # Safety net: any row missing a category (very rare) is swept by the default
    # window so nothing can sit in the queue indefinitely.
    default_cutoff = (now - timedelta(hours=QUEUE_STALE_HOURS)).isoformat()
    try:
        result = (
            supabase.table("seeder_content_queue")
            .update({"status": "skipped", "failure_reason": "stale"})
            .eq("status", "queued")
            .lt("fetched_at", default_cutoff)
            .is_("category", "null")
            .execute()
        )
        count = len(result.data) if result.data else 0
        if count:
            log.info("Marked %d null-category items as stale", count)
    except Exception:
        log.warning("Failed to mark null-category items as stale", exc_info=True)


def _get_queue_depth(supabase) -> int:
    """Count rows with status='queued'."""
    try:
        result = (
            supabase.table("seeder_content_queue")
            .select("id", count="exact")
            .eq("status", "queued")
            .execute()
        )
        return result.count or 0
    except Exception:
        log.warning("Failed to get queue depth", exc_info=True)
        return 0


def _publish_metric(queue_depth: int) -> None:
    """Send SeederQueueDepth to Grafana."""
    if not os.environ.get("AWS_LAMBDA_FUNCTION_NAME"):
        return  # Local runs never send metrics.
    try:
        env = os.environ.get("ENVIRONMENT", "production")
        put_metric_data(
            Namespace=f"Pantopus/Seeder/{env}",
            MetricData=[
                {
                    "MetricName": "SeederQueueDepth",
                    "Value": queue_depth,
                    "Unit": "Count",
                }
            ],
        )
    except Exception:
        log.warning("Failed to send the queue depth metric", exc_info=True)
