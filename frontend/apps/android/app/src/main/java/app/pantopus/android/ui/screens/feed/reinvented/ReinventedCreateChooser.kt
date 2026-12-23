@file:Suppress("MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.feed.reinvented

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.launch

/**
 * The two things the new Pulse's + makes (the founder, 2026-11-29), in the words the chooser shows: a Moment, which
 * disappears in 24 hours, or a Post, which stays until its author deletes it. The iPhone (`ReinventedCreateChooser.swift`)
 * and the web (`CreateChooser.tsx`) ask the same, in the same words.
 */
enum class ReinventedCreateKind(
    val tag: String,
    val icon: PantopusIcon,
    val title: String,
    /** How long it lasts: the line that tells the two apart. */
    val lasts: String,
    val detail: String,
) {
    Moment(
        tag = "moment",
        icon = PantopusIcon.Hourglass,
        title = "Moment",
        lasts = "Disappears in 24 hours",
        detail = "A quick photo, video or note. You can make it 1, 6 or 48 hours instead. Afterwards it's kept in My Atlas, just for you.",
    ),
    Post(
        tag = "post",
        icon = PantopusIcon.Pin,
        title = "Post",
        lasts = "Stays until you delete it",
        detail =
            "Up to 9 photos and videos, a title and room to write. " +
                "A Question, Heads-up, Event, Deal or Lost and found closes once it's done.",
    ),
}

/**
 * What the chooser adds below Moment and Post (nav simplification, BRIEF section 9, N3), each only while it is on:
 * "Start a Plan" (`plans`), "Send a card" (founder, 2026-12-23), "Post a task" (Open Gigs, launch cut #4), "Find help or
 * quotes" (What do you need?, else the business search) and, for a person with a business, "Posting for <Business>?
 * Switch to Business →".
 */
data class ReinventedCreateMore(
    val onStartPlan: (() -> Unit)? = null,
    val onSendCard: (() -> Unit)? = null,
    val onPostTask: (() -> Unit)? = null,
    val onFindHelp: (() -> Unit)? = null,
    val findHelpMatches: Boolean = false,
    val ownerBusiness: String? = null,
    val onSwitchToBusiness: (() -> Unit)? = null,
)

/**
 * "What would you like to share?": the new Pulse's + asks first, Moment or Post, each with how long it lasts and what it
 * holds. What was picked reaches [onChosen] only once the sheet has gone, so the Studio or the composer never opens
 * under a sheet on its way down; swiped or tapped away, the sheet ends with [onChosen] of null and nothing opens.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
internal fun ReinventedCreateChooser(
    more: ReinventedCreateMore? = null,
    /** A [more] row was picked: the chooser is gone (it opens its screen itself). */
    onDismissed: () -> Unit = {},
    onChosen: (ReinventedCreateKind?) -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    val onChosenNow by rememberUpdatedState(onChosen)
    // Picked in the sheet, opened once it has gone. Whichever ends first (the hide, or a dismissal) hands it on once.
    var chosen by remember { mutableStateOf<ReinventedCreateKind?>(null) }
    var picked by remember { mutableStateOf<(() -> Unit)?>(null) }
    var ended by remember { mutableStateOf(false) }
    val end = {
        if (!ended) {
            ended = true
            val extra = picked
            if (extra != null) {
                onDismissed()
                extra()
            } else {
                onChosenNow(chosen)
            }
        }
    }
    val pick: (() -> Unit) -> Unit = { action ->
        if (chosen == null && picked == null && !ended) {
            picked = action
            scope.launch { sheetState.hide() }.invokeOnCompletion { end() }
        }
    }
    ModalBottomSheet(
        onDismissRequest = end,
        sheetState = sheetState,
        containerColor = PantopusColors.appBg,
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("reinventedCreate.chooser"),
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s4)
                    .padding(top = Spacing.s2, bottom = Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(
                text = "What would you like to share?",
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            ReinventedCreateKind.entries.forEach { kind ->
                CreateChoice(kind) {
                    if (chosen == null && picked == null && !ended) {
                        chosen = kind
                        scope.launch { sheetState.hide() }.invokeOnCompletion { end() }
                    }
                }
            }
            more?.onStartPlan?.let { start ->
                MoreChoice(PantopusIcon.CalendarPlus, "Start a Plan", "Invite people to a dinner, game, or event", "plan") { pick(start) }
            }
            more?.onSendCard?.let { card ->
                MoreChoice(PantopusIcon.Mail, "Send a card", "A birthday, a thank-you, or your own words", "card") { pick(card) }
            }
            more?.onPostTask?.let { MoreChoice(PantopusIcon.Briefcase, "Post a task", TASK_LINE, "task") { pick(it) } }
            more?.onFindHelp?.let { help ->
                MoreChoice(
                    PantopusIcon.Sparkles,
                    "Find help or quotes",
                    if (more.findHelpMatches) "Ask Pantopus to match local pros or helpers" else "Find local pros and businesses",
                    "help",
                ) { pick(help) }
            }
            val business = more?.ownerBusiness
            val switch = more?.onSwitchToBusiness
            if (business != null && switch != null) {
                MoreChoice(PantopusIcon.Store, "Posting for $business?", "Switch to Business →", "switchToBusiness") { pick(switch) }
            }
        }
    }
}

/** One choice: its icon on a tint, the name, how long it lasts and what it holds; the whole card is the button. */
@Composable
private fun CreateChoice(
    kind: ReinventedCreateKind,
    onClick: () -> Unit,
) {
    val moment = kind == ReinventedCreateKind.Moment
    // Amber label ink for a Moment, primary ink for a Post, as on the iPhone and the web.
    val tone = if (moment) PantopusColors.warning else PantopusColors.primary600
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = TILE)
                .background(PantopusColors.appSurface, shape)
                .border(1.dp, PantopusColors.appBorder, shape)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(Spacing.s3)
                .testTag("reinventedCreate.choose.${kind.tag}"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.Top,
    ) {
        Box(
            modifier =
                Modifier
                    .size(TILE)
                    .background(if (moment) PantopusColors.warningBg else PantopusColors.primary50, RoundedCornerShape(Radii.md)),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = kind.icon, contentDescription = null, size = 22.dp, tint = tone)
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(text = kind.title, fontSize = 17.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            Text(text = kind.lasts, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = tone)
            Text(text = kind.detail, fontSize = 13.sp, lineHeight = 18.sp, color = PantopusColors.appTextSecondary)
        }
        Box(modifier = Modifier.height(TILE), contentAlignment = Alignment.Center) {
            PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
        }
    }
}

/** A row [ReinventedCreateMore] adds: the same card as Moment and Post, with one line under its name. */
@Composable
private fun MoreChoice(
    icon: PantopusIcon,
    title: String,
    line: String,
    tag: String,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = TILE)
                .background(PantopusColors.appSurface, shape)
                .border(1.dp, PantopusColors.appBorder, shape)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(Spacing.s3)
                .testTag("reinventedCreate.more.$tag"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier.size(TILE).background(PantopusColors.primary50, RoundedCornerShape(Radii.md)),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 22.dp, tint = PantopusColors.primary600)
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(text = title, fontSize = 17.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            Text(text = line, fontSize = 13.sp, lineHeight = 18.sp, color = PantopusColors.appTextSecondary)
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
    }
}

/** The icon's tile, and the least a choice is tall: 44 dp to the finger. */
private val TILE = 44.dp
private const val TASK_LINE = "Say what you need and get offers"
