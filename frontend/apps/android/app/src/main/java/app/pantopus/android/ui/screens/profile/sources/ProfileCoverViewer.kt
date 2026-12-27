@file:Suppress("LongMethod", "LongParameterList", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.profile.sources

import android.view.ViewGroup
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import app.pantopus.android.ui.screens.mailbox.cards.table.PhotoView
import app.pantopus.android.ui.screens.mailbox.cards.table.photoGestures
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import coil.compose.AsyncImage
import coil.request.ImageRequest
import kotlin.math.min
import coil.size.Size as CoilSize

/** What the person can do with their own picture from the whole screen. */
internal class ProfileCoverChanges(
    val onChoose: () -> Unit,
    /** Null on a phone without a camera. */
    val onTake: (() -> Unit)?,
    val onAdjust: () -> Unit,
    val onRemove: () -> Unit,
    val removing: Boolean,
    val problem: String?,
)

/**
 * The picture at the top of a profile on the whole screen: all of it, enlarged by a pinch or a double tap, closed by ✕,
 * Back or a pull down. On your own profile ([changes]) it can be changed, adjusted or removed from here.
 */
@Composable
internal fun ProfileCoverViewer(
    cover: ProfileCover,
    label: String,
    changes: ProfileCoverChanges?,
    onClose: () -> Unit,
) {
    // The window over the page stops at the status bar: the strip behind the clock is black with it, its icons light.
    SkyUnderStatusBar(Color.Black)
    Dialog(onDismissRequest = onClose, properties = DialogProperties(decorFitsSystemWindows = false)) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        // As the media viewer: the window itself fills the screen, so the buttons at the bottom stay in it.
        SideEffect {
            window?.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            window?.let { WindowCompat.getInsetsController(it, it.decorView).isAppearanceLightStatusBars = false }
        }
        val scope = rememberCoroutineScope()
        val close by rememberUpdatedState(onClose)
        val view = remember(cover.url) { PhotoView(scope) }
        view.onPulledAway = { close() }
        var failed by remember(cover.url) { mutableStateOf(false) }
        var tries by remember { mutableIntStateOf(0) }
        BoxWithConstraints(
            Modifier
                .fillMaxSize()
                .clipToBounds()
                .drawBehind { drawRect(Color.Black, alpha = 1f - view.pulledShare * 0.75f) }
                .testTag("profileCoverWhole"),
        ) {
            val wide = constraints.maxWidth.toFloat()
            val tall = constraints.maxHeight.toFloat()
            val ratio = cover.width / cover.height
            val fitted = min(wide, tall * ratio)
            view.fit(wide, tall, fitted, fitted / ratio)
            val context = LocalContext.current
            AsyncImage(
                model =
                    remember(cover.url, tries) {
                        ImageRequest
                            .Builder(context)
                            .data(cover.url)
                            .size(CoilSize.ORIGINAL)
                            .setParameter("try", tries, memoryCacheKey = null)
                            .build()
                    },
                contentDescription = label,
                contentScale = ContentScale.Fit,
                onSuccess = {
                    failed = false
                    view.ownWidth = it.result.drawable.intrinsicWidth.toFloat()
                },
                onError = { failed = true },
                modifier =
                    Modifier
                        .fillMaxSize()
                        .photoGestures(view)
                        .graphicsLayer {
                            scaleX = view.scale
                            scaleY = view.scale
                            translationX = view.offset.x
                            translationY = view.offset.y + view.pulled
                        }.testTag("profileCoverPicture"),
            )
            if (failed) {
                Column(
                    Modifier.align(Alignment.Center).padding(32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(
                        "This picture couldn't be opened. Check your connection.",
                        color = Color.White,
                        fontSize = 15.sp,
                        textAlign = TextAlign.Center,
                    )
                    TextButton(onClick = { tries += 1 }) { Text("Try again", color = Color.White, fontWeight = FontWeight.SemiBold) }
                }
            }
            Box(Modifier.fillMaxSize().systemBarsPadding().alpha(1f - view.pulledShare)) {
                Box(
                    modifier =
                        Modifier
                            .padding(6.dp)
                            .size(48.dp)
                            .clickable(role = Role.Button, onClick = onClose)
                            .semantics { contentDescription = "Close the picture" }
                            .testTag("profileCoverClose"),
                    contentAlignment = Alignment.Center,
                ) {
                    Box(Modifier.size(40.dp).viewerGlass(CircleShape), contentAlignment = Alignment.Center) {
                        PantopusIconImage(icon = PantopusIcon.X, contentDescription = null, size = 20.dp, tint = Color.White)
                    }
                }
                if (changes != null) {
                    Changes(changes, Modifier.align(Alignment.BottomCenter).padding(horizontal = 16.dp, vertical = 14.dp))
                }
            }
        }
    }
}

private fun Modifier.viewerGlass(shape: androidx.compose.ui.graphics.Shape): Modifier =
    this
        .clip(shape)
        .background(Color.Black.copy(alpha = 0.55f))
        .border(1.dp, Color.White.copy(alpha = 0.25f), shape)

@Composable
private fun Changes(
    changes: ProfileCoverChanges,
    modifier: Modifier = Modifier,
) {
    var choosing by remember { mutableStateOf(false) }
    var asking by remember { mutableStateOf(false) }
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        changes.problem?.let {
            Text(
                it,
                color = Color.White,
                fontSize = 14.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.viewerGlass(RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 8.dp),
            )
        }
        Row(Modifier.viewerGlass(CircleShape).padding(4.dp).alpha(if (changes.removing) 0.5f else 1f)) {
            Box {
                ChangeButton(PantopusIcon.Camera, "Change", "Change the picture", "profileCoverChange", !changes.removing) {
                    choosing = true
                }
                DropdownMenu(expanded = choosing, onDismissRequest = { choosing = false }) {
                    DropdownMenuItem(
                        text = { Text("Choose a photo") },
                        onClick = {
                            choosing = false
                            changes.onChoose()
                        },
                        modifier = Modifier.testTag("profileCoverChooseItem"),
                    )
                    changes.onTake?.let { take ->
                        DropdownMenuItem(
                            text = { Text("Take a photo") },
                            onClick = {
                                choosing = false
                                take()
                            },
                            modifier = Modifier.testTag("profileCoverTakeItem"),
                        )
                    }
                }
            }
            ChangeButton(
                PantopusIcon.SlidersHorizontal,
                "Adjust",
                "Adjust what shows at the top",
                "profileCoverAdjust",
                !changes.removing,
                changes.onAdjust,
            )
            ChangeButton(PantopusIcon.Trash2, "Remove", "Remove the picture", "profileCoverRemove", !changes.removing) { asking = true }
        }
    }
    if (asking) {
        AlertDialog(
            onDismissRequest = { asking = false },
            title = { Text("Remove this picture?") },
            text = { Text("The top of your profile goes back to how it was before you added one.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        asking = false
                        changes.onRemove()
                    },
                    modifier = Modifier.testTag("profileCoverRemoveConfirm"),
                ) { Text("Remove picture", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { asking = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun ChangeButton(
    icon: PantopusIcon,
    title: String,
    spoken: String,
    tag: String,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .heightIn(min = 48.dp)
                .clip(CircleShape)
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .semantics(mergeDescendants = true) { contentDescription = spoken }
                .padding(horizontal = 14.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 17.dp, tint = Color.White)
        Text(title, color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}
