package app.pantopus.android.ui.screens.crewday

import android.graphics.Color
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import java.io.File

/** The way back to photos that still wait to be looked at, and the page to do it. [onUse]: all of them, as they are now. */
@Composable
internal fun CrewDayPhotoCheckHost(
    check: CrewDayPhotoCheck,
    onUse: () -> Unit,
) {
    val photos by check.photos.collectAsStateWithLifecycle()
    val open by check.open.collectAsStateWithLifecycle()
    if (photos.isEmpty()) return
    if (!open) {
        CrewDayButton(
            if (photos.size == 1) "Check your photo" else "Check ${photos.size} photos",
            check::look,
            Modifier.testTag("crewDay.photos.check"),
            icon = PantopusIcon.Image,
        )
        return
    }
    var covering by rememberSaveable { mutableStateOf<String?>(null) }
    var leaving by rememberSaveable { mutableStateOf<String?>(null) }
    var shown by rememberSaveable { mutableIntStateOf(0) }
    val at = shown.coerceIn(0, photos.lastIndex)
    val photo = photos[at]
    val drawing = rememberSaveable(covering, saver = CrewDayCoverDrawing.Saver) { CrewDayCoverDrawing() }

    fun back() {
        when (photo.path) {
            covering -> drawing.back { covering = null }
            leaving -> leaving = null
            else -> check.later()
        }
    }
    Dialog(onDismissRequest = ::back, properties = DialogProperties(decorFitsSystemWindows = false)) {
        val view = LocalView.current
        SideEffect { (view.parent as? DialogWindowProvider)?.window?.fillScreen(view) }
        if (covering == photo.path) {
            CrewDayCoverPage(check, photo, drawing) { covering = null }
        } else {
            CheckPage(
                check,
                photos,
                at,
                asking = leaving == photo.path,
                onTurn = {
                    shown = it
                    leaving = null
                },
                onCover = { covering = photo.path },
                onLeaveOut = { leaving = photo.path },
                onUse,
                ::back,
            )
        }
    }
}

/** The page stands behind the phone's own bars too, with dark signs on them. A dialog's window leaves them out by itself. */
@Suppress("DEPRECATION") // The bars' colors, which phones from before Android 15 still take.
private fun Window.fillScreen(view: View) {
    setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_INSET_DECOR)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) attributes = attributes.apply { fitInsetsTypes = 0 }
    statusBarColor = Color.TRANSPARENT
    navigationBarColor = Color.TRANSPARENT
    WindowCompat.getInsetsController(this, view).run {
        isAppearanceLightStatusBars = true
        isAppearanceLightNavigationBars = true
    }
}

/** A page over everything else, from its top each time [of] changes, with [bar] always in reach below. */
@Composable
internal fun CrewDayPhotoPage(
    title: String,
    of: String,
    onBack: () -> Unit,
    bar: @Composable ColumnScope.() -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) = Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).systemBarsPadding()) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(Spacing.s2)) {
        IconButton(onClick = onBack) { PantopusIconImage(PantopusIcon.ChevronLeft, "Back", tint = PantopusColors.appText) }
        Text(
            title,
            style = PantopusTextStyle.h3,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
    }
    Column(
        modifier = Modifier.weight(1f).verticalScroll(remember(of) { ScrollState(0) }).padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        content = content,
    )
    CrewDayBottomBar(content = bar)
}

/** A question in the bar, read out when it appears. */
@Composable
internal fun CrewDayPhotoQuestion(
    question: String,
    why: String,
) = Column(
    modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
    verticalArrangement = Arrangement.spacedBy(Spacing.s1),
) {
    CrewDayHeading(question, style = smallBold)
    CrewDayQuiet(why)
}

@Composable
@Suppress("LongParameterList")
private fun CheckPage(
    check: CrewDayPhotoCheck,
    photos: List<File>,
    at: Int,
    asking: Boolean,
    onTurn: (Int) -> Unit,
    onCover: () -> Unit,
    onLeaveOut: () -> Unit,
    onUse: () -> Unit,
    onBack: () -> Unit,
) {
    val photo = photos[at]
    val bar: @Composable ColumnScope.() -> Unit = {
        if (asking) {
            CrewDayPhotoQuestion("Leave this photo out?", "It hasn't been sent. A photo you just took is nowhere else.")
            CrewDayPair(
                { CrewDayButton("Keep it", onBack, it.testTag("crewDay.photos.keep"), CrewDayButtonStyle.Secondary) },
                { CrewDayButton("Leave it out", { check.leaveOut(photo) }, it.testTag("crewDay.photos.leaveOut")) },
            )
        } else {
            UseThem(check, photos, at, onTurn, onUse)
        }
    }
    CrewDayPhotoPage(if (photos.size == 1) "Check this photo" else "Check these photos", photo.path, onBack, bar) {
        val which = "Photo ${at + 1} of ${photos.size}"
        InFull(photo, which) { check.saw(photo) }
        if (photos.size > 1) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                CrewDayPhotoStep(PantopusIcon.ChevronLeft, "Photo before") { onTurn((at + photos.size - 1) % photos.size) }
                Text(
                    which,
                    style = smallBold,
                    color = PantopusColors.appText,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
                )
                CrewDayPhotoStep(PantopusIcon.ChevronRight, "Photo after") { onTurn((at + 1) % photos.size) }
            }
        }
        if (!asking) {
            CrewDayPair(
                { CrewDayButton("Cover a part", onCover, it.testTag("crewDay.photos.cover"), CrewDayButtonStyle.Secondary) },
                { CrewDayButton("Leave it out", onLeaveOut, it.testTag("crewDay.photos.leaveOut"), CrewDayButtonStyle.Secondary) },
            )
        }
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            CrewDayHeading("Make sure it shows", style = smallBold)
            // What to look for, not what was found: nothing here looks at the photo by itself.
            CrewDayIconLine(PantopusIcon.UserX, "No faces", style = PantopusTextStyle.small, size = LOOK_FOR)
            CrewDayIconLine(PantopusIcon.Car, "No license plates", style = PantopusTextStyle.small, size = LOOK_FOR)
            CrewDayIconLine(PantopusIcon.Home, "No house numbers or mail", style = PantopusTextStyle.small, size = LOOK_FOR)
            CrewDayQuiet("We remove the saved location. Nothing is sent before you use it.")
        }
    }
}

/** "Next photo" until each one was in front once, then "Use these 3 photos", at the same place. One photo is one tap. */
@Composable
private fun UseThem(
    check: CrewDayPhotoCheck,
    photos: List<File>,
    at: Int,
    onTurn: (Int) -> Unit,
    onUse: () -> Unit,
) {
    val seen by check.seen.collectAsStateWithLifecycle()
    val next = (1 until photos.size).map { (at + it) % photos.size }.firstOrNull { photos[it].path !in seen }
    if (next != null) {
        CrewDayButton("Next photo", { onTurn(next) }, Modifier.testTag("crewDay.photos.next"))
    } else {
        CrewDayButton(
            if (photos.size == 1) "Use this photo" else "Use these ${photos.size} photos",
            onUse,
            Modifier.testTag("crewDay.photos.use"),
            enabled = photos[at].path in seen,
        )
    }
}

/** The whole photo. It counts as seen only once it stands there. */
@Composable
private fun InFull(
    photo: File,
    which: String,
    onSeen: () -> Unit,
) = key(photo.path) {
    var failed by remember { mutableStateOf(false) }
    AsyncImage(
        model = photo,
        contentDescription = "$which, in full",
        contentScale = ContentScale.Fit,
        onSuccess = { onSeen() },
        onError = { failed = true },
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(max = PHOTO_MOST_HIGH)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurfaceSunken),
    )
    CrewDayProblem("This phone can't show this photo. Leave it out, then add it again.".takeIf { failed })
}

internal val PHOTO_MOST_HIGH = 420.dp
private const val LOOK_FOR = 16
