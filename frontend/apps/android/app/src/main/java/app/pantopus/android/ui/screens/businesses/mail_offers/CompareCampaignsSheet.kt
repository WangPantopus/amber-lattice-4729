@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.mail_offers

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.mailoffers.ResultsChoiceDto
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** "Choose campaigns to compare": the earlier coupons this one can stand beside, up to [most] of them (or none). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CompareCampaignsSheet(
    title: String,
    choices: List<ResultsChoiceDto>,
    most: Int,
    comparing: Boolean,
    onCompare: (ids: List<String>) -> Unit,
    onDismiss: () -> Unit,
) {
    var picked by rememberSaveable { mutableStateOf(choices.filter { it.chosen }.map { it.id }) }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s5)
                    .testTag("mailResults.picker"),
        ) {
            Text(
                "Compare",
                color = PantopusColors.appText,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
            ResultsCard {
                Text(
                    "${if (most == 1) "Choose a campaign" else "Choose up to $most"} to put beside “$title”.",
                    color = PantopusColors.appTextSecondary,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
                Column {
                    choices.forEach { choice ->
                        val on = choice.id in picked
                        ChoiceRow(choice, on, enabled = !comparing && (on || picked.size < most)) {
                            picked = if (on) picked - choice.id else picked + choice.id
                        }
                    }
                }
            }
            PrimaryButton(
                title = if (picked.isEmpty()) "Compare with none" else "Compare these",
                onClick = { onCompare(picked) },
                isLoading = comparing,
                isEnabled = !comparing,
                modifier = Modifier.fillMaxWidth().testTag("mailResults.picker.compare"),
            )
            NoteLine("info", "Coupons compare with coupons. Postcards and notes have nothing to redeem.")
        }
    }
}

@Composable
private fun ChoiceRow(
    choice: ResultsChoiceDto,
    on: Boolean,
    enabled: Boolean,
    onFlip: () -> Unit,
) {
    Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        modifier =
            Modifier
                .fillMaxWidth()
                .toggleable(value = on, enabled = enabled, role = Role.Checkbox) { onFlip() }
                .heightIn(min = 56.dp)
                .padding(vertical = 10.dp)
                .alpha(if (enabled || on) 1f else 0.5f)
                .testTag("mailResults.pick.${choice.id}"),
    ) {
        val box = RoundedCornerShape(Radii.xs)
        Box(
            contentAlignment = Alignment.Center,
            modifier =
                Modifier
                    .size(22.dp)
                    .clip(box)
                    .background(if (on) PantopusColors.business else PantopusColors.appSurface)
                    .border(1.5.dp, if (on) PantopusColors.business else PantopusColors.appBorderStrong, box),
        ) {
            if (on) PantopusIconImage(PantopusIcon.Check, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextInverse)
        }
        Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.weight(1f)) {
            Text(choice.name, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Text(choice.line, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
        }
    }
}
