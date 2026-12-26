@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.insights

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.insights.InsightActionDto
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * Pay & Wallet's summary: a period, and one sentence about it. What makes it up is one tap away, on "Your money"
 * ([InsightsScreen]). Money is shown here and never on a profile. When it can't be read it says so in its own place, and
 * the rest of the wallet stays.
 */
@Composable
fun WalletMoneySummary(
    onOpen: (InsightActionDto) -> Unit,
    opens: (InsightActionDto) -> Boolean,
    modifier: Modifier = Modifier,
    viewModel: InsightsViewModel = hiltViewModel(key = "wallet.money"),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val path by viewModel.path.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.load()
        onPauseOrDispose { }
    }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3), modifier = modifier.fillMaxWidth().testTag("wallet.money")) {
        when (val shown = state) {
            is InsightsUiState.Loaded -> Summary(shown, viewModel, InsightActions(knows = opens, onAct = onOpen)) { OwnInsights.open(path) }
            InsightsUiState.Loading -> {
                Shimmer(height = 50.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
                Shimmer(height = 150.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
            }
            else ->
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.fillMaxWidth().insightSurface().padding(start = Spacing.s4),
                ) {
                    Text(
                        "We couldn’t load your summary.",
                        color = PantopusColors.appTextSecondary,
                        fontSize = 13.5.sp,
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(
                        onClick = viewModel::retry,
                    ) { Text("Try again", color = PantopusColors.primary600, fontWeight = FontWeight.SemiBold) }
                }
        }
    }
}

@Composable
private fun Summary(
    shown: InsightsUiState.Loaded,
    viewModel: InsightsViewModel,
    actions: InsightActions,
    onOpenAll: () -> Unit,
) {
    val answer = shown.page.cards.firstOrNull { it.key == "answer" } ?: return
    InsightTabs(shown.page.tabs.orEmpty(), selected = { shown.turningTo?.equals(it.path) ?: it.selected }, onSelect = viewModel::open)
    Column(Modifier.fillMaxWidth().insightSurface()) {
        InsightCard(answer, actions, Modifier.alpha(if (shown.turningTo == null) 1f else TURNING), isPlain = true)
        Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorderSubtle))
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clickable(role = Role.Button, onClick = onOpenAll)
                    .heightIn(min = 48.dp)
                    .padding(horizontal = Spacing.s4)
                    .testTag("wallet.money.all"),
        ) {
            Text(
                "See what makes it up",
                color = PantopusColors.appText,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f),
            )
            PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
        }
    }
}

private const val TURNING = 0.5f
