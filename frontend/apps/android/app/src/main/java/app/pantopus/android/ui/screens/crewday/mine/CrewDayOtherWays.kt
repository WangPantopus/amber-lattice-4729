package app.pantopus.android.ui.screens.crewday.mine

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.crewday.CrewDayOtherWayDto
import app.pantopus.android.data.api.models.crewday.CrewDayRequestPageDto
import app.pantopus.android.data.crewday.CrewDayRequestChangeBody
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.semibold
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

private const val DAY = "day"

/** A change of the home's own request, by the server's key. */
private enum class OtherWay(
    val key: String,
    val label: String,
    val done: String,
    val change: CrewDayRequestChangeBody,
) {
    Months("months", "Open it", "Saved. Any month suits you now.", CrewDayRequestChangeBody(months = listOf("any"))),
    Neighbors("neighbors", "Allow it", "Neighbors can count themselves in now.", CrewDayRequestChangeBody(neighbors = true)),
    Others("ask_others", "Ask them", "Other local crews hear about your street now.", CrewDayRequestChangeBody(askOthers = true)),
}

private fun CrewDayOtherWayDto.way(): OtherWay? = OtherWay.entries.firstOrNull { it.key == key }

/** Those this build knows and this reader may take; only the home that asked changes the request. */
internal fun CrewDayRequestPageDto.otherWays(): List<CrewDayOtherWayDto> =
    request.alternatives.filter { if (it.key == DAY) !it.code.isNullOrBlank() else role == "starter" && it.way() != null }

/** What a home can do while no offer fits it. Its request stays as it is until one of these changes it. */
@Composable
internal fun OtherWays(
    ways: List<CrewDayOtherWayDto>,
    withOffers: Boolean,
    busy: String?,
    viewModel: CrewDayRequestViewModel,
    onOpenInvitation: (code: String) -> Unit,
) {
    if (ways.isEmpty()) return
    CrewDayCard(
        title = if (withOffers) "None of them fits you?" else "Other ways to get it done",
        modifier = Modifier.testTag("crewDays.request.otherWays"),
    ) {
        ways.forEach { one ->
            val way = one.way()
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 56.dp)
                        .clickable(enabled = busy == null, role = Role.Button) {
                            if (way == null) onOpenInvitation(one.code.orEmpty()) else viewModel.change(way.key, way.done, way.change)
                        }.padding(vertical = Spacing.s2)
                        .testTag("crewDays.request.otherWays.${one.key}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(one.title, style = semibold, color = PantopusColors.appText)
                    CrewDayQuiet(one.text)
                }
                if (way == null) {
                    PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
                } else {
                    Text(if (busy == way.key) "Saving…" else way.label, style = smallBold, color = PantopusColors.primary600)
                }
            }
        }
    }
}
