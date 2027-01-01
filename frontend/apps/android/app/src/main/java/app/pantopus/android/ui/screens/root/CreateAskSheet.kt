@file:Suppress("MagicNumber", "LongMethod", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.root

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * "Create or ask" (nav simplification spec 2.1): the one sheet behind Today's and Pulse's `+`, Today's "Post" pill and
 * the side menu's "Post or ask". A tile shows only while what it opens is on for the person (null hides it), so
 * nothing unavailable is ever drawn.
 */
data class CreateAskOptions(
    /** Post to Pulse: the Pulse composer. */
    val onPostPulse: () -> Unit,
    /** Post a Moment: the Moment composer, while Moments is on (or Pulse, reinvented, holds them). */
    val onPostMoment: (() -> Unit)?,
    /** Start a Plan: the Plan composer, while `plans` is on. */
    val onStartPlan: (() -> Unit)?,
    /** Send a card (founder, 2026-12-23): every occasion there is a card for, while there are any. */
    val onSendCard: (() -> Unit)?,
    /** Post a task: the task composer, while Open Gigs is on (launch cut #4). */
    val onPostTask: (() -> Unit)?,
    /** Find help or quotes: What do you need? while it is on for the person, else the search for local pros. */
    val onFindHelp: () -> Unit,
    val findHelpMatches: Boolean,
    /** "Posting for <Business>? Switch to Business →", for a person with a business; null: none. */
    val ownerBusiness: String? = null,
    val onSwitchToBusiness: (() -> Unit)? = null,
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CreateAskSheet(
    options: CreateAskOptions,
    onDismiss: () -> Unit,
) {
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    // Every tile closes the sheet first, then opens its composer.
    fun pick(action: () -> Unit): () -> Unit =
        {
            onDismiss()
            action()
        }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = state, containerColor = PantopusColors.appSurface) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s4)
                    .testTag("createAsk"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Text(
                "Create or ask",
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.padding(bottom = Spacing.s1).semantics { heading() },
            )
            val tiles =
                listOfNotNull(
                    CreateTile(
                        PantopusIcon.Megaphone,
                        "Post to Pulse",
                        "Share a local update, alert, or question",
                        "createAsk.pulse",
                        pick(options.onPostPulse),
                    ),
                    options.onPostMoment?.let {
                        CreateTile(PantopusIcon.Camera, "Post a Moment", "Share a live photo or short clip", "createAsk.moment", pick(it))
                    },
                    options.onStartPlan?.let {
                        CreateTile(
                            PantopusIcon.CalendarPlus,
                            "Start a Plan",
                            "Invite people to a dinner, game, or event",
                            "createAsk.plan",
                            pick(it),
                        )
                    },
                    options.onSendCard?.let {
                        CreateTile(
                            PantopusIcon.Mail,
                            "Send a card",
                            "A birthday, a thank-you, or your own words",
                            "createAsk.card",
                            pick(it),
                        )
                    },
                    options.onPostTask?.let {
                        CreateTile(PantopusIcon.Briefcase, "Post a task", "Say what you need and get offers", "createAsk.task", pick(it))
                    },
                    CreateTile(
                        PantopusIcon.Sparkles,
                        "Find help or quotes",
                        if (options.findHelpMatches) "Ask Pantopus to match local pros or helpers" else "Find local pros and businesses",
                        "createAsk.help",
                        pick(options.onFindHelp),
                    ),
                )
            // The last one of an odd number takes the whole row.
            tiles.chunked(2).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.fillMaxWidth()) {
                    row.forEach { tile -> TileView(tile, Modifier.weight(1f)) }
                }
            }
            val business = options.ownerBusiness
            val switch = options.onSwitchToBusiness
            if (business != null && switch != null) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier =
                        Modifier
                            .padding(top = Spacing.s2)
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(Radii.lg))
                            .background(PantopusColors.businessBg)
                            .clickable(role = Role.Button, onClick = pick(switch))
                            .heightIn(min = 48.dp)
                            .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                            .testTag("createAsk.switchToBusiness"),
                ) {
                    PantopusIconImage(icon = PantopusIcon.Store, contentDescription = null, size = 18.dp, tint = PantopusColors.business)
                    Text(
                        "Posting for $business?",
                        color = PantopusColors.appText,
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f).padding(start = Spacing.s2),
                    )
                    Text("Switch to Business →", color = PantopusColors.business, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

private class CreateTile(
    val icon: PantopusIcon,
    val label: String,
    val sub: String,
    val tag: String,
    val onClick: () -> Unit,
)

@Composable
private fun TileView(
    tile: CreateTile,
    modifier: Modifier,
) {
    Column(
        modifier =
            modifier
                .heightIn(min = 104.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurfaceMuted)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .clickable(role = Role.Button, onClick = tile.onClick)
                .padding(Spacing.s3)
                .testTag(tile.tag),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Box(
            modifier = Modifier.size(34.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.personalBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = tile.icon,
                contentDescription = null,
                size = 18.dp,
                strokeWidth = 2.2f,
                tint = PantopusColors.primary600,
            )
        }
        Text(tile.label, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        Text(tile.sub, color = PantopusColors.appTextSecondary, fontSize = 12.sp, lineHeight = 16.sp)
    }
}
