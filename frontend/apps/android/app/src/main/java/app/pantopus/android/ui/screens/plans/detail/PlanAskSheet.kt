@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.plans.detail

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.plans.PlanDto
import app.pantopus.android.data.plans.KidsAgeBand
import app.pantopus.android.data.plans.PlanFormat
import app.pantopus.android.data.plans.PlanKind
import app.pantopus.android.data.plans.PlanViewerStanding
import app.pantopus.android.data.plans.hostApproves
import app.pantopus.android.data.plans.isBusiness
import app.pantopus.android.data.plans.isOnline
import app.pantopus.android.data.plans.isPlaydate
import app.pantopus.android.data.plans.isPrivate
import app.pantopus.android.data.plans.planKind
import app.pantopus.android.data.plans.standing
import app.pantopus.android.data.plans.takesKids
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusCheckbox
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.plans.components.PlanButtonPair
import app.pantopus.android.ui.screens.plans.components.PlanChoice
import app.pantopus.android.ui.screens.plans.components.PlanChoiceGroup
import app.pantopus.android.ui.screens.plans.components.PlanDivider
import app.pantopus.android.ui.screens.plans.components.PlanFormCard
import app.pantopus.android.ui.screens.plans.components.PlanOverline
import app.pantopus.android.ui.screens.plans.components.PlanScopeLine
import app.pantopus.android.ui.screens.plans.components.PlanStepperControl
import app.pantopus.android.ui.screens.plans.components.PlanStepperRow
import app.pantopus.android.ui.screens.plans.components.PlanTextArea
import app.pantopus.android.ui.screens.plans.components.PlanWell
import app.pantopus.android.ui.screens.plans.map.planH3
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/** The most people one request can bring (brief section 4: party size 1 to 4). */
private const val MAX_PARTY = 4

/** Notes the host reads: 280 characters (brief section 4). */
private const val NOTE_MAX = 280

/** Short starters for the hello (board J3). */
private val helloStarters = listOf("First time", "Bringing a snack", "Can help set up")

/**
 * Ask to join (boards J3 and J4): who's coming (kids and their ages for a playdate), a short hello, the privacy
 * sentence and "Send request". Party size counts against spots, so choices past the spots left are shown at half
 * strength (a full plan's request goes to the waitlist and keeps every choice).
 */
@Suppress("LongParameterList")
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PlanAskSheet(
    plan: PlanDto,
    draft: AskDraft,
    onEdit: ((AskDraft) -> AskDraft) -> Unit,
    onSend: () -> Unit,
    onClose: () -> Unit,
    /** The host invited them: saying they're in lets them in, no request (planInvites.js). */
    invited: Boolean = false,
    /** Plans for the holidays (A7): "Maybe"; null leaves the shipped sheet. */
    onMaybe: (() -> Unit)? = null,
    /** Plans for the holidays (A7): "Can't make it". */
    onDecline: (() -> Unit)? = null,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val host = plan.hostFirst
    // Plans for the holidays (board 18): an invited person on a private plan whose host has H1 answers with adults
    // and kids (or how many), Maybe or Can't make it. That includes an invitation the host says yes to first, as one
    // from the plan's one link with "I say yes first" (A10 item 4): their "I'm in" is a request.
    val withCounts = plan.answersWithCounts(invited || plan.openInvite != null)
    if (withCounts && onMaybe != null && onDecline != null) {
        ModalBottomSheet(
            onDismissRequest = onClose,
            sheetState = sheet,
            containerColor = PantopusColors.appSurface,
            modifier = Modifier.sheetKeyboardRules().testTag("planAnswerSheet"),
        ) {
            PlanAnswerContent(plan, draft, onEdit, onSend, onMaybe, onDecline, onClose)
        }
        return
    }
    // A business's plan that lets anyone in right away: "Join", not a request (board G3).
    val joinsAtOnce = plan.isBusiness && !plan.hostApproves
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = sheet,
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.sheetKeyboardRules(),
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s6)
                    .navigationBarsPadding()
                    .imePadding(),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = if (invited || joinsAtOnce) "Join $host's plan" else "Ask $host to join",
                        style = planH3,
                        color = PantopusColors.appText,
                        modifier = Modifier.semantics { heading() },
                    )
                    Text(
                        text =
                            listOf(PlanFormat.shortTitle(plan), PlanFormat.rowWhen(plan) ?: PlanFormat.hiddenWhen(plan))
                                .filter(String::isNotBlank)
                                .joinToString(" · "),
                        style = PantopusTextStyle.small,
                        color = PantopusColors.appTextSecondary,
                    )
                }
                // Close, as boards J3 and J4 draw it (and iOS has it).
                PlanRoundButton(icon = PantopusIcon.X, label = "Close", onClick = onClose, glass = false)
            }
            if (plan.isPlaydate) {
                KidsFields(draft, onEdit)
            } else {
                PartyField(plan, draft, onEdit)
            }
            // A business's plan that lets people in right away has no "Say hi" box (design, G4).
            if (!joinsAtOnce) HelloField(plan, draft, onEdit)
            PlanScopeLine(askScopeLine(plan, host, joinsAtOnce))
            draft.error?.let { Text(text = it, style = PantopusTextStyle.small, color = PantopusColors.error) }
            PrimaryButton(
                title = askButtonTitle(plan, invited, joinsAtOnce),
                onClick = onSend,
                isLoading = draft.sending,
                isEnabled = !draft.sending && (!plan.isPlaydate || (draft.staysWithKids && draft.ageBands.isNotEmpty())),
                modifier = Modifier.height(50.dp),
            )
        }
    }
}

/** What the host will see about the person asking: less for a business's team (B4), and no note where there is no box. */
private fun askScopeLine(
    plan: PlanDto,
    host: String,
    joinsAtOnce: Boolean,
): String =
    when {
        plan.isBusiness && joinsAtOnce -> "$host sees your first name and how many are coming. Never your address."
        plan.isBusiness -> "$host sees your first name, how many are coming and your note. Never your address."
        plan.isPlaydate ->
            "$host sees your first name and last initial, your verified badge, about how far away you live and " +
                "your kids' ages. Never their names."
        // No distance is kept for an online plan (Plans step 3); iPhone's words.
        plan.isOnline -> "$host sees your first name and last initial, and your verified badge. Never your address."
        else -> "$host sees your first name and last initial, your verified badge and about how far away you live. Never your address."
    }

/**
 * The sheet's button. Changing a request still waiting; after a withdrawal or a no, asking again is a new request (the
 * server keeps the old one in `my_request`), as on iOS. A business's right-away plan: "Join".
 */
private fun askButtonTitle(
    plan: PlanDto,
    invited: Boolean,
    joinsAtOnce: Boolean,
): String =
    when {
        plan.standing == PlanViewerStanding.REQUESTED -> "Update request"
        plan.isFull -> "Join the waitlist"
        invited -> "I'm in"
        joinsAtOnce -> "Join"
        else -> "Send request"
    }

@Composable
private fun PartyField(
    plan: PlanDto,
    draft: AskDraft,
    onEdit: ((AskDraft) -> AskDraft) -> Unit,
) {
    val room = if (plan.isFull) MAX_PARTY else plan.spotsLeft.coerceAtLeast(1)
    val choices =
        (1..MAX_PARTY).map { size ->
            PlanChoice(id = size.toString(), label = if (size == 1) "Just me" else "Me + ${size - 1}", enabled = size <= room)
        }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        PlanOverline("Who's coming")
        PlanChoiceGroup(
            choices = choices,
            isSelected = { it.id == draft.partySize.toString() },
            onSelect = { choice -> onEdit { it.copy(partySize = choice.id.toInt()) } },
        )
    }
}

@Composable
private fun KidsFields(
    draft: AskDraft,
    onEdit: ((AskDraft) -> AskDraft) -> Unit,
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = "Kids coming",
                style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold),
                color = PantopusColors.appText,
            )
            Text(text = "With you, the whole time", style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
        }
        PlanStepperControl(
            value = draft.kidsCount,
            range = 1..MAX_KIDS,
            label = "Kids coming",
            onChange = { value -> onEdit { it.copy(kidsCount = value) } },
        )
    }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        PlanOverline("Their ages")
        PlanChoiceGroup(
            choices = KidsAgeBand.entries.map { PlanChoice(it.wire, it.label) },
            isSelected = { it.id in draft.ageBands },
            onSelect = { choice ->
                onEdit {
                    it.copy(ageBands = if (choice.id in it.ageBands) it.ageBands - choice.id else it.ageBands + choice.id)
                }
            },
            multiSelect = true,
        )
    }
    PlanWell {
        PantopusCheckbox(
            isChecked = draft.staysWithKids,
            onCheckedChange = { checked -> onEdit { it.copy(staysWithKids = checked) } },
            label = "I'll stay with my kids the whole time",
        )
    }
}

private const val MAX_KIDS = 8

@Composable
private fun HelloField(
    plan: PlanDto,
    draft: AskDraft,
    onEdit: ((AskDraft) -> AskDraft) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        PlanOverline("Say hi · optional")
        PlanTextArea(
            value = draft.note,
            onValue = { text -> onEdit { it.copy(note = text.take(NOTE_MAX)) } },
            placeholder = "Add a short hello",
            label = "Say hi, optional",
        )
        if (plan.planKind != PlanKind.PLAYDATE) {
            PlanChoiceGroup(
                choices = helloStarters.map { PlanChoice(it, it) },
                isSelected = { draft.note.contains(it.label) },
                onSelect = { choice ->
                    onEdit {
                        val note = it.note.trim()
                        val next =
                            if (note.contains(
                                    choice.label,
                                )
                            ) {
                                note
                            } else {
                                listOf(note, "${choice.label}.").filter(String::isNotBlank).joinToString(" ")
                            }
                        it.copy(note = next.take(NOTE_MAX))
                    }
                },
                multiSelect = true,
            )
        }
    }
}

/** The most adults or kids one answer brings on a private plan (Plans for the holidays, contract 5.3). */
private const val MAX_HOLIDAY_PARTY = 10

/**
 * The sheet answers with counts (Plans for the holidays, A7): an invited person (or someone in changing their numbers)
 * on a private plan whose card carries `kids_welcome` (sent only while H1 is on for its host). Never a playdate.
 */
internal fun PlanDto.answersWithCounts(invited: Boolean): Boolean =
    kidsWelcome != null && isPrivate && !isPlaydate && (invited || standing == PlanViewerStanding.IN)

/** Board 18: "Who's coming?", adults and kids (or how many), a note, then I'm in, Maybe and Can't make it. */
@Suppress("LongMethod", "LongParameterList")
@Composable
private fun PlanAnswerContent(
    plan: PlanDto,
    draft: AskDraft,
    onEdit: ((AskDraft) -> AskDraft) -> Unit,
    onSend: () -> Unit,
    onMaybe: () -> Unit,
    onDecline: () -> Unit,
    onClose: () -> Unit,
) {
    val host = plan.hostFirst
    val kids = plan.takesKids
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Spacing.s4)
                .padding(bottom = Spacing.s6)
                .navigationBarsPadding()
                .imePadding(),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Column(modifier = Modifier.weight(1f)) {
                Text(text = "Who's coming?", style = planH3, color = PantopusColors.appText, modifier = Modifier.semantics { heading() })
                Text(
                    text =
                        if (kids) {
                            "$host asked for adults and kids"
                        } else {
                            listOf(PlanFormat.shortTitle(plan), PlanFormat.rowWhen(plan) ?: PlanFormat.hiddenWhen(plan))
                                .filter(String::isNotBlank)
                                .joinToString(" · ")
                        },
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextSecondary,
                )
            }
            PlanRoundButton(icon = PantopusIcon.X, label = "Close", onClick = onClose, glass = false)
        }
        PlanFormCard {
            if (kids) {
                PlanStepperRow(
                    title = "Adults",
                    caption = null,
                    value = draft.partySize.coerceIn(1, MAX_HOLIDAY_PARTY),
                    range = 1..MAX_HOLIDAY_PARTY,
                    onChange = { value -> onEdit { it.copy(partySize = value) } },
                    modifier = Modifier.padding(vertical = 10.dp).testTag("planAnswerAdults"),
                )
                PlanDivider()
                PlanStepperRow(
                    title = "Kids",
                    caption = null,
                    value = draft.kids.coerceIn(0, MAX_HOLIDAY_PARTY),
                    range = 0..MAX_HOLIDAY_PARTY,
                    onChange = { value -> onEdit { it.copy(kids = value) } },
                    modifier = Modifier.padding(vertical = 10.dp).testTag("planAnswerKids"),
                )
            } else {
                PlanStepperRow(
                    title = "People",
                    caption = "Including you",
                    value = draft.partySize.coerceIn(1, MAX_HOLIDAY_PARTY),
                    range = 1..MAX_HOLIDAY_PARTY,
                    onChange = { value -> onEdit { it.copy(partySize = value) } },
                    modifier = Modifier.padding(vertical = 10.dp).testTag("planAnswerPeople"),
                )
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PlanOverline("A note for $host, if you like")
            PlanTextArea(
                value = draft.note,
                onValue = { text -> onEdit { it.copy(note = text.take(NOTE_MAX)) } },
                placeholder = "Anything $host should know",
                label = "A note for $host, if you like",
            )
        }
        draft.error?.let { Text(text = it, style = PantopusTextStyle.small, color = PantopusColors.error) }
        PrimaryButton(
            title = "I'm in",
            onClick = onSend,
            isLoading = draft.sending,
            isEnabled = !draft.sending,
            modifier = Modifier.height(50.dp).testTag("planAnswerIn"),
        )
        PlanButtonPair(
            first = { slot ->
                GhostButton(
                    title = "Maybe",
                    onClick = onMaybe,
                    isEnabled = !draft.sending,
                    modifier = slot.heightIn(min = 50.dp).testTag("planAnswerMaybe"),
                )
            },
            second = { slot ->
                GhostButton(
                    title = "Can't make it",
                    onClick = onDecline,
                    isEnabled = !draft.sending,
                    modifier = slot.heightIn(min = 50.dp).testTag("planAnswerCant"),
                )
            },
        )
        Text(
            text = "$host sees your answer",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}
