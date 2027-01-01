@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling._shared

import app.pantopus.android.data.api.models.scheduling.BookedBusinessDto

/** The business someone booked, for "Message Marlow & Co.". */
data class BookedBusiness(
    val id: String,
    val name: String,
)

internal fun BookedBusinessDto.toBookedBusiness(): BookedBusiness? {
    val id = id?.takeIf { it.isNotBlank() } ?: return null
    val name = name?.takeIf { it.isNotBlank() } ?: return null
    return BookedBusiness(id, name)
}
