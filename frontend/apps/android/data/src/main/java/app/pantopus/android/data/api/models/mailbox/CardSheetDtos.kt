@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.mailbox

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * `sheet` on `GET /api/mailbox/cards`, by the person's own clock: "What's it for?" (the founder's pick of December 23,
 * 2026, docs/product/card-sheet-2026-12-23), every occasion there is a card for, the ones only the search knows yet, and
 * the words people type for them. The list is the server's (`backend/services/cardSheet.js`), so a new occasion, day or
 * word needs no new build.
 */
@JsonClass(generateAdapter = true)
data class CardSheetList(
    val groups: List<CardSheetGroup> = emptyList(),
    val kinds: List<CardSheetKind> = emptyList(),
    val later: List<CardSheetLater> = emptyList(),
    val people: List<CardSheetPerson> = emptyList(),
    /** Words that say nothing of the occasion. */
    val filler: String = "",
    /** Cards nobody writes on ("gift", "business"). */
    @Json(name = "other_cards") val otherCards: String? = null,
    @Json(name = "own_picture") val ownPicture: CardSheetOwnPicture? = null,
) {
    /** The pencil's row, while it can be made. */
    val ownWords: CardSheetKind?
        get() = kinds.firstOrNull { it.kind == ANY_OCCASION && it.open }

    /** A real card in every season: more than half of all cards sold are birthday cards. */
    val birthday: CardSheetKind?
        get() = kinds.firstOrNull { it.kind == "birthday" && it.open }

    /** Where one's own picture goes on a card, while it can. */
    val ownPicturePage: CardSheetKind?
        get() = ownPicture?.let { own -> kinds.firstOrNull { it.kind == own.kind && it.open } }

    /** The ones that can be sent now. A day's cards come down when it's over (founder, 2026-12-23). */
    val up: List<CardSheetKind>
        get() = kinds.filter { it.open }

    /** Too few for the stamps to need groups. */
    val isFew: Boolean
        get() = up.size < MANY

    companion object {
        private const val MANY = 20

        /** The card for any occasion, in its sender's own words. */
        const val ANY_OCCASION = "any_occasion"

        /** The one the app makes with its own screens; every other card has its page on the website. */
        const val CHRISTMAS = "christmas"

        /** The picture a card for a hard day begins with (the website's `QUIET_CARD`). */
        const val QUIET_DESIGN = "thank-you-23"
    }
}

/** A named part of the sheet, whose place never changes: Any day, With care, Big moments, Days of the year. */
@JsonClass(generateAdapter = true)
data class CardSheetGroup(
    val id: String,
    val name: String,
)

/** The picture on an occasion's real card, at the top of the sheet. */
@JsonClass(generateAdapter = true)
data class CardSheetPicture(
    /** One of its own page's pictures (`/cards/<slug>?picture=<design>`). */
    val design: String,
    /** What has to stand under it ("Picture made with AI"). */
    val note: String? = null,
)

/** The card with its sender's own picture on the front, while there can be one: made on the page of this [kind]. */
@JsonClass(generateAdapter = true)
data class CardSheetOwnPicture(
    val kind: String,
    val name: String,
    val line: String = "",
)

/** An occasion with a card of its own: a stamp on the sheet. */
@JsonClass(generateAdapter = true)
data class CardSheetKind(
    val kind: String,
    /** The last part of its page's address (`/cards/<slug>`). */
    val slug: String,
    val name: String,
    val group: String,
    /** The stamp's file, served by the website (`/holiday-cards/table/<stamp>`). */
    val stamp: String,
    /** It can be made now; one between its seasons keeps its place. */
    val open: Boolean = false,
    val line: String? = null,
    /** For a hard day: never in Coming up. */
    val quiet: Boolean = false,
    /** Somebody has died, and whoever a search names may be the one who did: no name goes along. */
    val mourns: Boolean = false,
    /** Its next days, soonest first ("2027-02-14"). */
    val days: List<String> = emptyList(),
    /** What to say of a day that can fall on either of two. */
    @Json(name = "day_words") val dayWords: Map<String, String> = emptyMap(),
    /** From and to, for one with no single day. */
    val season: List<List<String>> = emptyList(),
    /** The last day it can be sent, which may be after its own. */
    val until: String? = null,
    /** How many days ahead it stands in Coming up. */
    val lead: Int? = null,
    /** A day most people keep. */
    val most: Boolean = false,
    val words: String? = null,
    val not: String? = null,
    /** Who it's usually for ([CardSheetPerson.id]), a space between two. */
    val fits: String? = null,
    val picture: CardSheetPicture? = null,
)

/** An occasion the search knows and there is no card of its own for yet: [says] goes on the card for any occasion. */
@JsonClass(generateAdapter = true)
data class CardSheetLater(
    val kind: String,
    val name: String,
    val says: String? = null,
    val words: String? = null,
    val not: String? = null,
    val quiet: Boolean = false,
    val mourns: Boolean = false,
)

/** Who a card is for: the words that name them, and what they are usually sent, most often first. */
@JsonClass(generateAdapter = true)
data class CardSheetPerson(
    val id: String,
    val words: String,
    /** The words that are what they're called, so they can go on the envelope ("Mom"). */
    val name: String? = null,
    val usual: String = "",
)

/** The body of `CardCountApi.wanted`. */
@JsonClass(generateAdapter = true)
data class CardWantedBody(
    @Json(name = "event_type") val eventType: String = "card_door_viewed",
    val meta: CardWantedMeta,
)

@JsonClass(generateAdapter = true)
data class CardWantedMeta(
    val page: String = "search",
    val wanted: String,
)
