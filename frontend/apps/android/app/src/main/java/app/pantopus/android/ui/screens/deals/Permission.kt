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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.ReadPermission
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/** The ways to be helped (01B). One that isn't offered is there only with its reason, in gray. */
@Composable
fun DealLevels(
    levels: List<DealLevelDto>,
    chosen: String,
    onChoose: (String) -> Unit,
    tag: String,
) = DealGroup {
    levels.filter { it.offered || !it.why.isNullOrBlank() }.forEach { level ->
        DealChoice(
            level.title,
            if (level.offered) level.line else level.why,
            chosen = level.id == chosen,
            onChoose = { onChoose(level.id) },
            modifier = Modifier.testTag("$tag.${level.id}").alpha(if (level.offered) 1f else NOT_OFFERED),
            enabled = level.offered,
        )
    }
}

private const val NOT_OFFERED = 0.55f

/**
 * What Pantopus may do and never does, whole, above the button that allows it: this is the permission. While newer terms are
 * read back it stays, paler.
 */
@Composable
fun DealPermission(
    words: ReadPermission,
    settled: Boolean,
    /** "What helpers see" */
    others: String,
    /** A line that promises something without another tap stands out. */
    promises: (String) -> Boolean = { false },
) = DealGroup(Modifier.alpha(if (settled) 1f else OLDER).testTag("deal.permission")) {
    DealLabel("What I may do")
    words.allowed.forEach { PermissionLine(it, may = true, stands = promises(it)) }
    DealLabel("What I never do", Modifier.padding(top = 4.dp))
    words.never.forEach { PermissionLine(it, may = false) }
    words.othersSee?.takeIf { it.isNotBlank() }?.let {
        DealLabel(others, Modifier.padding(top = 4.dp))
        DealNote(it, Modifier.testTag("deal.permission.others"))
    }
}

private const val OLDER = 0.6f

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
        DealLevelDto(DealLevelDto.NEGOTIATE, DealWords.NEGOTIATE, "Ask about supplies and send proposals. You approve the hire."),
    )

/** A helper's. */
val HELPER_LEVELS =
    listOf(
        DealLevelDto(DealLevelDto.ASSIST, "Find jobs for me", "I’ll find matches. You choose which bids to send."),
        DealLevelDto(DealLevelDto.NEGOTIATE, DealWords.NEGOTIATE, "Suggest terms for jobs that fit and answer offers. You send every bid."),
    )
