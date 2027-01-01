@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals.recap

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.deals.DealFactDto
import app.pantopus.android.data.api.models.deals.DealRecapDto
import app.pantopus.android.data.api.models.deals.RecapItemDto
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealSegments
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.theme.PantopusColors

/**
 * "Your December with Pantopus" (drawing 86; docs/product/deal-agent/19-short-sheet-contract.md, section 4): what was completed,
 * for this person alone. Everything is in the server's words; no difference is worked out here, and nothing says "saved".
 */
@Composable
fun RecapScreen(
    onBack: () -> Unit,
    onOpenLink: (String) -> Unit,
    viewModel: RecapViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    CarePage(title = ui.recap?.title ?: "Your recap", onBack = onBack, modifier = Modifier.testTag("recap.page")) {
        val recap = ui.recap
        when {
            recap != null -> RecapBody(recap, onOpenLink)
            ui.failed && ui.refused != null -> DealCard(ui.refused.orEmpty(), null, Modifier.testTag("recap.refused"))
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            ui.loading -> CareRowsPlaceholder(rows = 3)
            // Nothing was completed: no card, no zero and no "nothing yet" (19-short-sheet-contract.md, section 4).
        }
        DealSegments(
            listOf<Pair<String?, String>>(RecapViewModel.WEEK to "This week", RecapViewModel.MONTH to "This month"),
            // Opened for the month before, neither of the two is what stands here.
            chosen = ui.period.takeIf { ui.of == null },
            onChoose = { period -> period?.let(viewModel::look) },
            tag = "recap.period",
        )
    }
}

@Composable
private fun RecapBody(
    recap: DealRecapDto,
    onOpenLink: (String) -> Unit,
) {
    if (recap.happened.size == 1) {
        // One thing is one line, and no grid.
        DealCard(recap.facts.joinToString(" · ") { it.text }, null, Modifier.testTag("recap.facts"))
    } else {
        FactGrid(recap)
    }
    if (recap.happened.isNotEmpty()) {
        DealGroup {
            DealLabel("What happened")
            CareRows(recap.happened, Modifier.testTag("recap.happened"), startsAtWords = false) { one -> HappenedRow(one, onOpenLink) }
        }
    }
    recap.note?.let { DealNote(it, Modifier.testTag("recap.note")) }
}

/** Two by two, and one under the other at the largest text. */
@Composable
private fun FactGrid(recap: DealRecapDto) {
    val beside = if (largestText) 1 else 2
    Column(modifier = Modifier.testTag("recap.facts"), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        recap.facts.chunked(beside).forEach { line ->
            Row(modifier = Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                line.forEach { fact -> FactTile(fact, Modifier.weight(1f).fillMaxHeight()) }
            }
        }
    }
}

/** The number at the start, as the server wrote it: "2", "$344.25". */
private val NUMBER = Regex("""^(\$?[\d.,]+)\s+(.*)$""")

@Composable
private fun FactTile(
    fact: DealFactDto,
    modifier: Modifier,
) {
    val parts = NUMBER.find(fact.text)?.groupValues
    CareCard(modifier) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(14.dp).semantics(mergeDescendants = true) {},
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            parts?.let {
                Text(it[1], fontSize = 26.sp, lineHeight = 32.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            }
            Text(parts?.get(2) ?: fact.text, fontSize = 15.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
        }
    }
}

@Composable
private fun HappenedRow(
    one: RecapItemDto,
    onOpenLink: (String) -> Unit,
) {
    val link = one.link?.takeIf(DeepLinkRouter::canRoute)
    CareRow(
        icon = null,
        tone = CareTone.Sky,
        title = one.title,
        subtitle = one.line,
        onClick = link?.let { { onOpenLink(it) } },
        modifier = Modifier.testTag("recap.row"),
        below = one.badge?.let { { DealBadge(it) } },
    )
}
