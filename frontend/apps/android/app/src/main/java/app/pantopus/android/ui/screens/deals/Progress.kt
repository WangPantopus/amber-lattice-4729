@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.ai.AICareRunDto
import app.pantopus.android.data.api.models.deals.DealProgressDto
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.theme.PantopusColors
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/*
 * What Pantopus is doing, and what it did (docs/product/deal-agent/19-short-sheet-contract.md, section 2; drawing 84). Only what
 * is on record, in the server's sentences: nothing is counted, added up or kept here, and what isn't known isn't said.
 */

private val HOUR = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
private val DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)

/** Null when it isn't from today, by the phone's own clock. */
private fun hourToday(at: String?): String? {
    val then = at?.let { runCatching { Instant.parse(it) }.getOrNull() }?.atZone(ZoneId.systemDefault())
    return then?.takeIf { it.toLocalDate() == LocalDate.now() }?.format(HOUR)
}

private fun asOf(at: String?): String? {
    val then = at?.let { runCatching { Instant.parse(it) }.getOrNull() }?.atZone(ZoneId.systemDefault())
    return then?.let { "As of ${hourToday(at) ?: it.format(DAY)}" }
}

/** "12 listings checked · 3 matches · Negotiating with 2 sellers", with when it was looked at last. */
@Composable
fun DealProgressCard(
    progress: DealProgressDto?,
    modifier: Modifier = Modifier,
) {
    val line = progress?.line?.takeIf { it.isNotBlank() } ?: return
    CareCard(modifier) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp).semantics(mergeDescendants = true) {},
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(line, fontSize = 16.sp, lineHeight = 23.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            asOf(progress.asOf)?.let { DealNote(it) }
        }
    }
}

/** What happened, newest first: the hour for today, the day for what was before. A few at a time. */
@Composable
fun DealTrail(
    history: List<AICareRunDto>,
    modifier: Modifier = Modifier,
) {
    var all by rememberSaveable { mutableStateOf(false) }
    val runs = history.filter { !it.line.isNullOrBlank() }
    if (runs.isEmpty()) return
    DealGroup {
        DealLabel("What happened")
        DealRowsCard(
            modifier,
            (if (all) runs else runs.take(SHOWN)).map {
                    run ->
                { TrailRow(hourToday(run.at) ?: run.day, run.line.orEmpty()) }
            },
        )
        if (!all && runs.size > SHOWN) CareTextAction("Show earlier", { all = true }, Modifier.testTag("deal.trail.more"))
    }
}

private const val SHOWN = 5

@Composable
private fun TrailRow(
    time: String,
    line: String,
) {
    val place = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 11.dp).semantics(mergeDescendants = true) {}
    val said: @Composable (Modifier) -> Unit = { Text(line, it, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appText) }
    val at: @Composable (Modifier) -> Unit = {
        Text(
            time,
            it,
            fontSize = 14.sp,
            lineHeight = 21.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextSecondary,
        )
    }
    if (largestText) {
        Column(modifier = place, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            at(Modifier)
            said(Modifier)
        }
    } else {
        Row(modifier = place, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            at(Modifier.width(74.dp))
            said(Modifier.weight(1f))
        }
    }
}
