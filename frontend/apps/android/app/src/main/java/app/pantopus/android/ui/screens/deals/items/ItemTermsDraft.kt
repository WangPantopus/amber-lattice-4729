@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import app.pantopus.android.data.api.models.deals.ItemChoices
import app.pantopus.android.data.api.models.deals.ItemHoursDto
import app.pantopus.android.data.api.models.deals.ItemTermsDto
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.screens.deals.bid.typedDollars
import app.pantopus.android.ui.screens.deals.bid.zoned
import app.pantopus.android.ui.screens.deals.handle.dayWords
import app.pantopus.android.ui.screens.deals.handle.hourWords
import app.pantopus.android.ui.screens.deals.talk.TaskWindow
import app.pantopus.android.ui.screens.deals.talk.TypedTime
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime

private const val LEAST_CENTS = 100

/** An offer has to be open at least this many minutes. */
private const val SOON = 10L

/** The clock where the item is. */
internal val ItemChoices.clock: ZoneId
    get() = timeZone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()

/**
 * An offer on an item while it is written (docs/product/deal-agent/07-items-contract.md, section 5): the price of the item
 * alone, how and when it changes hands, who loads. The delivery's price is the seller's and the total is the server's: neither
 * is worked out here. It survives a turned phone and an app that was put away, and is never kept to send later.
 */
internal data class ItemTermsDraft(
    val price: String = "",
    val way: String = ItemTermsDto.PICKUP,
    /** One of the seller's own days by its start, [OTHER], [ANY], or null: not chosen yet. */
    val pick: String? = null,
    val time: TypedTime = TypedTime(),
    /** `buyer`, `seller`, or null: left open. */
    val loading: String? = null,
    /** When the offer ends; null is as long as it can be. */
    val until: String? = null,
    val note: String = "",
) {
    val cents: Int? get() = dollarsToCents(price)

    fun start(choices: ItemChoices): ZonedDateTime? = if (isTimed) time.start(choices.anyWindow) else null

    fun end(choices: ItemChoices): ZonedDateTime? = if (isTimed) time.end(choices.anyWindow) else null

    private val isTimed: Boolean get() = pick != null && pick != ANY

    /** One of the seller's days, with its first hour. */
    fun taking(
        hours: ItemHoursDto,
        zone: ZoneId,
    ): ItemTermsDraft {
        val start = hours.startsAt.zoned(zone) ?: return this
        val end = hours.endsAt.zoned(zone) ?: return this
        val hour = start.plusHours(1)
        return copy(
            pick = hours.startsAt,
            time = TypedTime(start.toLocalDate(), start.toLocalTime(), (if (hour < end) hour else end).toLocalTime()),
        )
    }

    /** What has to be right before it can be looked at, or null. [anyTime]: a pickup may leave the hour open. */
    fun problem(
        choices: ItemChoices,
        free: Boolean,
        anyTime: Boolean,
        now: ZonedDateTime = ZonedDateTime.now(choices.clock),
    ): String? =
        when {
            !free && (cents ?: 0) < LEAST_CENTS -> "Name a price of $1 or more."
            choices.way(way)?.enabled != true -> "Choose how you get it."
            pick == null || (pick == ANY && (!anyTime || way != ItemTermsDto.PICKUP)) -> "Choose a time first."
            pick == ANY -> null
            else -> timeProblem(choices, now)
        }

    private fun timeProblem(
        choices: ItemChoices,
        now: ZonedDateTime,
    ): String? {
        val (start, end) = (start(choices) to end(choices))
        return when {
            start == null || end == null -> "Choose the day, when it starts and when it ends."
            !end.isAfter(start) -> "It has to end after it starts, on the same day."
            !start.isAfter(now) -> "That time has passed. Choose another one."
            else -> null
        }
    }

    /** The latest an offer can end: as long as the server allows, and never past the hour itself. */
    fun longest(
        choices: ItemChoices,
        mostHours: Int,
        now: ZonedDateTime = ZonedDateTime.now(choices.clock),
    ): ZonedDateTime = listOfNotNull(now.plusHours(mostHours.toLong()), start(choices)?.takeIf { it > now }).min()

    /** What has to be right with the end they chose, or null. */
    fun untilProblem(
        choices: ItemChoices,
        mostHours: Int,
        now: ZonedDateTime = ZonedDateTime.now(choices.clock),
    ): String? {
        val at = until.zoned(choices.clock) ?: return null
        val last = longest(choices, mostHours, now)
        return when {
            at > last -> "Not later than ${nearDay(last)} at ${hourWords(last)}."
            at < now.plusMinutes(SOON) -> "Give them a little longer to answer."
            else -> null
        }
    }

    /** Only the contract's fields, for the item as it was on the screen. */
    fun terms(
        choices: ItemChoices,
        free: Boolean,
    ) = ItemTermsDto(
        factsVersion = choices.terms.factsVersion,
        itemCents = if (free) 0 else cents ?: 0,
        handoff = way,
        startsAt = start(choices)?.toInstant()?.toString(),
        endsAt = end(choices)?.toInstant()?.toString(),
        loading = loading.takeIf { way == ItemTermsDto.PICKUP && choices.loading != null },
        expiresAt = until,
    )

    fun toJson(): String =
        JSONObject()
            .put("price", price)
            .put("way", way)
            .put("pick", pick ?: JSONObject.NULL)
            .put("day", time.day?.toString() ?: JSONObject.NULL)
            .put("from", time.from?.toString() ?: JSONObject.NULL)
            .put("to", time.to?.toString() ?: JSONObject.NULL)
            .put("loading", loading ?: JSONObject.NULL)
            .put("until", until ?: JSONObject.NULL)
            .put("note", note)
            .toString()

    override fun toString(): String = "ItemTermsDraft"

    companion object {
        /** Another day or time than the seller's own. */
        const val OTHER = "other"

        /** The hour is settled later. */
        const val ANY = "any"

        fun from(choices: ItemChoices): ItemTermsDraft = from(choices, choices.terms)

        /** What the form starts with. */
        fun from(
            choices: ItemChoices,
            terms: ItemTermsDto,
        ): ItemTermsDraft {
            val start = terms.startsAt.zoned(choices.clock)
            val end = terms.endsAt.zoned(choices.clock)
            val theirs =
                choices.way(terms.handoff)?.hours?.firstOrNull { hours ->
                    val opens = hours.startsAt.zoned(choices.clock)
                    val closes = hours.endsAt.zoned(choices.clock)
                    start != null && opens != null && closes != null && opens <= start && closes >= (end ?: start)
                }
            return ItemTermsDraft(
                price = terms.itemCents.takeIf { it > 0 }?.let { typedDollars(it / 100.0) }.orEmpty(),
                way = terms.handoff,
                pick = if (start == null) null else theirs?.startsAt ?: OTHER,
                time = TypedTime(start?.toLocalDate(), start?.toLocalTime(), end?.toLocalTime()),
                loading = terms.loading,
            )
        }

        fun fromJson(text: String?): ItemTermsDraft? =
            text?.let {
                runCatching {
                    val kept = JSONObject(it)
                    val said = { key: String -> if (kept.isNull(key)) null else kept.getString(key) }
                    ItemTermsDraft(
                        price = kept.getString("price"),
                        way = kept.getString("way"),
                        pick = said("pick"),
                        time =
                            TypedTime(
                                said("day")?.let(LocalDate::parse),
                                said("from")?.let(LocalTime::parse),
                                said("to")?.let(LocalTime::parse),
                            ),
                        loading = said("loading"),
                        until = said("until"),
                        note = kept.getString("note"),
                    )
                }.getOrNull()
            }
    }
}

/** Any day and hour, on the clock where the item is. */
internal val ItemChoices.anyWindow: TaskWindow get() = TaskWindow(null, null, clock)

/** "Today", "Tomorrow", "Sun", or with its date when it is more than six days away. */
internal fun nearDay(
    at: ZonedDateTime,
    now: ZonedDateTime = ZonedDateTime.now(at.zone),
): String =
    when (at.toLocalDate()) {
        now.toLocalDate() -> "Today"
        now.toLocalDate().plusDays(1) -> "Tomorrow"
        else -> dayWords(at, now)
    }
