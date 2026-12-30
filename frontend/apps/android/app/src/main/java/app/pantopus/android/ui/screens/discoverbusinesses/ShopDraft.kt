package app.pantopus.android.ui.screens.discoverbusinesses

import android.os.SystemClock
import androidx.compose.runtime.Composable
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.ui.components.CreateAskEntryHolder
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Words somebody brings to "Order, book & shop" from another page ("Find it nearby" on a plan's bring list). They stand in its
 * box as a draft: nothing is looked for until the person searches or changes them. They are for that opening alone and by the
 * same person, once, and only in the app's own memory; an opening that doesn't come within a few seconds leaves nothing behind.
 */
@Singleton
class ShopDraft
    @Inject
    constructor(
        private val auth: AuthRepository,
    ) {
        private class Waiting(val words: String, val person: String, val until: Long)

        private var waiting: Waiting? = null

        private val person: String? get() = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        fun leave(text: String) {
            val words = text.trim()
            waiting = person?.takeIf { words.isNotEmpty() }?.let { Waiting(words, it, SystemClock.elapsedRealtime() + WAIT_MS) }
        }

        /** The opening didn't come about. */
        fun drop() {
            waiting = null
        }

        /** The words, once; none for another person, or too late. */
        fun take(): String? {
            val left = waiting
            drop()
            return left?.takeIf { it.person == person && it.until > SystemClock.elapsedRealtime() }?.words
        }

        private companion object {
            const val WAIT_MS = 5_000L
        }
    }

/** Leaves the words for the page a tap opens. */
@HiltViewModel
class FindNearbyViewModel
    @Inject
    constructor(
        private val draft: ShopDraft,
    ) : ViewModel() {
        fun find(
            label: String,
            openShop: () -> Unit,
        ) {
            draft.leave(label)
            runCatching(openShop).onFailure { draft.drop() }.getOrThrow()
        }
    }

/** What a tap on "Find it nearby" does for a thing's name; null where that page isn't there to open. */
@Composable
fun findNearby(): ((label: String) -> Unit)? {
    val openShop = CreateAskEntryHolder.current?.openShop?.takeIf { LaunchFeatures.businessDirectory } ?: return null
    val viewModel: FindNearbyViewModel = hiltViewModel()
    return { label -> viewModel.find(label, openShop) }
}
