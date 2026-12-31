@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.listings.ShopWatchDto
import app.pantopus.android.data.api.models.listings.ShopWatchListDto
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * "Your watches": every shop watch of the person, with a pause, a longer time and an end for each, and a pause for all. Only they
 * ever see them.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ShopWatchesSheet(
    watches: ShopWatchesViewModel,
    onDismiss: () -> Unit,
    /** Opens the page a watch is about, after closing this. */
    onOpen: (link: String) -> Unit,
) {
    val state by watches.state.collectAsStateWithLifecycle()
    val palette = commercePalette
    LaunchedEffect(watches) { watches.read() }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = palette.surface,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s5)
                    .testTag("watches"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    "Your watches",
                    color = palette.text,
                    fontSize = 19.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.semantics { heading() },
                )
                WatchSmall("Only you see them. We don't send any during your quiet hours.")
            }
            val list = state.list
            when {
                list != null -> Watches(list, state, watches, onOpen)
                state.unread -> {
                    WatchSmall("We couldn't load your watches.")
                    WatchButton("Try again", onClick = watches::read)
                }
                else -> repeat(3) { Shimmer(width = 320.dp, height = 72.dp, cornerRadius = Radii.lg) }
            }
        }
    }
}

@Composable
private fun Watches(
    list: ShopWatchListDto,
    state: ShopWatchesState,
    watches: ShopWatchesViewModel,
    onOpen: (String) -> Unit,
) {
    if (list.watches.isEmpty()) {
        Text(
            "You're not watching for anything. Search for something to buy, or open an item, and choose “Watch”.",
            color = commercePalette.text,
            fontSize = 14.sp,
            modifier = Modifier.testTag("watches.none"),
        )
        return
    }
    val (over, on) = list.watches.partition { it.isOver }
    if (on.isNotEmpty()) {
        WatchTitle("Watching")
        WatchSmall("${list.placesTaken} of ${list.places} places used. A paused watch keeps its place.")
        if (on.size > 1) ForAll(on, state, watches)
        WatchCard(on, state, watches, onOpen)
    }
    if (over.isNotEmpty()) {
        WatchTitle("Over")
        WatchCard(over, state, watches, onOpen)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ForAll(
    on: List<ShopWatchDto>,
    state: ShopWatchesState,
    watches: ShopWatchesViewModel,
) {
    Column {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s5)) {
            if (on.any { !it.isPaused }) {
                WatchButton("Pause all", isBusy = state.busy != null, tag = "watches.pauseAll") { watches.pauseAll(true) }
            }
            if (on.any { it.isPaused }) {
                WatchButton("Go on with all", isBusy = state.busy != null, tag = "watches.goOnAll") { watches.pauseAll(false) }
            }
        }
        WatchProblem(state, ShopWatchesViewModel.ALL)
    }
}

@Composable
private fun WatchCard(
    some: List<ShopWatchDto>,
    state: ShopWatchesState,
    watches: ShopWatchesViewModel,
    onOpen: (String) -> Unit,
) {
    val palette = commercePalette
    Column(Modifier.fillMaxWidth().border(1.dp, palette.border, RoundedCornerShape(Radii.lg)).padding(horizontal = Spacing.s3)) {
        some.forEachIndexed { index, watch ->
            if (index > 0) HorizontalDivider(color = palette.borderSubtle)
            ShopWatchRow(watch, state, watches, onOpen)
        }
    }
}

/** One watch and what can be done with it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ShopWatchRow(
    watch: ShopWatchDto,
    state: ShopWatchesState,
    watches: ShopWatchesViewModel,
    /** Opens its item; null in that item's own sheet, where the name is said already. */
    onOpen: ((String) -> Unit)? = null,
) {
    val palette = commercePalette
    val isNamed = onOpen != null
    val title = if (watch.isForWords) "“${watch.title}”" else watch.title
    val isBusy = state.busy != null
    Column(Modifier.fillMaxWidth().padding(vertical = Spacing.s2).testTag("watch.${watch.id}")) {
        if (isNamed) {
            val link = watch.link.takeIf { !watch.isForWords }
            val opens =
                if (link == null) {
                    Modifier
                } else {
                    Modifier.clickable(role = Role.Button) { onOpen?.invoke(link) }.heightIn(min = 48.dp)
                }
            Text(
                title,
                color = palette.text,
                fontSize = 14.5.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = opens.wrapContentHeight(Alignment.CenterVertically),
            )
            WatchSmall(watch.about(named = true))
        } else {
            Text(watch.about(named = false), color = palette.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        }
        // Said when it changes: the button that was tapped may be another one now.
        WatchSmall(watch.stateWords(), Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s5)) {
            val about = if (isNamed) " $title" else ""
            if (!watch.isOver) {
                WatchButton(if (watch.isPaused) "Go on" else "Pause", about, isBusy) { watches.pause(watch, !watch.isPaused) }
            }
            if (watch.canGoOnLonger()) {
                val longer = if (watch.isOver) "Watch again for $SHOP_WATCH_DAYS days" else "Extend to $SHOP_WATCH_DAYS days from today"
                WatchButton(longer, about, isBusy) { watches.renew(watch) }
            }
            WatchButton(if (watch.isOver) "Remove" else "Stop", about, isBusy) { watches.stop(watch) }
        }
        WatchProblem(state, watch.id)
    }
}

/** "Pause", "Stop": words that are a button, with room for a finger. [about]: which watch, for somebody who hears it alone. */
@Composable
internal fun WatchButton(
    title: String,
    about: String = "",
    isBusy: Boolean = false,
    tag: String? = null,
    onClick: () -> Unit,
) {
    Text(
        title,
        color = commercePalette.accent,
        fontSize = 13.sp,
        fontWeight = FontWeight.SemiBold,
        modifier =
            Modifier
                .alpha(if (isBusy) 0.5f else 1f)
                .clickable(enabled = !isBusy, role = Role.Button, onClick = onClick)
                .heightIn(min = 48.dp)
                .wrapContentHeight(Alignment.CenterVertically)
                .semantics { if (about.isNotEmpty()) contentDescription = title + about }
                .then(if (tag == null) Modifier else Modifier.testTag(tag)),
    )
}

/** Why a change to a watch didn't go through, under what was tapped. */
@Composable
internal fun WatchProblem(
    state: ShopWatchesState,
    about: String,
) {
    state.problem?.takeIf { it.about == about }?.let { WatchWrong(it.text) }
}

@Composable
internal fun WatchWrong(text: String) =
    Text(
        text,
        color = commercePalette.down,
        fontSize = 13.sp,
        fontWeight = FontWeight.Medium,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive }.testTag("watch.problem"),
    )

@Composable
internal fun WatchTitle(text: String) =
    Text(
        text,
        color = commercePalette.text,
        fontSize = 14.sp,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.semantics { heading() },
    )

@Composable
internal fun WatchSmall(
    text: String,
    modifier: Modifier = Modifier,
) = Text(text, color = commercePalette.textSecondary, fontSize = 12.5.sp, lineHeight = 17.sp, modifier = modifier)
