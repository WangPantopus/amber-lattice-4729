package app.pantopus.android.ui.screens.businesses.ways

import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.api.models.businesses.BusinessPublicResponse
import app.pantopus.android.data.api.models.scheduling.OtherWaysDto
import app.pantopus.android.data.api.models.scheduling.ServiceWayDto
import app.pantopus.android.ui.screens.business_profile.BusinessOtherLocation
import app.pantopus.android.ui.screens.business_profile.BusinessProfileMapper
import app.pantopus.android.ui.screens.business_profile.BusinessServiceBooking
import java.time.LocalDateTime

/** What one of a service's ways does in this app. */
sealed interface ServiceWayAction {
    data class Book(
        val booking: BusinessServiceBooking,
    ) : ServiceWayAction

    /** Shows the address and hours of these places; nothing is sent. */
    data class WalkIn(
        val placeIds: List<String>,
    ) : ServiceWayAction

    data object Estimate : ServiceWayAction

    data class Call(
        val number: String,
    ) : ServiceWayAction

    data class Website(
        val url: String,
    ) : ServiceWayAction
}

/** What a customer can do with a service, in the server's words and order. */
data class ServiceWay(
    val key: String,
    val label: String,
    val detail: String?,
    val action: ServiceWayAction,
) {
    /** Booking it, at once or once the business says yes: the main button. */
    val isBooking: Boolean get() = action is ServiceWayAction.Book

    /** It opens outside Pantopus. */
    val leavesPantopus: Boolean get() = action is ServiceWayAction.Website
}

/**
 * The ways this build knows and can open. [booking]: where this app books the service, if it can. [places]: the locations
 * whose address is at hand.
 */
internal fun serviceWays(
    ways: List<ServiceWayDto>?,
    booking: BusinessServiceBooking?,
    places: Set<String>,
): List<ServiceWay> =
    ways.orEmpty().mapNotNull { way ->
        val action = way.action(booking, places)?.takeIf { way.label.isNotBlank() } ?: return@mapNotNull null
        ServiceWay(way.key, way.label, way.detail?.takeIf { it.isNotBlank() }, action)
    }

/** Where a business's services can be had by walking in, its main place too. */
internal fun walkInPlacesOf(
    answer: BusinessPublicResponse?,
    now: LocalDateTime?,
): List<BusinessOtherLocation> {
    val named = answer?.catalog.orEmpty().flatMap { it.ways.orEmpty() }.flatMap { it.locationIds.orEmpty() }.toSet()
    if (answer == null || named.isEmpty()) return emptyList()
    return BusinessProfileMapper.places(answer.locations.filter { it.id in named }, answer.hours, answer.specialHours, now)
}

private fun ServiceWayDto.action(
    booking: BusinessServiceBooking?,
    places: Set<String>,
): ServiceWayAction? =
    when (key) {
        "book", "request_time" -> booking?.let(ServiceWayAction::Book)
        "walk_in" -> locationIds.orEmpty().filter(places::contains).takeIf { it.isNotEmpty() }?.let(ServiceWayAction::WalkIn)
        "estimate" -> ServiceWayAction.Estimate
        "call" -> phone?.takeIf { number -> number.any(Char::isDigit) }?.let(ServiceWayAction::Call)
        "provider_page" -> url?.takeIf(ExternalLinks::isWeb)?.let(ServiceWayAction::Website)
        else -> null
    }

/** A booking link that can't be used now, and what else its business offers for the service. */
data class OtherWays(
    val service: String,
    val itemId: String?,
    val businessId: String?,
    val businessName: String,
    val username: String,
    val ways: List<ServiceWay>,
    val places: List<BusinessOtherLocation>,
) {
    companion object {
        /** Null when this build can open none of them: the link then reads as it always has. */
        fun from(answer: OtherWaysDto?): OtherWays? {
            val service = answer?.service?.takeIf { it.isNotBlank() } ?: return null
            val username = answer.business?.username?.takeIf { it.isNotBlank() } ?: return null
            val places =
                BusinessProfileMapper.places(answer.locations.orEmpty(), answer.hours.orEmpty(), answer.specialHours.orEmpty(), now = null)
            val ways = serviceWays(answer.ways, booking = null, places = places.map { it.id }.toSet())
            if (ways.isEmpty()) return null
            return OtherWays(
                service = service,
                itemId = answer.itemId?.takeIf { it.isNotBlank() },
                businessId = answer.business?.id?.takeIf { it.isNotBlank() },
                businessName = answer.business?.name?.takeIf { it.isNotBlank() } ?: "@$username",
                username = username,
                ways = ways,
                places = places,
            )
        }
    }
}

/** Where somebody can walk in, for its sheet. */
internal data class WalkInVisit(
    val service: String,
    val business: String,
    val places: List<BusinessOtherLocation>,
)

/** The places a service's "Walk in" names, among [places]; empty where it has none. */
internal fun List<ServiceWay>.walkInPlaces(places: List<BusinessOtherLocation>): List<BusinessOtherLocation> {
    val ids = firstNotNullOfOrNull { it.action as? ServiceWayAction.WalkIn }?.placeIds.orEmpty()
    return places.filter { it.id in ids }
}
