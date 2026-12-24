@file:Suppress(
    "MagicNumber",
    "PackageNaming",
    "LongParameterList",
    "TooManyFunctions",
    "LongMethod",
    "CyclomaticComplexMethod",
    "MatchingDeclarationName",
)

package app.pantopus.android.ui.screens.shared.media

import android.content.Context
import android.graphics.Bitmap
import android.graphics.drawable.BitmapDrawable
import android.media.MediaMetadataRetriever
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.ImageLoader
import coil.compose.SubcomposeAsyncImage
import coil.decode.DataSource
import coil.fetch.DrawableResult
import coil.fetch.Fetcher
import coil.request.CachePolicy
import coil.request.ImageRequest
import coil.request.Options
import kotlinx.coroutines.withTimeoutOrNull

/** Tile heights per surface — feed cards are compact, detail is regular. */
enum class PostMediaGridStyle(
    val twoUpHeight: Int,
    val threeUpHeight: Int,
) {
    Compact(140, 160),
    Regular(160, 200),
}

/**
 * [PostMediaGrid] that owns the full-screen viewer — tapping any tile
 * opens [MediaViewerDialog] at that index. Mirrors iOS
 * `PostMediaGridView`'s fullScreenCover ownership.
 *
 * [dropsFailedPictures]: for a post that names an outside source (a [app.pantopus.android.data.api.models.posts.PostSource]),
 * whose pictures are hotlinked from the outlet. A picture that fails to load is left out: the grid lays out the ones
 * that loaded, the viewer pages through those, and when none load there is no picture area at all. A picture still
 * loading keeps its placeholder. People's own uploads keep the failure mark.
 */
@Composable
fun PostMediaGridWithViewer(
    items: List<PostMediaItem>,
    style: PostMediaGridStyle,
    testTag: String,
    modifier: Modifier = Modifier,
    locationBadge: String? = null,
    usesSharpPreviews: Boolean = false,
    edgeToEdge: Boolean = false,
    dropsFailedPictures: Boolean = false,
) {
    var viewerIndex by remember { mutableStateOf<Int?>(null) }
    val context = LocalContext.current
    // Saved so a card scrolled away and back in a list doesn't bring a dead picture's placeholder back.
    var failedIds by rememberSaveable(items) { mutableStateOf(emptySet<String>()) }
    val shown = if (dropsFailedPictures) items.filterNot { it.id in failedIds } else items
    PostMediaGrid(
        items = shown,
        style = style,
        testTag = testTag,
        modifier = modifier,
        locationBadge = locationBadge,
        usesSharpPreviews = usesSharpPreviews,
        edgeToEdge = edgeToEdge,
        onTileTap = { index -> viewerIndex = index },
        onTileLoadFailed =
            { item: PostMediaItem ->
                // Offline, every picture fails for a while: only a link that fails with a connection is a dead one.
                if (context.hasConnection()) failedIds = failedIds + item.id
            }.takeIf { dropsFailedPictures },
    )
    viewerIndex?.let { index ->
        MediaViewerDialog(
            items = shown,
            startIndex = index,
            onDismiss = { viewerIndex = null },
        )
    }
}

/**
 * Typed media grid shared by the Pulse feed card and post detail body.
 * Layouts: 1 → 16:9, 2 → side-by-side, 3 → hero + stacked pair, 4+ →
 * 2x2 with a "+N" overflow veil. Mirrors iOS `PostMediaGridView`.
 * With [onTileLoadFailed], a picture that can't load is reported (so the caller can leave it out) instead of drawing
 * the failure mark.
 */
@Composable
fun PostMediaGrid(
    items: List<PostMediaItem>,
    style: PostMediaGridStyle,
    testTag: String,
    modifier: Modifier = Modifier,
    locationBadge: String? = null,
    usesSharpPreviews: Boolean = false,
    edgeToEdge: Boolean = false,
    onTileTap: ((Int) -> Unit)? = null,
    onTileLoadFailed: ((PostMediaItem) -> Unit)? = null,
) {
    if (items.isEmpty()) return
    val photoLabel = "${items.size} attached ${if (items.size == 1) "item" else "items"}"

    Box(
        modifier =
            modifier
                .semantics { contentDescription = photoLabel }
                .testTag(testTag),
    ) {
        when (items.size) {
            1 ->
                PostMediaTile(
                    usesSharpPreview = usesSharpPreviews,
                    item = items[0],
                    onTap = onTileTap?.let { tap -> { tap(0) } },
                    onLoadFailed = onTileLoadFailed?.let { failed -> { failed(items[0]) } },
                    badge = locationBadge,
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .aspectRatio(16f / 9f)
                            .clip(RoundedCornerShape(if (edgeToEdge) Spacing.s0 else Radii.lg)),
                )
            2 ->
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .height(style.twoUpHeight.dp)
                            .clip(RoundedCornerShape(if (edgeToEdge) Spacing.s0 else Radii.lg)),
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    PostMediaTile(
                        usesSharpPreview = usesSharpPreviews,
                        item = items[0],
                        onTap = onTileTap?.let { tap -> { tap(0) } },
                        onLoadFailed = onTileLoadFailed?.let { failed -> { failed(items[0]) } },
                        modifier = Modifier.weight(1f).fillMaxSize(),
                    )
                    PostMediaTile(
                        usesSharpPreview = usesSharpPreviews,
                        item = items[1],
                        onTap = onTileTap?.let { tap -> { tap(1) } },
                        onLoadFailed = onTileLoadFailed?.let { failed -> { failed(items[1]) } },
                        badge = locationBadge,
                        modifier = Modifier.weight(1f).fillMaxSize(),
                    )
                }
            3 ->
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .height(style.threeUpHeight.dp)
                            .clip(RoundedCornerShape(if (edgeToEdge) Spacing.s0 else Radii.lg)),
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    PostMediaTile(
                        usesSharpPreview = usesSharpPreviews,
                        item = items[0],
                        onTap = onTileTap?.let { tap -> { tap(0) } },
                        onLoadFailed = onTileLoadFailed?.let { failed -> { failed(items[0]) } },
                        modifier = Modifier.weight(1f).fillMaxSize(),
                    )
                    Column(
                        modifier = Modifier.weight(1f).fillMaxSize(),
                        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                    ) {
                        PostMediaTile(
                            usesSharpPreview = usesSharpPreviews,
                            item = items[1],
                            onTap = onTileTap?.let { tap -> { tap(1) } },
                            onLoadFailed = onTileLoadFailed?.let { failed -> { failed(items[1]) } },
                            modifier = Modifier.weight(1f).fillMaxWidth(),
                        )
                        PostMediaTile(
                            usesSharpPreview = usesSharpPreviews,
                            item = items[2],
                            onTap = onTileTap?.let { tap -> { tap(2) } },
                            onLoadFailed = onTileLoadFailed?.let { failed -> { failed(items[2]) } },
                            badge = locationBadge,
                            modifier = Modifier.weight(1f).fillMaxWidth(),
                        )
                    }
                }
            else ->
                Column(
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(if (edgeToEdge) Spacing.s0 else Radii.lg)),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                        PostMediaTile(
                            usesSharpPreview = usesSharpPreviews,
                            item = items[0],
                            onTap = onTileTap?.let { tap -> { tap(0) } },
                            onLoadFailed = onTileLoadFailed?.let { failed -> { failed(items[0]) } },
                            modifier = Modifier.weight(1f).aspectRatio(1f),
                        )
                        PostMediaTile(
                            usesSharpPreview = usesSharpPreviews,
                            item = items[1],
                            onTap = onTileTap?.let { tap -> { tap(1) } },
                            onLoadFailed = onTileLoadFailed?.let { failed -> { failed(items[1]) } },
                            modifier = Modifier.weight(1f).aspectRatio(1f),
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                        PostMediaTile(
                            usesSharpPreview = usesSharpPreviews,
                            item = items[2],
                            onTap = onTileTap?.let { tap -> { tap(2) } },
                            onLoadFailed = onTileLoadFailed?.let { failed -> { failed(items[2]) } },
                            modifier = Modifier.weight(1f).aspectRatio(1f),
                        )
                        PostMediaTile(
                            usesSharpPreview = usesSharpPreviews,
                            item = items[3],
                            onTap = onTileTap?.let { tap -> { tap(3) } },
                            onLoadFailed = onTileLoadFailed?.let { failed -> { failed(items[3]) } },
                            overflowCount = if (items.size > 4) items.size - 4 else null,
                            badge = locationBadge,
                            modifier = Modifier.weight(1f).aspectRatio(1f),
                        )
                    }
                }
        }
    }
}

/**
 * One typed tile — image, video poster + play disc, or Live Photo. [onLoadFailed]: a picture that can't load reports
 * it instead of drawing the failure mark (pictures only).
 */
@Composable
fun PostMediaTile(
    item: PostMediaItem,
    modifier: Modifier = Modifier,
    onTap: (() -> Unit)? = null,
    overflowCount: Int? = null,
    badge: String? = null,
    usesSharpPreview: Boolean = false,
    onLoadFailed: (() -> Unit)? = null,
) {
    Box(modifier = modifier) {
        when (item.kind) {
            PostMediaKind.Image ->
                MediaStillTile(
                    url = if (usesSharpPreview) item.url else item.thumbnailUrl ?: item.url,
                    onTap = onTap,
                    modifier = Modifier.fillMaxSize(),
                    // Coil stores source bytes: a small view does not make the original a thumbnail.
                    cacheOnDisk = !usesSharpPreview && item.thumbnailUrl != null,
                    fallbackUrl = item.thumbnailUrl,
                    onLoadFailed = onLoadFailed,
                )
            PostMediaKind.Document -> {
                Box(
                    modifier = Modifier.fillMaxSize().background(PantopusColors.appSurfaceSunken).clickable { onTap?.invoke() },
                    contentAlignment = Alignment.Center,
                ) {
                    Text("PDF · Tap to read", color = PantopusColors.appText)
                }
            }
            PostMediaKind.Video -> {
                if (usesSharpPreview) {
                    PostVideoPoster(item, Modifier.fillMaxSize().clickable { onTap?.invoke() })
                } else {
                    MediaStillTile(url = item.thumbnailUrl.orEmpty(), onTap = onTap, modifier = Modifier.fillMaxSize())
                }
                Box(
                    modifier = Modifier.fillMaxSize(),
                    contentAlignment = Alignment.Center,
                ) {
                    PlayDisc()
                }
            }
            PostMediaKind.LivePhoto -> {
                LivePhotoTile(
                    item = item,
                    usesSharpPreview = usesSharpPreview,
                    onTap = onTap,
                    modifier = Modifier.fillMaxSize(),
                )
                Box(
                    modifier =
                        Modifier
                            .align(Alignment.TopStart)
                            .padding(Spacing.s2)
                            .size(7.dp)
                            .clip(CircleShape)
                            .background(PantopusColors.liveBadge)
                            .semantics { contentDescription = "Live Photo" },
                )
            }
        }
        if (overflowCount != null && overflowCount > 0) {
            Box(
                modifier =
                    Modifier
                        .fillMaxSize()
                        .background(PantopusColors.appText.copy(alpha = 0.4f)),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "+$overflowCount",
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appTextInverse,
                )
            }
        }
        if (badge != null) {
            Row(
                modifier =
                    Modifier
                        .align(Alignment.BottomStart)
                        .padding(Spacing.s2)
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(Color.Black.copy(alpha = 0.55f))
                        .padding(horizontal = Spacing.s2, vertical = 3.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.MapPin,
                    contentDescription = null,
                    size = 11.dp,
                    tint = PantopusColors.appTextInverse,
                )
                Text(
                    text = badge,
                    fontSize = 10.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appTextInverse,
                )
            }
        }
    }
}

/**
 * Still image tile (Coil) with shimmer-free loading + error states. [cacheOnDisk] false (the full-screen viewer's
 * originals): read from the disk cache when a tile saved the image, never written (contract §6: original-size photos
 * are never cached automatically). [background] shows while it loads and around a fitted image; the full-screen
 * viewer passes transparent, so its photos sit on its black canvas, as on iOS. With [onLoadFailed], an image that
 * can't load (nor its [fallbackUrl]) calls it and keeps the plain [background] in place of the failure mark, so the
 * caller can leave the tile out.
 */
@Composable
fun MediaStillTile(
    url: String,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Crop,
    onTap: (() -> Unit)? = null,
    cacheOnDisk: Boolean = true,
    fallbackUrl: String? = null,
    background: Color = PantopusColors.appSurfaceSunken,
    onLoadFailed: (() -> Unit)? = null,
) {
    val context = LocalContext.current
    val model =
        remember(context, url, cacheOnDisk) {
            ImageRequest.Builder(context)
                .data(url)
                .diskCachePolicy(if (cacheOnDisk) CachePolicy.ENABLED else CachePolicy.READ_ONLY)
                .build()
        }
    val base =
        if (onTap != null) {
            modifier.pointerInput(Unit) { detectTapGestures(onTap = { onTap() }) }
        } else {
            modifier
        }
    SubcomposeAsyncImage(
        model = model,
        contentDescription = null,
        contentScale = contentScale,
        modifier = base.background(background),
        loading = {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(20.dp))
            }
        },
        error = {
            if (!fallbackUrl.isNullOrBlank() && fallbackUrl != url) {
                MediaStillTile(
                    url = fallbackUrl,
                    modifier = Modifier.fillMaxSize(),
                    contentScale = contentScale,
                    background = background,
                    onLoadFailed = onLoadFailed,
                )
            } else if (onLoadFailed != null) {
                val report by rememberUpdatedState(onLoadFailed)
                LaunchedEffect(Unit) { report() }
            } else {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    PantopusIconImage(
                        icon = PantopusIcon.AlertCircle,
                        contentDescription = null,
                        size = 22.dp,
                        tint = PantopusColors.appTextMuted,
                    )
                }
            }
        },
    )
}

/** Reuse one bounded frame in the existing, sign-out-aware image memory cache; never save the video. */
@Composable
private fun PostVideoPoster(
    item: PostMediaItem,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val model =
        remember(context, item.url) {
            ImageRequest.Builder(context)
                .data(item.url)
                .memoryCacheKey("post-video-poster:${item.url}")
                .diskCachePolicy(CachePolicy.DISABLED)
                .fetcherFactory(VideoPosterFetcherFactory)
                .size(VIDEO_POSTER_SIZE)
                .crossfade(false)
                .build()
        }
    SubcomposeAsyncImage(
        model = model,
        contentDescription = null,
        contentScale = ContentScale.Crop,
        modifier = modifier,
        loading = { VideoPosterFallback(item.thumbnailUrl) },
        error = { VideoPosterFallback(item.thumbnailUrl) },
    )
}

@Composable
private fun VideoPosterFallback(thumbnailUrl: String?) {
    if (!thumbnailUrl.isNullOrBlank()) {
        MediaStillTile(url = thumbnailUrl, modifier = Modifier.fillMaxSize())
    } else {
        Box(Modifier.fillMaxSize().background(PantopusColors.appSurfaceSunken))
    }
}

private const val VIDEO_POSTER_SIZE = 1600

/** Coil dispatches fetchers on IO and owns eviction and cancellation of their results. */
private object VideoPosterFetcherFactory : Fetcher.Factory<Uri> {
    override fun create(
        data: Uri,
        options: Options,
        imageLoader: ImageLoader,
    ): Fetcher =
        object : Fetcher {
            override suspend fun fetch(): DrawableResult {
                val retriever = MediaMetadataRetriever()
                try {
                    retriever.setDataSource(data.toString(), emptyMap())
                    val frame =
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                            retriever.getScaledFrameAtTime(
                                0,
                                MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
                                VIDEO_POSTER_SIZE,
                                VIDEO_POSTER_SIZE,
                            )
                        } else {
                            legacyFrame(retriever)
                        }
                    return DrawableResult(
                        drawable = BitmapDrawable(options.context.resources, checkNotNull(frame)),
                        isSampled = false,
                        dataSource = DataSource.NETWORK,
                    )
                } finally {
                    retriever.release()
                }
            }
        }

    private fun legacyFrame(retriever: MediaMetadataRetriever): Bitmap? {
        val original = retriever.getFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC) ?: return null
        val scale = minOf(1f, VIDEO_POSTER_SIZE.toFloat() / maxOf(original.width, original.height))
        if (scale == 1f) return original
        return Bitmap.createScaledBitmap(
            original,
            (original.width * scale).toInt().coerceAtLeast(1),
            (original.height * scale).toInt().coerceAtLeast(1),
            true,
        ).also { original.recycle() }
    }
}

/** Dark translucent play disc rendered over video posters. */
@Composable
private fun PlayDisc() {
    Box(
        modifier =
            Modifier
                .size(44.dp)
                .clip(CircleShape)
                .background(Color.Black.copy(alpha = 0.55f)),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Play,
            contentDescription = "Play video",
            size = 22.dp,
            tint = PantopusColors.appTextInverse,
        )
    }
}

/**
 * Live Photo tile — still image that crossfades into its paired video
 * clip while pressed (300 ms hold threshold, haptic on start, 1.05x
 * scale). Mirrors iOS `LivePhotoTileView`. With [showsReplayButton] the
 * clip plays once per LIVE-pill tap instead (viewer mode).
 */
// media3 PlayerView / AspectRatioFrameLayout are @UnstableApi; the opt-in is
// consumed here so it doesn't propagate to callers. Behaviour is unchanged.
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Composable
fun LivePhotoTile(
    item: PostMediaItem,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Crop,
    showsReplayButton: Boolean = false,
    usesSharpPreview: Boolean = false,
    isActive: Boolean = true,
    onTap: (() -> Unit)? = null,
) {
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    var playing by remember { mutableStateOf(false) }
    val headers = LocalMediaHeaders.current
    var player by remember { mutableStateOf<ExoPlayer?>(null) }
    var visible by remember { mutableStateOf(false) }

    fun ensurePlayer(): ExoPlayer {
        player?.let { return it }
        val created =
            mediaPlayer(context, headers).apply {
                val clip = item.liveVideoUrl ?: item.url
                setMediaItem(MediaItem.fromUri(clip))
                repeatMode = Player.REPEAT_MODE_OFF
                prepare()
                if (showsReplayButton) {
                    addListener(
                        object : Player.Listener {
                            override fun onPlaybackStateChanged(playbackState: Int) {
                                if (playbackState == Player.STATE_ENDED) playing = false
                            }
                        },
                    )
                }
            }
        player = created
        return created
    }

    LifecycleStartEffect(item.url, item.liveVideoUrl, isActive) {
        visible = isActive
        onStopOrDispose {
            visible = false
            playing = false
            player?.release()
            player = null
        }
    }

    LaunchedEffect(isActive) {
        if (!isActive) playing = false
    }

    LaunchedEffect(playing, visible) {
        val active = player
        if (playing && visible) {
            val target = active ?: ensurePlayer()
            target.seekTo(0)
            target.playWhenReady = true
        } else {
            active?.playWhenReady = false
        }
    }

    val clipAlpha by animateFloatAsState(
        targetValue = if (playing) 1f else 0f,
        animationSpec = tween(durationMillis = 150),
        label = "livePhotoCrossfade",
    )
    val stillScale by animateFloatAsState(
        targetValue = if (playing) 1.05f else 1f,
        animationSpec = tween(durationMillis = 150),
        label = "livePhotoScale",
    )

    val pressModifier =
        if (showsReplayButton) {
            Modifier
        } else {
            Modifier.pointerInput(item.id) {
                // The lift that ends a hold isn't a tap: nothing opens, as on iOS and the web.
                var held = false
                detectTapGestures(
                    onTap = { if (!held) onTap?.invoke() },
                    onPress = {
                        held = false
                        val releasedEarly = withTimeoutOrNull(300L) { tryAwaitRelease() }
                        if (releasedEarly == null) {
                            held = true
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            playing = true
                            tryAwaitRelease()
                            playing = false
                        }
                    },
                )
            }
        }

    Box(modifier = modifier.then(pressModifier)) {
        // Media (still + crossfaded clip) is the only layer that scales on
        // playback; the LIVE pill stays put — mirrors iOS where the pill is
        // a sibling of the scaled `mediaLayers`.
        Box(modifier = Modifier.fillMaxSize().scale(stillScale)) {
            MediaStillTile(
                url = if (showsReplayButton || usesSharpPreview) item.url else item.thumbnailUrl ?: item.url,
                contentScale = contentScale,
                modifier = Modifier.fillMaxSize(),
                cacheOnDisk = !showsReplayButton && !usesSharpPreview && item.thumbnailUrl != null,
                fallbackUrl = item.thumbnailUrl,
                // The viewer's black canvas shows around the photo.
                background = if (showsReplayButton) Color.Transparent else PantopusColors.appSurfaceSunken,
            )
            if (clipAlpha > 0f) {
                AndroidView(
                    factory = { ctx ->
                        PlayerView(ctx).apply {
                            useController = false
                            resizeMode =
                                if (contentScale == ContentScale.Crop) {
                                    AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                                } else {
                                    AspectRatioFrameLayout.RESIZE_MODE_FIT
                                }
                        }
                    },
                    update = { view -> view.player = player },
                    modifier = Modifier.fillMaxSize().alpha(clipAlpha),
                )
            }
        }
        if (showsReplayButton) {
            // Bottom-left so it never overlaps the viewer's top-right close
            // button — matches iOS `MediaViewerView`.
            Row(
                modifier =
                    Modifier
                        .align(Alignment.BottomStart)
                        .padding(Spacing.s3)
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(Color.Black.copy(alpha = 0.55f))
                        .pointerInput(Unit) {
                            detectTapGestures(onTap = { playing = true })
                        }
                        .padding(horizontal = Spacing.s2, vertical = Spacing.s1)
                        .semantics { contentDescription = "Play Live Photo" }
                        .testTag("mediaViewerLivePill"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
            ) {
                Box(
                    modifier =
                        Modifier
                            .size(7.dp)
                            .clip(CircleShape)
                            .background(PantopusColors.liveBadge),
                )
                Text(
                    text = "LIVE",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appTextInverse,
                )
            }
        }
    }
}

/** Whether the phone has a connection right now, as `NetworkMonitor` reads it, for a composable with no view model. */
private fun Context.hasConnection(): Boolean {
    val manager = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
    val capabilities = manager.getNetworkCapabilities(manager.activeNetwork) ?: return false
    return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
}
