@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.talk

import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.TalkRowDto
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.FutureDatePickerDialog
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSegments
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.BidForm
import app.pantopus.android.ui.screens.deals.bid.ExtrasSheet
import app.pantopus.android.ui.screens.deals.bid.cleanDollars
import app.pantopus.android.ui.screens.deals.bid.extrasWords
import app.pantopus.android.ui.screens.deals.handle.hourWords
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val GO = "go"
private const val BACK = "back"
private val DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)

/** The one sheet that is open over a page that can begin or go on with a discussion, if any. */
@Composable
internal fun TalkWriterSheets(
    writer: TalkWriter,
    online: Boolean,
    onPayouts: () -> Unit,
) {
    val ui by writer.ui.collectAsStateWithLifecycle()
    when (val writing = ui.writing) {
        null -> Unit
        is Writing.Offer ->
            when {
                ui.seen != null -> PreviewSheet(ui, writing, online, writer)
                ui.inExtras ->
                    ExtrasSheet(
                        offered = writing.form.extras,
                        form = BidForm(extras = ui.draft.extras),
                        total = ui.draft.cents?.let { it / 100.0 },
                        line = if (writing.poster) "An extra is part of the total you’d pay." else EXTRAS_OF_A_HELPER,
                        onSave = {
                            writer.change(ui.draft.copy(extras = it))
                            writer.extras(open = false)
                        },
                        onClose = { writer.extras(open = false) },
                    )
                else -> OfferSheet(ui, writing, online, writer, onPayouts)
            }
        is Writing.Ask -> AskSheet(ui, writing, online, writer)
        is Writing.Answer -> AnswerSheet(ui, writing, online, writer)
    }
}

private const val EXTRAS_OF_A_HELPER = "An extra is part of your total, so the poster always sees one price."

/** Why it can't go stands over the buttons, in sight. */
private fun WriterUi.warning(online: Boolean): DecisionFact? =
    (problem ?: DealWords.OFFLINE.takeIf { !online })?.let { DecisionFact(PantopusIcon.AlertCircle, it) }

/** "Your offer" (21A): the total, the time, who does and brings what, and listed extras. Nothing is sent from here. */
@Composable
private fun OfferSheet(
    ui: WriterUi,
    writing: Writing.Offer,
    online: Boolean,
    writer: TalkWriter,
    onPayouts: () -> Unit,
) {
    val draft = ui.draft
    val form = writing.form
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.Pencil,
                tone = CareTone.Sky,
                title = writing.title,
                subtitle = "This is for discussion. Nothing is booked.",
                warning = ui.warning(online),
                primary = DecisionButton("See what changes", GO, busy = ui.working, enabled = !ui.working && online && draft.cents != null),
                quiet = listOf(DecisionButton("Not now", BACK, enabled = !ui.working)),
            ),
        onButton = { if (it.key == GO) writer.look() else writer.close() },
        onClose = writer::close,
        takesKeyboard = true,
        picture = {
            DealGroup {
                writing.table?.let { DealRowsCard(Modifier.testTag("offer.table"), listOf({ DealRow(writing.tableIs, it) })) }
                DealLabel("Your offer")
                DealRowsCard(
                    rows =
                        listOf({
                            DealNumberRow(
                                "Total, with extras",
                                draft.total,
                                { writer.change(draft.copy(total = cleanDollars(it))) },
                                before = "$",
                                placeholder = "$",
                                decimal = true,
                                tag = "offer.total",
                            )
                        }),
                )
                DealLabel("When", Modifier.padding(top = 4.dp))
                TimeRows(draft, form.taskWindow, asksLength = true) { writer.change(it) }
                if (form.rows.isNotEmpty()) {
                    DealLabel("What’s included", Modifier.padding(top = 4.dp))
                    AnswerRows(
                        form.rows,
                        draft.answers,
                    ) { key, answer -> writer.change(draft.copy(answers = draft.answers + (key to answer))) }
                }
                if (form.extras.isNotEmpty()) {
                    DealRowsCard(
                        rows =
                            listOf({
                                DealRow(
                                    "Extras",
                                    extrasWords(form.extras, BidForm(extras = draft.extras)),
                                    Modifier.testTag("offer.extras"),
                                    onClick = { writer.extras(open = true) },
                                )
                            }),
                    )
                }
                if (ui.payouts) DealNoteAction(null, "Set up how you get paid", onPayouts)
            }
        },
    )
}

/** What the offer says and comes to, in the server's words (21B): this exactly is what "Send $80 to Alex" sends. */
@Composable
private fun PreviewSheet(
    ui: WriterUi,
    writing: Writing.Offer,
    online: Boolean,
    writer: TalkWriter,
) {
    val preview = ui.seen?.preview ?: return
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.Pencil,
                tone = CareTone.Sky,
                title = preview.title,
                warning = ui.warning(online),
                primary = DecisionButton(preview.button, GO, busy = ui.working, enabled = !ui.working && online),
                quiet = listOf(DecisionButton("Edit offer", BACK, enabled = !ui.working)),
            ),
        onButton = { if (it.key == GO) writer.send() else writer.edit() },
        onClose = writer::close,
        picture = {
            DealGroup {
                OfferCard("You, for discussion", preview.offer, Modifier.testTag("offer.card"))
                ClockNote(writing.form.taskWindow.zone.id)
                preview.money?.let { TalkMoney(it) }
                preview.turnsLine?.let { DealNote(it, Modifier.testTag("offer.turns")) }
                preview.note?.let { DealNote(it) }
            }
        },
    )
}

/** "What should Sam tell you?" (22A): everything open is ticked at first. */
@Composable
private fun AskSheet(
    ui: WriterUi,
    writing: Writing.Ask,
    online: Boolean,
    writer: TalkWriter,
) {
    val asks = writing.items.any { it.id !in ui.left }
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.HelpCircle,
                tone = CareTone.Sky,
                title = "What should ${writing.name} tell you?",
                subtitle = writing.line,
                warning = ui.warning(online),
                primary = DecisionButton("Send question", GO, busy = ui.working, enabled = !ui.working && online && asks),
                quiet = listOf(DecisionButton("Not now", BACK, enabled = !ui.working)),
            ),
        onButton = { if (it.key == GO) writer.send() else writer.close() },
        onClose = writer::close,
        picture = {
            DealGroup {
                writing.items.forEach { item ->
                    DealChoice(
                        item.label,
                        null,
                        chosen = item.id !in ui.left,
                        onChoose = { writer.toggle(item.id) },
                        modifier = Modifier.testTag("ask.${item.id}"),
                        kind = ChoiceKind.Toggle,
                        enabled = !ui.working,
                    )
                }
                DealCard(
                    "${writing.name} gets one short question",
                    "It has only what you tick here. You can ask once.",
                    tone = DealTone.Info,
                )
            }
        },
    )
}

/** The answer to a question (22B). It completes the offer, and isn't a new one. */
@Composable
private fun AnswerSheet(
    ui: WriterUi,
    writing: Writing.Answer,
    online: Boolean,
    writer: TalkWriter,
) {
    val draft = ui.draft
    val question = writing.question
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.HelpCircle,
                tone = CareTone.Sky,
                title = question.line,
                warning = ui.warning(online),
                primary = DecisionButton("Send answer", GO, busy = ui.working, enabled = !ui.working && online),
                quiet = listOf(DecisionButton("Not now", BACK, enabled = !ui.working)),
            ),
        onButton = { if (it.key == GO) writer.send() else writer.close() },
        onClose = writer::close,
        picture = {
            DealGroup {
                if (question.rows.isNotEmpty()) {
                    AnswerRows(
                        question.rows,
                        draft.answers,
                    ) { key, answer -> writer.change(draft.copy(answers = draft.answers + (key to answer))) }
                }
                if (question.asksTime || question.asksLength) {
                    DealLabel(if (question.asksTime) "When" else "How long", Modifier.padding(top = 4.dp))
                    TimeRows(draft, writing.window, question.asksLength, asksTime = question.asksTime) { writer.change(it) }
                }
                DealCard("Your ${writing.price} stays as it is", "An answer isn’t a new offer.", tone = DealTone.Info)
            }
        },
    )
}

/** One row for each thing the task asks for, with its choices under it. */
@Composable
private fun AnswerRows(
    rows: List<TalkRowDto>,
    answers: Map<String, String>,
    onAnswer: (key: String, answer: String) -> Unit,
) = DealRowsCard(
    rows =
        rows.map { row ->
            {
                DealGroup(Modifier.padding(horizontal = 12.dp, vertical = 11.dp)) {
                    Text(row.label, fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appText)
                    DealSegments(
                        row.choices.map { it.answer to it.label },
                        answers[row.key].orEmpty(),
                        { onAnswer(row.key, it) },
                        tag = "offer.${row.key}",
                    )
                }
            }
        },
)

/** Which part of a time is being chosen. */
private enum class Part { Day, From, To, Length }

/** The day, from when and until when, each its own row; without a time, how long it takes. */
@Composable
@Suppress("CyclomaticComplexMethod") // One row for each part, and what opens from it.
private fun TimeRows(
    draft: OfferDraft,
    window: TaskWindow,
    asksLength: Boolean,
    asksTime: Boolean = true,
    onChange: (OfferDraft) -> Unit,
) {
    var picking by rememberSaveable { mutableStateOf<Part?>(null) }
    val time = draft.time
    val day = window.onlyDay ?: time.day
    val timed = asksTime && (time.from != null || time.to != null)
    val clock = { at: LocalTime? -> at?.let { hourWords((day ?: LocalDate.now()).atTime(it).atZone(window.zone)) } ?: "Choose" }
    val open = { part: Part -> { picking = part.takeUnless { it == picking } } }
    DealRowsCard(
        rows =
            listOfNotNull(
                asksTime.takeIf { it }?.let {
                    {
                        // Only a task that spans days has a day to choose.
                        DealRow(
                            "Day",
                            day?.format(DAY) ?: "Choose",
                            Modifier.testTag("offer.day"),
                            onClick = open(Part.Day).takeIf { window.onlyDay == null },
                        )
                    }
                },
                asksTime.takeIf { it }?.let {
                    {
                        DealRow(
                            "From",
                            clock(time.from),
                            Modifier.testTag("offer.from"),
                            onClick = open(Part.From),
                        )
                    }
                },
                asksTime.takeIf { it }?.let { { DealRow("To", clock(time.to), Modifier.testTag("offer.to"), onClick = open(Part.To)) } },
                (asksLength && !timed).takeIf { it }?.let {
                    {
                        DealRow(
                            if (asksTime) "Or how long" else "It takes",
                            draft.minutes?.let(::lengthWords) ?: "Not said",
                            Modifier.testTag("offer.length"),
                            onClick = open(Part.Length),
                        )
                    }
                },
            ),
    )
    if (picking == Part.Length) {
        DealGroup {
            lengthChoices(draft.minutes).forEach { (minutes, label) ->
                DealChoice(label, null, minutes == draft.minutes, {
                    onChange(draft.copy(minutes = minutes))
                    picking = null
                }, Modifier.testTag("offer.length.$minutes"))
            }
        }
    }
    window.words?.takeIf { asksTime }?.let { DealNote("The task is $it.", Modifier.testTag("offer.window")) }
    if (asksTime) ClockNote(window.zone.id)
    val first = ZonedDateTime.now(window.zone).plusDays(1).toLocalDate()
    val opens = window.opens?.toLocalTime() ?: NINE
    when (picking) {
        Part.Day ->
            FutureDatePickerDialog(day ?: window.opens?.toLocalDate() ?: first, {
                onChange(draft.copy(time = time.copy(day = it)))
                picking = null
            }, { picking = null }, confirmLabel = "Done")
        Part.From ->
            TimeOnlyPickerDialog(time.from ?: opens, {
                onChange(draft.copy(time = time.startingAt(it, draft.minutes)))
                picking = null
            }, { picking = null })
        Part.To ->
            TimeOnlyPickerDialog(time.to ?: opens.plusHours(1), {
                onChange(draft.copy(time = time.copy(to = it)))
                picking = null
            }, { picking = null })
        Part.Length, null -> Unit
    }
}

private val NINE = LocalTime.of(9, 0)
