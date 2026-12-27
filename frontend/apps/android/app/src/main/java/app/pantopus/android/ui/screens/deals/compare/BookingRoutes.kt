@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.compare

/** The pages of a booking that Pantopus may make, or made. */
class BookingRoutes(
    val onPermission: (dealId: String, gigId: String?) -> Unit,
    /** In which hours it may book. */
    val onHours: (dealId: String) -> Unit,
    /** By the offer that was booked. */
    val onReceipt: (bidId: String) -> Unit,
)
