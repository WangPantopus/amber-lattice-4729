package app.pantopus.android.ui.screens.moments

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import app.pantopus.android.data.ai.AIComposerDraft
import app.pantopus.android.data.ai.AIComposerDrafts
import app.pantopus.android.data.api.models.moments.MomentRingDto
import app.pantopus.android.data.pulse.MADE_FROM_KEY
import app.pantopus.android.data.pulse.MADE_FROM_PULSE
import app.pantopus.android.ui.screens.businesses.BusinessActionRoutes
import app.pantopus.android.ui.screens.moments.compose.MomentsComposeScreen
import app.pantopus.android.ui.screens.moments.studio.MomentsStudioGateViewModel
import app.pantopus.android.ui.screens.moments.viewer.MomentsViewerScreen
import kotlinx.coroutines.flow.StateFlow

/** The Moments pages' routes. Kept out of `RootTabScreen` so the two grow without merge conflicts, as Plans' are. */
object MomentsRoutes {
    const val MODE_KEY = "mode"

    /** The full-screen viewer (V1 to V5). Its queue comes from the map ([app.pantopus.android.data.moments.MomentsPlayback]). */
    const val WATCH = "moments/watch"

    /** Photos and videos shared from another app, by their names in the share folder, joined with commas. */
    const val SHARED_KEY = "shared"

    /** The business a Moment is shared as (its account id), from that business's own page (Wave B). */
    const val BUSINESS_KEY = "business"

    /** Posting (P1 to P4): the camera first, or the Library or Text tab with `mode`. */
    const val COMPOSE =
        "moments/compose?$MODE_KEY={$MODE_KEY}&$SHARED_KEY={$SHARED_KEY}&$BUSINESS_KEY={$BUSINESS_KEY}" +
            "&${AIComposerDrafts.KEY}={${AIComposerDrafts.KEY}}&$MADE_FROM_KEY={$MADE_FROM_KEY}"

    fun compose(mode: String = "camera"): String = "moments/compose?$MODE_KEY=$mode"

    /** Posting from the new Pulse's +: Pulse then shows the new Moment (or post) first, and says so. */
    fun composeFromPulse(): String = "${compose()}&$MADE_FROM_KEY=$MADE_FROM_PULSE"

    /**
     * Posting with a draft the assistant wrote ("Open in Moments" in the Pantopus AI thread): the text card with its
     * words and background, or the camera for a photo's caption, with the draft's hours and who sees it.
     */
    fun compose(draft: AIComposerDraft.Moment): String =
        "${compose(if (draft.photo) "camera" else "text")}&${AIComposerDrafts.KEY}=${AIComposerDrafts.keep(draft)}"

    /** Posting as a business, from its own page: pinned at its storefront. */
    fun composeAsBusiness(businessId: String): String = "moments/compose?$BUSINESS_KEY=${android.net.Uri.encode(businessId)}"

    /**
     * Posting what another app's share sheet handed to Pantopus ([app.pantopus.android.sharein.ShareInActivity]): once
     * where you are and the 18+ question are settled, the first one takes the Post screen as if picked from the
     * library, and each of the others after it.
     */
    fun composeShared(files: List<String>): String =
        "moments/compose?$MODE_KEY=camera&$SHARED_KEY=${android.net.Uri.encode(files.joinToString(","))}"

    /** Screens with the whole window: no tab bar under the viewer or the camera. */
    val fullScreen: Set<String> = setOf(WATCH, COMPOSE)
}

/**
 * Set by `RootTabScreen` while Moments is on: opens the viewer on one Moment, by its id (the quote above a chat reply
 * and the small picture in the conversation list). The second argument is called instead when the Moment has ended or
 * can't be seen any more. Null while Moments is off and outside the tabs, where the quote is just a picture.
 */
object MomentOpenHolder {
    var current: ((momentId: String, onEnded: () -> Unit) -> Unit)? by mutableStateOf(null)
}

/**
 * Set by `RootTabScreen` while Moments is on: the rings around profile pictures. [rings] holds the ring of each person
 * who has Moments the signed-in person may see, by account id; [want] says a circle showing that person is on screen;
 * [play] opens the viewer on a person's ring. Null while Moments is off and outside the tabs: no rings are drawn.
 */
class MomentRingsEntry(
    val rings: StateFlow<Map<String, MomentRingDto>>,
    val watched: StateFlow<Set<String>>,
    val want: (userId: String) -> Unit,
    val play: (MomentRingDto) -> Unit,
)

object MomentRingsHolder {
    var current: MomentRingsEntry? by mutableStateOf(null)
}

/** Where Moments hands off to the rest of the app. */
data class MomentsExternalRoutes(
    /** Back to the Moments map, closing the Moments pages over it. */
    val openMap: () -> Unit,
    /** A person's profile, or a business's page (`business`), over the viewer. */
    val openProfile: (userId: String, business: Boolean) -> Unit = { _, _ -> },
    /** A Business Moment's action chip (Wave B), over the viewer. */
    val businessActions: BusinessActionRoutes = BusinessActionRoutes(),
)

/** Registers every Moments page. Call inside the root `NavHost`. */
fun NavGraphBuilder.momentsRoutes(
    nav: NavHostController,
    external: MomentsExternalRoutes,
) {
    composable(MomentsRoutes.WATCH) {
        // "Pulse, reinvented": with its switch on for the person, the viewer also draws the Moment's stamps.
        val gate: MomentsStudioGateViewModel = hiltViewModel()
        val studio by gate.studio.collectAsStateWithLifecycle()
        MomentsViewerScreen(
            onClose = { if (!nav.popBackStack()) external.openMap() },
            onOpenProfile = external.openProfile,
            businessActions = external.businessActions,
            studio = studio,
        )
    }
    composable(
        route = MomentsRoutes.COMPOSE,
        arguments =
            listOf(
                navArgument(MomentsRoutes.MODE_KEY) {
                    type = NavType.StringType
                    defaultValue = "camera"
                },
                navArgument(MomentsRoutes.SHARED_KEY) {
                    type = NavType.StringType
                    defaultValue = ""
                },
                navArgument(MomentsRoutes.BUSINESS_KEY) {
                    type = NavType.StringType
                    defaultValue = ""
                },
                navArgument(AIComposerDrafts.KEY) {
                    type = NavType.StringType
                    nullable = true
                    defaultValue = null
                },
                navArgument(MADE_FROM_KEY) {
                    type = NavType.StringType
                    defaultValue = ""
                },
            ),
    ) {
        // "Pulse, reinvented": with its switch on for the person, a shot opens the Studio instead of today's Post screen.
        val gate: MomentsStudioGateViewModel = hiltViewModel()
        val studio by gate.studio.collectAsStateWithLifecycle()
        MomentsComposeScreen(onClose = { if (!nav.popBackStack()) external.openMap() }, studio = studio)
    }
}
