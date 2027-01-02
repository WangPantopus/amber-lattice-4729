package app.pantopus.android.data.api.models.homes

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** A home a finished task can be saved to, as its person calls it. */
@JsonClass(generateAdapter = true)
data class FinishedJobHomeDto(
    val id: String,
    val name: String,
    val address: String? = null,
)

/**
 * "Save to my home" for a finished task (`api/gigs/{id}/home-save`) and a finished request (`api/dispatch/{id}/home-save`):
 * the homes to choose from, every field that would be saved there, or where it is saved.
 */
@JsonClass(generateAdapter = true)
data class FinishedJobSaveDto(
    val saved: Boolean,
    /** A task, before one is chosen: where it can go. None: there is nothing to offer. */
    val homes: List<FinishedJobHomeDto>? = null,
    /** A task: the home that was read, or the one it is saved in. */
    val home: FinishedJobHomeDto? = null,
    /** A request: its own home. */
    @Json(name = "home_id") val homeId: String? = null,
    /** Stands for everything that was shown; it goes back with the save. */
    val review: String? = null,
    val service: String? = null,
    /** A task: when the work was finished. */
    @Json(name = "done_at") val doneAt: String? = null,
    /** A request: when its person confirmed the work. */
    @Json(name = "confirmed_at") val confirmedAt: String? = null,
    @Json(name = "done_by") val doneBy: String? = null,
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "other_readers") val otherReaders: Int? = null,
)

/** Exactly what was read. A request has its own home and no price. */
@JsonClass(generateAdapter = true)
data class FinishedJobSaveBody(
    val review: String,
    val save: Boolean = true,
    @Json(name = "home_id") val homeId: String? = null,
    @Json(name = "show_price") val showPrice: Boolean? = null,
)
