@file:Suppress("MagicNumber")
@file:OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class)

package app.pantopus.android.ui.screens.feed.reinvented

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.moments.MomentPosting
import app.pantopus.android.ui.screens.moments.components.MOMENT_PIN_ANCHOR_FROM_TOP
import app.pantopus.android.ui.screens.moments.components.MomentMapPin
import app.pantopus.android.ui.screens.moments.components.MomentPostingPin
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusElevations
import app.pantopus.android.ui.theme.pantopusShadow
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.compose.CameraPositionState
import kotlin.math.roundToInt

/** Publishing and focus state carried into [ReinventedPulseMap]: focused pin, active uploads, spotlighted pin, and viewer face. */
internal data class ReinventedPulsePosting(
    val focused: String? = null,
    val postings: List<MomentPosting> = emptyList(),
    val avatarUrl: String? = null,
    val spotlightId: String? = null,
    val viewerId: String? = null,
    val onTapPosting: (MomentPosting) -> Unit = {},
)

/**
 * Draws the author's own Moments while they upload or pass the picture check, directly on the Reinvented Pulse map so
 * the pin appears the instant Post is tapped and hands off smoothly to the real ring once it is live.
 */
@Composable
internal fun ReinventedPostingPinsLayer(
    postings: List<MomentPosting>,
    avatarUrl: String?,
    camera: CameraPositionState,
    onTap: (MomentPosting) -> Unit,
    modifier: Modifier = Modifier,
) {
    val placed = remember(postings) { postings.filter { it.latitude != null && it.longitude != null } }
    if (placed.isEmpty()) return
    val anchorPx = with(LocalDensity.current) { MOMENT_PIN_ANCHOR_FROM_TOP.toPx() }
    Layout(
        modifier = modifier.fillMaxSize(),
        content = {
            placed.forEach { posting ->
                key(posting.momentId) {
                    ReinventedPostingPin(posting = posting, avatarUrl = avatarUrl, onTap = { onTap(posting) })
                }
            }
        },
    ) { measurables, constraints ->
        val placeables = measurables.map { it.measure(Constraints()) }
        layout(constraints.maxWidth, constraints.maxHeight) {
            camera.position
            val projection = camera.projection ?: return@layout
            placeables.forEachIndexed { index, placeable ->
                val item = placed.getOrNull(index) ?: return@forEachIndexed
                val lat = item.latitude ?: return@forEachIndexed
                val lng = item.longitude ?: return@forEachIndexed
                val point = projection.toScreenLocation(LatLng(lat, lng))
                if (point.x !in -placeable.width..(constraints.maxWidth + placeable.width)) return@forEachIndexed
                if (point.y !in -placeable.height..(constraints.maxHeight + placeable.height)) return@forEachIndexed
                val yOffset = (point.y - anchorPx).roundToInt()
                placeable.place(IntOffset(point.x - placeable.width / 2, yOffset))
            }
        }
    }
}

@Composable
private fun ReinventedPostingPin(
    posting: MomentPosting,
    avatarUrl: String?,
    onTap: () -> Unit,
) {
    val author = posting.author
    if (posting.stage == MomentPosting.Stage.DONE && author != null) {
        MomentMapPin(
            author = author,
            seen = listOf(false),
            modifier =
                Modifier
                    .testTag("reinventedPulse.posting")
                    .clearAndSetSemantics { contentDescription = "Your Moment is live" },
        )
        return
    }
    val label = postingPillLabel(posting)
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier =
            Modifier
                .testTag("reinventedPulse.posting")
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    role = Role.Button,
                    onClick = onTap,
                ).clearAndSetSemantics {
                    contentDescription =
                        if (posting.stage == MomentPosting.Stage.FAILED) {
                            "Your Moment couldn't post. Try again"
                        } else {
                            "Your Moment is posting, ${(posting.progress * 100).roundToInt()} percent"
                        }
                    role = Role.Button
                },
    ) {
        MomentPostingPin(progress = posting.progress, avatarUrl = avatarUrl, author = author)
        Text(
            text = label,
            fontSize = 12.5.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (posting.stage == MomentPosting.Stage.FAILED) PantopusColors.error else PantopusColors.primary600,
            maxLines = 1,
            modifier =
                Modifier
                    .padding(top = 5.dp)
                    .pantopusShadow(PantopusElevations.md, RoundedCornerShape(13.dp))
                    .clip(RoundedCornerShape(13.dp))
                    .background(PantopusColors.mapGlass)
                    .padding(horizontal = 10.dp, vertical = 4.dp)
                    .testTag("reinventedPulse.posting.label"),
        )
    }
}

private fun postingPillLabel(posting: MomentPosting): String =
    when (posting.stage) {
        MomentPosting.Stage.FAILED -> "Couldn't post · Try again"
        MomentPosting.Stage.CHECKING, MomentPosting.Stage.DONE -> "Checking…"
        else -> "Posting · ${(posting.progress * 100).roundToInt()}%"
    }

/** Displays Pulse, new-post and Moment-publishing toasts and reveals the map when a placed Moment or Post publishes. */
@Composable
internal fun ReinventedPostingToastOverlay(
    viewModel: ReinventedPulseViewModel,
    mapModel: ReinventedMapViewModel,
    ownNew: ReinventedOwnNewShown,
    onRevealMap: () -> Unit = {},
) {
    val pulseToast by viewModel.toast.collectAsStateWithLifecycle()
    val pulseAction by viewModel.toastAction.collectAsStateWithLifecycle()
    var message by remember { mutableStateOf<String?>(null) }
    val reveal by rememberUpdatedState(onRevealMap)
    LaunchedEffect(mapModel) { mapModel.postingMessages.collect { message = it } }
    LaunchedEffect(mapModel) { mapModel.publishFocus.collect { reveal() } }
    // Drawn outside the screen's own tagged node: its tags are resource ids here too.
    Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }, contentAlignment = Alignment.BottomCenter) {
        ReinventedToast(pulseToast, onDismiss = viewModel::dismissToast, action = pulseAction.undoButton(pulseToast, viewModel.cards))
        ReinventedToast(message, onDismiss = { message = null }, modifier = Modifier.testTag("reinventedPulse.liveNote"))
        ReinventedToast(ownNew.line, onDismiss = { ownNew.line = null }, modifier = Modifier.testTag("reinventedPulse.postedNote"))
    }
}

/** Shows the Retry / Discard dialog when tapping an in-progress or failed Moment pin on the Reinvented Pulse map. */
@Composable
internal fun ReinventedPostingDialog(
    mapModel: ReinventedMapViewModel,
    askedPostingId: String?,
    onDismissAsked: () -> Unit,
) {
    val postings by mapModel.postings.collectAsStateWithLifecycle()
    val item =
        postings.firstOrNull { it.momentId == askedPostingId && it.stage != MomentPosting.Stage.DONE } ?: return
    val failed = item.stage == MomentPosting.Stage.FAILED
    AlertDialog(
        onDismissRequest = onDismissAsked,
        title = { Text(if (failed) "Your Moment didn't post" else "Your Moment is posting") },
        text = { Text(if (failed) item.message ?: "Couldn't post your Moment." else "It keeps posting while you use Pantopus.") },
        confirmButton = {
            if (failed) {
                TextButton(onClick = {
                    onDismissAsked()
                    mapModel.posting.retry(item.momentId)
                }) { Text("Try again") }
            } else {
                TextButton(onClick = onDismissAsked) { Text("Keep posting") }
            }
        },
        dismissButton = {
            TextButton(
                onClick = {
                    onDismissAsked()
                    mapModel.posting.discard(item.momentId)
                },
                modifier = Modifier.testTag("reinventedPulse.posting.discard"),
            ) { Text("Discard", color = PantopusColors.error) }
        },
        modifier = Modifier.semantics { testTagsAsResourceId = true },
    )
}
