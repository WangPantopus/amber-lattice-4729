@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/** One thing Pantopus may do, or never does. */
@Composable
internal fun PermissionLine(
    line: String,
    may: Boolean,
    stands: Boolean = false,
) = Row(
    modifier =
        Modifier
            .fillMaxWidth()
            .then(if (stands) Modifier.clip(RoundedCornerShape(8.dp)).background(PantopusColors.warningBg) else Modifier)
            .padding(horizontal = if (stands) 8.dp else 2.dp, vertical = if (stands) 6.dp else 0.dp)
            .semantics(mergeDescendants = true) {},
    horizontalArrangement = Arrangement.spacedBy(10.dp),
) {
    PantopusIconImage(
        if (may) PantopusIcon.Check else PantopusIcon.X,
        null,
        modifier = Modifier.padding(top = 2.dp),
        size = 18.dp,
        strokeWidth = 2.6f,
        tint = if (may) PantopusColors.success else PantopusColors.error,
    )
    Text(line, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appText, modifier = Modifier.weight(1f))
}

/** The poster's two ways, before there is a task to ask the server about. */
val POSTER_LEVELS =
    listOf(
        DealLevelDto(DealLevelDto.ASSIST, DealWords.ASSIST, DealWords.assistLine(offers = false)),
        DealLevelDto(DealLevelDto.NEGOTIATE, DealWords.NEGOTIATE, "I ask and send proposals. You approve the hire."),
    )

/** The third one, where the server offers it. */
val POSTER_HANDLES = DealLevelDto(DealLevelDto.HANDLE, "Handle everything", "I reserve one helper within your rules. You pay to book.")

/** A helper's. */
val HELPER_LEVELS =
    listOf(
        DealLevelDto(DealLevelDto.ASSIST, "Find work for me", "You choose which jobs to apply for."),
        DealLevelDto(DealLevelDto.NEGOTIATE, DealWords.NEGOTIATE, "I find work and negotiate. You confirm."),
    )
