package app.pantopus.android.ui.screens.feed.reinvented.window

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.core.os.bundleOf
import androidx.hilt.navigation.HiltViewModelFactory
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.DEFAULT_ARGS_KEY
import androidx.lifecycle.HasDefaultViewModelProviderFactory
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.MutableCreationExtras
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import app.pantopus.android.data.ai.AIScreenContext
import app.pantopus.android.data.api.models.moments.MomentRingDto
import app.pantopus.android.ui.screens.businesses.BusinessActionRoutes
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedPulseActions
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedPulseViewModel
import app.pantopus.android.ui.screens.posts.PULSE_POST_DETAIL_ID_KEY
import app.pantopus.android.ui.screens.posts.PulsePostDetailScreen
import app.pantopus.android.ui.screens.posts.PulsePostDetailUiState
import app.pantopus.android.ui.screens.posts.PulsePostDetailViewModel
import app.pantopus.android.ui.theme.PantopusColors
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/*
 * PHASE-6 section 8, piece O, part 2 on Android's wide window: a post (words only, a plan's, a picture post, a Heads-up)
 * tapped in the new Pulse opens in the same kind of window floating on the map: today's post page, unedited, inside a
 * window 520 dp wide and as tall as the screen less 48 dp, so everything it does today is there (reactions, replies,
 * Repost, Save, Report, Ask, the 15-minute edit and the quoted post). The quoted post opens in the same window; what
 * leaves the Pulse (a profile, a business, the edit, Ask, the composer for "Repost with your words") goes where today's
 * post page sends it ([ReinventedPostLinks]).
 */

/** Only the post playing in the wide Pulse window supplies a stage for its ringed faces. */
internal val LocalWindowRingPlayer = staticCompositionLocalOf<((MomentRingDto) -> Unit)?> { null }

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
    /** A business's action chip, on its reply or its Moment (Wave B). */
    val businessActions: BusinessActionRoutes = BusinessActionRoutes(),
)

/**
 * A post's window: today's post page, centred beside the list, moved by its top bar. A post with a picture or a video of
 * its own opens as a Moment's window does: its picture at 9:16 ([ReinventedPostPicture]) with today's page as the column
 * beside it, or under it (LEAD-10, 21:45).
 */
@Composable
internal fun BoxScope.PostWindow(
    postId: String,
    seq: Int,
    size: Pair<Dp, Dp>,
    besideLeft: Dp,
    actions: ReinventedPulseActions?,
    postActions: @Composable (String) -> Unit,
) {
    val (width, full) = size
    val post = postViewModel(postId, seq)
    val state by post.state.collectAsStateWithLifecycle()
    val pictures = state.pictures()
    val laid = momentLayout(size).takeIf { pictures.isNotEmpty() }
    val windowWidth = laid?.width ?: min(POST_WIDE, width - WINDOW_EDGE * 2)
    val windowHeight = laid?.let { it.tallest + TOP_BAR } ?: (full - WINDOW_EDGE * 2)
    val links = actions?.postLinks ?: ReinventedPostLinks()
    val pager = rememberPagerState { pictures.size }
    val scope = rememberCoroutineScope()
    // The arrow keys step through the post's pictures where it has several.
    val step: ((Int) -> Unit)? =
        if (pictures.size > 1) {
            { by -> scope.launch { pager.animateScrollToPage((pager.currentPage + by).coerceIn(0, pictures.size - 1)) } }
        } else {
            null
        }
    val page: @Composable (Modifier) -> Unit = { frame ->
        Column(modifier = frame) {
            PostPage(Modifier.fillMaxWidth().weight(1f), seq, post, PostPageLinks(links, actions), pictured = laid != null)
            val shown = (state as? PulsePostDetailUiState.Loaded)?.content?.post
            if (shown != null && !shown.isRemovedByModerator) {
                postActions(shown.id)
            }
        }
    }
    val badge = (state as? PulsePostDetailUiState.Loaded)?.content?.post?.locationName
    WindowPageFrame(seq, size, besideLeft, windowWidth, windowHeight, pictured = laid != null, step = step) {
        when {
            laid == null -> page(Modifier.weight(1f))
            laid.beside ->
                Row(modifier = Modifier.fillMaxWidth().height(laid.tallest)) {
                    ReinventedPostPicture(pictures, pager, badge, Modifier.width(laid.picture).fillMaxHeight())
                    page(Modifier.width(COLUMN).fillMaxHeight().background(PantopusColors.appBg))
                }
            else -> {
                // Upright: the page under the picture, in the same window.
                ReinventedPostPicture(pictures, pager, badge, Modifier.fillMaxWidth().height(laid.tallest - laid.under))
                page(Modifier.fillMaxWidth().height(laid.under).background(PantopusColors.appBg))
            }
        }
    }
}

/** Shared placement, drag, keyboard and dismissal controls for a page shown over the wide map. */
@Composable
@Suppress("LongParameterList")
internal fun BoxScope.WindowPageFrame(
    seq: Int,
    size: Pair<Dp, Dp>,
    besideLeft: Dp,
    windowWidth: Dp,
    windowHeight: Dp,
    pictured: Boolean = false,
    step: ((Int) -> Unit)? = null,
    board: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    val density = LocalDensity.current
    val shape = RoundedCornerShape(WINDOW_CORNER)
    val home = rememberHome(seq, size, besideLeft, windowWidth)
    var place by remember(seq, home) { mutableStateOf(home) }
    WindowDim(besideLeft, words = if (board) "Close the pinboard" else "Close the post")
    BackHandler { ReinventedWindow.close() }
    Column(
        modifier =
            Modifier
                .offset { IntOffset(place.x.roundToInt(), place.y.roundToInt()) }
                .width(windowWidth)
                .height(windowHeight)
                .shadow(WINDOW_SHADOW, shape)
                .clip(shape)
                .background(if (pictured) PantopusColors.momentStage else PantopusColors.appBg)
                .windowKeys(rememberWindowFocus(seq), onNext = step?.let { go -> { go(1) } }, onPrevious = step?.let { go -> { go(-1) } })
                // A touch anywhere on the window stays with it: one on a part with no control of its own (beside Repost and
                // Pass it on, say) would otherwise reach the dim under it, which closes the window.
                .pointerInput(Unit) {}
                .testTag(if (board) "reinventedPulse.window.board" else "reinventedPulse.window.post"),
    ) {
        WindowTopBar(
            onMove = { by -> place = keptOnScreen(place + by, size, windowWidth, density) },
            place = { place },
            words = if (board) "Move the pinboard's window" else "Move the post's window",
            dark = pictured,
        )
        content()
    }
}

/** Where today's post page in a window sends what leaves the Pulse. */
private data class PostPageLinks(
    val links: ReinventedPostLinks,
    val actions: ReinventedPulseActions?,
)

/** Today's post page, unedited, in its window; beside its picture ([pictured]) it leaves the media to the picture. */
@Composable
private fun PostPage(
    frame: Modifier,
    seq: Int,
    post: PulsePostDetailViewModel,
    to: PostPageLinks,
    pictured: Boolean,
) {
    val links = to.links
    Box(modifier = frame.consumeWindowInsets(WindowInsets.safeDrawing)) {
        val pulse: ReinventedPulseViewModel = hiltViewModel()
        val parent = ReinventedWindow.content.value as? ReinventedWindow.Content.Post
        val play: (MomentRingDto) -> Unit = { ring ->
            if (parent != null) ReinventedWindow.playInPage(parent) { pulse.watch(ring) }
        }
        CompositionLocalProvider(LocalPostPicture provides pictured, LocalWindowRingPlayer provides play) {
            key(seq) {
                PulsePostDetailScreen(
                    onBack = ReinventedWindow::close,
                    onOpenProfile = links.onOpenProfile,
                    onEdit = links.onEdit,
                    onOpenBusiness = links.onOpenBusiness,
                    businessActions = links.businessActions,
                    onAsk = links.onAsk,
                    plansOn = links.plansOn,
                    // The post it quotes opens in this window.
                    onOpenPost = ReinventedWindow::openPost,
                    onQuotePost = to.actions?.onQuotePost,
                    onOpenSavedPosts = links.onOpenSavedPosts,
                    newNames = true,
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
