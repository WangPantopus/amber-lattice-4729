@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.mailbox.cards.sheet

import app.pantopus.android.data.api.models.mailbox.CardSheetKind
import app.pantopus.android.data.api.models.mailbox.CardSheetList
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

// How far off each occasion's day is, how to say it, and what is coming up, from the server's list and this phone's own
// date. The website's rules (components/mailbox/cards/cardSearch.ts), word for word. A day is as the server writes one
// ("2027-02-14"), so days compare as text.

/** The next time a card's day comes round, and how many days off that is. */
data class NextCardDay(val day: String, val away: Long)

private fun words(
    day: String,
    pattern: String,
): String = LocalDate.parse(day).format(DateTimeFormatter.ofPattern(pattern, Locale.US))

/** The next time its day comes round from [today]; null for any day. */
fun CardSheetKind.nextDay(today: String): NextCardDay? =
    days.firstOrNull { it >= today }?.let { NextCardDay(it, ChronoUnit.DAYS.between(LocalDate.parse(today), LocalDate.parse(it))) }

/**
 * "Feb 6", or "Mar 9 or 10" where the moon decides. Once this year's has passed: "Until Jan 10" while a late one can still
 * be sent, then "Dec 2027", so it never reads as this week's.
 */
fun CardSheetKind.dayLabel(today: String): String {
    val next = nextDay(today) ?: return ""
    val last = until
    return when {
        next.away > 300 && open && last != null && last >= today -> "Until ${words(last, "MMM d")}"
        next.away > 300 && next.day.take(4) != today.take(4) -> words(next.day, "MMM yyyy")
        else -> dayWords[next.day] ?: words(next.day, "MMM d")
    }
}

/** "Today", "Tomorrow", "Friday" within the week, then the date. */
fun CardSheetKind.whenWords(today: String): String {
    val next = nextDay(today) ?: return ""
    return when {
        next.away == 0L -> "Today"
        next.away == 1L -> "Tomorrow"
        next.away < 7 -> words(next.day, "EEEE")
        else -> dayLabel(today)
    }
}

/** What a search says of it: when its day is or, while it can't be sent, the month its cards are taken out again ("Back in November"). */
fun CardSheetKind.answerWords(today: String): String {
    val next = if (open) null else nextDay(today)
    val back = next?.let { LocalDate.parse(it.day).minusDays((lead ?: BACK_BEFORE).toLong()) } ?: return whenWords(today)
    return "Back in ${words(back.toString(), "MMMM")}"
}

/** How long before its day a card is back, for one whose list doesn't say. */
private const val BACK_BEFORE = 14

/**
 * What stands in "Coming up", at most three: the days within their own lead, soonest first, each until it's over, then a
 * season that is on. Never a quiet one, and never one that can't be made now.
 */
fun CardSheetList.comingUp(today: String): List<CardSheetKind> {
    val open = kinds.filter { it.open && !it.quiet }
    val days =
        open.mapNotNull { kind ->
            val next = kind.nextDay(today)
            if (next != null && kind.lead != null && next.away <= kind.lead) kind to next.away else null
        }.sortedBy { it.second }.map { it.first }
    val seasons = open.filter { kind -> kind.season.any { it.size == 2 && today >= it[0] && today <= it[1] } }
    return (days + seasons).take(3)
}
