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
fun signOutWords(cards: CardSheetViewModel = hiltViewModel()): String {
    val made by cards.made.collectAsStateWithLifecycle()
    val kept = if (made > 0) " The cards you made here keep working, but you can't take one back after that." else ""
    return "You'll need to sign in again to use your account. Signing out removes what Pantopus saved on this phone.$kept"
}
