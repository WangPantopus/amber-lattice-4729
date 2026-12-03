"""Hash-based deduplication against the seeder content queue."""

from __future__ import annotations

import hashlib
import logging
from datetime import datetime, timezone

from src.models.queue_item import RawContentItem

log = logging.getLogger("seeder.pipeline.dedup")

# SHA-256 hex digests are 64 chars (+ comma = 65). 50 hashes keep .in_() URLs ~3.3 KB.
DEDUP_QUERY_CHUNK_SIZE = 50

# The reason the posters store on an item the AI gate set aside (pipeline/humanizer.py). Such an item is `skipped`,
# which the checks below leave out, so the next fetch queued the same story again, freshest first, and the poster
# spent its tries on it at every slot. It counts as already seen.
AI_GATE_SKIPPED_REASON = "ai_quality_gate:skipped"
# Items the fetcher keeps for Around you only (relevance_filter.calm_editorial_check) are `skipped` too, so the poster
# never takes them; they count as already seen, or every fetch would add the same story again.
AROUND_YOU_ONLY_REASONS = ("around_you_only:crime", "around_you_only:politics")
SEEN_SKIPPED_REASONS = [AI_GATE_SKIPPED_REASON, *AROUND_YOU_ONLY_REASONS]


def compute_dedup_hash(item: RawContentItem) -> str:
    """Compute a SHA-256 dedup hash from source_id + identifier + date.

    Uses source_url as the identifier when available, falls back to title.
    Date is the date portion (YYYY-MM-DD) of published_at, or today's UTC date.
    """
    identifier = item.source_url or item.title

    if item.published_at is not None:
        pub = item.published_at if item.published_at.tzinfo else item.published_at.replace(tzinfo=timezone.utc)
        date_str = pub.strftime("%Y-%m-%d")
    else:
        date_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    raw = f"{item.source_id}|{identifier}|{date_str}"
    return hashlib.sha256(raw.encode()).hexdigest()


def is_duplicate(dedup_hash: str, supabase_client) -> bool:
    """Check if this hash already exists in the queue with an active status.

    Returns True if a match is found, False otherwise.
    On query errors, logs a warning and returns False (let the item through).
    """
    try:
        result = (
            supabase_client.table("seeder_content_queue")
            .select("id")
            .eq("dedup_hash", dedup_hash)
            .filter("status", "not.in", '("filtered_out","skipped")')
            .limit(1)
            .execute()
        )
        if len(result.data) > 0:
            return True
        gated = (
            supabase_client.table("seeder_content_queue")
            .select("id")
            .eq("dedup_hash", dedup_hash)
            .eq("status", "skipped")
            .in_("failure_reason", SEEN_SKIPPED_REASONS)
            .limit(1)
            .execute()
        )
        return len(gated.data) > 0
    except Exception:
        log.warning("Dedup check failed for hash %s", dedup_hash, exc_info=True)
        return False


def find_duplicate_hashes(
    dedup_hashes: list[str],
    supabase_client,
    *,
    chunk_size: int = DEDUP_QUERY_CHUNK_SIZE,
) -> set[str]:
    """Batch-check which dedup hashes already exist in the queue with an active status.

    Chunks .in_() queries to stay well under PostgREST URL limits.
    On query errors for a chunk, logs a warning and continues with remaining chunks.
    """
    unique_hashes = list(dict.fromkeys(h for h in dedup_hashes if h))
    if not unique_hashes:
        return set()

    existing: set[str] = set()
    for offset in range(0, len(unique_hashes), chunk_size):
        chunk = unique_hashes[offset:offset + chunk_size]
        try:
            result = (
                supabase_client.table("seeder_content_queue")
                .select("dedup_hash")
                .in_("dedup_hash", chunk)
                .filter("status", "not.in", '("filtered_out","skipped")')
                .execute()
            )
            for row in result.data or []:
                h = row.get("dedup_hash")
                if h:
                    existing.add(h)
            gated = (
                supabase_client.table("seeder_content_queue")
                .select("dedup_hash")
                .in_("dedup_hash", chunk)
                .eq("status", "skipped")
                .in_("failure_reason", SEEN_SKIPPED_REASONS)
                .execute()
            )
            for row in gated.data or []:
                h = row.get("dedup_hash")
                if h:
                    existing.add(h)
        except Exception:
            log.warning(
                "Batch dedup check failed for chunk of %d hashes",
                len(chunk),
                exc_info=True,
            )
    return existing
