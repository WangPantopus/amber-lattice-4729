@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.hold

import androidx.compose.runtime.saveable.Saver
import app.pantopus.android.data.api.models.deals.CardHoldSheetDto
import app.pantopus.android.data.api.models.deals.HoldCardDto
import app.pantopus.android.data.api.models.deals.HoldChoice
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

    fun monthProblem(sheet: CardHoldSheetDto): String? =
        limitProblem(month, sheet.month.mostCents ?: sheet.month.cents)
            ?: "The month can’t be less than one purchase.".takeIf { (dollarsToCents(month) ?: 0) < (dollarsToCents(purchase) ?: 0) }

    /** What the server says about the month is about its own numbers. For others, the page with the words says it. */
    fun monthLine(sheet: CardHoldSheetDto): String? =
        sheet.used?.takeIf {
            dollarsToCents(month) == sheet.month.cents && (dollarsToCents(purchase) ?: 0) > sheet.month.cents - it.cents
        }?.line

    /** Everything is right for a hold; null until then. */
    fun choice(sheet: CardHoldSheetDto): HoldChoice? {
        val card = sheet.cards.firstOrNull { it.id == cardId && it.can }?.takeIf { sheet.blocked == null } ?: return null
        val problems = listOfNotNull(purchaseProblem(sheet), monthProblem(sheet), hoursProblem(week, weekend, sheet.hours.widest))
        return if (problems.isNotEmpty()) {
            null
        } else {
            HoldChoice(card.id, dollarsToCents(purchase) ?: 0, dollarsToCents(month) ?: 0, sheet.textVersion, week, weekend)
        }
    }

    companion object {
        /** As the server fills it in: the most, the widest hours, and the card they use first, where it can be used for this. */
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

/** A hold comes with thirty minutes to cancel, and they lie inside the hours too. */
private const val CANCEL_MINUTES = 30L
private val WIRE = DateTimeFormatter.ofPattern("HH:mm", Locale.US)
private val HOUR = DateTimeFormatter.ofPattern("h a", Locale.US)
private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)

internal fun LocalTime.asHour(): String = format(if (minute == 0) HOUR else CLOCK)

/** "9 AM to 7 PM" */
internal val HoldRangeDto.words: String get() = "${from.time().asHour()} to ${to.time().asHour()}"

/** One line for both, or each with its days. */
internal fun hoursWords(
    week: HoldRangeDto,
    weekend: HoldRangeDto,
): String = if (week == weekend) week.words else "${week.words}, weekends ${weekend.words}"

/** To the quarter before it: the server takes no other minutes. */
internal fun LocalTime.toQuarter(): String = withMinute(minute / QUARTER * QUARTER).format(WIRE)

/** What is wrong with the hours, or null: at least an hour, and never wider than anybody may have them. */
internal fun hoursProblem(
    week: HoldRangeDto,
    weekend: HoldRangeDto,
    widest: HoldRangeDto,
): String? {
    val both = listOf(week, weekend)
    return when {
        both.any { it.from.time() < widest.from.time() || it.to.time() > widest.to.time() } ->
            "Never before ${widest.from.time().asHour()} or after ${widest.to.time().asHour()}."
        both.any { Duration.between(it.from.time(), it.to.time()).toMinutes() < LEAST_MINUTES } -> "Leave at least an hour."
        else -> null
    }
}

/** What waits for the hours, with the last moment of a weekday that a hold can still begin. */
internal fun waitsWords(week: HoldRangeDto): String {
    val until = week.to.time()
    val last = until.minusMinutes(CANCEL_MINUTES)
    return "Every hold, with all of its 30 minutes. With “until ${until.asHour()}” the last one is at ${last.asHour()}."
}

/** While the hours are chosen: kept through a turn of the phone, as "09:00-19:00". */
internal val RangeSaver: Saver<HoldRangeDto, String> =
    Saver(save = { "${it.from}-${it.to}" }, restore = { kept -> HoldRangeDto(kept.substringBefore('-'), kept.substringAfter('-')) })
