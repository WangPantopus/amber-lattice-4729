@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.verified

import app.pantopus.android.ui.screens.place.verify.PlaceVerifyMethod

/** The ways to a verified home that exist, and to one's own name. Each of them comes back to the page it was opened from. */
class VerifyWays(
    /** `comesBack`: here once the home is added; else to the home, as everywhere. */
    val onAddHome: (comesBack: Boolean) -> Unit,
    val onVerifyHome: (homeId: String, method: PlaceVerifyMethod, address: String) -> Unit,
    /** A document that is being looked at. */
    val onHomeStatus: (homeId: String) -> Unit,
    val onEditName: () -> Unit,
)
