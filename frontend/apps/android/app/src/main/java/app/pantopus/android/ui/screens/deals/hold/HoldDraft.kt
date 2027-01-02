@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.hold

import androidx.compose.runtime.saveable.Saver
import app.pantopus.android.data.api.models.deals.CardHoldSheetDto
import app.pantopus.android.data.api.models.deals.HoldCardDto
import app.pantopus.android.data.api.models.deals.HoldChoice
import app.pantopus.android.data.api.models.deals.HoldLabelsDto
import app.pantopus.android.data.api.models.deals.HoldRangeDto
import app.pantopus.android.ui.screens.deals.bid.asTyped
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.screens.deals.work.time
import java.time.Duration
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * What a buyer chooses before Pantopus may hold their card once (docs/product/deal-agent/13-spending-rules.md, sections 2 to 5).
 * It opens with nothing ticked, each time, and none of it is kept on the phone.
 */
data class HoldDraft(
    /** "Reserve one match for me" */
    val reserves: Boolean = false,
    /** "Allow one automatic hold" */
    val holds: Boolean = false,
    val cardId: String? = null,
    val purchase: String = "",
    val month: String = "",
    val week: HoldRangeDto = HoldRangeDto(),
    val weekend: HoldRangeDto = HoldRangeDto(),
) {
    override fun toString(): String = "HoldDraft"

    /** Less than the server's own most, never more. */
    fun purchaseProblem(sheet: CardHoldSheetDto): String? = limitProblem(purchase, sheet.perPurchase.mostCents ?: sheet.perPurchase.cents)

    /** [tooLittle]: the server's words for a month under one purchase, or under one booking. */
    fun monthProblem(
        sheet: CardHoldSheetDto,
        tooLittle: String = HoldLabelsDto().tooLittle,
    ): String? =
        limitProblem(month, sheet.month.mostCents ?: sheet.month.cents)
            ?: tooLittle.takeIf { (dollarsToCents(month) ?: 0) < (dollarsToCents(purchase) ?: 0) }

    /** What the server says about the month is about its own numbers. For others, the page with the words says it. */
    fun monthLine(sheet: CardHoldSheetDto): String? =
        sheet.used?.takeIf {
            dollarsToCents(month) == sheet.month.cents && (dollarsToCents(purchase) ?: 0) > sheet.month.cents - it.cents
        }?.line

    /** Everything is right for a hold; null until then. */
    fun choice(sheet: CardHoldSheetDto): HoldChoice? {
        val card = sheet.cards.firstOrNull { it.id == cardId && it.can }?.takeIf { sheet.blocked == null } ?: return null
        val problems = listOfNotNull(purchaseProblem(sheet), monthProblem(sheet), week.problem, weekend.problem)
        return if (problems.isNotEmpty()) {
            null
        } else {
            HoldChoice(card.id, dollarsToCents(purchase) ?: 0, dollarsToCents(month) ?: 0, sheet.textVersion, week, weekend)
        }
    }

    companion object {
        /** As the server fills it in: the most, 8 AM to 9 PM, and the card they use first, where it can be used for this. */
        fun of(sheet: CardHoldSheetDto) =
            HoldDraft(
                cardId = sheet.cards.firstOrNull(HoldCardDto::can)?.id,
                purchase = sheet.perPurchase.cents.asTyped(),
                month = sheet.month.cents.asTyped(),
                week = sheet.hours.week,
                weekend = sheet.hours.weekend,
            )

        private fun limitProblem(
            typed: String,
            most: Int,
        ): String? {
            val cents = dollarsToCents(typed) ?: 0
            return when {
                cents < LEAST_CENTS -> "Say how much."
                cents > most -> "At most $${most.asTyped()}."
                else -> null
            }
        }

        private const val LEAST_CENTS = 100
    }
}

private const val QUARTER = 15
private const val LEAST_MINUTES = 60L
private const val DAY_MINUTES = 24 * 60L
private const val ANY_TIME = "Any time"

/** A hold comes with thirty minutes to cancel, and they lie inside the hours too. */
private const val CANCEL_MINUTES = 30L
private val WIRE = DateTimeFormatter.ofPattern("HH:mm", Locale.US)
private val HOUR = DateTimeFormatter.ofPattern("h a", Locale.US)
private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)

/** "4 PM", "4:30 PM", "noon", "midnight": as the server says an hour. */
internal fun LocalTime.asHour(): String =
    when (this) {
        LocalTime.NOON -> "noon"
        LocalTime.MIDNIGHT -> "midnight"
        else -> format(if (minute == 0) HOUR else CLOCK)
    }

/** "9 AM to 7 PM", "6 PM to 2 AM", "Any time" */
internal val HoldRangeDto.words: String get() = if (any) ANY_TIME else "${from.time().asHour()} to ${to.time().asHour()}"

/** One line for both, or each with its days: "8 AM to 9 PM, weekends any time". */
internal fun hoursWords(
    week: HoldRangeDto,
    weekend: HoldRangeDto,
): String {
    val ends = if (weekend.any) ANY_TIME.lowercase() else weekend.words
    return if (week.sameAs(weekend)) week.words else "${week.words}, weekends $ends"
}

/** To the quarter before it: the server takes no other minutes. */
internal fun LocalTime.toQuarter(): String = withMinute(minute / QUARTER * QUARTER).format(WIRE)

/** What is wrong with these hours, or null: at least one, counted past midnight. */
internal val HoldRangeDto.problem: String?
    get() =
        when {
            any -> null
            from.time() == to.time() -> "Choose two different times, or “Any time”."
            Math.floorMod(Duration.between(from.time(), to.time()).toMinutes(), DAY_MINUTES) < LEAST_MINUTES -> "Leave at least an hour."
            else -> null
        }

/** They end on the next morning. "Until midnight" is still the end of the same day. */
internal val HoldRangeDto.isPastMidnight: Boolean get() = !any && to.time() < from.time() && to.time() != LocalTime.MIDNIGHT

private val NIGHT_BEGINS = LocalTime.of(21, 0)
private val NIGHT_ENDS = LocalTime.of(8, 0)

/** Some of it lies between 9 PM and 8 AM. */
internal val HoldRangeDto.isAtNight: Boolean
    get() = any || to.time() <= from.time() || from.time() < NIGHT_ENDS || to.time() > NIGHT_BEGINS

/** What waits for the hours, with the last moment a hold can still begin; null where nothing waits. [first]: how the server begins it. */
internal fun waitsWords(
    week: HoldRangeDto,
    weekend: HoldRangeDto,
    first: String? = null,
): String? {
    val until = listOf(week, weekend).firstOrNull { !it.any }?.to?.time() ?: return null
    val last = until.minusMinutes(CANCEL_MINUTES)
    return "${first ?: "Every hold, with all of its 30 minutes."} With “until ${until.asHour()}” the last one is at ${last.asHour()}."
}

/** While the hours are chosen: kept through a turn of the phone, as "09:00-19:00", with the times behind an "Any time" too. */
internal val RangeSaver: Saver<HoldRangeDto, String> =
    Saver(
        save = { "${it.from}-${it.to}-${it.any}" },
        restore = { kept -> kept.split('-').let { (from, to, any) -> HoldRangeDto(from, to, any.toBoolean()) } },
    )
