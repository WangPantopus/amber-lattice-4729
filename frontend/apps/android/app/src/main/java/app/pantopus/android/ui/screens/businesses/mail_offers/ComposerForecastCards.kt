@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.mail_offers

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.mailoffers.CampaignCheckDto
import app.pantopus.android.data.api.models.mailoffers.CampaignForecastDto
import app.pantopus.android.data.api.models.mailoffers.ForecastExpectDto
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii

/**
 * Before paying: what the mailing is likely to do and cost, how many extra sales would cover it, and what to know first.
 * Every word is the server's, about the mailer as it was last saved. A check never stops anything.
 */
@Composable
internal fun ForecastCards(
    state: ComposerUiState,
    onMargin: (Int?) -> Unit,
    onRetry: () -> Unit,
    /** Null for someone who can't change the ordering settings: that check then has no button. */
    onOrderingSettings: (() -> Unit)?,
    onChangeDay: (String?) -> Unit,
) {
    when (val forecast = state.forecast) {
        ComposerForecast.NotHere -> Unit
        ComposerForecast.Waiting ->
            Shimmer(
                width = 360.dp,
                height = 180.dp,
                cornerRadius = Radii.xl,
                modifier = Modifier.fillMaxWidth().testTag("mailComposer.forecast.loading"),
            )
        is ComposerForecast.Failed -> CouldNot(forecast.message, onRetry)
        is ComposerForecast.Shown -> {
            forecast.forecast.expect?.let { ExpectCard(it, state.savingMargin, onMargin) }
            ChecksCard(forecast.forecast, onOrderingSettings, onChangeDay)
            forecast.stale?.let { CouldNot("Couldn’t refresh this. $it", onRetry) }
        }
    }
}

@Composable
private fun CouldNot(
    text: String,
    onRetry: () -> Unit,
) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.testTag("mailComposer.forecast.error")) {
        Box(Modifier.weight(1f)) { Quiet(text) }
        TextButton(onClick = onRetry) { Text("Try again", color = PantopusColors.primary600, fontSize = 13.sp) }
    }
}

@Composable
private fun ExpectCard(
    expect: ForecastExpectDto,
    savingMargin: Boolean,
    onMargin: (Int?) -> Unit,
) {
    val ask = expect.ask?.takeIf { it.kind == "margin" }
    ResultsCard(Modifier.testTag("mailComposer.forecast")) {
        Over("What to expect")
        expect.rows.forEach { ResultsRow(it) }
        if (expect.cover != null || ask != null) Rule()
        expect.cover?.let { cover ->
            Column(
                verticalArrangement = Arrangement.spacedBy(2.dp),
                modifier = Modifier.semantics(mergeDescendants = true) {}.testTag("mailComposer.forecast.cover"),
            ) {
                Text(
                    cover.text,
                    color = if (cover.tone == "warning") PantopusColors.warning else PantopusColors.success,
                    fontSize = 16.sp,
                    lineHeight = 22.sp,
                    fontWeight = FontWeight.Bold,
                )
                Quiet(cover.sub)
            }
        }
        ask?.let { MarginAsk(it, savingMargin, onMargin) }
    }
}

@Composable
private fun ChecksCard(
    forecast: CampaignForecastDto,
    onOrderingSettings: (() -> Unit)?,
    onChangeDay: (String?) -> Unit,
) {
    if (forecast.checks.isEmpty()) return
    ResultsCard(Modifier.testTag("mailComposer.checks")) {
        Over("Before you send")
        forecast.checks.forEach { check ->
            // A button this app doesn't know, or that isn't theirs to press, isn't drawn.
            val act =
                when (check.action?.kind) {
                    "ordering_settings" -> onOrderingSettings
                    "change_day" -> ({ onChangeDay(check.action?.change) })
                    else -> null
                }
            CheckRow(check, act)
        }
    }
}

@Composable
private fun CheckRow(
    check: CampaignCheckDto,
    act: (() -> Unit)?,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        PantopusIconImage(
            if (check.ok) PantopusIcon.Check else PantopusIcon.Info,
            contentDescription = null,
            size = 16.dp,
            tint = if (check.ok) PantopusColors.success else PantopusColors.warning,
            modifier = Modifier.padding(top = 2.dp),
        )
        Column(modifier = Modifier.weight(1f)) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.semantics(mergeDescendants = true) {}) {
                Text(check.title, color = PantopusColors.appText, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
                check.body?.let { Quiet(it) }
            }
            val label = check.action?.label
            if (act != null && label != null) {
                Box(
                    contentAlignment = Alignment.CenterStart,
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(Radii.md))
                            .clickable(role = Role.Button, onClick = act)
                            .heightIn(min = 40.dp)
                            .testTag("mailComposer.check.${check.action?.kind}"),
                ) {
                    Text(label, color = PantopusColors.business, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}
