package app.pantopus.android.ui.screens.businesses.localrequests

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

/** A page's cards, no wider than words read well, with its buttons under it. */
@Composable
internal fun LocalRequestPage(
    bar: @Composable () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) = Column(modifier = Modifier.fillMaxSize().imePadding()) {
    Box(
        modifier = Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            modifier = Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
            content = content,
        )
    }
    Box(modifier = Modifier.background(PantopusColors.appSurface).navigationBarsPadding()) { bar() }
}

@Composable
internal fun LocalRequestCard(
    tag: String,
    content: @Composable ColumnScope.() -> Unit,
) = CareCard(Modifier.testTag(tag)) {
    Column(modifier = Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3), content = content)
}

/** A card's title, and a line under it. */
@Composable
internal fun LocalRequestHeading(
    title: String,
    line: String? = null,
    modifier: Modifier = Modifier,
) = Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
    Text(
        title,
        fontSize = 16.sp,
        lineHeight = 21.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appText,
        modifier = Modifier.semantics { heading() },
    )
    line?.let { Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun LocalRequestChips(content: @Composable () -> Unit) =
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) { content() }

/** One of a few choices; a check marks a chosen one, a lock one that needs a license. */
@Composable
internal fun LocalRequestChip(
    label: String,
    chosen: Boolean,
    tag: String,
    /** Several may be chosen. */
    several: Boolean = false,
    needsLicense: Boolean = false,
    onTap: () -> Unit,
) {
    val tap =
        if (several) {
            Modifier.toggleable(chosen, role = Role.Checkbox) { onTap() }
        } else {
            Modifier.selectable(chosen, role = Role.RadioButton, onClick = onTap)
        }
    val ink = if (chosen) PantopusColors.primary700 else PantopusColors.appText
    Row(
        modifier =
            Modifier
                .clip(CircleShape)
                .background(if (chosen) PantopusColors.primary50 else PantopusColors.appSurface)
                .border(1.dp, if (chosen) PantopusColors.primary600 else PantopusColors.appBorder, CircleShape)
                .then(tap)
                .semantics { if (needsLicense) contentDescription = "$label, needs a license" }
                .heightIn(min = 48.dp)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (chosen) PantopusIconImage(PantopusIcon.Check, null, size = 15.dp, strokeWidth = 2.4f, tint = ink)
        Text(
            label,
            fontSize = 15.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.Medium,
            color = ink,
            modifier = Modifier.weight(1f, fill = false),
        )
        if (needsLicense) PantopusIconImage(PantopusIcon.Lock, null, size = 13.dp, tint = PantopusColors.appTextSecondary)
    }
}

// ─── The short sheets ─────────────────────────────────────────

private const val GO = "go"
private const val CLOSE = "close"

/** What a request looks like, before any came. */
@Composable
internal fun LocalRequestExampleSheet(onClose: () -> Unit) =
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.Eye,
                tone = CareTone.Business,
                title = "What a request looks like",
                subtitle = "An example, not a real task",
                quiet = listOf(DecisionButton("Close", CLOSE)),
            ),
        onButton = { onClose() },
        onClose = onClose,
        picture = {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                LocalRequestCard("localRequests.exampleSheet") {
                    LocalRequestHeading("Hedge trim and cleanup", "Lawn & landscaping · about 3 mi · Sat, Jan 16 · $95")
                    Text(
                        "The hedge is about 30 feet long and chest high. Please take the cuttings with you.",
                        fontSize = 14.5.sp,
                        lineHeight = 20.sp,
                        color = PantopusColors.appText,
                    )
                }
                DealNote(
                    "You see the area, not the address. You answer with a quote or pass. Other businesses may have the same request.",
                )
            }
        },
    )

internal const val LOCAL_REQUESTS_REST = "You get no new ones. Your visits and messages stay as they are."

@Composable
internal fun LocalRequestPauseSheet(
    onClose: () -> Unit,
    onPick: (LocalRequestPause) -> Unit,
) = DecisionSheet(
    ui =
        DecisionUi(
            icon = PantopusIcon.Clock,
            tone = CareTone.Business,
            title = "Until when?",
            subtitle = LOCAL_REQUESTS_REST,
            quiet = listOf(DecisionButton("Close", CLOSE)),
        ),
    onButton = { onClose() },
    onClose = onClose,
    picture = { LocalRequestPauseChips(openEnded = false, onPick = onPick) },
)

@Composable
internal fun LocalRequestPauseChips(
    /** It rests until somebody starts it again. */
    openEnded: Boolean,
    onPick: (LocalRequestPause) -> Unit,
) = LocalRequestChips {
    LocalRequestPause.entries.forEach { pause ->
        LocalRequestChip(
            label = pause.label,
            chosen = pause == LocalRequestPause.Open && openEnded,
            tag = "localRequests.pause.${pause.wire}",
        ) { onPick(pause) }
    }
}

@Composable
internal fun LocalRequestLicenseSheet(
    kind: String,
    onClose: () -> Unit,
    onAdd: () -> Unit,
) = DecisionSheet(
    ui =
        DecisionUi(
            icon = PantopusIcon.Lock,
            tone = CareTone.Business,
            title = "$kind needs a license",
            subtitle = "We can’t see a license in force for this work on your business. Add it, or leave this kind out.",
            primary = DecisionButton("Add a license", GO),
            quiet = listOf(DecisionButton("Leave it out", CLOSE)),
        ),
    onButton = { if (it.key == GO) onAdd() else onClose() },
    onClose = onClose,
)
