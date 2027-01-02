package app.pantopus.android.ui.screens.gigs.again

import app.pantopus.android.data.api.models.gigs.VisitEarlierTaskDto
import app.pantopus.android.data.api.models.gigs.VisitPersonDto
import app.pantopus.android.data.api.models.gigs.VisitRequestDto
import app.pantopus.android.data.api.models.gigs.VisitTermsDto
import app.pantopus.android.data.gigs.VisitWent
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.rangeWords
import app.pantopus.android.ui.screens.deals.handle.dayWords
import app.pantopus.android.ui.screens.deals.handle.hourWords
import app.pantopus.android.ui.screens.gigs.gigInstant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/*
 * What a private request for one more visit says at each of its steps, to the one of the two who reads it. The website and the
 * iPhone say the same.
 */

/** A start, a length and a price as they read, by the clock where the visit is. */
internal class VisitTime(
    val terms: VisitTermsDto,
    zoneId: String?,
) {
    val zone: ZoneId = visitZone(zoneId)
    private val starts: ZonedDateTime? = gigInstant(terms.start)?.atZone(zone)

    /** "Sat, Jan 16"; "that day" where the answer held no time that can be read. */
    val day: String get() = starts?.let { dayWords(it) } ?: "that day"

    /** "Saturday" */
    val weekday: String get() = starts?.format(WEEKDAY) ?: "that day"

    /** "Sat, Jan 16 · 9–11 AM" */
    val whenWords: String
        get() {
            val from = starts ?: return day
            val hours = terms.minutes?.let { rangeWords(from, from.plusMinutes(it.toLong())) } ?: hourWords(from)
            return "$day · $hours"
        }

    val length: String? get() = terms.minutes?.let(VisitWords::length)

    val price: String get() = VisitWords.price(terms.price)

    private companion object {
        val WEEKDAY: DateTimeFormatter = DateTimeFormatter.ofPattern("EEEE", Locale.US)
    }
}

internal fun visitZone(id: String?): ZoneId = id?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()

internal object VisitWords {
    const val GONE = "This request could not be found."
    const val SAME_PLACE = "Same place as last time"
    const val NOTHING_BOOKED = "Nothing was booked."
    private const val UNSURE = "We couldn’t confirm that. Send it again: it arrives only once."
    private const val HOUR = 60
    private const val CENTS = 100
    private val DONE: DateTimeFormatter = DateTimeFormatter.ofPattern("MMM d", Locale.US)

    /** Why it didn't go, in the server's own sentence where it wrote one. */
    fun refusal(went: VisitWent.Refused): String =
        when {
            went.isGone -> GONE
            went.isOffline -> DealWords.OFFLINE
            else -> went.words ?: UNSURE
        }

    /** "45 minutes", "1 hour", "2 hours 30 minutes". */
    fun length(minutes: Int): String {
        val hours = minutes / HOUR
        val rest = minutes % HOUR
        return listOfNotNull(
            if (hours == 0) null else "$hours ${if (hours == 1) "hour" else "hours"}",
            if (rest == 0) null else "$rest minutes",
        ).joinToString(" ")
    }

    fun price(price: Double): String {
        val cents = Math.round(price * CENTS)
        return when {
            cents <= 0 -> "Free"
            cents % CENTS == 0L -> "$${cents / CENTS}"
            else -> String.format(Locale.US, "$%.2f", price)
        }
    }

    /** "Sat, Jan 16, 9 AM": a last moment to answer, or the one it ended at. */
    fun moment(
        iso: String?,
        zone: ZoneId,
    ): String? = gigInstant(iso)?.atZone(zone)?.let { "${dayWords(it)}, ${hourWords(it)}" }

    /** "Yard cleanup, $65, done Jan 2" */
    fun earlier(task: VisitEarlierTaskDto): String =
        listOfNotNull(
            task.title,
            task.price?.takeIf { it > 0 }?.let(::price),
            gigInstant(task.doneAt)?.atZone(ZoneId.systemDefault())?.let { "done ${it.format(DONE)}" },
        ).joinToString(", ")

    /** What the one reading it is told of the other: a helper's reviews, or that a poster's home is verified and how far it is. */
    fun about(person: VisitPersonDto): String {
        if (person.verifiedHome != null || person.miles != null) {
            val miles = person.miles?.let { if (it < 1) "less than 1 mi" else "$it mi" }
            return listOfNotNull("Verified home".takeIf { person.verifiedHome == true }, miles).joinToString(" · ")
        }
        val rating = person.rating ?: return "No reviews yet"
        val count = person.reviews ?: 0
        return "★ ${String.format(Locale.US, "%.1f", rating)} ($count ${if (count == 1) "review" else "reviews"})"
    }

    /** How the time fits the helper's own calendar. Never said to the poster. */
    fun fits(yourTime: String?): String? =
        when (yourTime) {
            "free" -> "You’re free then"
            "busy" -> "Your calendar has something then"
            "unclear" -> "Check your own calendar"
            else -> null
        }
}

/** Where a request stands: one headline and what follows from it. */
internal data class VisitStanding(
    val title: String,
    val line: String? = null,
    val tone: DealTone = DealTone.Plain,
)

internal val VisitRequestDto.zone: ZoneId get() = visitZone(timeZone)
internal val VisitRequestDto.otherName: String get() = other?.name ?: "Someone"

/** Nobody is booked, and somebody still can be. */
internal val VisitRequestDto.isWaiting: Boolean get() = state in setOf("asked", "suggested", "holding", "unpaid")
internal val VisitRequestDto.askedTime: VisitTime get() = VisitTime(asked, timeZone)

/** As agreed, else as suggested where there was a change, else as asked. */
internal val VisitRequestDto.agreedTime: VisitTime get() = VisitTime(agreed ?: change?.terms ?: asked, timeZone)
internal val VisitRequestDto.changedTime: VisitTime? get() = change?.let { VisitTime(it.terms, timeZone) }

/** The bar at the top. */
internal val VisitRequestDto.pageTitle: String get() = if (isHelpers) "Request from $otherName" else "Your request"

/** A step this version of the app doesn't know has its title, the way to a newer one, and no button. */
internal val VisitRequestDto.isKnown: Boolean
    get() = isWaiting || state in setOf("booked", "declined", "passed", "no_answer", "not_paid", "taken_back", "ended")

/** What the work is made of is read until it is over, also at a step this version doesn't know. */
internal val VisitRequestDto.showsWork: Boolean get() = isWaiting || state == "booked" || !isKnown

/** "Yes, Sunday works"; where only the length or the price is another, "Yes, that works". */
internal val VisitRequestDto.yesToChange: String
    get() = changedTime?.takeIf { it.day != askedTime.day }?.let { "Yes, ${it.weekday} works" } ?: "Yes, that works"

internal val VisitRequestDto.until: String get() = VisitWords.moment(answerBy, zone) ?: "the visit"

/** "Your request ended Sat, Jan 16, 9 AM." */
private fun VisitRequestDto.ended(words: String): String = "$words${VisitWords.moment(endedAt, zone)?.let { " $it" }.orEmpty()}."

internal fun VisitRequestDto.standing(): VisitStanding =
    when {
        !isKnown -> VisitStanding(title, "Open the latest version of Pantopus to answer this.")
        else -> moneyStanding() ?: if (isHelpers) helperReads() else posterReads()
    }

private fun VisitRequestDto.posterReads(): VisitStanding {
    val name = otherName
    return when (state) {
        "asked" -> VisitStanding("Sent to $name", "$name has until $until to answer. Nobody else can see it.", DealTone.Info)
        "suggested" ->
            VisitStanding("$name suggests a change", "Answer by $until. Nothing is booked until you say yes.", DealTone.Info)
        "booked" -> VisitStanding("$name is booked for ${agreedTime.whenWords}", tone = DealTone.Good)
        "declined" -> VisitStanding("$name can’t make ${askedTime.day}", whyNot())
        "passed" -> VisitStanding("You passed on ${changedTime?.day ?: "the change"}", "$name was told. This request has ended.")
        "no_answer" ->
            if (endedBy == "poster") {
                VisitStanding("You didn’t answer in time", "${ended("The suggestion ended")} Nobody is booked.")
            } else {
                VisitStanding("$name didn’t answer in time", "${ended("Your request ended")} Nobody is booked.")
            }
        "taken_back" ->
            VisitStanding(if (endedBy == "helper") "$name took it back" else "You took this request back", VisitWords.NOTHING_BOOKED)
        else -> VisitStanding("This request has ended", VisitWords.NOTHING_BOOKED)
    }
}

/** Why, where the helper said so. */
private fun VisitRequestDto.whyNot(): String =
    when (answer?.reason) {
        "busy" -> "$otherName is busy at that time. Nobody is booked."
        "break" -> "$otherName is taking a break. Nobody is booked."
        else -> "Nobody is booked."
    }

private fun VisitRequestDto.helperReads(): VisitStanding {
    val name = otherName
    val over = "This request has ended"
    return when (state) {
        "asked" -> VisitStanding("Only you were asked. Nobody else can see it.", "Answer by $until.", DealTone.Info)
        "suggested" ->
            VisitStanding(
                "You suggested ${changedTime?.whenWords ?: "a change"}",
                "$name has until $until to answer. Nothing is booked yet. If $name says no, this request ends.",
                DealTone.Info,
            )
        "booked" -> VisitStanding("You’re booked for ${agreedTime.whenWords}", tone = DealTone.Good)
        "declined" -> VisitStanding("You said no", "$name was told. $over.")
        "passed" -> VisitStanding("$name said no to your change", "$over. ${VisitWords.NOTHING_BOOKED}")
        "no_answer" ->
            if (endedBy == "poster") {
                VisitStanding("$name didn’t answer in time", "$over. ${VisitWords.NOTHING_BOOKED}")
            } else {
                VisitStanding(over, "${ended("It was open until")} $name may have made other plans.")
            }
        "taken_back" ->
            VisitStanding(if (endedBy == "helper") "You took it back" else "$name took this request back", VisitWords.NOTHING_BOOKED)
        else -> VisitStanding(over, VisitWords.NOTHING_BOOKED)
    }
}
