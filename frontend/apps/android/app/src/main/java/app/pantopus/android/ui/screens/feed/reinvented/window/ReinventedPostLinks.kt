package app.pantopus.android.ui.screens.feed.reinvented.window

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.core.os.bundleOf
import androidx.hilt.navigation.HiltViewModelFactory
import androidx.lifecycle.DEFAULT_ARGS_KEY
import androidx.lifecycle.HasDefaultViewModelProviderFactory
import androidx.lifecycle.viewmodel.MutableCreationExtras
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import app.pantopus.android.data.ai.AIScreenContext
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedPulseActions
import app.pantopus.android.ui.screens.posts.PULSE_POST_DETAIL_ID_KEY
import app.pantopus.android.ui.screens.posts.PulsePostDetailScreen
import app.pantopus.android.ui.screens.posts.PulsePostDetailViewModel
import app.pantopus.android.ui.theme.PantopusColors
import kotlin.math.roundToInt

/*
 * PHASE-6 section 8, piece O, part 2 on Android's wide window: a post (words only, a plan's, a picture post, a Heads-up)
 * tapped in the new Pulse opens in the same kind of window floating on the map: today's post page, unedited, inside a
 * window 520 dp wide and as tall as the screen less 48 dp, so everything it does today is there (reactions, replies,
 * Repost, Save, Report, Ask, the 15-minute edit and the quoted post). The quoted post opens in the same window; what
 * leaves the Pulse (a profile, a business, the edit, Ask, the composer for "Repost with your words") goes where today's
 * post page sends it ([ReinventedPostLinks]).
 */

/** Where a post's window sends what leaves the Pulse: today's post page's own destinations (given by the root's routes). */
data class ReinventedPostLinks(
    val onOpenProfile: (String) -> Unit = {},
    val onEdit: (String) -> Unit = {},
    val onOpenBusiness: (String) -> Unit = {},
    val onAsk: ((AIScreenContext) -> Unit)? = null,
    val plansOn: Boolean = false,
    val onOpenSavedPosts: (() -> Unit)? = null,
    /** A Moment's author in the Moment's window: a person's profile, or a business's page. */
    val onOpenMomentAuthor: (userId: String, business: Boolean) -> Unit = { _, _ -> },
)

/** A post's window: today's post page, centred beside the list, moved by its top bar. */
@Composable
internal fun BoxScope.PostWindow(
    postId: String,
    seq: Int,
    size: Pair<Dp, Dp>,
    besideLeft: Dp,
    actions: ReinventedPulseActions?,
) {
    val (width, full) = size
    val density = LocalDensity.current
    val windowWidth = min(POST_WIDE, width - WINDOW_EDGE * 2)
    val windowHeight = full - WINDOW_EDGE * 2
    val home = rememberHome(seq, size, besideLeft, windowWidth)
    var place by remember(seq, home) { mutableStateOf(home) }
    WindowDim(besideLeft, words = "Close the post")
    BackHandler { ReinventedWindow.close() }
    val links = actions?.postLinks ?: ReinventedPostLinks()
    val post = postViewModel(postId, seq)
    val shape = RoundedCornerShape(WINDOW_CORNER)
    Column(
        modifier =
            Modifier
                .offset { IntOffset(place.x.roundToInt(), place.y.roundToInt()) }
                .width(windowWidth)
                .height(windowHeight)
                .shadow(WINDOW_SHADOW, shape)
                .clip(shape)
                .background(PantopusColors.appBg)
                .windowKeys(rememberWindowFocus(seq), onNext = null, onPrevious = null)
                .testTag("reinventedPulse.window.post"),
    ) {
        WindowTopBar(
            onMove = { by -> place = keptOnScreen(place + by, size, windowWidth, density) },
            place = { place },
            words = "Move the post's window",
            dark = false,
        )
        Box(modifier = Modifier.weight(1f).consumeWindowInsets(WindowInsets.safeDrawing)) {
            key(seq) {
                PulsePostDetailScreen(
                    onBack = ReinventedWindow::close,
                    onOpenProfile = links.onOpenProfile,
                    onEdit = links.onEdit,
                    onOpenBusiness = links.onOpenBusiness,
                    onAsk = links.onAsk,
                    plansOn = links.plansOn,
                    // The post it quotes opens in this window.
                    onOpenPost = ReinventedWindow::openPost,
                    onQuotePost = actions?.onQuotePost,
                    onOpenSavedPosts = links.onOpenSavedPosts,
                    viewModel = post,
                )
            }
        }
    }
}

/**
 * Today's post page's view model for [postId], made beside the Pulse's own (its id comes as a navigation argument would:
 * through the creation extras), one per opening.
 */
@Composable
private fun postViewModel(
    postId: String,
    seq: Int,
): PulsePostDetailViewModel {
    val owner = checkNotNull(LocalViewModelStoreOwner.current) { "The Pulse has a view model owner" }
    val context = LocalContext.current
    val defaults = owner as HasDefaultViewModelProviderFactory
    val factory = remember(context, defaults) { HiltViewModelFactory(context, defaults.defaultViewModelProviderFactory) }
    val extras =
        MutableCreationExtras(owner.defaultViewModelCreationExtras).apply {
            set(DEFAULT_ARGS_KEY, bundleOf(PULSE_POST_DETAIL_ID_KEY to postId))
        }
    return viewModel(viewModelStoreOwner = owner, key = "reinventedPulse.window.post.$seq", factory = factory, extras = extras)
}

private val POST_WIDE = 520.dp
