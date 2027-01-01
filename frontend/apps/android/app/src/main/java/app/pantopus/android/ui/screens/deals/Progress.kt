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
import androidx.compose.ui.semantics.contentDescription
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
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/*
 * What Pantopus is doing, and what it did (docs/product/deal-agent/19-short-sheet-contract.md, section 2; drawing 84). Only what
 * is on record, in the server's sentences: nothing is counted, added up or kept here, and what isn't known isn't said.
 */

private val HOUR = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
private val DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)
private val WEEKDAY = DateTimeFormatter.ofPattern("EEE", Locale.US)
private val DATE = DateTimeFormatter.ofPattern("MMM d", Locale.US)
private const val A_WEEK = 7

private fun phoneTime(at: String?): ZonedDateTime? =
    at?.let { runCatching { Instant.parse(it) }.getOrNull() }?.atZone(ZoneId.systemDefault())

/** Null when it isn't from today, by the phone's own clock. */
private fun hourToday(at: String?): String? = phoneTime(at)?.takeIf { it.toLocalDate() == LocalDate.now() }?.format(HOUR)

private fun asOf(at: String?): String? = phoneTime(at)?.let { "As of ${hourToday(at) ?: it.format(DAY)}" }

/** "2:10 PM", "Wed" or "Dec 10": beside the line there is only room for one word. The server's own day is said aloud. */
private fun AICareRunDto.shortTime(): String {
    val then = phoneTime(at)
    val isNear = then != null && then.toLocalDate() > LocalDate.now().minusDays(A_WEEK.toLong())
    return hourToday(at) ?: then?.format(if (isNear) WEEKDAY else DATE) ?: day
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
                { TrailRow(run.shortTime(), hourToday(run.at) ?: run.day, run.line.orEmpty()) }
            },
        )
        if (!all && runs.size > SHOWN) CareTextAction("Show earlier", { all = true }, Modifier.testTag("deal.trail.more"))
    }
}

private const val SHOWN = 5

@Composable
private fun TrailRow(
    time: String,
    /** The same time in full, for a screen reader. */
    said: String,
    line: String,
) {
    val place = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 11.dp).semantics(mergeDescendants = true) {}
    val words: @Composable (Modifier) -> Unit = { Text(line, it, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appText) }
    val at: @Composable (Modifier) -> Unit = {
        Text(
            time,
            it.semantics { contentDescription = said.ifEmpty { time } },
            fontSize = 14.sp,
            lineHeight = 21.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextSecondary,
        )
    }
    if (largestText) {
        Column(modifier = place, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            at(Modifier)
            words(Modifier)
        }
    } else {
        Row(modifier = place, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            at(Modifier.width(74.dp))
            words(Modifier.weight(1f))
        }
    }
}
