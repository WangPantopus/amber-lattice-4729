package app.pantopus.android.data.api.models.aroundyou

import app.pantopus.android.data.api.models.feed.FeedPost
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * Around you as a local magazine (founder, 2026-12-02; build contract `CONTRACT.md` §3): the first page of every Around
 * you route carries `magazine`, a list page carries `stories`, and `GET /api/around-you/stories/:key` answers a story
 * with its Pantopus Brief, timeline and sources. Everything here is additive: an older server sends none of it.
 *
 * Every enum-like value (topic, geo tier, rights tier, brief status, access, tone, hero kind, alert kind) is a plain
 * string: a value this build doesn't know draws with the generic fallback instead of failing the read. These types are
 * registered with `TolerantJsonAdapterFactory` in `NetworkModule`: a field sent as null reads as missing (its default
 * applies), one story that can't be read is left out of its list, and an optional part that can't be read (a hero, an
 * action item, the alert) reads as none.
 */

/** A topic id the server uses (`events`, `roads`, `politics`, `kids`, `business`, `crime`, `sports`, `local`, …). */
typealias AroundTopicId = String

/** The magazine object on the first page of an Around you route (`CONTRACT.md` §3.2). */
@JsonClass(generateAdapter = true)
data class AroundYouMagazineDto(
    /** "Vancouver, WA Edition". */
    @Json(name = "edition_label") val editionLabel: String = "",
    /** "Vancouver, WA". */
    @Json(name = "place_label") val placeLabel: String = "",
    /** "Tue, Dec 2", in the region's time zone. */
    @Json(name = "date_label") val dateLabel: String = "",
    @Json(name = "state_code") val stateCode: String? = null,
    /** "Washington"; null hides the Across <State> shelf's name. */
    @Json(name = "state_label") val stateLabel: String? = null,
    /** The chips in order (`all` and `talked` among them); a muted topic is listed with `muted` true and not drawn. */
    val topics: List<MagazineTopicDto> = emptyList(),
    @Json(name = "muted_topics") val mutedTopics: List<AroundTopicId> = emptyList(),
    /** The strip above the lead story (roadwork tonight, a wildfire, a recall); null when nothing is active. */
    val alert: MagazineAlertDto? = null,
    /** The #1 local story; never muted. */
    val lead: StoryCardDto? = null,
    /** "Around <Town> & <County>" rows, ranked, without the lead and without state-tier stories. */
    val stories: List<StoryCardDto> = emptyList(),
    /** "Coming up around <Town>": events and hearings, soonest first. */
    val upcoming: List<MagazineUpcomingDto> = emptyList(),
    /** "Across <State>": state-tier stories. */
    @Json(name = "across_state") val acrossState: List<StoryCardDto> = emptyList(),
    /** The footer's "Edition sources active" line. */
    val coverage: List<MagazineCoverageDto> = emptyList(),
    /** Where Earlier (`list=all`) continues; null when there is nothing earlier. */
    val next: String? = null,
) {
    /** Every story card the page draws, the lead first, each once. */
    val allStories: List<StoryCardDto>
        get() = (listOfNotNull(lead) + stories + acrossState).distinctBy { it.id }

    /** The topics a person can mute (the server says which), in chip order. */
    val mutableTopics: List<MagazineTopicDto> get() = topics.filter { it.mutable }
}

/** One chip: `all`, `talked` or a topic. */
@JsonClass(generateAdapter = true)
data class MagazineTopicDto(
    val id: String,
    val label: String = "",
    val mutable: Boolean = false,
    val muted: Boolean = false,
)

/** The conditional strip over the lead story. */
@JsonClass(generateAdapter = true)
data class MagazineAlertDto(
    val id: String,
    /** `roadwork` | `wildfire` | `fema` | `recall` | `weather`. */
    val kind: String = "",
    /** `amber` | `red` | `primary`. */
    val tone: String = "amber",
    /** "Roadwork tonight · 9 PM – 5 AM". */
    val eyebrow: String = "",
    val title: String = "",
    /** The story it opens; null opens [url] (or nothing). */
    @Json(name = "story_id") val storyId: String? = null,
    val url: String? = null,
)

/** One "Coming up" card: an event or a public hearing. */
@JsonClass(generateAdapter = true)
data class MagazineUpcomingDto(
    val id: String,
    @Json(name = "story_id") val storyId: String? = null,
    @Json(name = "post_id") val postId: String? = null,
    val title: String = "",
    @Json(name = "place_label") val placeLabel: String? = null,
    @Json(name = "starts_at") val startsAt: String = "",
    @Json(name = "ends_at") val endsAt: String? = null,
    @Json(name = "all_day") val allDay: Boolean = false,
    /** IANA zone the times are local to. */
    val timezone: String? = null,
    @Json(name = "source_name") val sourceName: String = "",
    val url: String? = null,
    /** The whole location ("Overlook Park, 1 Main Ave, Ridgefield"), for the calendar; [placeLabel] is the card's short venue. */
    val location: String? = null,
    /** Its story's first picture, for the card's tile; null without a story or a picture. */
    val thumbnail: StoryThumbnailDto? = null,
)

/** One line of the coverage footer. */
@JsonClass(generateAdapter = true)
data class MagazineCoverageDto(
    /** `place` | `county` | `metro` | `state`. */
    val tier: String = "",
    val label: String = "",
)

/** A story as a card (`CONTRACT.md` §3.1 `StoryCard`). */
@JsonClass(generateAdapter = true)
data class StoryCardDto(
    val id: String,
    /** The story's post: reactions, replies, saves and reposts go through the post routes on this id. */
    @Json(name = "post_id") val postId: String? = null,
    val slug: String? = null,
    /** https://pantopus.com/news/wa/vancouver/<slug>; null before the brief is ready. */
    @Json(name = "share_url") val shareUrl: String? = null,
    val headline: String = "",
    val dek: String? = null,
    val topic: AroundTopicId = "local",
    /** "Politics & gov". */
    @Json(name = "topic_label") val topicLabel: String = "",
    val topics: List<AroundTopicId> = emptyList(),
    /** `place` | `county` | `metro` | `state`. */
    @Json(name = "geo_tier") val geoTier: String = "place",
    /** "Vancouver, WA". */
    @Json(name = "place_label") val placeLabel: String = "",
    /** `civic_full` | `open_license` | `commercial_brief` | `partner_full`. */
    @Json(name = "rights_tier") val rightsTier: String = "commercial_brief",
    /** "Pantopus Local Brief · 3 sources". */
    @Json(name = "rights_badge") val rightsBadge: String = "",
    /** `pending` | `generating` | `ready` | `failed`. */
    @Json(name = "brief_status") val briefStatus: String = "pending",
    @Json(name = "is_sensitive") val isSensitive: Boolean = false,
    @Json(name = "source_count") val sourceCount: Int = 0,
    /** The first three sources, in citation order. */
    @Json(name = "sources_preview") val sourcesPreview: List<StorySourcePreviewDto> = emptyList(),
    @Json(name = "has_official") val hasOfficial: Boolean = false,
    @Json(name = "read_minutes") val readMinutes: Int? = null,
    @Json(name = "timeline_count") val timelineCount: Int = 0,
    @Json(name = "published_at") val publishedAt: String? = null,
    @Json(name = "updated_at") val updatedAt: String? = null,
    val hero: StoryHeroDto? = null,
    /** The story's first picture, for its row tile, shelf card, lead card and brief rows; null when it has none. */
    val thumbnail: StoryThumbnailDto? = null,
    @Json(name = "action_item") val actionItem: StoryActionItemDto? = null,
    /** The reactions this story offers, in order (a sensitive story's are subdued). */
    @Json(name = "reaction_palette") val reactionPalette: List<StoryReactionDto> = emptyList(),
    /** The story's post in the feed's shape (counts, the viewer's reaction, saved, reposted); null when unreadable. */
    val post: FeedPost? = null,
) {
    /** The brief can be read. */
    val isReady: Boolean get() = briefStatus == BRIEF_READY

    /** The brief could not be made: the reader shows the sources only. */
    val isFailed: Boolean get() = briefStatus == BRIEF_FAILED

    /** Still being written: the reader asks again with `wait=1`. */
    val isPending: Boolean get() = !isReady && !isFailed

    /** A civic (public-domain) or partner story: the row says "Official brief". */
    val isOfficial: Boolean get() = hasOfficial || rightsTier == RIGHTS_CIVIC

    companion object {
        const val BRIEF_READY = "ready"
        const val BRIEF_FAILED = "failed"
        const val RIGHTS_CIVIC = "civic_full"
    }
}

/** An outlet in a card's source preview. */
@JsonClass(generateAdapter = true)
data class StorySourcePreviewDto(
    @Json(name = "outlet_name") val outletName: String = "",
    /** `official` | `free` | `subscription`. */
    val access: String = "free",
)

/** One reaction a story offers: one of the seven post emoji, with the label Around you gives it. */
@JsonClass(generateAdapter = true)
data class StoryReactionDto(
    val emoji: String,
    val label: String = "",
)

/**
 * The story's visual (`CONTRACT.md` §3.1 `Hero`), flattened: [kind] says which fields apply. `map`: [lat], [lng],
 * [label], [tone] and the distance; `stat`: [eyebrow], [value], [subValue], [accent], [chips] and the row tile;
 * `licensed_media`: [items]; `typography`: [eyebrow], [callout], [caption]. A kind this build doesn't know draws the
 * typographic masthead.
 */
@JsonClass(generateAdapter = true)
data class StoryHeroDto(
    val kind: String = KIND_TYPOGRAPHY,
    val lat: Double? = null,
    val lng: Double? = null,
    val label: String? = null,
    @Json(name = "corridor_label") val corridorLabel: String? = null,
    @Json(name = "radius_m") val radiusM: Double? = null,
    /** Map pin: `primary` | `amber` | `red`. */
    val tone: String? = null,
    @Json(name = "distance_miles") val distanceMiles: Double? = null,
    /** "2.1 mi from your area". */
    @Json(name = "distance_label") val distanceLabel: String? = null,
    /** Where the pin came from: `osm` (a landmark) or `mapbox` (an address, intersection or part of town). */
    val source: String? = null,
    /** "© OpenStreetMap contributors": shown in the map's footer whenever it is sent (the tiles don't credit it). */
    val attribution: String? = null,
    val eyebrow: String? = null,
    val value: String? = null,
    @Json(name = "sub_value") val subValue: String? = null,
    /** Stat: `amber` | `emerald` | `primary` | `red`. */
    val accent: String? = null,
    val chips: List<String> = emptyList(),
    /** The row's 64 dp tile ("SR-14" over "9P–5A"). */
    @Json(name = "tile_value") val tileValue: String? = null,
    @Json(name = "tile_caption") val tileCaption: String? = null,
    val items: List<StoryMediaItemDto> = emptyList(),
    val callout: String? = null,
    val caption: String? = null,
) {
    companion object {
        const val KIND_MAP = "map"
        const val KIND_STAT = "stat"
        const val KIND_MEDIA = "licensed_media"
        const val KIND_TYPOGRAPHY = "typography"
    }
}

/**
 * One picture of a photo hero, with its credit ("Photo: The Columbian") and where it is shown from ("Shown from
 * columbian.com"). Outlet pictures are hotlinked from the outlet's own address, never copied (`CONTRACT.md` §7b).
 */
@JsonClass(generateAdapter = true)
data class StoryMediaItemDto(
    val url: String,
    val alt: String = "",
    val credit: String = "",
    val license: String = "",
    /** The article the picture comes from; a tap on the photo or its credit opens it outside the app. */
    val link: String? = null,
)

/**
 * A story's picture for a tile (`CONTRACT.md` §7b): the outlet's own https address, never copied, and its credit
 * ("Photo: The Columbian"). One that can't be read reads as none.
 */
@JsonClass(generateAdapter = true)
data class StoryThumbnailDto(
    val url: String,
    val credit: String = "",
)

/** Something to do about a story: an event, a hearing, a deadline or a closure (`CONTRACT.md` §3.1 `ActionItem`). */
@JsonClass(generateAdapter = true)
data class StoryActionItemDto(
    /** `event` | `hearing` | `deadline` | `closure`. */
    val kind: String = "event",
    val title: String = "",
    @Json(name = "starts_at") val startsAt: String = "",
    @Json(name = "ends_at") val endsAt: String? = null,
    @Json(name = "all_day") val allDay: Boolean = false,
    val timezone: String? = null,
    @Json(name = "place_label") val placeLabel: String? = null,
    val detail: String? = null,
    val url: String? = null,
)

/** `GET /api/around-you/stories/:key` (`CONTRACT.md` §3.3). */
@JsonClass(generateAdapter = true)
data class StoryDetailDto(
    val story: StoryCardDto,
    /** Null unless the brief is ready. */
    val brief: StoryBriefDto? = null,
    val timeline: List<StoryTimelineEntryDto> = emptyList(),
    val sources: List<StorySourceDto> = emptyList(),
    /** The fallback order for a story opened from a link (a list opened from uses its own order). */
    @Json(name = "prev_story") val prevStory: StoryLinkDto? = null,
    @Json(name = "next_story") val nextStory: StoryLinkDto? = null,
)

/** The Pantopus Brief: three quick lines, sections citing sources as `[n]`, key facts and an optional action. */
@JsonClass(generateAdapter = true)
data class StoryBriefDto(
    @Json(name = "in_15_seconds") val in15Seconds: List<String> = emptyList(),
    val sections: List<StoryBriefSectionDto> = emptyList(),
    @Json(name = "key_facts") val keyFacts: List<StoryKeyFactDto> = emptyList(),
    @Json(name = "action_item") val actionItem: StoryActionItemDto? = null,
    @Json(name = "read_minutes") val readMinutes: Int? = null,
)

@JsonClass(generateAdapter = true)
data class StoryBriefSectionDto(
    val heading: String? = null,
    /** Each paragraph cites sources as `[n]`, n a source's `citation_index`. */
    val paragraphs: List<String> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class StoryKeyFactDto(
    val label: String = "",
    val value: String = "",
)

/** One step of the Living Timeline. */
@JsonClass(generateAdapter = true)
data class StoryTimelineEntryDto(
    val at: String? = null,
    val label: String = "",
    val summary: String = "",
    @Json(name = "citation_indexes") val citationIndexes: List<Int> = emptyList(),
)

/** A source of the story, as "Sources & Further Reading" lists it. */
@JsonClass(generateAdapter = true)
data class StorySourceDto(
    /** The story-source row's id: feedback goes to `/api/around-you/sources/:id/feedback`. */
    val id: String,
    @Json(name = "citation_index") val citationIndex: Int = 0,
    @Json(name = "outlet_name") val outletName: String = "",
    @Json(name = "outlet_domain") val outletDomain: String? = null,
    /** `official` | `free` | `subscription`. */
    val access: String = "free",
    @Json(name = "original_title") val originalTitle: String = "",
    @Json(name = "original_url") val originalUrl: String? = null,
    @Json(name = "thumbnail_url") val thumbnailUrl: String? = null,
    @Json(name = "published_at") val publishedAt: String? = null,
)

/** The story before or after this one. */
@JsonClass(generateAdapter = true)
data class StoryLinkDto(
    val id: String,
    val headline: String = "",
)

/** `GET` / `PUT /api/around-you/preferences`. */
@JsonClass(generateAdapter = true)
data class AroundYouPreferencesDto(
    @Json(name = "muted_topics") val mutedTopics: List<AroundTopicId> = emptyList(),
    val topics: List<MagazineTopicDto> = emptyList(),
)

/** The body of `PUT /api/around-you/preferences`. */
@JsonClass(generateAdapter = true)
data class AroundYouPreferencesBody(
    @Json(name = "muted_topics") val mutedTopics: List<AroundTopicId>,
)

/** The body of `POST /api/around-you/sources/:id/feedback`: `not_local` | `low_quality` | `broken_link`. */
@JsonClass(generateAdapter = true)
data class StorySourceFeedbackBody(
    val reason: String,
)

@JsonClass(generateAdapter = true)
data class AroundYouOkDto(
    val ok: Boolean = false,
)

/**
 * "Top local briefs around you" in the Morning and Evening Briefing (`CONTRACT.md` §3.5): 0–2 stories, muted topics
 * left out; [link] is `/app/today/around/<story_id>`.
 */
@JsonClass(generateAdapter = true)
data class LocalBriefDto(
    @Json(name = "story_id") val storyId: String,
    @Json(name = "post_id") val postId: String? = null,
    val headline: String = "",
    @Json(name = "topic_label") val topicLabel: String = "",
    @Json(name = "source_count") val sourceCount: Int = 0,
    val link: String? = null,
    /** The story's first picture, for the row's tile (`CONTRACT.md` §7b); null when it has none. */
    val thumbnail: StoryThumbnailDto? = null,
    /** The story's topic id when known (At home makes its rows from the edition's cards); picks a failed picture's glyph. */
    val topic: String? = null,
)
