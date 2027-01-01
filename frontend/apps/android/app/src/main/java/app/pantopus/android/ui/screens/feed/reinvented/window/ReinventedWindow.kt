package app.pantopus.android.ui.screens.feed.reinvented.window

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.max
import androidx.compose.ui.unit.min
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedMapViewModel
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedPulseActions
import app.pantopus.android.ui.screens.feed.reinvented.after.MomentPinboardState
import app.pantopus.android.ui.screens.moments.studio.MomentsStudioGateViewModel
import app.pantopus.android.ui.screens.moments.viewer.MomentsViewerScreen
import app.pantopus.android.ui.screens.moments.viewer.MomentsViewerViewModel
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import kotlin.math.abs
import kotlin.math.roundToInt

/*
 * PHASE-6 section 8, piece O on Android's wide window (the founder's big-screen design of 2026-11-28; the lead's ANDROID-PARITY):
 * on a window 700 dp wide or more, a Moment tapped in the new Pulse (a row, a pin, a card in the strip) opens in its own
 * window floating on the map, not a full screen. This first part holds today's viewer, unedited, so everything it does is
 * there (signals, replies, Seen by, the 15-minute edit, Save, Report, a deck's steps, pins on the picture): the picture at
 * 9:16 as tall as fits (at most 860 dp), rounded 20, a soft shadow, the map dimmed 10% beside the list and still visible.
 * It opens beside the list window, moves by its top bar, and closes by its ✕, Escape or Back, a tap on the map outside it,
 * a swipe down on its top bar, or the viewer's own close. The arrow keys go to the next or previous Moment; a row tapped
 * in the list changes what it shows (the list stays live). A phone's window keeps today's full-screen viewer. Hung on the
 * Pulse screen by two lines (the hook rule): [rememberWindowed] and [ReinventedPostWindowHost].
 */

/** What the floating window shows now; null: none. */
object ReinventedWindow {
    sealed interface Content {
        /** The Moment (or ring) the Pulse just queued for the viewer; [seq] makes each opening a fresh viewer. */
        data class Moment(
            val seq: Int,
            val parent: Page? = null,
        ) : Content

        sealed interface Page : Content

        data class Board(val id: String, val seq: Int) : Page

        /** A post's page (part 2), [seq] as above. */
        data class Post(
            val id: String,
            val seq: Int,
        ) : Page
    }

    val content = mutableStateOf<Content?>(null)

    /** The host is on screen (only the wide layout draws it): taps open the window, not the full-screen route. */
    internal var hosted by mutableIntStateOf(0)

    private var opened = 0

    /** The Pulse's own actions, for what a post's window sends out of the Pulse ([ReinventedPostLinks]). */
    internal var actions: ReinventedPulseActions? = null

    fun openMoment() {
        opened += 1
        content.value = Content.Moment(opened)
    }

    fun openPost(id: String) {
        opened += 1
        content.value = Content.Post(id, opened)
    }

    internal fun openBoardIfHosted(id: String): Boolean {
        if (hosted == 0) return false
        opened += 1
        content.value = Content.Board(id, opened)
        return true
    }

    internal fun playInPage(
        parent: Content.Page,
        queue: () -> Unit,
    ) {
        if (content.value != parent) return
        queue()
        opened += 1
        content.value = Content.Moment(opened, parent)
    }

    fun close() {
        if (content.value is Content.Board && MomentPinboardState.keptPiece.value != null) {
            MomentPinboardState.keptPiece.value = null
        } else {
            content.value = (content.value as? Content.Moment)?.parent
        }
    }

    internal fun dismiss() {
        content.value = null
    }
}

/** True only around today's viewer inside the new Pulse's floating window; false everywhere else. */
val LocalMomentWindow = staticCompositionLocalOf { false }

/**
 * The viewer's clock moving on by itself (a photo's or a text's time up, a video played out), by today's viewer's GO'd
 * lines. In the window it never moves on to another person (LEAD-11, 22:55, the three apps): it plays the opened
 * person's own Moments and rests on their last; the next person comes only by the reader (a tap on the picture's right,
 * a swipe, the arrow keys, a row). Outside the window ([inWindow] false) it is exactly today's [MomentsViewerViewModel.next].
 */
fun MomentsViewerViewModel.nextByItself(inWindow: Boolean) {
    val now = state.value
    val ring = now.ring
    if (inWindow && ring != null && now.momentIndex >= ring.moments.size - 1) return
    next()
}

/** The Pulse's taps, sent to the floating window while its host is on screen; exactly [actions] otherwise. */
@Composable
fun rememberWindowed(actions: ReinventedPulseActions): ReinventedPulseActions =
    remember(actions) {
        ReinventedWindow.actions = actions
        actions.copy(
            onWatch = { if (ReinventedWindow.hosted > 0) ReinventedWindow.openMoment() else actions.onWatch() },
            onOpenPost = { id -> if (ReinventedWindow.hosted > 0) ReinventedWindow.openPost(id) else actions.onOpenPost(id) },
        )
    }

/**
 * Over the wide layout's map (its `postWindow` slot): the window, when something is open. [avoid] is where the list window
 * stands: the window opens right of it, and the dim and the tap that closes start there, so the list stays live.
 */
@Composable
fun BoxScope.ReinventedPostWindowHost(
    avoid: DpRect,
    postActions: @Composable (String) -> Unit,
) {
    DisposableEffect(Unit) {
        ReinventedWindow.hosted += 1
        onDispose {
            ReinventedWindow.hosted -= 1
            ReinventedWindow.dismiss()
        }
    }
    val content by ReinventedWindow.content
    // PHASE-6 L, as the full-screen viewer's return does (#5393): a Moment's window closed, the map reads again, so a ring
    // seen there turns grey and its group is led by its next unseen picture; one read per window closed.
    val map: ReinventedMapViewModel = hiltViewModel()
    val watched = remember { WindowWatched() }
    LaunchedEffect(content) {
        if (content is ReinventedWindow.Content.Moment) {
            watched.since = true
        } else if (watched.since) {
            watched.since = false
            map.refresh()
        }
    }
    BoxWithConstraints(modifier = Modifier.matchParentSize()) {
        val size = maxWidth to maxHeight
        when (val shown = content) {
            is ReinventedWindow.Content.Moment -> MomentWindow(shown.seq, size, avoid.right)
            is ReinventedWindow.Content.Post -> PostWindow(shown.id, shown.seq, size, avoid.right, ReinventedWindow.actions, postActions)
            is ReinventedWindow.Content.Board -> BoardWindow(shown, size, avoid.right)
            null -> Unit
        }
    }
}

/** Whether a Moment's window was open since the map last read again (a plain flag: nothing is drawn from it). */
private class WindowWatched {
    var since = false
}

/**
 * A Moment's window: today's viewer at 9:16 under a top bar that moves the window, and its column (part 3,
 * [ReinventedWindowColumn]) beside the picture or under it.
 */
@Composable
private fun BoxScope.MomentWindow(
    seq: Int,
    size: Pair<Dp, Dp>,
    besideLeft: Dp,
) {
    val density = LocalDensity.current
    val laid = momentLayout(size)
    val home = rememberHome(seq, size, besideLeft, laid.width)
    var place by remember(seq, home) { mutableStateOf(home) }
    WindowDim(besideLeft, words = "Close the Moment")
    // Back closes the window, not the Pulse.
    BackHandler { ReinventedWindow.close() }
    val viewer: MomentsViewerViewModel = hiltViewModel(key = "reinventedPulse.window.$seq")
    val gate: MomentsStudioGateViewModel = hiltViewModel()
    val studio by gate.studio.collectAsStateWithLifecycle()
    val links = ReinventedWindow.actions?.postLinks ?: ReinventedPostLinks()
    val hooks = remember(seq) { WindowColumnHooks() }
    val focus = rememberWindowFocus(seq)
    val shape = RoundedCornerShape(WINDOW_CORNER)
    // Inside the window the viewer pads for no system bar: the window sits clear of them.
    val picture: @Composable (Modifier) -> Unit = { frame ->
        Box(modifier = frame.consumeWindowInsets(WindowInsets.safeDrawing)) {
            // Inside the window the viewer's clock rests on the person's last Moment ([nextByItself]); the column has its hooks.
            CompositionLocalProvider(LocalMomentWindow provides true, LocalWindowColumn provides hooks) {
                key(seq) {
                    MomentsViewerScreen(
                        onClose = ReinventedWindow::close,
                        onOpenProfile = links.onOpenMomentAuthor,
                        businessActions = links.businessActions,
                        studio = studio,
                        viewModel = viewer,
                    )
                }
            }
        }
    }
    Column(
        modifier =
            Modifier
                .offset { IntOffset(place.x.roundToInt(), place.y.roundToInt()) }
                .width(laid.width)
                .height(laid.tallest + TOP_BAR)
                .shadow(WINDOW_SHADOW, shape)
                .clip(shape)
                .background(PantopusColors.momentStage)
                .windowKeys(focus, onNext = viewer::next, onPrevious = viewer::previous)
                .testTag("reinventedPulse.window"),
    ) {
        WindowTopBar(
            onMove = { by -> place = keptOnScreen(place + by, size, laid.width, density) },
            place = { place },
            words = "Move the Moment's window",
            dark = true,
        )
        if (laid.beside) {
            Row(modifier = Modifier.fillMaxWidth().height(laid.tallest)) {
                picture(Modifier.width(laid.picture).fillMaxHeight())
                ReinventedWindowColumn(viewer, hooks, links.onOpenMomentAuthor, focus, Modifier.width(COLUMN).fillMaxHeight())
            }
        } else {
            // Upright: the column under the picture, in the same window.
            picture(Modifier.fillMaxWidth().height(laid.tallest - laid.under))
            ReinventedWindowColumn(viewer, hooks, links.onOpenMomentAuthor, focus, Modifier.fillMaxWidth().height(laid.under))
        }
    }
}

/** How a Moment's window is laid out: its width, the picture's, its height under the top bar, the column beside or under. */
internal data class MomentLayout(
    val width: Dp,
    val picture: Dp,
    val tallest: Dp,
    val beside: Boolean,
    /** Under the picture: the column's height (0 when it is beside). */
    val under: Dp,
)

/**
 * The picture at 9:16 as tall as fits (the window less 24 dp above and below, at most 860 dp) with the column of 360 dp
 * beside it where the window is wider than tall and has the width; else the column under the picture, the window at least
 * as wide as the column (the iPhone's rule, #5365).
 */
internal fun momentLayout(size: Pair<Dp, Dp>): MomentLayout {
    val (width, full) = size
    val tallest = min(full - WINDOW_EDGE * 2 - TOP_BAR, MOST_HEIGHT)
    val picture = tallest * PICTURE_WIDE / PICTURE_TALL
    if (width >= full && picture + COLUMN + WINDOW_EDGE * 2 <= width) {
        return MomentLayout(width = picture + COLUMN, picture = picture, tallest = tallest, beside = true, under = 0.dp)
    }
    val under = max(tallest * UNDER_SHARE, UNDER_LEAST)
    val windowWidth = min(max((tallest - under) * PICTURE_WIDE / PICTURE_TALL, COLUMN), width - WINDOW_EDGE * 2)
    return MomentLayout(width = windowWidth, picture = windowWidth, tallest = tallest, beside = false, under = under)
}

/** Where a window of [windowWidth] opens: right of the list when there is room, else in the middle; 24 dp from the top. */
@Composable
internal fun rememberHome(
    seq: Int,
    size: Pair<Dp, Dp>,
    besideLeft: Dp,
    windowWidth: Dp,
): Offset {
    val density = LocalDensity.current
    val (width, _) = size
    return remember(seq, size, besideLeft, windowWidth) {
        val room = besideLeft + WINDOW_GAP + windowWidth + WINDOW_EDGE <= width
        val x = if (room) besideLeft + WINDOW_GAP else (width - windowWidth) / 2
        with(density) { Offset(x.toPx(), WINDOW_EDGE.toPx()) }
    }
}

/** A window moved to [wanted], kept on screen: its top bar never leaves, at least 120 dp of it stays in view. */
internal fun keptOnScreen(
    wanted: Offset,
    size: Pair<Dp, Dp>,
    windowWidth: Dp,
    density: Density,
): Offset =
    with(density) {
        val (width, full) = size
        val keep = KEEP.toPx()
        Offset(
            wanted.x.coerceIn(keep - windowWidth.toPx(), width.toPx() - keep),
            wanted.y.coerceIn(0f, full.toPx() - TOP_BAR.toPx()),
        )
    }

/** The map beside the list, dimmed 10%; a tap there closes the window (the list stays live). */
@Composable
internal fun BoxScope.WindowDim(
    besideLeft: Dp,
    words: String,
) {
    Box(
        modifier =
            Modifier
                .padding(start = besideLeft)
                .fillMaxSize()
                .background(Color.Black.copy(alpha = DIM))
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { ReinventedWindow.close() }
                .semantics {
                    contentDescription = words
                    role = Role.Button
                }.testTag("reinventedPulse.window.outside"),
    )
}

/** The window's keys take the focus each time it opens. */
@Composable
internal fun rememberWindowFocus(seq: Int): FocusRequester {
    val focus = remember { FocusRequester() }
    LaunchedEffect(seq) { runCatching { focus.requestFocus() } }
    return focus
}

/** The window takes the keys once open: Escape closes it; the arrows go next and previous where there are such. */
internal fun Modifier.windowKeys(
    focus: FocusRequester,
    onNext: (() -> Unit)?,
    onPrevious: (() -> Unit)?,
): Modifier =
    this
        .focusRequester(focus)
        .focusable()
        .onKeyEvent { event ->
            val action =
                when (event.key) {
                    Key.Escape -> ReinventedWindow::close
                    Key.DirectionRight -> onNext
                    Key.DirectionLeft -> onPrevious
                    else -> null
                }
            if (event.type != KeyEventType.KeyDown || action == null) return@onKeyEvent false
            action()
            true
        }

/** The window's handle: a drag moves it, a fling down closes it; ✕ at the right. */
@Composable
internal fun WindowTopBar(
    onMove: (Offset) -> Unit,
    place: () -> Offset,
    words: String,
    dark: Boolean,
) {
    val density = LocalDensity.current
    val ink = if (dark) Color.White else PantopusColors.appText
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(TOP_BAR)
                .pointerInput(Unit) {
                    val tracker = VelocityTracker()
                    detectDragGestures(
                        onDragStart = { tracker.resetTracking() },
                        onDragEnd = {
                            val velocity = tracker.calculateVelocity()
                            val down = with(density) { FLING_DOWN.toPx() }
                            if (velocity.y > down && abs(velocity.y) > abs(velocity.x) * 2) ReinventedWindow.close()
                        },
                    ) { change, by ->
                        change.consume()
                        onMove(by)
                        tracker.addPosition(change.uptimeMillis, place())
                    }
                }.semantics { contentDescription = words }
                .testTag("reinventedPulse.window.bar"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Spacer(Modifier.weight(1f))
        Box(
            modifier =
                Modifier
                    .width(GRIP_WIDE)
                    .height(GRIP_TALL)
                    .clip(RoundedCornerShape(GRIP_TALL))
                    .background(if (dark) PantopusColors.studioPillSecondary else PantopusColors.appBorder),
        )
        Spacer(Modifier.weight(1f))
        Box(
            contentAlignment = Alignment.Center,
            modifier =
                Modifier
                    .size(TOP_BAR)
                    .clickable(role = Role.Button) { ReinventedWindow.close() }
                    .semantics { contentDescription = "Close" }
                    .testTag("reinventedPulse.window.close"),
        ) {
            PantopusIconImage(icon = PantopusIcon.X, contentDescription = null, size = 18.dp, strokeWidth = 2.4f, tint = ink)
        }
    }
}

/** The window's measures (PHASE-6 section 8 O). */
internal val WINDOW_EDGE = 24.dp
internal val WINDOW_GAP = 12.dp
internal val WINDOW_CORNER = 20.dp
internal val WINDOW_SHADOW = 16.dp
internal val TOP_BAR = 44.dp
private val MOST_HEIGHT = 860.dp

/** At least this much of the window stays on screen when it is moved. */
private val KEEP = 120.dp
private val GRIP_WIDE = 36.dp
private val GRIP_TALL = 5.dp

/** A fling down on the top bar this fast (per second) closes the window. */
private val FLING_DOWN = 1200.dp
private const val PICTURE_WIDE = 9
private const val PICTURE_TALL = 16

/** A Moment's column (part 3): its width beside the picture; under it, its share of the window, never less than 260 dp. */
internal val COLUMN = 360.dp
private const val UNDER_SHARE = 0.36f
private val UNDER_LEAST = 260.dp

/** The map behind the window, dimmed 10%. */
private const val DIM = 0.1f
