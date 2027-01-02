@file:Suppress("PackageNaming", "LongParameterList")

package app.pantopus.android.ui.screens.scheduling.invitee.discovery

import app.pantopus.android.data.api.models.scheduling.BookableHostDto
import app.pantopus.android.data.api.models.scheduling.PublicBookingPageResponse
import app.pantopus.android.data.api.models.scheduling.PublicEventTypeView
import app.pantopus.android.data.api.models.scheduling.PublicSlotsResponse
import app.pantopus.android.data.api.models.scheduling.SlotDto
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.temporal.ChronoUnit
import java.util.UUID

/**
 * Shared value types for the A5 invitee-discovery flow (C5 landing → C6 slot
 * picker → C7 timezone → C8 no-availability). The flow is **public and
 * unauthenticated**; everything here is derived from `SchedulingPublicApi`
 * reads via `SchedulingRepository`. Render `startLocal`, store/compare UTC
 * `start` (per the global wiring contract).
 */

/** A single bookable event type rendered as a row on the booking landing (C5). */
data class EventTypeRowUi(
    val slug: String,
    val name: String,
    val durationLabel: String,
    val locationLabel: String,
    /** A business's service in the server's words (Wave C): where it is, and what it costs to book. */
    val facts: List<String> = emptyList(),
    val locationIcon: PantopusIcon,
    val durationMin: Int?,
    /** It happens at a place, so its times start in that place's clock. */
    val isVisit: Boolean = false,
)

/**
 * Everything the slot picker (C6) needs to fetch + render. Carried from the
 * landing on event-type pick (slug flow) or straight from a one-off link.
 * Exactly one of [slug]/[oneOffToken] is non-null.
 */
data class SlotPickerArgs(
    val slug: String?,
    val oneOffToken: String?,
    val eventTypeSlug: String?,
    val eventTypeName: String,
    val hostName: String?,
    val durationMin: Int?,
    val locationIcon: PantopusIcon,
    /** Only offered for an active service on its public booking page. */
    val waitlistService: PublicEventTypeView? = null,
    /**
     * The clock where a visit takes place: somebody booking from far away arrives by that one. A call goes by the
     * person's own, so it has none.
     */
    val placeTimezone: String?,
    val detectedTimezone: String,
    val pillar: SchedulingPillar,
    val opening: LinkedOpening? = null,
    /** The start of a time a link asked for: its day comes up with it picked, while it is free. */
    val wantedStart: String? = null,
    /** A notice named somebody or a service that is no longer offered: these are the ordinary times. */
    val openingGone: Boolean = false,
    /** Who was signed in when the calendar opened. A request for one provider is that account's only. */
    val waitlistActor: String? = null,
    /** Fetch fresh slots after a terms change even if the service name and duration stayed the same. */
    val termsRefresh: Int = 0,
    /** A day in the business calendar. It can be full and never represents a selected time. */
    val preferredDay: LocalDate? = null,
    /** A one-use link may offer several lengths, even at the same start. */
    val oneOffService: PublicEventTypeView? = null,
)

/** A visit can have a listed price even when no money is due at booking. Keep the public wording intact. */
data class ProviderTerms(
    val price: String?,
    val pay: String?,
    val currency: String?,
    val revision: String?,
) {
    internal val saved: ArrayList<String> get() = arrayListOf(price.orEmpty(), pay.orEmpty(), currency.orEmpty(), revision.orEmpty())
}

/** Waiting for one provider is offered only where the server takes such a request. */
internal val SlotPickerArgs.waitsForProvider: Boolean get() = waitlistService?.waitlistWithProvider == true

private fun PublicEventTypeView.providerTerms(): ProviderTerms? {
    if (priceCents != 0 || (depositCents ?: 0) != 0 || (payNowCents ?: 0) != 0) return null
    val price = priceText?.takeIf { it.isNotBlank() }
    val pay = payText?.takeIf { it.isNotBlank() }
    if ((price == null) != (pay == null)) return null
    return ProviderTerms(price, pay, currency, termsRevision)
}

/** A notice or a return to a chosen provider's calendar. Neither reserves a slot. */
data class LinkedOpening(
    val serviceId: String,
    val minutes: Int,
    /** An explicit choice from Past or a notice for this provider only. */
    val initialHostId: String? = null,
    val providerTerms: ProviderTerms? = null,
    val openingRevision: String? = null,
) {
    internal val changedMessage: String get() = if (providerTerms == null) OPENING_CHANGED else PROVIDER_CHANGED

    fun matches(service: PublicEventTypeView?): Boolean {
        if (service?.id != serviceId || minutes !in service.durations.ifEmpty { listOfNotNull(service.defaultDuration) }) return false
        if (initialHostId == null) return true
        if (openingRevision != null) return openingRevision == service.termsRevision
        return service.defaultDuration == minutes && providerTerms != null && providerTerms == service.providerTerms()
    }

    /** A shorter default returned by an older server must not stand in for this opening. */
    fun slots(
        response: PublicSlotsResponse,
        serviceSlug: String?,
        hostId: String?,
    ): List<SlotDto>? {
        if (response.status != "active" || response.eventType?.slug != serviceSlug || !matches(response.eventType)) return null
        if (hostId != null && response.hosts.singleOrNull { it.id == hostId }?.name.isNullOrBlank()) return null
        return response.slots.filter { slot ->
            val start = runCatching { Instant.parse(slot.start) }.getOrNull()
            val end = runCatching { Instant.parse(slot.end) }.getOrNull()
            start != null && start.isAfter(Instant.now()) && end == start.plus(minutes.toLong(), ChronoUnit.MINUTES)
        }
    }

    companion object {
        internal const val PROVIDER_CHANGED = "That choice changed. Go back to My bookings to check again."
        internal const val OPENING_GONE =
            "This opening is no longer available: the person or the service changed. Nothing was booked. Check other times below."
        internal const val OPENING_CHANGED = "This opening changed. Go back to check the service again."
        private val utcTime = Regex("""\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z""")
        private val lengths = 5..1440

        /** A rebooking has no requested start. Both public ids and the previous visit's exact length are required. */
        fun forProvider(
            response: PublicBookingPageResponse,
            pageSlug: String,
            serviceSlug: String?,
            eventId: String?,
            hostId: String?,
            raw: String?,
        ): LinkedOpening? {
            if (response.status != "active" || response.page?.ownerType != "business" || response.page?.slug != pageSlug) return null
            if (eventId.isNullOrBlank() || hostId.isNullOrBlank() || serviceSlug.isNullOrBlank()) return null
            val service = response.eventTypes.singleOrNull { it.slug == serviceSlug }
            val minutes = raw?.toIntOrNull()?.takeIf { it in lengths && it.toString() == raw } ?: return null
            return LinkedOpening(eventId, minutes, hostId, service?.providerTerms()).takeIf { it.matches(service) }
        }

        fun forNotice(
            service: PublicEventTypeView,
            start: String?,
            raw: String,
            host: String,
        ): LinkedOpening? {
            val link = from(service, start, raw) ?: return null
            val revision = service.termsRevision?.takeIf { it.isNotBlank() } ?: return null
            val id = runCatching { UUID.fromString(host).toString() }.getOrNull()
            if (id == null || !id.equals(host, ignoreCase = true)) return null
            return link.copy(initialHostId = id, openingRevision = revision)
        }

        fun from(
            service: PublicEventTypeView?,
            start: String?,
            raw: String,
        ): LinkedOpening? {
            val id = service?.id?.takeIf { it.isNotBlank() } ?: return null
            val minutes = raw.toIntOrNull()?.takeIf { it in lengths && it.toString() == raw } ?: return null
            if (start == null || !utcTime.matches(start) || runCatching { OffsetDateTime.parse(start) }.isFailure) return null
            return LinkedOpening(id, minutes).takeIf { it.matches(service) }
        }
    }
}

/**
 * The terminal hand-off A5 produces: the chosen slot + the context A6
 * (invitee confirm/checkout) needs. A5 **stops here**; A6 owns the booking
 * POST and the manageToken handoff.
 */
data class SlotSelection(
    val slug: String?,
    val oneOffToken: String?,
    val eventTypeSlug: String?,
    val eventTypeName: String,
    val startAtUtc: String,
    val startLocalLabel: String,
    val dayLabel: String,
    val durationMin: Int?,
    val timezone: String,
    /** Who they asked for; null: anyone. */
    val host: BookableHostDto? = null,
)

/** A package a business's booking page sells. */
data class PackageRowUi(
    val id: String,
    val name: String,
    /** "3 sessions · $150 · Haircut". */
    val detail: String,
)

/** Map a public page `owner_type` to its identity pillar (accent source). */
fun pillarForOwnerType(ownerType: String?): SchedulingPillar =
    when (ownerType?.lowercase()) {
        "home" -> SchedulingPillar.Home
        "business" -> SchedulingPillar.Business
        else -> SchedulingPillar.Personal
    }

private const val MINUTES_PER_HOUR = 60
private val offeredLengths = 5..1440

/** Use elapsed time, even when the clocks change. Never round a partial minute. */
internal fun SlotDto.offeredMinutes(): Int? {
    val from = runCatching { Instant.parse(start) }.getOrNull() ?: return null
    val until = runCatching { Instant.parse(end) }.getOrNull() ?: return null
    val minutes = ChronoUnit.MINUTES.between(from, until)
    return minutes.takeIf { it in offeredLengths && from.plus(it, ChronoUnit.MINUTES) == until }?.toInt()
}

internal fun PublicEventTypeView.allowsLength(minutes: Int?): Boolean =
    minutes != null && minutes in durations.ifEmpty { listOfNotNull(defaultDuration) }

/** "30 min" / "1 hour" / "1 hr 30 min" — the duration label shown on rows + the picker header. */
fun durationLabel(minutes: Int?): String {
    val m = minutes ?: return "—"
    return when {
        m < MINUTES_PER_HOUR -> "$m min"
        m % MINUTES_PER_HOUR == 0 -> {
            val hours = m / MINUTES_PER_HOUR
            if (hours == 1) "1 hour" else "$hours hours"
        }
        else -> "${m / MINUTES_PER_HOUR} hr ${m % MINUTES_PER_HOUR} min"
    }
}

/** Pull the booking duration for an event type (default, else first offered). */
fun PublicEventTypeView.bookingDuration(): Int? = defaultDuration ?: durations.firstOrNull()

/** The leading/location icon + label for an event type's location mode. */
fun locationIconFor(mode: String?): PantopusIcon =
    when (mode?.lowercase()) {
        "in_person", "in-person", "inperson" -> PantopusIcon.MapPin
        "phone" -> PantopusIcon.Phone
        "custom", "link", "online", "video", "google_meet", "zoom" -> PantopusIcon.Video
        else -> PantopusIcon.Video
    }

/** The human label for an event type's location mode (shown in the row chip). */
fun locationLabelFor(mode: String?): String =
    when (mode?.lowercase()) {
        "in_person", "in-person", "inperson" -> "In person"
        "phone" -> "Phone"
        "google_meet" -> "Google Meet"
        "zoom" -> "Zoom"
        "custom", "link" -> "Online"
        else -> "Video call"
    }

/** Map a public event type to its landing row model. */
fun PublicEventTypeView.toRowUi(): EventTypeRowUi {
    val minutes = bookingDuration()
    return EventTypeRowUi(
        slug = slug.orEmpty(),
        name = name.orEmpty().ifBlank { "Book a time" },
        durationLabel = durationLabel(minutes),
        locationLabel = locationLabelFor(locationMode),
        locationIcon = if (whereText.isNullOrBlank()) locationIconFor(locationMode) else PantopusIcon.MapPin,
        durationMin = minutes,
        facts = listOfNotNull(whereText, payText).filter { it.isNotBlank() },
        isVisit = locationMode == "in_person",
    )
}
