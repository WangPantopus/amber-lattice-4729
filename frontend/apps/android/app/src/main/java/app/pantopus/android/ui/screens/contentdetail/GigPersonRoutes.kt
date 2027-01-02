package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.runtime.Immutable

/** The ways from a task to the people in it. */
@Immutable
class GigPersonRoutes(
    /** The poster's profile, from the Posted by card. */
    val onProfile: ((userId: String) -> Unit)? = null,
    /** The conversation a quote came in, at its message. */
    val onQuote: (roomId: String, messageId: String?, businessName: String) -> Unit = { _, _, _ -> },
)
