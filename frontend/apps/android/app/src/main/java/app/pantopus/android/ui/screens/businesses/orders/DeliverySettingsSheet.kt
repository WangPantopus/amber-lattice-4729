@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.rememberWaitingSheet
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

// "Delivery" in the ordering settings, as drawn in docs/product/buying-journey (setup-android): the shop's own answers, an example
// order worked out with them, and what counts toward free, with Save under them.

/** The way in, among the ordering settings. Nothing until a shop can have delivery. */
@Composable
internal fun DeliverySettingsWayIn(
    ui: DeliverySettingsUi,
    onOpen: () -> Unit,
) {
    val words = ui.wayIn ?: return
    SettingWayIn("Your own delivery", words, "businessOrders.settings.delivery", onOpen)
}

/** One line among the ordering settings that opens a page of its own. */
@Composable
internal fun SettingWayIn(
    title: String,
    words: String,
    tag: String,
    onOpen: () -> Unit,
) {
    val palette = commercePalette
    CommerceCard {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clickable(role = Role.Button, onClick = onOpen)
                    .testTag(tag),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(title, color = palette.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                Text(words, color = palette.textSecondary, fontSize = 12.5.sp, lineHeight = 17.sp)
            }
            PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = palette.textSecondary)
        }
    }
}

@Composable
internal fun DeliverySettingsSheet(
    ui: DeliverySettingsUi,
    viewModel: DeliverySettingsViewModel,
) {
    SettingPage(
        page =
            SettingPageUi(
                title = "Delivery",
                tag = "deliverySettings",
                ready = ui.ready,
                failed = ui.failed,
                saving = ui.saving,
                changed = ui.changed,
                refusals = ui.refusals,
                firstProblem = ui.problems.firstOrNull()?.text,
                done = ui.done,
            ),
        onRetry = viewModel::open,
        onClose = viewModel::close,
        foot = { modifier -> Foot(ui, viewModel::save, modifier) },
    ) {
        DeliverySettingsForm(ui, viewModel)
        DeliveryExampleCard(ui, viewModel)
        WhatCounts("deliverySettings.counts", "Tax, tips and the delivery fee don’t count")
    }
    ui.bringing?.let { BroughtItemsSheet(it, viewModel) }
}

/** What a settings page is doing. [tag] starts the test tags of its frame. */
internal data class SettingPageUi(
    val title: String,
    val tag: String,
    /** The page has its answers, and they can be typed in. */
    val ready: Boolean,
    val failed: String?,
    val saving: Boolean,
    val changed: Boolean,
    val refusals: Int,
    val firstProblem: String?,
    val done: String?,
)

/** A page over the ordering settings. While something isn't saved, dragging it down, tapping outside it or going back asks first. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SettingPage(
    page: SettingPageUi,
    onRetry: () -> Unit,
    onClose: () -> Unit,
    foot: @Composable (Modifier) -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    val palette = commercePalette
    var asksToClose by rememberSaveable { mutableStateOf(false) }
    // On a phone held sideways the keyboard takes the room a pinned foot would leave: there it is the page's own end.
    val low = LocalConfiguration.current.screenHeightDp < LOW_SCREEN_DP
    val view = LocalView.current
    LaunchedEffect(page.refusals) { page.firstProblem?.let { view.announceForAccessibility(it) } }
    LaunchedEffect(page.done) { page.done?.let { view.announceForAccessibility(it) } }
    val leave = { if (page.changed) asksToClose = true else onClose() }
    val sheet =
        rememberWaitingSheet(
            busy = page.saving || page.changed,
            onHeld = { if (!page.saving) asksToClose = true },
            onDismiss = onClose,
        )
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = sheet.onDismissRequest,
        sheetState = sheet.state,
        containerColor = palette.background,
    ) {
        Column(modifier = Modifier.fillMaxWidth().fillMaxHeight(PAGE_HEIGHT).imePadding().testTag(page.tag)) {
            Title(page.title, page.tag, enabled = !page.saving, onBack = leave)
            Column(
                modifier =
                    Modifier
                        .weight(1f)
                        .then(if (low || !page.ready) Modifier.navigationBarsPadding() else Modifier)
                        .verticalScroll(rememberScrollState())
                        .padding(Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s4),
            ) {
                when {
                    page.ready -> {
                        content()
                        if (low) foot(Modifier)
                    }
                    page.failed != null -> Failed(page.failed, page.tag, onRetry)
                    else ->
                        repeat(2) {
                            Shimmer(width = 328.dp, height = 300.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth())
                        }
                }
            }
            if (page.ready && !low) {
                HorizontalDivider(color = palette.border)
                foot(Modifier.background(palette.surface).navigationBarsPadding().padding(FOOT))
            }
        }
    }
    if (asksToClose) {
        AlertDialog(
            onDismissRequest = { asksToClose = false },
            title = { Text("Discard changes?") },
            text = { Text("You'll lose any unsaved edits.") },
            confirmButton = {
                TextButton(onClick = {
                    asksToClose = false
                    onClose()
                }) { Text("Discard", color = palette.down) }
            },
            dismissButton = { TextButton(onClick = { asksToClose = false }) { Text("Keep editing") } },
        )
    }
}

@Composable
private fun Title(
    title: String,
    tag: String,
    enabled: Boolean,
    onBack: () -> Unit,
) {
    val palette = commercePalette
    Row(modifier = Modifier.fillMaxWidth().padding(end = Spacing.s4), verticalAlignment = Alignment.CenterVertically) {
        Box(
            modifier =
                Modifier
                    .size(48.dp)
                    .clickable(enabled = enabled, role = Role.Button, onClick = onBack)
                    .semantics { contentDescription = "Back" }
                    .testTag("$tag.back"),
            contentAlignment = Alignment.Center,
        ) { PantopusIconImage(PantopusIcon.ChevronLeft, contentDescription = null, size = 22.dp, tint = palette.text) }
        Text(
            title,
            color = palette.text,
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
    }
    HorizontalDivider(color = palette.border)
}

@Composable
private fun Failed(
    words: String,
    tag: String,
    onRetry: () -> Unit,
) {
    CommerceCard {
        Text(words, color = commercePalette.textSecondary, fontSize = 14.sp, lineHeight = 20.sp)
        CommerceButton(
            title = "Try again",
            onClick = onRetry,
            style = CommerceButtonStyle.Outline,
            modifier = Modifier.fillMaxWidth().testTag("$tag.retry"),
        )
    }
}

@Composable
private fun Foot(
    ui: DeliverySettingsUi,
    onSave: () -> Unit,
    modifier: Modifier = Modifier,
) {
    SettingFoot(
        foot =
            SettingFootUi(
                tag = "deliverySettings",
                problem = ui.barProblem,
                note =
                    when {
                        !ui.canEdit -> ROLE_CAN_SEE
                        ui.done != null -> ui.done
                        // The seal counts at once, also for orders that haven't left.
                        ui.knowsSeal -> "Except for the seal, changes count for new orders only."
                        else -> NEW_ORDERS_ONLY
                    },
                isDone = ui.done != null,
                canSave = ui.canEdit,
                saving = ui.saving,
            ),
        onSave = onSave,
        modifier = modifier,
    )
}

internal const val ROLE_CAN_SEE = "Your role can see these. Ask the owner or an admin to change them."
internal const val NEW_ORDERS_ONLY = "Changes count for new orders only."

/** What stands under a settings page: [problem] over Save, and [note] on what it counts for or what became of the last Save. */
internal data class SettingFootUi(
    val tag: String,
    val problem: String?,
    val note: String,
    val isDone: Boolean,
    val canSave: Boolean,
    val saving: Boolean,
)

@Composable
internal fun SettingFoot(
    foot: SettingFootUi,
    onSave: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = commercePalette
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        foot.problem?.let {
            Text(it, color = palette.down, fontSize = 13.sp, lineHeight = 18.sp, modifier = Modifier.testTag("${foot.tag}.problem"))
        }
        Text(
            foot.note,
            color = if (foot.isDone) palette.up else palette.textSecondary,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            modifier = Modifier.testTag("${foot.tag}.note"),
        )
        if (foot.canSave) {
            CommerceButton(
                title = "Save",
                onClick = onSave,
                loading = foot.saving,
                modifier = Modifier.fillMaxWidth().testTag("${foot.tag}.save"),
            )
        }
    }
}

/** What counts toward free; [fees]: which of Pantopus's own amounts don't. */
@Composable
internal fun WhatCounts(
    tag: String,
    fees: String,
) {
    val palette = commercePalette
    CommerceCard(modifier = Modifier.testTag(tag)) {
        SettingTitle("What counts toward free")
        listOf(
            true to "Your items at the price people see, after your specials",
            false to "Coupons and rewards never take it away",
            false to fees,
            false to "A gift card is a way to pay, so it changes nothing",
        ).forEach { (counts, words) ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.semantics(mergeDescendants = true) {}) {
                PantopusIconImage(
                    if (counts) PantopusIcon.Check else PantopusIcon.Minus,
                    contentDescription = null,
                    size = 16.dp,
                    tint = if (counts) palette.up else palette.textSecondary,
                    modifier = Modifier.padding(top = 2.dp),
                )
                Text(
                    buildAnnotatedString {
                        append(words)
                        if (counts) addStyle(SpanStyle(fontWeight = FontWeight.SemiBold), 0, words.indexOf(',') + 1)
                    },
                    color = palette.text,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
            }
        }
    }
}

/** A card's own heading on this page. */
@Composable
internal fun SettingTitle(
    text: String,
    modifier: Modifier = Modifier,
) = Text(
    text,
    color = commercePalette.text,
    fontSize = 17.sp,
    fontWeight = FontWeight.Bold,
    modifier = modifier.semantics { heading() },
)

@Composable
internal fun SettingSmall(
    text: String,
    modifier: Modifier = Modifier,
) = Text(text, color = commercePalette.textSecondary, fontSize = 13.sp, lineHeight = 18.sp, modifier = modifier)

private const val PAGE_HEIGHT = 0.96f
private const val LOW_SCREEN_DP = 480
private val FOOT = PaddingValues(horizontal = Spacing.s4, vertical = Spacing.s3)
