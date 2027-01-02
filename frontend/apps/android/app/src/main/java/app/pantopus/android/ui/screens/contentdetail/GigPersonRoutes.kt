package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.runtime.Immutable
import app.pantopus.android.ui.screens.gigs.again.VisitPage

/** The ways from a task to the people in it. */
@Immutable
class GigPersonRoutes(
    /** The poster's profile, from the Posted by card. */
    val onProfile: ((userId: String) -> Unit)? = null,
    /** Asking the helper of a finished task for one more visit, in private. */
    val onVisit: (VisitPage) -> Unit = {},
)
