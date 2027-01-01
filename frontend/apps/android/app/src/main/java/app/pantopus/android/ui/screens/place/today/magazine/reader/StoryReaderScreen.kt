@file:Suppress("MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.place.today.magazine.reader

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.aroundyou.ReaderSettings
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastAppearance
import app.pantopus.android.ui.components.rememberShareTextWithCompletion
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.place.today.magazine.EditorialSerif
import app.pantopus.android.ui.screens.place.today.magazine.StoryReaderStory
import app.pantopus.android.ui.screens.place.today.magazine.StoryReaderViewModel
import app.pantopus.android.ui.screens.place.today.magazine.topicWords
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/*
 * The Story Reader's two homes (`CONTRACT.md` §4): on a phone a pushed page that swipes through the edition in the
 * order the person opened it from (a story from a link moves with its own Prev and Next); on a tablet or an unfolded
 * foldable the live pane on the right of the magazine. Both wear the paper and size chosen under Aa.
 */

/** False for a story opened from a chat: Back is the chat, not the edition. */
internal val LocalOverEdition = staticCompositionLocalOf { true }

/** Phone: the pushed route `today/around/{storyKey}`. Pager over [StoryReaderViewModel.order], starting at the opened story. */
@Composable
fun StoryReaderScreen(
    onBack: () -> Unit,
    /** "Repost with your words": the Pulse composer quoting the post (the post is seeded first). */
    onQuotePost: (postId: String) -> Unit,
    viewModel: StoryReaderViewModel = hiltViewModel(),
    /**
     * The story the reader shows now (the settled page's, by its id once read, even when it was opened by a slug or
     * post id): the route hands it to Today's 2-pane split when the window widens (a foldable unfolding).
     */
    onShowing: (storyId: String) -> Unit = {},
    overEdition: Boolean = true,
) = CompositionLocalProvider(LocalOverEdition provides overEdition) {
    val settings by viewModel.settings.collectAsStateWithLifecycle()
    val order = viewModel.order
    val paged = order.size > 1
    // A story from a link (or one the list doesn't hold) is a single page whose Prev and Next replace it.
    var single by rememberSaveable { mutableStateOf(viewModel.openedKey ?: order.firstOrNull()) }
    val keys = if (paged) order else listOfNotNull(single)
    ReaderTheme(settings) {
        if (keys.isEmpty()) {
            ReaderFrame(currentKey = null, viewModel = viewModel, settings = settings, onBack = onBack) {
                ReaderColumn(modifier = Modifier.padding(top = Spacing.s5)) {
                    ReaderNote(text = "This story is no longer available.") {
                        ReaderTextButton(text = backWords(), testTag = "storyReader.backToEdition", onClick = onBack)
                    }
                }
            }
            return@ReaderTheme
        }
        val pager =
            rememberPagerState(initialPage = if (paged) viewModel.openedId?.let(order::indexOf)?.coerceAtLeast(0) ?: 0 else 0) { keys.size }
        val scope = rememberCoroutineScope()
        LaunchedEffect(pager, keys) {
            // The story that settles is read (and waited for); the next one is read once ahead of the swipe.
            snapshotFlow { pager.settledPage }.collect { page ->
                keys.getOrNull(page)?.let { viewModel.load(it) }
                keys.getOrNull(page + 1)?.let { viewModel.load(it, waitForBrief = false) }
            }
        }
        val current = keys[pager.currentPage.coerceIn(keys.indices)]
        val settledKey = keys[pager.settledPage.coerceIn(keys.indices)]
        val settled by remember(settledKey) { viewModel.story(settledKey) }.collectAsStateWithLifecycle()
        val showingId = settled.story?.id ?: settledKey
        val showing by rememberUpdatedState(onShowing)
        LaunchedEffect(showingId) { showing(showingId) }
        ReaderFrame(currentKey = current, viewModel = viewModel, settings = settings, onBack = onBack) {
            HorizontalPager(
                state = pager,
                key = { keys[it] },
                userScrollEnabled = paged,
                modifier = Modifier.fillMaxSize().testTag("storyReader.pager"),
            ) { page ->
                StoryReaderPage(
                    storyKey = keys[page],
                    viewModel = viewModel,
                    siblings = { state ->
                        if (paged) {
                            ReaderSiblings(
                                prev = keys.getOrNull(page - 1)?.let { ReaderLink(it, viewModel.headlineOf(it)) },
                                next = keys.getOrNull(page + 1)?.let { ReaderLink(it, viewModel.headlineOf(it)) },
                            )
                        } else {
                            state.linkedSiblings()
                        }
                    },
                    onGo = { id ->
                        if (paged) {
                            keys.indexOf(id).takeIf { it >= 0 }?.let { target -> scope.launch { pager.animateScrollToPage(target) } }
                        } else {
                            single = id
                        }
                    },
                    onQuotePost = onQuotePost,
                    onBack = onBack,
                )
            }
        }
    }
}

/**
 * Tablet / unfolded foldable: the live reader on the right of the 2-pane split. No pager and no back arrow; Prev and Next
 * call [onOpenStory] (the magazine then highlights that row).
 */
@Composable
fun StoryReaderPane(
    storyKey: String,
    onOpenStory: (storyId: String) -> Unit,
    onQuotePost: (postId: String) -> Unit,
    /** A topic was muted from the reader ("Mute Crime & safety"): the magazine reads again. */
    onMutedTopic: () -> Unit,
    modifier: Modifier = Modifier,
    viewModel: StoryReaderViewModel = hiltViewModel(key = "storyReaderPane"),
) {
    val settings by viewModel.settings.collectAsStateWithLifecycle()
    LaunchedEffect(storyKey) { viewModel.load(storyKey) }
    val muted by rememberUpdatedState(onMutedTopic)
    LaunchedEffect(viewModel) { viewModel.mutedTopics.drop(1).collect { muted() } }
    ReaderTheme(settings) {
        ReaderFrame(currentKey = storyKey, viewModel = viewModel, settings = settings, onBack = null, modifier = modifier) {
            key(storyKey) {
                StoryReaderPage(
                    storyKey = storyKey,
                    viewModel = viewModel,
                    siblings = { state -> paneSiblings(viewModel, storyKey, state) },
                    onGo = onOpenStory,
                    onQuotePost = onQuotePost,
                    onBack = null,
                )
            }
        }
    }
}

/** The tablet pane before any story is chosen (an empty edition): a quiet line where the reader goes. */
@Composable
fun StoryReaderPlaceholder(modifier: Modifier = Modifier) {
    Box(
        modifier = modifier.fillMaxSize().background(PantopusColors.appBg).testTag("storyReaderPlaceholder"),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            modifier = Modifier.padding(horizontal = Spacing.s8),
        ) {
            Text(
                text = "Pick a story to read it here",
                fontFamily = EditorialSerif,
                fontSize = 22.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.appText,
                textAlign = TextAlign.Center,
            )
            Text(
                text = "Each Pantopus Brief lists its sources, and locals can talk it over underneath.",
                fontSize = 15.sp,
                color = PantopusColors.appTextSecondary,
                textAlign = TextAlign.Center,
            )
        }
    }
}

/** The pane's Prev and Next: the magazine's order as it is now, or the server's for a story it doesn't list. */
private fun paneSiblings(
    viewModel: StoryReaderViewModel,
    storyKey: String,
    state: StoryReaderStory,
): ReaderSiblings {
    val ids = viewModel.editionIds()
    val at = ids.indexOf(state.story?.id ?: storyKey).takeIf { it >= 0 } ?: ids.indexOf(storyKey)
    if (at < 0) return state.linkedSiblings()
    return ReaderSiblings(
        prev = ids.getOrNull(at - 1)?.let { ReaderLink(it, viewModel.headlineOf(it)) },
        next = ids.getOrNull(at + 1)?.let { ReaderLink(it, viewModel.headlineOf(it)) },
    )
}

/**
 * The reader's frame: the chrome (← Edition, "Topic · Town", Aa, Save, Share) over [content], the toast, the Aa sheet,
 * and room for the keyboard under the reply box.
 */
@Composable
private fun ReaderFrame(
    currentKey: String?,
    viewModel: StoryReaderViewModel,
    settings: ReaderSettings,
    onBack: (() -> Unit)?,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val colors = paper
    var aa by rememberSaveable { mutableStateOf(false) }
    val state = currentKey?.let { key -> remember(key) { viewModel.story(key) }.collectAsStateWithLifecycle().value }
    val cards by viewModel.cards.cards.collectAsStateWithLifecycle()
    val story = state?.story
    val postId = story?.postId ?: story?.post?.id
    val card = postId?.let { id -> cards.firstOrNull { it.id == id } }
    val share = rememberShareTextWithCompletion()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val shareUrl = story?.shareUrl?.takeIf(ExternalLinks::isWeb)
    val onShare: (() -> Unit)? =
        when {
            shareUrl != null -> {
                { share(shareUrl) {} }
            }
            postId != null && card?.actions?.canShareExternally == true -> {
                {
                    viewModel.cards.shareExternally(postId) { link, done ->
                        lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) && share(link, done)
                    }
                }
            }
            else -> null
        }
    ImeLiftColumn(modifier = modifier.fillMaxSize().background(colors.bg).testTag("storyReader")) {
        ReaderChrome(
            title = story?.let { listOf(it.topicWords, it.placeLabel).filter { part -> part.isNotBlank() }.joinToString(" · ") }.orEmpty(),
            // The card controller's state once it has the post; until then the post's own (Save shows from the start).
            saved = card?.actions?.isSaved ?: story?.post?.userHasSaved,
            onBack = onBack,
            onAa = { aa = true },
            onSave = { postId?.let { viewModel.cards.toggleSave(it) } },
            onShare = onShare,
        )
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            content()
            ReaderToast(viewModel)
        }
    }
    if (aa) {
        StoryReaderAaSheet(settings = settings, onPaper = viewModel::setPaper, onSize = viewModel::setSize, onDismiss = { aa = false })
    }
}

/**
 * A column that keeps its content above the keyboard: it pads its bottom by as much of the keyboard as overlaps it
 * (the screens' frame already leaves room for the bars, so a plain `imePadding` would count them twice).
 */
@Composable
private fun ImeLiftColumn(
    modifier: Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    val density = LocalDensity.current
    val view = LocalView.current
    val keyboard = WindowInsets.ime.getBottom(density)
    var below by remember { mutableIntStateOf(0) }
    Column(
        modifier =
            modifier
                .onGloballyPositioned { below = (view.rootView.height - it.boundsInWindow().bottom).roundToInt().coerceAtLeast(0) }
                .padding(bottom = with(density) { (keyboard - below).coerceAtLeast(0).toDp() }),
        content = content,
    )
}

@Composable
private fun BoxScope.ReaderToast(viewModel: StoryReaderViewModel) {
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    LaunchedEffect(toast) {
        val message = toast ?: return@LaunchedEffect
        delay(toastDurationMillis(message, minimumMillis = 2_000))
        viewModel.dismissToast()
    }
    toast?.let { message ->
        Toast(
            text = message,
            appearance =
                ToastAppearance(
                    background = PantopusColors.appText.copy(alpha = 0.92f),
                    foreground = PantopusColors.appTextInverse,
                    textStyle = PantopusTextStyle.small,
                ),
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = Spacing.s6).testTag("storyReader.toast"),
        )
    }
}

/** What the reader's ways back say. */
@Composable
internal fun backWords(): String = if (LocalOverEdition.current) "Back to the edition" else "Back"

/** The reader's top bar. Save shows only once the story's post is known; Share only when there is a link to share. */
@Composable
private fun ReaderChrome(
    title: String,
    saved: Boolean?,
    onBack: (() -> Unit)?,
    onAa: () -> Unit,
    onSave: () -> Unit,
    onShare: (() -> Unit)?,
) {
    val colors = paper
    BoxWithConstraints(modifier = Modifier.fillMaxWidth().background(colors.surface).testTag("storyReader.chrome")) {
        val roomy = maxWidth >= 440.dp
        Row(
            modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = Spacing.s2),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            onBack?.let { back ->
                Row(
                    modifier =
                        Modifier
                            .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                            .clip(RoundedCornerShape(Radii.md))
                            .clickable(role = Role.Button, onClickLabel = backWords(), onClick = back)
                            .padding(horizontal = Spacing.s2)
                            .testTag("storyReader.back"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    PantopusIconImage(icon = PantopusIcon.ArrowLeft, contentDescription = null, size = 20.dp, tint = colors.primary)
                    val word = if (LocalOverEdition.current) "Edition" else "Back"
                    Text(text = word, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.primary)
                }
            }
            Text(
                text = title,
                fontSize = 14.sp,
                fontWeight = FontWeight.Medium,
                color = colors.inkSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).padding(start = if (onBack == null) Spacing.s3 else Spacing.s1),
            )
            ChromeButton(description = "Text size and paper", testTag = "storyReader.aa", onClick = onAa) {
                Text(text = "Aa", fontFamily = EditorialSerif, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
            }
            saved?.let { isSaved ->
                ChromeButton(
                    description = if (isSaved) "Saved. Remove from saved stories" else "Save story",
                    testTag = "storyReader.save",
                    selected = isSaved,
                    onClick = onSave,
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.Bookmark,
                        contentDescription = null,
                        size = 17.dp,
                        tint = if (isSaved) colors.primary else colors.ink,
                    )
                    if (roomy) {
                        Text(
                            text = if (isSaved) "Saved" else "Save",
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = if (isSaved) colors.primary else colors.ink,
                        )
                    }
                }
            }
            onShare?.let { shareIt ->
                ChromeButton(description = "Share story", testTag = "storyReaderShare", onClick = shareIt) {
                    PantopusIconImage(icon = PantopusIcon.Share, contentDescription = null, size = 17.dp, tint = colors.ink)
                    if (roomy) Text(text = "Share", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                }
            }
        }
        Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(1.dp).background(colors.borderSubtle))
    }
}

/** A chrome button: an outlined pill inside a 48 dp touch target, read as one control. */
@Composable
private fun ChromeButton(
    description: String,
    testTag: String,
    onClick: () -> Unit,
    selected: Boolean = false,
    content: @Composable RowScope.() -> Unit,
) {
    val colors = paper
    val shape = RoundedCornerShape(Radii.md)
    Box(
        modifier =
            Modifier
                .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                .clip(shape)
                .clickable(role = Role.Button, onClick = onClick)
                .clearAndSetSemantics { contentDescription = description }
                .testTag(testTag),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            modifier =
                Modifier
                    .heightIn(min = 34.dp)
                    .clip(shape)
                    .background(if (selected) colors.primaryTint else colors.surface)
                    .border(1.dp, if (selected) colors.primaryBright else colors.border, shape)
                    .padding(horizontal = 10.dp)
                    .semantics { },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            content = content,
        )
    }
}
