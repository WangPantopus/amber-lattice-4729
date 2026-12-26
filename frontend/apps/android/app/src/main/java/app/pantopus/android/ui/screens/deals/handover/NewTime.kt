@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.handover

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.HandoverNowDto
import app.pantopus.android.data.api.models.deals.ItemChoices
import app.pantopus.android.data.api.models.deals.ItemLoadingDto
import app.pantopus.android.data.api.models.deals.ItemTermsDto
import app.pantopus.android.data.api.models.deals.ItemWayDto
import app.pantopus.android.data.api.models.deals.KeptOfferDto
import app.pantopus.android.data.api.models.deals.KeptWindowDto
import app.pantopus.android.data.api.models.deals.SuggestTimeDto
import app.pantopus.android.data.api.models.deals.SuggestedTimeDto
import app.pantopus.android.data.deals.HandoverStep
import app.pantopus.android.data.deals.HandoverWent
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.bid.zoned
import app.pantopus.android.ui.screens.deals.handle.hourWords
import app.pantopus.android.ui.screens.deals.items.ItemTermsDraft
import app.pantopus.android.ui.screens.deals.items.WhenFields
import app.pantopus.android.ui.screens.deals.items.clock
import app.pantopus.android.ui.screens.deals.items.nearDay
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/** The sheet that suggests one, and its step. */
internal const val TIME = "time"
private const val TIME_YES = "timeYes"
private const val TIME_NO = "timeNo"
private const val TIME_BACK = "timeBack"
private const val GO = "go"
private const val BACK = "back"
private val CARD = RoundedCornerShape(16.dp)

/** Another time that waits for a yes, over everything else on the page. The old one stands until then, and the card says so. */
@Composable
internal fun SuggestedTime(
    ui: HandoverUi,
    open: SuggestedTimeDto,
    online: Boolean,
    viewModel: HandoverViewModel,
) = DealGroup(Modifier.testTag("handover.suggested")) {
    val free = online && ui.busy == null && !ui.rests
    // What the seller corrected is looked at before anybody says yes to a time.
    val waits =
        when {
            ui.offer?.view?.outdated == null -> null
            ui.isSeller -> "${ui.otherFirst} looks at your correction first."
            else -> "The seller corrected something. Look at your offer again first."
        }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(CARD)
                .background(DealTone.Info.background)
                .border(1.dp, DealTone.Info.border, CARD)
                .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }
                .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(open.title, fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        Text(open.hours, fontSize = 21.sp, lineHeight = 27.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
        if (open.line.isNotBlank()) {
            Text(open.line, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appTextSecondary)
        }
    }
    open.yes?.let {
        CareButton(
            it,
            { viewModel.send(TIME_YES, HandoverStep.NewTime.Answer(open, yes = true)) },
            Modifier.fillMaxWidth().testTag("handover.time.yes"),
            kind = CareButtonKind.Filled,
            enabled = free && waits == null,
            busy = ui.busy == TIME_YES,
        )
        waits?.let { why -> DealNote(why, Modifier.fillMaxWidth(), align = TextAlign.Center) }
    }
    open.no?.let {
        CareButton(
            it,
            { viewModel.send(TIME_NO, HandoverStep.NewTime.Answer(open, yes = false)) },
            Modifier.fillMaxWidth().testTag("handover.time.no"),
            kind = CareButtonKind.Outlined,
            enabled = free,
            busy = ui.busy == TIME_NO,
        )
    }
    open.takeBack?.let {
        CareTextAction(
            it,
            { viewModel.send(TIME_BACK, HandoverStep.NewTime.TakeBack(open)) },
            Modifier.fillMaxWidth().testTag("handover.time.takeBack"),
            enabled = free,
        )
    }
}

/** The way to another time, or why there is none any more. */
@Composable
internal fun TimeWay(
    ui: HandoverUi,
    now: HandoverNowDto,
    free: Boolean,
    onOpen: () -> Unit,
) {
    val time = now.time ?: return
    time.suggest?.let { WaitingButton(it.label, onOpen, "handover.time", enabled = free, busy = ui.busy == TIME) }
    time.note?.let { DealNote(it, Modifier.testTag("handover.time.note")) }
}

/** The hours to choose from, as the offer form reads them. */
private class HoursToSuggest(
    suggest: SuggestTimeDto,
    override val timeZone: String?,
) : ItemChoices {
    override val ways = listOf(ItemWayDto(ItemTermsDto.PICKUP, "", hours = suggest.choices))
    override val loading: ItemLoadingDto? = null
    override val terms = ItemTermsDto(factsVersion = 0)
}

/** One of the seller's own hours or any other, as on the offer form. What was chosen stays when it can't be sent. */
@Composable
internal fun NewTimeSheet(
    suggest: SuggestTimeDto,
    ui: HandoverUi,
    free: Boolean,
    onClose: () -> Unit,
    onSend: (HandoverStep) -> Unit,
) {
    val window = ui.offer?.view?.terms?.window
    val choices = remember(suggest, window?.zone) { HoursToSuggest(suggest, window?.zone) }
    var kept by rememberSaveable { mutableStateOf(ItemTermsDraft().toJson()) }
    val draft = remember(kept) { ItemTermsDraft.fromJson(kept) ?: ItemTermsDraft() }
    val start = draft.start(choices)?.toInstant()?.toString()
    val end = draft.end(choices)?.toInstant()?.toString()
    val problem = draft.problem(choices, free = true, anyTime = false) ?: suggest.problem(draft, choices, window)
    val busy = ui.busy == TIME
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.Clock,
                tone = CareTone.Sky,
                title = suggest.title,
                primary = DecisionButton(suggest.send, GO, busy = busy, enabled = problem == null && free),
                quiet = listOf(DecisionButton("Not now", BACK, enabled = !busy)),
            ),
        onButton = {
            when {
                it.key != GO -> onClose()
                start != null && end != null -> onSend(HandoverStep.NewTime.Suggest(start, end))
            }
        },
        onClose = onClose,
        picture = {
            DealGroup(Modifier.testTag("handover.timeSheet")) {
                DealNote(suggest.line)
                WhenFields(
                    choices,
                    draft,
                    { if (!busy) kept = it.toJson() },
                    anyTime = false,
                    buyer = !ui.isSeller,
                    last = suggest.until.zoned(choices.clock)?.toLocalDate(),
                )
                // Nothing is wrong yet while it is only half chosen.
                val whole = start != null && end != null
                val said = ui.said?.takeIf { it.what == TIME }?.words
                when {
                    problem != null && whole -> DealProblem(problem, Modifier.testTag("handover.time.problem"))
                    said != null -> DealProblem(said, Modifier.testTag("handover.time.said"))
                }
            }
        },
    )
}

/** What the server would refuse, said before it is sent and in its words. */
private fun SuggestTimeDto.problem(
    draft: ItemTermsDraft,
    choices: ItemChoices,
    window: KeptWindowDto?,
): String? {
    val start = draft.start(choices) ?: return null
    val end = draft.end(choices) ?: return null
    val last = until.zoned(choices.clock)
    return when {
        from.zoned(choices.clock)?.isAfter(start) == true -> "That’s too soon. Choose a later one."
        last != null && end > last -> "It has to be over by ${nearDay(last)} at ${hourWords(last)}."
        window.isAt(start.toInstant().toString(), end.toInstant().toString()) -> "That’s the time you have already."
        else -> null
    }
}

private fun KeptWindowDto?.isAt(
    startsAt: String,
    endsAt: String,
): Boolean = this != null && start.isSame(startsAt) && end.isSame(endsAt)

private fun String?.isSame(other: String): Boolean = gigInstant(this).let { it != null && it == gigInstant(other) }

private fun KeptOfferDto.isAt(open: SuggestedTimeDto): Boolean = view?.terms?.window.isAt(open.startsAt, open.endsAt)

private val HandoverUi.otherFirst: String get() = other.replaceFirstChar { it.uppercase() }

/** Whether the sale as it is now has what this step was about: then only its answer got lost. */
internal fun HandoverStep.NewTime.stands(now: KeptOfferDto?): Boolean {
    if (now == null) return false
    val waiting = now.reservation?.now?.time?.open
    return when (this) {
        is HandoverStep.NewTime.Suggest ->
            now.view?.terms?.window.isAt(startsAt, endsAt) ||
                (waiting?.mine == true && waiting.startsAt.isSame(startsAt) && waiting.endsAt.isSame(endsAt))
        is HandoverStep.NewTime.Answer -> if (yes) now.isAt(open) else waiting?.id != open.id && !now.isAt(open)
        is HandoverStep.NewTime.TakeBack -> waiting?.id != open.id && !now.isAt(open)
    }
}

/**
 * It didn't happen and the page is another one: what came first, in the server's words where it said something. Nobody should
 * think that their tap set the time, and whoever wanted to take one back has to know that it counts now.
 */
internal fun HandoverStep.NewTime.missed(
    now: KeptOfferDto?,
    other: String,
    went: HandoverWent,
): String? {
    val them = other.replaceFirstChar { it.uppercase() }
    val said = (went as? HandoverWent.Refused)?.words
    return when (this) {
        is HandoverStep.NewTime.Suggest ->
            said ?: "$them suggested another time first.".takeIf { now?.reservation?.now?.time?.open?.mine == false }
        is HandoverStep.NewTime.Answer -> said ?: "That suggestion isn’t open any more."
        is HandoverStep.NewTime.TakeBack -> if (now?.isAt(open) == true) "$them said yes first. ${open.hours} counts now." else said
    }
}
