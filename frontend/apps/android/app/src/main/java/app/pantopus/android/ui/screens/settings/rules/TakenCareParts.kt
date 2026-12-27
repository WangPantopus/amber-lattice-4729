@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.settings.rules

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareBackBar
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CarePageHeader
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first

/** The widest a page of words grows on a tablet or an unfolded phone. */
private val PAGE_WIDTH = 640.dp

/** Pulling a page down: whether its sign shows, and what the pull does. */
class CarePull(
    val refreshing: Boolean,
    val onPull: () -> Unit,
)

/** The sign of a pull stays until the page has been read; a read nobody asked for shows none. */
@Composable
fun rememberCarePull(
    reading: Boolean,
    onRead: () -> Unit,
): CarePull {
    var pulled by rememberSaveable { mutableStateOf(false) }
    val busy by rememberUpdatedState(reading)
    LaunchedEffect(pulled) {
        if (pulled) {
            // A read that ends at once, as offline, still shows that it was asked for.
            delay(PULL_SHOWS_MS)
            snapshotFlow { busy }.first { !it }
            pulled = false
        }
    }
    return CarePull(pulled) {
        pulled = true
        onRead()
    }
}

private const val PULL_SHOWS_MS = 500L

/** A page of the simpler Today: its header stays, the rest scrolls and can be pulled to read again. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
@Suppress("LongParameterList")
fun CarePage(
    title: String,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    pull: CarePull? = null,
    action: (@Composable (Modifier) -> Unit)? = null,
    width: Dp = PAGE_WIDTH,
    scroll: ScrollState = rememberScrollState(),
    /**
     * Stands under the page while it scrolls. At the largest text, on a phone on its side and where it would take more than a
     * third of the screen it is the last thing on the page.
     */
    footer: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val large = largestText
    val screen = LocalConfiguration.current
    var footerHeight by remember(screen.fontScale, screen.screenWidthDp, screen.screenHeightDp) { mutableStateOf(0.dp) }
    val inPage = large || screen.screenHeightDp < LOW_SCREEN_DP || footerHeight * MOST_OF_SCREEN > screen.screenHeightDp.dp
    val density = LocalDensity.current
    // As tall in either place, so it stays where it was put.
    val buttons: @Composable () -> Unit = {
        footer?.let { Box(Modifier.onSizeChanged { size -> footerHeight = with(density) { size.height.toDp() } }) { it() } }
    }
    val header: @Composable () -> Unit = { CarePageHeader(title, onBack, subtitle = subtitle, withBack = !large, action = action) }
    val page: @Composable () -> Unit = {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(scroll),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            // At the largest text a title that stays would leave little room for the page itself: only Back does.
            if (large) header()
            Column(
                modifier =
                    Modifier
                        .widthIn(max = width)
                        .fillMaxWidth()
                        .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
                verticalArrangement = Arrangement.spacedBy(22.dp),
                content = content,
            )
            if (inPage) buttons()
        }
    }
    Column(modifier = modifier.fillMaxSize().background(PantopusColors.appBg)) {
        if (large) CareBackBar(onBack) else header()
        val rest = if (footer != null && !inPage) Modifier.weight(1f).fillMaxWidth() else Modifier.fillMaxSize()
        if (pull != null) {
            val state = rememberPullToRefreshState()
            PullToRefreshBox(
                isRefreshing = pull.refreshing,
                onRefresh = pull.onPull,
                modifier = rest,
                state = state,
                // At rest it isn't on the screen, so a screen reader doesn't stop at "0 percent" either.
                indicator = {
                    val quiet = if (pull.refreshing) Modifier else Modifier.clearAndSetSemantics {}
                    PullToRefreshDefaults.Indicator(state, pull.refreshing, Modifier.align(Alignment.TopCenter).then(quiet))
                },
            ) { page() }
        } else {
            Box(modifier = rest) { page() }
        }
        if (!inPage) buttons()
    }
}

/** Lower than this, pinned buttons would leave the page a strip to scroll in. */
private const val LOW_SCREEN_DP = 480

/** Pinned buttons may take a third of the screen. */
private const val MOST_OF_SCREEN = 3

/** "Pause all" or "Turn back on", in the header. */
@Composable
fun PauseAllButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    paused: Boolean = false,
) {
    val shape = RoundedCornerShape(if (largestText) 16.dp else 24.dp)
    Row(
        modifier =
            modifier
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorderStrong, shape)
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .heightIn(min = 48.dp)
                .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(7.dp, Alignment.CenterHorizontally),
    ) {
        if (!largestText) {
            PantopusIconImage(
                if (paused) PantopusIcon.Play else PantopusIcon.Pause,
                null,
                size = 17.dp,
                strokeWidth = 2f,
                tint = PantopusColors.appText,
            )
        }
        Text(
            label,
            fontSize = 15.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (enabled) PantopusColors.appText else PantopusColors.appTextMuted,
        )
    }
}

/** An amber note: what is paused, and what isn't. */
@Composable
fun CareNote(
    icon: PantopusIcon,
    words: String,
    modifier: Modifier = Modifier,
    /** Read out in place of [words] where they begin with a word that is said elsewhere. */
    title: String? = null,
) {
    val shape = RoundedCornerShape(16.dp)
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.warningBg)
                .border(1.dp, PantopusColors.warmAmberBorder, shape)
                .padding(14.dp)
                .semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (!largestText) PantopusIconImage(icon, null, size = 19.dp, strokeWidth = 2f, tint = PantopusColors.warning)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            title?.let {
                Text(it, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.warning)
            }
            Text(words, fontSize = 15.sp, lineHeight = 20.sp, color = PantopusColors.warning)
        }
    }
}

/** A page with nothing on it yet, or one that couldn't be read: a picture, a few words and one way on. */
@Composable
@Suppress("LongParameterList")
fun CareEmpty(
    icon: PantopusIcon,
    title: String,
    words: String,
    button: String,
    onButton: () -> Unit,
    modifier: Modifier = Modifier,
    violet: Boolean = true,
    busy: Boolean = false,
) {
    Column(
        modifier = modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = if (largestText) 12.dp else 56.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (!largestText) {
            Box(
                modifier =
                    Modifier
                        .size(72.dp)
                        .clip(CircleShape)
                        .background(if (violet) PantopusColors.magicBg else PantopusColors.appSurfaceSunken),
                contentAlignment = Alignment.Center,
            ) {
                val tint = if (violet) PantopusColors.magic else PantopusColors.appTextSecondary
                PantopusIconImage(icon, null, size = 32.dp, strokeWidth = 2f, tint = tint)
            }
        }
        Text(
            title,
            fontSize = 23.sp,
            lineHeight = 29.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = (-0.4).sp,
            color = PantopusColors.appText,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 10.dp),
        )
        Text(
            words,
            fontSize = 16.sp,
            lineHeight = 23.sp,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
        )
        CareButton(
            button,
            onButton,
            Modifier.padding(top = 14.dp).then(if (largestText) Modifier.fillMaxWidth() else Modifier),
            kind = CareButtonKind.Filled,
            busy = busy,
        )
    }
}
