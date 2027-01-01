package app.pantopus.android.ui.screens.place.taxappeal

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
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
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** The names its buttons carry, as the server's page has them (`backend/services/taxAppeal.js`). */
const val TAX_APPEAL_TITLE = "Tax appeal"
const val TAX_APPEAL_TAGLINE = "See if you could save on your property tax"

/**
 * The way into Tax appeal on Place and its Money page: a button people see at once (founder, 2026-12-26). Parity: iOS and
 * the web's TaxAppealButton.
 */
@Composable
fun TaxAppealButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(Radii.xl)
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.homeBg)
                .border(1.dp, PantopusColors.home.copy(alpha = EDGE), shape)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(Spacing.s4)
                .testTag("place.taxAppeal"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier.size(44.dp).clip(RoundedCornerShape(Radii.lg)).background(PantopusColors.home),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(PantopusIcon.Scale, null, size = 22.dp, strokeWidth = 2f, tint = PantopusColors.appTextInverse)
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(TAX_APPEAL_TITLE, fontSize = 16.5.sp, lineHeight = 21.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            Text(
                TAX_APPEAL_TAGLINE,
                fontSize = 13.5.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.appTextStrong,
            )
        }
        PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, strokeWidth = 2.4f, tint = PantopusColors.home)
    }
}

private const val EDGE = 0.3f
