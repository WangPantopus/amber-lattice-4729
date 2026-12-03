package app.pantopus.android.ui.screens.place.today.magazine

import androidx.lifecycle.ViewModel
import app.pantopus.android.data.saved_places.AroundYouRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject

/**
 * Links to a post (`https://pantopus.com/posts/<id>`, a notice, a link in a message): when the post is an Around you
 * story's, the Story Reader opens instead of the post page (`CONTRACT.md` §3.6; the public story pages' "Open in
 * Pantopus" uses that link). A post the app has already seen as a story's (an edition, a list, a story read) opens the
 * reader at once, and one the server said isn't opens its page at once. Any other post is asked about once
 * (`GET /api/around-you/stories/<postId>`, no wait for a brief, no retry), for about a second at most while a thin bar
 * shows the tap was heard; no answer by then opens the post page as before. Fetches nothing until a link needs it.
 */
@HiltViewModel
class AroundYouLinkResolverViewModel
    @Inject
    constructor(
        private val aroundYou: AroundYouRepository,
    ) : ViewModel() {
        /** A story link is opening the reader over Today: Today shows Around you underneath, so Back lands on it. */
        fun showAroundUnderneath() = aroundYou.requestAroundHalf()

        private val _checking = MutableStateFlow(false)

        /** A post link is being asked about (at most [LOOKUP_TIMEOUT_MS]): the root draws a thin bar meanwhile. */
        val checking: StateFlow<Boolean> = _checking.asStateFlow()

        /** The story [postId] belongs to, or null (not a story, or no answer in time). */
        suspend fun storyForPost(postId: String): String? {
            aroundYou.knownStoryForPost(postId)?.let { return it }
            if (aroundYou.isKnownNonStory(postId)) return null
            _checking.value = true
            return try {
                withTimeoutOrNull(LOOKUP_TIMEOUT_MS) { aroundYou.storyForPost(postId) }
            } finally {
                _checking.value = false
            }
        }

        private companion object {
            /** A post link never waits longer than this for the lookup (as on iOS); then it opens the post page. */
            const val LOOKUP_TIMEOUT_MS = 1_000L
        }
    }
