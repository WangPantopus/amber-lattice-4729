package app.pantopus.android.ui.screens.place.today.magazine

import androidx.lifecycle.ViewModel
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.saved_places.AroundYouRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject

/**
 * Links to a post (`https://pantopus.com/posts/<id>`, a notice, a link in a message): when the post is an Around you
 * story's, the Story Reader opens instead of the post page (`CONTRACT.md` §3.6; the public story pages' "Open in
 * Pantopus" uses that link). One `GET /api/around-you/stories/<postId>`, without waiting for a brief; a 404, a failure or
 * a slow answer opens the post page as before. Fetches nothing until a link needs it.
 */
@HiltViewModel
class AroundYouLinkResolverViewModel
    @Inject
    constructor(
        private val aroundYou: AroundYouRepository,
    ) : ViewModel() {
        /** A story link is opening the reader over Today: Today shows Around you underneath, so Back lands on it. */
        fun showAroundUnderneath() = aroundYou.requestAroundHalf()

        /** The story [postId] belongs to, or null (not a story, or no answer in time). */
        suspend fun storyForPost(postId: String): String? =
            withTimeoutOrNull(LOOKUP_TIMEOUT_MS) {
                (aroundYou.story(postId) as? NetworkResult.Success)?.data?.story?.id
            }

        private companion object {
            /** A post link never waits longer than this for the lookup; then it opens the post page. */
            const val LOOKUP_TIMEOUT_MS = 2_500L
        }
    }
