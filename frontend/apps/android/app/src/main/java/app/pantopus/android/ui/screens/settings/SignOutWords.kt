package app.pantopus.android.ui.screens.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.mailbox.cards.sheet.CardSheetViewModel

/**
 * What the question before signing out says, in Settings and on one's own profile. Only this phone has the keys that take
 * back the cards made on it, and they go with the rest.
 */
@Composable
fun signOutWords(
    cards: CardSheetViewModel = hiltViewModel(),
    unsent: UnsentMessagesViewModel = hiltViewModel(),
): String {
    val made by cards.made.collectAsStateWithLifecycle()
    val waiting by unsent.waiting.collectAsStateWithLifecycle()
    val deliveries by unsent.deliveries.collectAsStateWithLifecycle()
    val messages =
        when (waiting.size) {
            0 -> ""
            1 -> "A message hasn't been sent yet. Signing out deletes it. "
            else -> "${waiting.size} messages haven't been sent yet. Signing out deletes them. "
        }
    val photos =
        when (deliveries) {
            0 -> ""
            1 -> "A delivery photo hasn't been sent yet. Signing out deletes it, and that order stays undelivered. "
            else -> "$deliveries delivery photos haven't been sent yet. Signing out deletes them, and those orders stay undelivered. "
        }
    val kept = if (made > 0) " The cards you made here keep working, but you can't take one back after that." else ""
    return "${messages}${photos}You'll need to sign in again to use your account. " +
        "Signing out removes what Pantopus saved on this phone, except your name and email for signing in again.$kept"
}
