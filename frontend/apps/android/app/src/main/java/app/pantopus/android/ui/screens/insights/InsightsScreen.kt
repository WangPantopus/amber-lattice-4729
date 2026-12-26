@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.insights

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.insights.InsightActionDto
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.OfflineBannerHost
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.closesKeyboardOnTapOrScroll
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import java.text.DateFormat
import java.util.Date

/**
 * "View insights" on something of your own, "Your money" from Pay & Wallet, and "Insights" from My listings and My tasks:
 * one screen that draws the page the server writes. Only its owner is answered. [opens]: whether the app has a screen for
 * a button; one it hasn't isn't drawn.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InsightsScreen(
    onBack: () -> Unit,
    onOpen: (InsightActionDto) -> Unit,
    opens: (InsightActionDto) -> Boolean,
    viewModel: InsightsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val path by viewModel.path.collectAsStateWithLifecycle()
    val online by viewModel.isOnline.collectAsStateWithLifecycle()
    val message by viewModel.message.collectAsStateWithLifecycle()
    val toasts = remember { ToastController() }
    var asking by remember { mutableStateOf<InsightActionDto?>(null) }
    // Read on every visit: what was just answered or edited shows when the person comes back.
    LifecycleResumeEffect(viewModel) {
        viewModel.load()
        onPauseOrDispose { }
    }
    LaunchedEffect(message) {
        message?.let(toasts::error)
        viewModel.messageShown()
    }
    val loaded = state as? InsightsUiState.Loaded
    Column(Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("insights")) {
        InsightsTopBar(loaded?.page?.title ?: titleOf(path), onBack)
        OfflineBannerHost(isOffline = !online) {}
        Box(Modifier.fillMaxSize()) {
            PullToRefreshBox(isRefreshing = false, onRefresh = viewModel::load, modifier = Modifier.fillMaxSize()) {
                when (val shown = state) {
                    InsightsUiState.Loading -> InsightsSkeletonBody()
                    InsightsUiState.Gone ->
                        EmptyState(
                            icon = PantopusIcon.Lock,
                            headline = "This isn’t available",
                            subcopy = "It may have been deleted, or it belongs to another account.",
                            modifier = Modifier.padding(vertical = Spacing.s10).testTag("insights.gone"),
                        )
                    InsightsUiState.Failed ->
                        EmptyState(
                            icon = PantopusIcon.AlertCircle,
                            headline = "We couldn’t load this",
                            subcopy = "Check your connection and try again.",
                            modifier = Modifier.padding(vertical = Spacing.s10).testTag("insights.failed"),
                            ctaTitle = "Try again",
                            onCta = viewModel::retry,
                        )
                    is InsightsUiState.Loaded ->
                        InsightsBody(
                            shown = shown,
                            viewModel = viewModel,
                            actions =
                                InsightActions(
                                    knows = { it.kind in ON_THIS_PAGE || opens(it) },
                                    onAct = { if (!viewModel.perform(it)) onOpen(it) },
                                    onAskCount = { asking = it },
                                    busy = shown.busy,
                                ),
                        )
                }
            }
            ToastHost(controller = toasts)
        }
    }
    asking?.let { action ->
        CountDialog(
            onDismiss = { asking = null },
            onSave = { count ->
                asking = null
                viewModel.perform(action.copy(kind = "came", count = count))
            },
        )
    }
}

private val ON_THIS_PAGE = setOf("came", "came_skip", "came_other", "mark_solved")

private fun titleOf(path: String): String =
    when {
        path.startsWith("money") -> "Your money"
        path.startsWith("listings") -> "My listings"
        else -> "Insights"
    }

@Composable
private fun InsightsBody(
    shown: InsightsUiState.Loaded,
    viewModel: InsightsViewModel,
    actions: InsightActions,
) {
    val page = shown.page
    Column(
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Spacing.s4, vertical = Spacing.s3),
    ) {
        page.tabs?.takeIf { it.isNotEmpty() }?.let { tabs ->
            InsightTabs(tabs, selected = { shown.turningTo?.equals(it.path) ?: it.selected }, onSelect = viewModel::open)
        }
        shown.staleSince?.let { StaleLine(it, viewModel::load) }
        Column(
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
            modifier = Modifier.alpha(if (shown.turningTo == null) 1f else 0.5f),
        ) {
            // In the order they are read on a phone: what happened, then what could be done.
            val (after, first) = page.cards.partition { it.column == "trailing" }
            (first + after).forEach { InsightCard(it, actions) }
            page.footer.forEach { InsightFootLine(it) }
        }
    }
}

@Composable
private fun StaleLine(
    since: Long,
    onRetry: () -> Unit,
) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().testTag("insights.stale")) {
        Text(
            "This is from ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(since))}. We couldn’t check for anything newer.",
            color = PantopusColors.appTextSecondary,
            fontSize = 13.sp,
            lineHeight = 19.sp,
            modifier = Modifier.weight(1f),
        )
        TextButton(onClick = onRetry) { Text("Try again", color = PantopusColors.primary600, fontWeight = FontWeight.SemiBold) }
    }
}

@Composable
private fun CountDialog(
    onDismiss: () -> Unit,
    onSave: (Int) -> Unit,
) {
    var typed by rememberSaveable { mutableStateOf("") }
    val count = typed.toIntOrNull()?.takeIf { it in 0..500 }
    AlertDialog(
        modifier = Modifier.closesKeyboardOnTapOrScroll(),
        onDismissRequest = onDismiss,
        title = { Text("How many people came?") },
        text = {
            OutlinedTextField(
                value = typed,
                onValueChange = { text -> typed = text.filter(Char::isDigit).take(3) },
                placeholder = { Text("0 to 500") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.testTag("insights.came.count"),
            )
        },
        confirmButton = {
            TextButton(
                enabled = count != null,
                onClick = { count?.let(onSave) },
                modifier = Modifier.testTag("insights.came.save"),
            ) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
private fun InsightsTopBar(
    title: String,
    onBack: () -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .border(0.5.dp, PantopusColors.appBorder)
                .heightIn(min = 52.dp)
                .padding(horizontal = Spacing.s1),
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier =
                Modifier
                    .size(48.dp)
                    .clickable(role = Role.Button, onClick = onBack)
                    .semantics { contentDescription = "Back" }
                    .testTag("insights.back"),
        ) { PantopusIconImage(PantopusIcon.ChevronLeft, contentDescription = null, size = 22.dp, tint = PantopusColors.appText) }
        Text(
            title,
            color = PantopusColors.appText,
            fontSize = 16.sp,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
            maxLines = 1,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        Box(Modifier.size(48.dp))
    }
}

/** The page's own shape in gray. */
@Composable
private fun InsightsSkeletonBody() {
    Column(
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        modifier = Modifier.fillMaxSize().padding(Spacing.s4).semantics { contentDescription = "Loading" },
    ) {
        repeat(3) { index ->
            Column(
                verticalArrangement = Arrangement.spacedBy(Spacing.s3),
                modifier = Modifier.fillMaxWidth().insightSurface().padding(Spacing.s4),
            ) {
                Shimmer(width = 110.dp, height = 11.dp)
                Shimmer(width = 240.dp, height = 22.dp)
                if (index > 0) repeat(3) { Shimmer(width = 280.dp, height = 14.dp) }
            }
        }
    }
}
