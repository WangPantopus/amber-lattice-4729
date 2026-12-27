@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.bid

import app.pantopus.android.data.api.models.deals.BidAnswerDto
import app.pantopus.android.data.api.models.deals.BidExtraDto
import app.pantopus.android.data.api.models.deals.BidScopeDto
import app.pantopus.android.data.api.models.deals.ExtraOfferDto
import app.pantopus.android.data.api.models.deals.GigRequirementDto
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.data.api.models.gigs.GigPriceStyle
import app.pantopus.android.data.api.models.offers.BidDto
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.gigs.gigInstant
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.TimeZone

/** An extra as it is typed: how many, and what they cost together. */
data class TypedExtra(
    /** None until one is added; a thing that comes only once has no count. */
    val quantity: Int = 0,
    val amount: String = "",
) {
    val cents: Int? get() = dollarsToCents(amount)?.takeIf { it > 0 }
}

/** What a helper writes in "Send a bid" (09B). It survives a rotation, a stopped app and "Save draft" as [toJson]. */
data class BidForm(
    val amount: String = "",
    val startsAt: String? = null,
    val endsAt: String? = null,
    /** By the requirement's key; one that isn't here was never answered, which counts as unsure. */
    val answers: Map<String, String> = emptyMap(),
    val extras: Map<String, TypedExtra> = emptyMap(),
    val note: String = "",
) {
    val amountValue: Double? get() = dollarsToCents(amount)?.takeIf { it > 0 }?.let { it / 100.0 }

    fun answer(key: String): String? = answers[key]

    fun toJson(): String =
        JSONObject()
            .put("amount", amount)
            .put("starts", startsAt ?: JSONObject.NULL)
            .put("ends", endsAt ?: JSONObject.NULL)
            .put("answers", JSONObject(answers))
            .put(
                "extras",
                JSONObject().also { all ->
                    extras.forEach { (key, extra) -> all.put(key, JSONObject().put("n", extra.quantity).put("amount", extra.amount)) }
                },
            ).put("note", note)
            .toString()

    /** What goes out, against the task's list that is on the screen: only its own keys. */
    fun scope(
        asked: List<GigRequirementDto>,
        version: Int?,
    ): BidScopeDto =
        BidScopeDto(
            version = version,
            answers = asked.map { BidAnswerDto(it.key, answers[it.key] ?: BidAnswerDto.UNSURE) },
            extras = extras.mapNotNull { (key, extra) -> extra.cents?.let { BidExtraDto(key, extra.quantity.coerceAtLeast(1), it) } },
        )

    companion object {
        fun fromJson(text: String?): BidForm? =
            text?.let {
                runCatching {
                    val json = JSONObject(it)
                    val answers = json.getJSONObject("answers")
                    val extras = json.getJSONObject("extras")
                    BidForm(
                        amount = json.optString("amount"),
                        startsAt = json.optString("starts").takeUnless { json.isNull("starts") },
                        endsAt = json.optString("ends").takeUnless { json.isNull("ends") },
                        answers = answers.keyList().associateWith { key -> answers.getString(key) },
                        extras =
                            extras.keyList().associateWith { key ->
                                extras.getJSONObject(key).let { one -> TypedExtra(one.optInt("n", 1), one.optString("amount")) }
                            },
                        note = json.optString("note"),
                    )
                }.getOrNull()
            }

        /** A bid that is out already, opened to change or confirm. */
        fun from(bid: BidDto): BidForm =
            BidForm(
                amount = bid.bidAmount?.let(::typedDollars).orEmpty(),
                startsAt = bid.startsAt,
                endsAt = bid.endsAt,
                // As the server has them; one that was never given comes back as "unsure".
                answers = bid.scope?.answers.orEmpty().associate { it.key to it.answer },
                extras = bid.scope?.extras.orEmpty().associate { it.key to TypedExtra(it.quantity, typedDollars(it.amountCents / 100.0)) },
                note = bid.message.orEmpty(),
            )
    }
}

private fun JSONObject.keyList(): List<String> = keys().asSequence().map { it.toString() }.toList()

/** Why the form was opened: a price of their own, a yes to the posted one, or another price for it. */
enum class BidPurpose(val wire: String) {
    Bid("bid"),
    Yes("yes"),
    Suggest("suggest"),
    ;

    companion object {
        fun of(
            wire: String?,
            gig: GigDto,
        ): BidPurpose =
            when {
                gig.priceStyle != GigPriceStyle.SET_PRICE -> Bid
                wire == Suggest.wire -> Suggest
                else -> Yes
            }
    }
}

internal fun dollarsToCents(typed: String): Int? = typed.trim().toBigDecimalOrNull()?.movePointRight(2)?.toBigInteger()?.toInt()

internal fun typedDollars(value: Double): String =
    if (value % 1.0 == 0.0) {
        value.toLong().toString()
    } else {
        String.format(
            Locale.US,
            "%.2f",
            value,
        )
    }

/** Digits and one point, two places after it. */
internal fun cleanDollars(typed: String): String {
    val kept = typed.filter { it.isDigit() || it == '.' }
    val whole = kept.substringBefore('.').take(MOST_DIGITS)
    return if ('.' in kept) whole + "." + kept.substringAfter('.').filter { it.isDigit() }.take(2) else whole
}

/** What the answers add up to, under them (contract section 15). */
data class Coverage(
    val title: String,
    val line: String,
    val tone: DealTone,
)

internal fun coverageOf(
    asked: List<GigRequirementDto>,
    form: BidForm,
    /** "bid", "quote" or "offer". */
    word: String = "bid",
): Coverage? {
    if (asked.isEmpty()) return null
    // Before anything is typed nobody needs telling; with a price in it, the form is on its way to the poster.
    if (form.amount.isBlank() && asked.none { it.key in form.answers }) return null
    val silent = asked.count { it.key !in form.answers }
    val left = asked.count { form.answers[it.key] == BidAnswerDto.EXCLUDED }
    val unsure = asked.count { form.answers[it.key] == BidAnswerDto.UNSURE }
    return when {
        left == 1 -> Coverage("One requirement isn’t covered", "The poster asked for it. You can still send the $word.", DealTone.Warn)
        left > 1 ->
            Coverage(
                "${DealWords.numberFirst(left)} requirements aren’t covered",
                "The poster asked for them. You can still send the $word.",
                DealTone.Warn,
            )
        // Unsure is an answer; silence isn't.
        silent > 0 -> {
            val things = if (silent == 1) "One thing isn’t" else "${DealWords.numberFirst(silent)} things aren’t"
            Coverage("$things answered yet", "The poster will see “not said”.", DealTone.Warn)
        }
        unsure > 0 -> Coverage("You’re unsure about ${DealWords.number(unsure)}", "The poster will see that.", DealTone.Info)
        asked.size == 1 -> Coverage("The one requirement is covered", REVIEW_NEXT, DealTone.Info)
        else -> Coverage("All ${DealWords.number(asked.size)} requirements covered", REVIEW_NEXT, DealTone.Info)
    }
}

private const val REVIEW_NEXT = "Review your take-home estimate next."

/** "Extra bags × 4, $8", or "None". */
internal fun extrasWords(
    offered: List<ExtraOfferDto>,
    form: BidForm,
): String {
    val chosen =
        offered.mapNotNull { offer ->
            val extra = form.extras[offer.key]?.takeIf { it.cents != null } ?: return@mapNotNull null
            "${offer.label}${if (extra.quantity > 1) " × ${extra.quantity}" else ""}, $${extra.amount}"
        }
    return chosen.joinToString("\n").ifEmpty { "None" }
}

// ---- "Your time" ----

private const val NOON = 12
private const val MOST_DIGITS = 6
private val HOUR = DateTimeFormatter.ofPattern("h", Locale.US)
private val HOUR_MINUTE = DateTimeFormatter.ofPattern("h:mm", Locale.US)

private fun ZonedDateTime.clock(half: Boolean): String {
    if (minute == 0 && hour == NOON) return "noon"
    if (minute == 0 && hour == 0) return "midnight"
    return format(if (minute == 0) HOUR else HOUR_MINUTE) + if (half) format(DateTimeFormatter.ofPattern(" a", Locale.US)) else ""
}

/** "10–11 AM", "9 AM–noon": as the server writes a time. */
internal fun rangeWords(
    from: ZonedDateTime,
    to: ZonedDateTime,
): String {
    val named = setOf("noon", "midnight")
    val sameHalf = (from.hour < NOON) == (to.hour < NOON) && from.toLocalDate() == to.toLocalDate()
    val plain = sameHalf && from.clock(false) !in named && to.clock(false) !in named
    return "${from.clock(half = !plain)}–${to.clock(half = true)}"
}

internal fun String?.zoned(zone: ZoneId = ZoneId.systemDefault()): ZonedDateTime? = gigInstant(this)?.atZone(zone)

/** The clock at the task: that is the one a helper's time is meant in. */
internal val GigDto.zone: ZoneId get() = timeZone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()

/** "Pacific Time", when the phone's own clock says something else than the one at the task. */
internal fun GigDto.otherClock(): String? = zone.otherClock()

internal fun ZoneId.otherClock(now: Instant = Instant.now()): String? =
    takeIf { it.rules.getOffset(now) != ZoneId.systemDefault().rules.getOffset(now) }
        ?.let { TimeZone.getTimeZone(it).getDisplayName(false, TimeZone.LONG, Locale.US).replace(" Standard Time", " Time") }

/** "Pacific Time", from the server's name of the task's clock; null where the phone's own says the same. */
internal fun String?.otherClockName(): String? = this?.let { runCatching { ZoneId.of(it) }.getOrNull() }?.otherClock()

/** "Sat, Jan 2 · 10–11 AM", or null while there is none. */
internal fun BidForm.timeWords(gig: GigDto): String? {
    val from = startsAt.zoned(gig.zone) ?: return null
    val to = endsAt.zoned(gig.zone) ?: return null
    val day = gig.timeWindowStart.zoned(gig.zone)?.toLocalDate()
    // The heading over the form says the day already.
    val named = if (day == from.toLocalDate()) "" else from.format(DateTimeFormatter.ofPattern("EEE, MMM d · ", Locale.US))
    return named + rangeWords(from, to) + gig.otherClock()?.let { "\n$it" }.orEmpty()
}

/** The task and its day: "Leaf cleanup · Saturday". */
internal fun GigDto.titleAndDay(now: Instant = Instant.now()): String {
    val at = (timeWindowStart ?: scheduledStart).zoned(zone) ?: return title
    val days = java.time.temporal.ChronoUnit.DAYS.between(now.atZone(at.zone).toLocalDate(), at.toLocalDate())
    val day = at.format(DateTimeFormatter.ofPattern(if (days in 0..6) "EEEE" else "EEEE, MMMM d", Locale.US))
    // "Clear the leaves Saturday" says its day already.
    return if (title.trim().endsWith(day, ignoreCase = true)) title.trim() else "$title · $day"
}

/** An amount from the server as somebody would have typed it. */
internal fun Int?.asTyped(): String = this?.takeIf { it > 0 }?.let { typedDollars(it / 100.0) }.orEmpty()
