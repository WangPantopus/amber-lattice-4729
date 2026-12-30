@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.mail_offers

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.mailoffers.ComposerRemainingDto
import app.pantopus.android.data.api.models.mailoffers.ComposerRemainingItemDto
import app.pantopus.android.ui.components.switchName
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * "Sell what I have left": a mailer about one item with a count. The server lists what is left, in its own words, and says before
 * paying whether that can cover the mail; here it is chosen, and whether the mailer pauses once it is sold out.
 */
@Composable
internal fun RemainingItems(
    remaining: ComposerRemainingDto,
    picked: String?,
    onPick: (ComposerRemainingItemDto) -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .selectableGroup()
                .testTag("mailComposer.remaining"),
    ) {
        remaining.items.forEachIndexed { index, item ->
            if (index > 0) HorizontalDivider(color = PantopusColors.appBorder)
            RemainingRow(item, picked == item.id) { onPick(item) }
        }
    }
    Text(
        "A coupon takes something off. A postcard sells it at full price.",
        color = PantopusColors.appTextSecondary,
        fontSize = 12.sp,
        lineHeight = 16.sp,
    )
}

/** A draft's item that sold out or left the storefront since. */
@Composable
internal fun ItemGone(
    canChoose: Boolean,
    onGoOn: () -> Unit,
) {
    Column(modifier = Modifier.fillMaxWidth().testTag("mailComposer.itemGone")) {
        Text(
            if (canChoose) {
                "The item you chose isn’t in this list now. It may be sold out or off sale. Choose another one, or go on without it."
            } else {
                "The item you chose may be sold out or off sale."
            },
            color = PantopusColors.warning,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
        Box(
            contentAlignment = Alignment.CenterStart,
            modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onGoOn).testTag("mailComposer.itemGone.goOn"),
        ) {
            Text("Go on without an item", color = PantopusColors.business, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
private fun RemainingRow(
    item: ComposerRemainingItemDto,
    picked: Boolean,
    onPick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .selectable(selected = picked, role = Role.RadioButton, onClick = onPick)
                .padding(Spacing.s4)
                .testTag("mailComposer.remaining.${item.id}"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(
            if (picked) PantopusIcon.CheckCircle else PantopusIcon.Circle,
            contentDescription = null,
            size = 20.dp,
            tint = if (picked) PantopusColors.business else PantopusColors.appTextMuted,
        )
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(item.name, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Text(item.line, color = PantopusColors.appTextSecondary, fontSize = 12.sp, lineHeight = 16.sp)
            item.note?.let { Text(it, color = PantopusColors.warning, fontSize = 12.sp, lineHeight = 16.sp) }
        }
        Text(item.priceText, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
}

/** On the last step, for a mailer about an item. */
@Composable
internal fun PauseSoldOut(
    on: Boolean,
    enabled: Boolean,
    onChange: (Boolean) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(PAUSE_TITLE, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Text(
                "Within about five minutes, no more reads are charged. You can resume once you have more.",
                color = PantopusColors.appTextSecondary,
                fontSize = 12.sp,
                lineHeight = 16.sp,
            )
        }
        Switch(
            checked = on,
            onCheckedChange = onChange,
            enabled = enabled,
            colors = SwitchDefaults.colors(checkedThumbColor = PantopusColors.appTextInverse, checkedTrackColor = PantopusColors.business),
            modifier = Modifier.switchName(PAUSE_TITLE).testTag("mailComposer.pauseSoldOut"),
        )
    }
}

private const val PAUSE_TITLE = "Pause when it’s sold out"
