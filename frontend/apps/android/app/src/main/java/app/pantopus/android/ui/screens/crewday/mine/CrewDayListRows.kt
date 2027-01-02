package app.pantopus.android.ui.screens.crewday.mine

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.crewday.CrewDayOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitCardDto
import app.pantopus.android.ui.screens.crewday.CrewDayChip
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.aboutFrom
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.estimates
import app.pantopus.android.ui.screens.crewday.semibold
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** A card in a list that opens something. */
@Composable
internal fun CrewDayRowCard(
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .clickable(role = Role.Button, onClick = onOpen)
                .padding(Spacing.s4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp), content = content)
        PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
    }
}

/** One of the person's visits: when, with whom, and what happens next. */
@Composable
internal fun CrewDayVisitRow(
    visit: CrewDayVisitCardDto,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    CrewDayRowCard(onOpen, modifier) {
        Text(visit.title, style = semibold, color = PantopusColors.appText)
        CrewDayQuiet(listOfNotNull(visit.crewName, visit.visitText).filter(String::isNotBlank).joinToString(", "))
        val warns = visit.state.tone == "warn"
        Text(visit.state.title, style = smallBold, color = if (warns) PantopusColors.warning else PantopusColors.appTextStrong)
        visit.state.deadlineLine?.let { CrewDayQuiet(it) }
        if (visit.unread) CrewDayChip("New message", "info", Modifier.padding(top = Spacing.s1))
    }
}

/** An open day a crew chose to show near the person's home. */
@Composable
internal fun CrewDayNearbyRow(
    day: CrewDayOfferDto,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    CrewDayRowCard(onOpen, modifier) {
        Text(day.title, style = semibold, color = PantopusColors.appText)
        CrewDayQuiet(listOfNotNull(day.crew?.name, day.dateText).joinToString(", "))
        day.priceFrom?.priceCents?.let {
            val words = if (day.estimates) day.aboutFrom(it) else "From ${crewDollars(it)}"
            Text(words, style = smallBold, color = PantopusColors.appText)
        }
    }
}
