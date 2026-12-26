@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.handover

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.deals.HandoverAskDto
import app.pantopus.android.data.api.models.deals.KeptBadgeDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.theme.PantopusColors
import java.util.Locale

private const val CENTS = 100

/** "$230", "$344.25" */
internal fun dollars(cents: Int): String =
    if (cents % CENTS == 0) {
        String.format(Locale.US, "$%,d", cents / CENTS)
    } else {
        String.format(Locale.US, "$%,.2f", cents / CENTS.toDouble())
    }

/** Where a sale stands, in the server's one word (81). */
@Composable
internal fun KeptBadge(
    badge: KeptBadgeDto,
    modifier: Modifier = Modifier,
) {
    val tone =
        when (badge.tone) {
            "blue" -> DealTone.Info
            "amber" -> DealTone.Warn
            "green" -> DealTone.Good
            else -> null
        }
    Text(
        badge.label,
        fontSize = 14.sp,
        lineHeight = 19.sp,
        fontWeight = FontWeight.SemiBold,
        color = tone?.title ?: PantopusColors.appTextStrong,
        modifier =
            modifier
                .clip(CircleShape)
                .background(tone?.border?.copy(alpha = BADGE) ?: PantopusColors.appSurfaceSunken)
                .padding(horizontal = 11.dp, vertical = 4.dp)
                .testTag("handover.badge.${badge.key}"),
    )
}

private const val BADGE = 0.45f

/** A quiet button that may have to wait, with from when. */
@Composable
@Suppress("LongParameterList")
internal fun WaitingButton(
    label: String,
    onClick: () -> Unit,
    tag: String,
    enabled: Boolean,
    busy: Boolean = false,
    why: String? = null,
    kind: CareButtonKind = CareButtonKind.Outlined,
) = Column(modifier = Modifier.fillMaxWidth()) {
    CareButton(label, onClick, Modifier.fillMaxWidth().testTag(tag), kind = kind, enabled = enabled, busy = busy)
    why?.let { DealNote(it, Modifier.fillMaxWidth().padding(top = 4.dp), align = TextAlign.Center) }
}

/** The question a button asks first, in the server's words. */
internal fun HandoverAskDto.question(): AICareConfirmDto? = title?.let { AICareConfirmDto(it, body, yes ?: label, no ?: "Not now") }
