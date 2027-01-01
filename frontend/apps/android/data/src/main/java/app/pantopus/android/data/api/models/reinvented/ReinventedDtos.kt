package app.pantopus.android.data.api.models.reinvented

import app.pantopus.android.data.api.models.feed.FeedPost
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.models.moments.MomentEnvelope
import app.pantopus.android.data.api.models.moments.MomentGuessSpotDto
import app.pantopus.android.data.api.models.moments.MomentRingDto
import app.pantopus.android.data.api.models.plans.PlanDto
import app.pantopus.android.data.api.models.plans.PlanPinDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import com.squareup.moshi.Moshi

/*
 * "Pulse, reinvented" phase 1, the one Pulse tab (CONTRACT 6, `~/pantopus-moments/pulse-reinvented/coord/CONTRACT.md`,
 * owned by the server session): the routes only the new Pulse tab reads, under `/api/reinvented/`, and only while
 * `pulse_reinvented` is on for the person (else `403 PULSE_REINVENTED_OFF`; an older server answers 404 and the app
 * goes back to today's Pulse). Every list is read item by item ([Lossy]), so one item this app can't read never costs
 * the screen. Moments and posts are the objects today's screens already decode.
 */

/** The reader's town, to the reader only ("Camas"). */
@JsonClass(generateAdapter = true)
data class ReinventedPlaceDto(
    val label: String? = null,
)

/** A distance band and its words: `{ "band": "town", "label": "Camas" }`. Nothing finer is ever sent. */
@JsonClass(generateAdapter = true)
data class ReinventedBandDto(
    val band: String,
    val label: String,
)

/**
 * One item of the list or of Explore: a Moment that fades (`type: "moment"`), or a post that stays (`type: "post"`).
 * A Moment its author kept ("Keep this?") is a Moment with [kept] true, drawn as a post that stays. Explore says why
 * the item is there in one line ([why]).
 */
@JsonClass(generateAdapter = true)
data class ReinventedListItemDto(
    val type: String,
    val id: String,
    val band: String? = null,
    val kept: Boolean = false,
    val moment: MomentDto? = null,
    val post: FeedPost? = null,
    val why: String? = null,
    /** The post's phase 3 keys (CONTRACT 8f), read beside today's post from the same answer. */
    @Transient val travel: PulseTravelDto? = null,
) : ReadsBeside {
    override fun beside(
        raw: Any?,
        moshi: Moshi,
    ): Any {
        val post = (raw as? Map<*, *>)?.get("post") ?: return this
        return copy(travel = moshi.adapter(PulseTravelDto::class.java).fromJsonValue(post))
    }
}

/**
 * `GET /api/reinvented/nearest` (2026-11-29): where the nearest things this reader's map would show are, within 25 miles
 * of their place, else within 100: a box fitting the nearest group and a round distance; [box] null when there are none.
 */
@JsonClass(generateAdapter = true)
data class ReinventedNearestResponse(
    val box: ReinventedNearestBoxDto? = null,
    val miles: Int? = null,
    val within: Int? = null,
    /** Set when the server widened time (`week` or `all`) from a quiet Live view before flying farther away. */
    val time: String? = null,
)

/** The box of [ReinventedNearestResponse], in degrees. */
@JsonClass(generateAdapter = true)
data class ReinventedNearestBoxDto(
    val south: Double,
    val west: Double,
    val north: Double,
    val east: Double,
)

/** `GET /api/reinvented/list` (CONTRACT 6a): one page, by reach, chip and cursor. */
@JsonClass(generateAdapter = true)
data class ReinventedListResponse(
    val reach: String = "around",
    val miles: Int? = null,
    val place: ReinventedPlaceDto? = null,
    /** The chips this reach and place have something for, `all` first; null on later pages. */
    val chips: List<String>? = null,
    @Lossy val bands: List<ReinventedBandDto> = emptyList(),
    @Lossy val items: List<ReinventedListItemDto> = emptyList(),
    @Json(name = "next_cursor") val nextCursor: String? = null,
    /** "Caught up on your circle. Keep exploring?" on the last page. */
    val end: String? = null,
    /** Around me with no place at all: ask for one, as today's Pulse does. */
    @Json(name = "needs_place") val needsPlace: Boolean = false,
    /** CONTRACT 11a, with the map's box, first page: how many things the box holds in all ("23 here"). */
    val count: Int? = null,
    /** CONTRACT 11a: the map's cap was reached (more posts are there than the map draws). */
    @Json(name = "count_more") val countMore: Boolean = false,
    /**
     * Around me's first page (2026-11-29): how many posts and Moments without a place the reader's people have for them;
     * null on later pages, other reaches or an older server. [noPlaceCountMore] when the count stopped at its cap.
     */
    @Json(name = "no_place_count") val noPlaceCount: Int? = null,
    @Json(name = "no_place_count_more") val noPlaceCountMore: Boolean = false,
    /** CONTRACT 10a: the filters the server applied, whenever any was sent; the plain line is written from it. */
    val filters: ReinventedAppliedFiltersDto? = null,
)

/** CONTRACT 10a: what the server applied, normalised; a field not sent is null. */
@JsonClass(generateAdapter = true)
data class ReinventedAppliedFiltersDto(
    val kinds: List<String>? = null,
    @Json(name = "when") val whenKey: String? = null,
    val from: String? = null,
    val shared: String? = null,
    val state: List<String>? = null,
    val since: String? = null,
)

/** A post that stays, at the point everyone sees; a Heads-up is drawn red, pulsing and on top. */
@JsonClass(generateAdapter = true)
data class ReinventedMarkDto(
    val id: String,
    val latitude: Double,
    val longitude: Double,
    @Json(name = "heads_up") val headsUp: Boolean = false,
    val area: Boolean = false,
    val post: FeedPost,
)

/** One kept Moment the signed-in reader can still open by its id. */
@JsonClass(generateAdapter = true)
data class ReinventedKeptResponse(
    val kept: MomentEnvelope,
)

/** A Moment its author kept as a post that stays, drawn as a mark with its picture. */
@JsonClass(generateAdapter = true)
data class ReinventedKeptDto(
    val id: String,
    val latitude: Double,
    val longitude: Double,
    val moment: MomentDto,
)

/**
 * `GET /api/reinvented/map` (CONTRACT 6b): for a box and a time, rings (Moments, today's rings), marks (posts that
 * stay), tickets (plans, today's plan pins) and the kept Moments.
 */
@JsonClass(generateAdapter = true)
data class ReinventedMapResponse(
    val time: String = "live",
    @Lossy val rings: List<MomentRingDto> = emptyList(),
    @Lossy val marks: List<ReinventedMarkDto> = emptyList(),
    @Lossy val tickets: List<PlanPinDto> = emptyList(),
    @Lossy val kept: List<ReinventedKeptDto> = emptyList(),
    /** CONTRACT 5d/6b: the live guess-the-spot Moments the reader may see in the area, with no point: a list, never marks. */
    @Json(name = "guess_spots") @Lossy val guessSpots: List<MomentGuessSpotDto> = emptyList(),
    /** CONTRACT 6b: heights are on for the reader and rings float (`moment_float`): the living map (phase 4) floats them. */
    @Json(name = "heights_on") val heightsOn: Boolean = false,
    @Json(name = "float_on") val floatOn: Boolean = false,
    /** CONTRACT 10a: the filters the server applied (no `when` on the map), whenever any was sent. */
    val filters: ReinventedAppliedFiltersDto? = null,
)

/** A Moment live from here, with its band. */
@JsonClass(generateAdapter = true)
data class ReinventedLiveHereDto(
    val band: String? = null,
    val moment: MomentDto,
)

/**
 * `GET /api/reinvented/strip` (CONTRACT 6c), Alive right now: Moments live from here, plans on now or within the hour,
 * and one ring per person the reader knows with a live Moment.
 */
@JsonClass(generateAdapter = true)
data class ReinventedStripResponse(
    @Lossy @Json(name = "live_here") val liveHere: List<ReinventedLiveHereDto> = emptyList(),
    @Lossy @Json(name = "plans_soon") val plansSoon: List<PlanPinDto> = emptyList(),
    @Lossy val people: List<MomentRingDto> = emptyList(),
    /** The person's own Moments that share later. */
    @Lossy val scheduled: List<MomentDto> = emptyList(),
) {
    val isEmpty: Boolean get() = liveHere.isEmpty() && plansSoon.isEmpty() && people.isEmpty()
}

/**
 * `GET /api/reinvented/explore` (CONTRACT 6f): "Today, elsewhere" ([picked], the first page only), then every other one
 * newest first with variety ([items]), pausing at "Keep exploring?" ([pause]).
 */
@JsonClass(generateAdapter = true)
data class ReinventedExploreResponse(
    @Lossy val picked: List<ReinventedListItemDto> = emptyList(),
    @Lossy val items: List<ReinventedListItemDto> = emptyList(),
    @Json(name = "next_cursor") val nextCursor: String? = null,
    val pause: String? = null,
    /** CONTRACT 9c: the first page's items near the places the reader follows (phase 4, `feed/living/LivingPlaces.kt`). */
    @Lossy val followed: List<ReinventedListItemDto> = emptyList(),
)

/**
 * `GET /api/reinvented/atlas` (CONTRACT 6e), My Atlas: the caller's own kept Moments, live and ended, private to them,
 * newest first, by date (with [nextCursor]) or every one in a box (no cursor).
 */
@JsonClass(generateAdapter = true)
data class ReinventedAtlasResponse(
    @Lossy val moments: List<MomentDto> = emptyList(),
    @Json(name = "next_cursor") val nextCursor: String? = null,
)

/** `POST /api/reinvented/moments/:id/keep` (CONTRACT 6d): the author's one answer to "Keep this?". */
@JsonClass(generateAdapter = true)
data class ReinventedKeepBody(
    val keep: Boolean,
)

/**
 * A Moment's plan (CONTRACT 6g), on every Moment answer to a switch-on reader: null, or the plan started from it that
 * this reader may see in Plans (Plans' own rules). `viewer_role` is `host`, `guest` or null.
 */
@JsonClass(generateAdapter = true)
data class MomentPlanDto(
    val id: String,
    val kind: String? = null,
    val title: String = "",
    @Json(name = "starts_at") val startsAt: String? = null,
    @Json(name = "ends_at") val endsAt: String? = null,
    val state: String? = null,
    @Json(name = "going_count") val goingCount: Int? = null,
    @Json(name = "area_label") val areaLabel: String? = null,
    @Json(name = "viewer_role") val viewerRole: String? = null,
)

/** `POST /api/reinvented/moments/:id/plan` (CONTRACT 6g): the plan as `POST /api/plans` answers it, and the Moment. */
@JsonClass(generateAdapter = true)
data class ReinventedMomentPlanResponse(
    val plan: PlanDto,
    val moment: MomentDto? = null,
)
