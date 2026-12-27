package app.pantopus.android.ui.screens.dispatch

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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.place.components.PlaceIconTile
import app.pantopus.android.ui.screens.place.components.PlaceTileTone
import app.pantopus.android.ui.screens.place.components.placeSurface
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/**
 * "What do you need?" on Today (Track A 2A, spec §4 step 1): one row in Today's own surface, under Needs you, that opens
 * the ask. Drawn only while the server has dispatch on for the person; the caller leaves it out otherwise.
 */
@Composable
fun WhatDoYouNeedCard(
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth().testTag("today.whatDoYouNeed")) {
        Text(
            "What do you need?",
            fontSize = 18.sp,
            lineHeight = 23.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = (-0.2).sp,
            color = PantopusColors.appText,
            modifier = Modifier.padding(top = 24.dp, bottom = 8.dp, start = 2.dp).semantics { heading() },
        )
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .placeSurface()
                    .clickable(role = Role.Button, onClickLabel = "Ask", onClick = onOpen)
                    .heightIn(min = 56.dp)
                    .semantics(mergeDescendants = true) {}
                    .padding(horizontal = 14.dp, vertical = 12.dp)
                    .testTag("today.whatDoYouNeed.open"),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PlaceIconTile(icon = PantopusIcon.Wrench, tone = PlaceTileTone.SKY)
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    "Gutters, a leak, a repair…",
                    fontSize = 15.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                )
                Text(
                    "Local pros quote privately. Nothing is sent until you choose who.",
                    fontSize = 12.5.sp,
                    lineHeight = 17.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
            PantopusIconImage(PantopusIcon.ChevronRight, null, size = 16.dp, tint = PantopusColors.appTextMuted)
        }
    }
}
