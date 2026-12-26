package app.pantopus.android.ui.screens.crewday

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.CalendarContract
import app.pantopus.android.data.api.models.crewday.CrewDayAddressDto
import app.pantopus.android.data.api.models.crewday.CrewDayOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.ui.components.shareText
import java.time.OffsetDateTime

// Where Crew Day hands off to the phone: the share sheet, the calendar and the maps app.

/** Only the public invitation is ever shared: never a visit, a price or an address. */
fun Context.shareCrewDay(day: CrewDayOfferDto) = shareCrewDay(day.title, day.dateText, day.windowText, day.shareUrl)

fun Context.shareCrewDay(
    title: String,
    dateText: String,
    windowText: String,
    shareUrl: String,
) = shareText("$title, $dateText, $windowText. See what's included and check a price for your home. $shareUrl", "Share with a neighbor")

/** The visit in the phone's own calendar app, to look over and save there. False: no app could take it. */
fun Context.addCrewDayToCalendar(visit: CrewDayVisitDto): Boolean {
    val event = visit.calendar ?: return false
    val start = visit.visit.startsAt?.let(::millis) ?: return false
    val intent =
        Intent(Intent.ACTION_INSERT)
            .setData(CalendarContract.Events.CONTENT_URI)
            .putExtra(CalendarContract.Events.TITLE, event.title)
            .putExtra(CalendarContract.Events.EVENT_LOCATION, event.location)
            .putExtra(CalendarContract.Events.DESCRIPTION, event.notes)
            .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, start)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    visit.visit.endsAt?.let(::millis)?.let { intent.putExtra(CalendarContract.EXTRA_EVENT_END_TIME, it) }
    return runCatching { startActivity(intent) }.isSuccess
}

private fun millis(at: String): Long? = runCatching { OffsetDateTime.parse(at).toInstant().toEpochMilli() }.getOrNull()

/** The way to a home, in the maps app. */
fun Context.openCrewDayDirections(address: CrewDayAddressDto): Boolean {
    val place = listOfNotNull(address.line, address.city, address.state, address.zip).filter(String::isNotBlank).joinToString(", ")
    val uri = Uri.parse("https://www.google.com/maps/dir/?api=1&destination=${Uri.encode(place)}")
    return runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess
}
