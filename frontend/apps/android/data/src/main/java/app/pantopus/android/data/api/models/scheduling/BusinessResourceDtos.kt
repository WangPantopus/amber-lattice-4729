package app.pantopus.android.data.api.models.scheduling

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// A business's rooms, chairs and equipment, and what each of its services needs of them
// (`backend/services/scheduling/businessResources.js`). Its team reads these, and whoever edits its services changes them.
// A customer never sees any of it: only that a time isn't offered.

/** One thing the business has so many of. */
@JsonClass(generateAdapter = true)
data class BusinessResourceDto(
    val id: String = "",
    val name: String = "",
    val kind: String = "",
    @Json(name = "kind_label") val kindLabel: String? = null,
    /** How many of it there are. */
    val count: Int = 1,
    @Json(name = "location_id") val locationId: String? = null,
    val place: String? = null,
    @Json(name = "needed_by") val neededBy: List<ResourceServiceDto> = emptyList(),
    /** Visits to come that hold one. */
    @Json(name = "coming_visits") val comingVisits: Int = 0,
)

/** A service that needs it. */
@JsonClass(generateAdapter = true)
data class ResourceServiceDto(
    @Json(name = "event_type_id") val eventTypeId: String = "",
    val name: String = "",
)

/** What it can be: a room, a chair, a vehicle… */
@JsonClass(generateAdapter = true)
data class ResourceKindDto(
    val key: String = "",
    val label: String = "",
)

/** One of the business's addresses. */
@JsonClass(generateAdapter = true)
data class ResourcePlaceDto(
    val id: String = "",
    val name: String = "",
)

/** The whole list; adding, changing and removing one answer it too. */
@JsonClass(generateAdapter = true)
data class BusinessResourceListDto(
    val resources: List<BusinessResourceDto> = emptyList(),
    val kinds: List<ResourceKindDto> = emptyList(),
    val places: List<ResourcePlaceDto> = emptyList(),
    @Json(name = "can_change") val canChange: Boolean = false,
    @Json(name = "max_count") val maxCount: Int = 50,
)

/** Body for adding or changing one; a field left out keeps its value. */
@JsonClass(generateAdapter = true)
data class BusinessResourceRequest(
    val name: String? = null,
    val kind: String? = null,
    val count: Int? = null,
    @Json(name = "location_id") val locationId: String? = null,
    @Json(name = "owner_type") val ownerType: String? = null,
    @Json(name = "owner_id") val ownerId: String? = null,
)

/** One thing each visit of a service needs, and how many of it. */
@JsonClass(generateAdapter = true)
data class ServiceNeedDto(
    val id: String = "",
    val count: Int = 1,
)

/** What one service needs, and what it can need where it is done. */
@JsonClass(generateAdapter = true)
data class ServiceNeedsDto(
    val needs: List<ServiceNeedDto> = emptyList(),
    val resources: List<BusinessResourceDto> = emptyList(),
    val available: Boolean = true,
    @Json(name = "why_not") val whyNot: String? = null,
    /** It is done at another place now, and customers see no times until this is chosen again. */
    val moved: Boolean = false,
)

/** Body for what a service needs: the whole choice, an empty list for nothing. */
@JsonClass(generateAdapter = true)
data class ServiceNeedsRequest(
    val needs: List<ServiceNeedDto>,
    @Json(name = "owner_type") val ownerType: String? = null,
    @Json(name = "owner_id") val ownerId: String? = null,
)

/** `{ needs }`. */
@JsonClass(generateAdapter = true)
data class ServiceNeedsResponse(
    val needs: ServiceNeedsDto,
)

/** A visit that stands in the way of a change: the business opens it from there. */
@JsonClass(generateAdapter = true)
data class VisitInTheWayDto(
    val id: String = "",
    val service: String? = null,
    /** "Mon, Jan 4, 9:00 AM", at the business's own time. */
    @Json(name = "when") val whenText: String = "",
)

/** The visits a refusal named; the rest of it is read elsewhere. */
@JsonClass(generateAdapter = true)
data class VisitsInTheWayBody(
    val visits: List<VisitInTheWayDto> = emptyList(),
)
