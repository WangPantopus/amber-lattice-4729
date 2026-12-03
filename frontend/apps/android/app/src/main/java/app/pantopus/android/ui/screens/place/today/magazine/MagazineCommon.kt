package app.pantopus.android.ui.screens.place.today.magazine

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.provider.CalendarContract
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.api.models.aroundyou.MagazineUpcomingDto
import app.pantopus.android.data.api.models.aroundyou.StoryActionItemDto
import app.pantopus.android.data.api.models.aroundyou.StoryCardDto
import app.pantopus.android.data.api.models.aroundyou.StoryHeroDto
import app.pantopus.android.data.api.models.aroundyou.StoryMediaItemDto
import app.pantopus.android.ui.theme.PantopusColors
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.time.temporal.ChronoUnit
import java.util.Locale

/*
 * What Around you's magazine and its Story Reader share (`CONTRACT.md` §4): the editorial serif, the topic colour, the
 * time words, opening an outlet's page and adding an event to the calendar. Parity twins: iOS `Magazine/`, web
 * `components/hub/around-you/`.
 */

/** The editorial serif for headlines (the design's "New York" / Georgia stack; Noto Serif on Android). */
val EditorialSerif: FontFamily = FontFamily.Serif

/** A magazine row's headline: serif 19/25, a touch tight. */
val MagazineRowHeadline: TextStyle =
    TextStyle(fontFamily = EditorialSerif, fontWeight = FontWeight.Medium, fontSize = 19.sp, lineHeight = 25.sp, letterSpacing = (-0.01).em)

/** The lead story's headline: serif 24/31. */
val MagazineLeadHeadline: TextStyle =
    TextStyle(
        fontFamily = EditorialSerif,
        fontWeight = FontWeight.Medium,
        fontSize = 24.sp,
        lineHeight = 31.sp,
        letterSpacing = (-0.015).em,
    )

/** A shelf card's headline: serif 18/24. */
val MagazineShelfHeadline: TextStyle =
    TextStyle(fontFamily = EditorialSerif, fontWeight = FontWeight.Medium, fontSize = 18.sp, lineHeight = 24.sp, letterSpacing = (-0.01).em)

/** The topic Around you colours a story with: amber for a sensitive story (and Crime & safety), else primary. */
fun StoryCardDto.topicColor(): Color = if (isSensitive || topic == TOPIC_CRIME) PantopusColors.warmAmber else PantopusColors.primary600

/** "Politics & gov", or a readable fallback when the server sent no label (an id this build doesn't know). */
val StoryCardDto.topicWords: String
    get() = topicLabel.ifBlank { topic.replace('_', ' ').replaceFirstChar { it.titlecase(Locale.getDefault()) } }

const val TOPIC_CRIME = "crime"

/** A time the server wrote with a Z or with an offset; null when it can't be read. */
fun instantOfOrNull(iso: String?): Instant? {
    if (iso.isNullOrBlank()) return null
    return try {
        Instant.parse(iso)
    } catch (_: DateTimeParseException) {
        try {
            OffsetDateTime.parse(iso).toInstant()
        } catch (_: DateTimeParseException) {
            null
        }
    }
}

private const val MINUTES_PER_HOUR = 60L
private const val HOURS_PER_DAY = 24L
private const val DAYS_PER_WEEK = 7L

/** "Just now", "18m ago", "3h ago", "Yesterday", "4 days ago", "Nov 24": how long ago [iso] was. */
fun agoLabel(
    iso: String?,
    nowMs: Long,
    zone: ZoneId = ZoneId.systemDefault(),
): String? {
    val then = instantOfOrNull(iso) ?: return null
    val now = Instant.ofEpochMilli(nowMs)
    val minutes = Duration.between(then, now).toMinutes().coerceAtLeast(0)
    val days = ChronoUnit.DAYS.between(then.atZone(zone).toLocalDate(), now.atZone(zone).toLocalDate())
    // Hours for the last day (as the web's "21h ago"), then days.
    return when {
        minutes < 2 -> "Just now"
        minutes < MINUTES_PER_HOUR -> "${minutes}m ago"
        minutes < MINUTES_PER_HOUR * HOURS_PER_DAY -> "${minutes / MINUTES_PER_HOUR}h ago"
        days <= 1L -> "Yesterday"
        days < DAYS_PER_WEEK -> "$days days ago"
        else -> then.atZone(zone).format(DateTimeFormatter.ofPattern("MMM d", Locale.getDefault()))
    }
}

/** "Updated 18m ago", "Updated yesterday" for a card: its update, or its publication when it has none. */
fun StoryCardDto.updatedLabel(nowMs: Long): String? = agoLabel(updatedAt ?: publishedAt, nowMs)?.let { "Updated ${it.midSentence()}" }

/** "Just now" and "Yesterday" read in lower case after a word ("Updated yesterday"); dates and counts stay. */
fun String.midSentence(): String = if (this == "Just now" || this == "Yesterday") replaceFirstChar { it.lowercase() } else this

/** "8:15 AM" (today), "Yesterday 6:40 AM" or "Mon, Nov 30 7:00 AM": when [iso] was, for the reader's meta line. */
fun clockLabel(
    iso: String?,
    nowMs: Long,
    zone: ZoneId = ZoneId.systemDefault(),
): String? {
    val then = instantOfOrNull(iso)?.atZone(zone) ?: return null
    val today = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
    val time = then.format(DateTimeFormatter.ofPattern("h:mm a", Locale.getDefault()))
    val days = ChronoUnit.DAYS.between(then.toLocalDate(), today)
    return when (days) {
        0L -> time
        1L -> "Yesterday $time"
        else -> then.format(DateTimeFormatter.ofPattern("EEE, MMM d", Locale.getDefault())) + " " + time
    }
}

/** "Today", "Yesterday", "Sunday, Nov 29": the day heading Earlier groups stories under. */
fun dayHeading(
    iso: String?,
    nowMs: Long,
    zone: ZoneId = ZoneId.systemDefault(),
): String {
    val day = instantOfOrNull(iso)?.atZone(zone)?.toLocalDate() ?: return "Earlier"
    val today = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
    return when (ChronoUnit.DAYS.between(day, today)) {
        0L -> "Today"
        1L -> "Yesterday"
        else -> {
            val pattern = if (day.year == today.year) "EEEE, MMM d" else "EEEE, MMM d, yyyy"
            day.format(DateTimeFormatter.ofPattern(pattern, Locale.getDefault()))
        }
    }
}

/** The zone an event's times are local to: its own IANA zone, else the phone's. */
fun zoneOf(timezone: String?): ZoneId = timezone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()

/**
 * "THU · Dec 4": a Coming up card's date chip, in the event's own zone. An event already under way (it began before
 * today) says when it ends instead: "Through Sun, Jan 4" (`ends_at` is its last day, CONTRACT §7b).
 */
fun upcomingDayChip(
    item: MagazineUpcomingDto,
    nowMs: Long = System.currentTimeMillis(),
): String? {
    val zone = zoneOf(item.timezone)
    val start = instantOfOrNull(item.startsAt)?.atZone(zone) ?: return null
    val end = instantOfOrNull(item.endsAt)?.atZone(zone)
    val today = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
    if (end != null && start.toLocalDate().isBefore(today) && !end.toLocalDate().isBefore(today)) {
        return "Through " + end.format(DateTimeFormatter.ofPattern("EEE, MMM d", Locale.getDefault()))
    }
    return start.format(DateTimeFormatter.ofPattern("EEE", Locale.getDefault())).uppercase(Locale.getDefault()) + " · " +
        start.format(DateTimeFormatter.ofPattern("MMM d", Locale.getDefault()))
}

/** "Fri, Dec 18 · 5:00 PM PT", "Sat, Dec 20 · All day" or "Fri, Nov 27 – Fri, Dec 11 · All day", for an action card (web parity). */
fun actionWhen(item: StoryActionItemDto): String? {
    val zone = zoneOf(item.timezone)
    val start = instantOfOrNull(item.startsAt)?.atZone(zone) ?: return null
    val end = instantOfOrNull(item.endsAt)?.atZone(zone)
    val dayFormat = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.getDefault())
    val day = start.format(dayFormat)
    if (item.allDay) {
        // A multi-day event names its last day too (`ends_at` is that day, CONTRACT §7b).
        val last = end?.takeIf { it.toLocalDate().isAfter(start.toLocalDate()) }?.format(dayFormat)
        return if (last != null) "$day – $last · All day" else "$day · All day"
    }
    val time = timeRange(start, end)
    val zoneName = start.format(DateTimeFormatter.ofPattern("zzz", Locale.getDefault()))
    return "$day · $time $zoneName".trim()
}

private fun timeRange(
    start: ZonedDateTime,
    end: ZonedDateTime?,
): String {
    val format = DateTimeFormatter.ofPattern("h:mm a", Locale.getDefault())
    if (end == null) return start.format(format)
    val endText =
        if (end.toLocalDate() == start.toLocalDate()) {
            end.format(format)
        } else {
            end.format(DateTimeFormatter.ofPattern("EEE h:mm a", Locale.getDefault()))
        }
    return "${start.format(format)} – $endText"
}

/**
 * Opens [url] outside the app's own pages: a Chrome Custom Tab (`CONTRACT.md` §3.6), or the browser when there is no
 * Custom Tabs browser. Only a web address with a host opens ([ExternalLinks], the app's one rule for addresses others
 * set: an outlet's link, an official site, an alert's or a Coming up item's page); nothing happens on a phone with no
 * browser.
 */
fun openOutside(
    context: Context,
    url: String?,
) {
    val uri = ExternalLinks.webUri(url) ?: return
    try {
        CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(context, uri)
    } catch (_: ActivityNotFoundException) {
        try {
            context.startActivity(
                Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        } catch (_: ActivityNotFoundException) {
            // No browser on this phone: the story stays readable.
        }
    }
}

/** A photo hero's pictures that can be shown: web addresses only ([ExternalLinks]), each once (the server repeats some). */
internal val StoryHeroDto.photos: List<StoryMediaItemDto>
    get() = items.filter { ExternalLinks.isWeb(it.url) }.distinctBy { it.url }

/**
 * "Add to Calendar" (`Intent.ACTION_INSERT` on the calendar provider): the event with its times, place and link. Returns
 * false when no calendar app can take it, so the caller can say so.
 */
@Suppress("LongParameterList")
fun addToCalendar(
    context: Context,
    title: String,
    startsAt: String,
    endsAt: String?,
    allDay: Boolean,
    timezone: String?,
    placeLabel: String?,
    detail: String?,
    url: String?,
): Boolean {
    val zone = zoneOf(timezone)
    val start = instantOfOrNull(startsAt) ?: return false
    // An all-day event is midnight to midnight of its own local day(s); a timed one without an end lasts an hour.
    val begin: Long
    val finish: Long
    if (allDay) {
        val firstDay: LocalDate = start.atZone(zone).toLocalDate()
        val lastDay: LocalDate = instantOfOrNull(endsAt)?.atZone(zone)?.toLocalDate()?.takeIf { !it.isBefore(firstDay) } ?: firstDay
        begin = firstDay.atStartOfDay(ZoneId.of("UTC")).toInstant().toEpochMilli()
        finish = lastDay.plusDays(1).atStartOfDay(ZoneId.of("UTC")).toInstant().toEpochMilli()
    } else {
        begin = start.toEpochMilli()
        finish = instantOfOrNull(endsAt)?.toEpochMilli()?.takeIf { it > begin } ?: (begin + Duration.ofHours(1).toMillis())
    }
    val description = listOfNotNull(detail?.takeIf { it.isNotBlank() }, url?.takeIf { it.isNotBlank() }).joinToString("\n\n")
    val intent =
        Intent(Intent.ACTION_INSERT).apply {
            data = CalendarContract.Events.CONTENT_URI
            putExtra(CalendarContract.Events.TITLE, title)
            putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, begin)
            putExtra(CalendarContract.EXTRA_EVENT_END_TIME, finish)
            putExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, allDay)
            putExtra(CalendarContract.Events.EVENT_TIMEZONE, if (allDay) "UTC" else zone.id)
            placeLabel?.takeIf { it.isNotBlank() }?.let { putExtra(CalendarContract.Events.EVENT_LOCATION, it) }
            if (description.isNotEmpty()) putExtra(CalendarContract.Events.DESCRIPTION, description)
        }
    return try {
        context.startActivity(intent)
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
}

/** A Coming up card's "+ Cal": the whole location when the server sends it, else the card's venue. */
fun addToCalendar(
    context: Context,
    item: MagazineUpcomingDto,
): Boolean {
    val where = item.location?.takeIf { it.isNotBlank() } ?: item.placeLabel
    return addToCalendar(context, item.title, item.startsAt, item.endsAt, item.allDay, item.timezone, where, null, item.url)
}

/** An action card's "Add to Calendar". */
fun addToCalendar(
    context: Context,
    item: StoryActionItemDto,
): Boolean =
    addToCalendar(
        context = context,
        title = item.title,
        startsAt = item.startsAt,
        endsAt = item.endsAt,
        allDay = item.allDay,
        timezone = item.timezone,
        placeLabel = item.placeLabel,
        detail = item.detail,
        url = item.url,
    )
