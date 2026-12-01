package app.pantopus.android.ui.screens.feed.reinvented.window

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import app.pantopus.android.ui.screens.posts.PulsePostDetailUiState
import app.pantopus.android.ui.screens.shared.media.LivePhotoTile
import app.pantopus.android.ui.screens.shared.media.MediaStillTile
import app.pantopus.android.ui.screens.shared.media.MediaViewerDialog
import app.pantopus.android.ui.screens.shared.media.PostMediaItem
import app.pantopus.android.ui.screens.shared.media.PostMediaKind
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/*
 * PHASE-6 section 8, piece O on Android's wide window (LEAD-10, 21:45: "a Moment or any picture or video post: the picture
 * at 9:16 as tall as fits, and beside it the column"; the web's `PostPicture.tsx`): a post with a picture or a video of its
 * own opens in the new Pulse's window as its picture, one at a time and whole on the dark backdrop, swiped or stepped by
 * the arrow keys, with today's post page unedited as the column beside it (or under it). A video plays with its own
 * controls; a photo tapped opens today's full-screen media viewer. A post with words only, or only a document, keeps
 * the 520 dp window.
 */

/**
 * True only around today's post page inside the new Pulse's window while the post's picture is drawn beside it: the page
 * then leaves its media to the picture (today's `PulsePostDetailScreen`, by its GO'd line). False everywhere else.
 */
val LocalPostPicture = staticCompositionLocalOf { false }

/** The post's own pictures and videos, in its order (a document is read on the page, never drawn here). */
internal fun PulsePostDetailUiState.pictures(): List<PostMediaItem> =
    (this as? PulsePostDetailUiState.Loaded)?.content?.media.orEmpty().filter { it.kind != PostMediaKind.Document }

/** The picture side of a picture post's window. [badge] is the post's place, which the page shows on its media today. */
@Composable
internal fun ReinventedPostPicture(
    items: List<PostMediaItem>,
    pager: PagerState,
    badge: String?,
    modifier: Modifier = Modifier,
) {
    var viewing by remember { mutableStateOf<Int?>(null) }
    Box(modifier = modifier.background(PantopusColors.momentStage).testTag("reinventedPulse.window.picture")) {
        HorizontalPager(state = pager, modifier = Modifier.fillMaxSize()) { page ->
            val item = items[page]
            val active = pager.currentPage == page
            when (item.kind) {
                PostMediaKind.Video -> WindowVideo(url = item.url, active = active)
                PostMediaKind.LivePhoto ->
                    LivePhotoTile(
                        item = item,
                        contentScale = ContentScale.Fit,
                        showsReplayButton = true,
                        isActive = active,
                        onTap = { viewing = page },
                        modifier = Modifier.fillMaxSize(),
                    )
                else ->
                    MediaStillTile(
                        url = item.url,
                        contentScale = ContentScale.Fit,
                        onTap = { viewing = page },
                        // Originals are never written to the disk cache (Instant Screens section 6), as in the viewer.
                        cacheOnDisk = false,
                        fallbackUrl = item.thumbnailUrl,
                        background = Color.Transparent,
                        modifier = Modifier.fillMaxSize().semantics { contentDescription = "The post's picture. Open it full screen" },
                    )
            }
        }
        if (items.size > 1) {
            val index = Modifier.align(Alignment.TopStart).testTag("reinventedPulse.window.picture.index")
            Pill("${pager.currentPage + 1} / ${items.size}", index)
        }
        badge?.takeIf { it.isNotBlank() }?.let { Pill(it, Modifier.align(Alignment.BottomStart)) }
    }
    viewing?.let { start -> MediaViewerDialog(items = items, startIndex = start, onDismiss = { viewing = null }) }
}

@Composable
private fun Pill(
    words: String,
    modifier: Modifier,
) {
    Text(
        text = words,
        color = Color.White,
        fontSize = 12.sp,
        maxLines = 1,
        modifier =
            modifier
                .padding(Spacing.s3)
                .background(Color.Black.copy(alpha = PILL_SHADE), RoundedCornerShape(Radii.pill))
                .padding(horizontal = Spacing.s3, vertical = Spacing.s1),
    )
}

/** A video of the post, fitted, with its own controls; it plays only while its page shows and the app is in front. */
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Composable
private fun WindowVideo(
    url: String,
    active: Boolean,
) {
    val context = LocalContext.current
    var player by remember(url) { mutableStateOf<ExoPlayer?>(null) }
    LifecycleStartEffect(url, active) {
        val made =
            if (active) {
                ExoPlayer.Builder(context).build().apply {
                    setMediaItem(MediaItem.fromUri(url))
                    playWhenReady = false
                    prepare()
                }
            } else {
                null
            }
        player = made
        onStopOrDispose {
            made?.release()
            player = null
        }
    }
    AndroidView(
        factory = { ctx ->
            PlayerView(ctx).apply {
                useController = true
                resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                setShowNextButton(false)
                setShowPreviousButton(false)
            }
        },
        update = { view -> view.player = player },
        modifier = Modifier.fillMaxSize().testTag("reinventedPulse.window.picture.video"),
    )
}

/** The pills' shade over the picture. */
private const val PILL_SHADE = 0.45f
