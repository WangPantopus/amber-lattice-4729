@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.settings.rules

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareButtons
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareSectionTitle
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.place.today.UpdatingLine
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/** One row: what it is, and what happens next or happened. */
data class CareRowUi(
    val id: String,
    val icon: PantopusIcon,
    val tone: CareTone,
    val title: String,
    val words: String?,
    /** Opens something: its own page, or the plan or chat it is about. */
    val opens: Boolean = true,
    /** "Turn on", in Off. */
    val action: String? = null,
    val busy: Boolean = false,
    /** Everything is paused, this with it. */
    val muted: Boolean = false,
    /** How often it comes round: "Weekdays". */
    val note: String? = null,
)

/** The whole page (founder, 2026-12-24): one list, no tabs. */
data class TakenCareUi(
    /** Null while something runs: what has stopped, and what goes on. */
    val paused: String?,
    val comingUp: List<CareRowUi>,
    val doneToday: List<CareRowUi>,
    /** What was done couldn't be read: said in place of the list. */
    val doneProblem: String?,
    /** Something was done before today: "Earlier" opens it. */
    val hasEarlier: Boolean,
    val off: List<CareRowUi>,
    /** "Updating. This is from 6:58 AM.", while a slow refresh runs. */
    val updating: String? = null,
    val online: Boolean = true,
)

/** What the page's rows do. */
class TakenCareActions(
    val onOpen: (CareRowUi) -> Unit,
    val onTurnOn: (CareRowUi) -> Unit,
    val onEarlier: () -> Unit,
    val onMemory: () -> Unit,
)

@Composable
fun TakenCareList(
    ui: TakenCareUi,
    actions: TakenCareActions,
) {
    ui.updating?.let { UpdatingLine(it, turning = ui.online) }
    ui.paused?.let { CareNote(PantopusIcon.Pause, it, Modifier.testTag("takenCare.paused")) }
    if (ui.comingUp.isNotEmpty()) {
        CareSection("Coming up") { CareUiRows(ui.comingUp, actions, "takenCare.comingUp") }
    }
    if (ui.doneToday.isNotEmpty() || ui.hasEarlier || ui.doneProblem != null) {
        Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            CareSectionTitle(
                "Done today",
                action = "Earlier".takeIf { ui.hasEarlier },
                actionTag = "takenCare.earlier",
                onAction = actions.onEarlier,
            )
            if (ui.doneToday.isEmpty()) {
                Text(
                    ui.doneProblem ?: "Nothing yet today",
                    fontSize = 15.sp,
                    lineHeight = 20.sp,
                    color = PantopusColors.appTextSecondary,
                    modifier = Modifier.padding(horizontal = 2.dp),
                )
            } else {
                CareUiRows(ui.doneToday, actions, "takenCare.done")
            }
        }
    }
    if (ui.off.isNotEmpty()) CareSection("Off") { CareUiRows(ui.off, actions, "takenCare.off") }
    MemoryRow(actions.onMemory)
}

@Composable
private fun CareSection(
    title: String,
    rows: @Composable () -> Unit,
) {
    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        CareSectionTitle(title)
        rows()
    }
}

@Composable
fun CareUiRows(
    rows: List<CareRowUi>,
    actions: TakenCareActions,
    tag: String,
) {
    CareRows(rows, Modifier.testTag(tag)) { row ->
        CareRow(
            icon = row.icon,
            tone = if (row.muted) CareTone.Muted else row.tone,
            title = row.title,
            subtitle = row.words,
            onClick = if (row.opens) ({ actions.onOpen(row) }) else null,
            modifier = Modifier.testTag("takenCare.row"),
            note = row.note,
            muted = row.muted,
            trailingBelow = (row.action?.length ?: 0) > SHORT_LABEL,
            trailing =
                row.action?.let { label ->
                    { CareTextAction(label, { actions.onTurnOn(row) }, Modifier.testTag("takenCare.turnOn"), enabled = !row.busy) }
                },
        )
    }
}

/** A label up to this long fits beside another button, or beside a row's words. */
private const val SHORT_LABEL = 14

/** What Pantopus remembers, as it is, one quiet row away. */
@Composable
fun MemoryRow(onOpen: () -> Unit) {
    CareCard {
        CareRow(
            PantopusIcon.Bookmark,
            CareTone.Muted,
            "What Pantopus remembers",
            null,
            onOpen,
            Modifier.testTag("takenCare.memory"),
            plainIcon = true,
        )
    }
}

/** The page's shape on its first opening. */
@Composable
fun TakenCarePlaceholder() {
    CareSection("Coming up") { CareRowsPlaceholder(rows = 4) }
    CareSection("Done today") { CareRowsPlaceholder(rows = 2) }
}

/** One thing's own page: its sentence, what happens next, its controls and what happened lately. */
data class CareThingUi(
    val title: String,
    /** What it does, in one plain sentence. */
    val sentence: String,
    /** "Next: this Saturday at 10:30 AM", or why it is off. */
    val nextTitle: String?,
    val nextWords: String?,
    val controls: List<CareControlUi>,
    val lately: List<CareRowUi>,
)

data class CareControlUi(
    val key: String,
    val label: String,
    val filled: Boolean = false,
    /** Takes the thing away: said in red. */
    val destructive: Boolean = false,
    val busy: Boolean = false,
    val enabled: Boolean = true,
)

@Composable
fun CareThingContent(
    ui: CareThingUi,
    onControl: (CareControlUi) -> Unit,
    onOpenRun: (CareRowUi) -> Unit,
) {
    CareCard(Modifier.testTag("careThing.sentence")) {
        Text(
            ui.sentence,
            fontSize = 21.sp,
            lineHeight = 31.sp,
            letterSpacing = (-0.3).sp,
            color = PantopusColors.appText,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 18.dp),
        )
    }
    if (ui.nextTitle != null || ui.nextWords != null) {
        CareCard(Modifier.testTag("careThing.next")) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(16.dp).semantics(mergeDescendants = true) {},
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                ui.nextTitle?.let {
                    Text(it, fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
                }
                ui.nextWords?.let { Text(it, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appTextSecondary) }
            }
        }
    }
    // Short ones side by side; a long one takes a line of its own under them, so none is squeezed.
    val (short, long) = ui.controls.partition { it.label.length <= SHORT_LABEL }
    (short.chunked(2) + long.map { listOf(it) }).takeIf { it.isNotEmpty() }?.let { lines ->
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            lines.forEach { line ->
                CareButtons(
                    line.map { control ->
                        { place ->
                            CareButton(
                                control.label,
                                { onControl(control) },
                                place.testTag("careThing.${control.key}"),
                                kind =
                                    when {
                                        control.destructive -> CareButtonKind.Destructive
                                        control.filled -> CareButtonKind.Filled
                                        else -> CareButtonKind.Outlined
                                    },
                                enabled = control.enabled,
                                busy = control.busy,
                            )
                        }
                    },
                )
            }
        }
    }
    if (ui.lately.isNotEmpty()) {
        CareSection("Lately") {
            CareRows(ui.lately, Modifier.testTag("careThing.lately"), startsAtWords = false) { run -> LatelyRow(run, onOpenRun) }
        }
    }
}

/** A run has no picture: when, and what came of it. */
@Composable
private fun LatelyRow(
    run: CareRowUi,
    onOpen: (CareRowUi) -> Unit,
) {
    CareRow(
        icon = null,
        tone = run.tone,
        title = run.title,
        subtitle = run.words,
        onClick = if (run.opens) ({ onOpen(run) }) else null,
        modifier = Modifier.testTag("careThing.run"),
    )
}

/** Made-up content, for the previews only. */
private val PREVIEW =
    TakenCareUi(
        paused = null,
        comingUp =
            listOf(
                CareRowUi("1", PantopusIcon.Trash2, CareTone.Home, "Pickup reminder for Sam", "The evening before Thursday's pickup"),
                CareRowUi("2", PantopusIcon.Clock, CareTone.Sky, "Check back on the gutter quote", "Thursday at 9:00 AM"),
                CareRowUi("3", PantopusIcon.Users, CareTone.Sky, "Saturday walk", "Posts again Saturday at 10:30 AM"),
                CareRowUi("4", PantopusIcon.Flag, CareTone.Home, "Pickleball near you", "Whenever one is posted"),
            ),
        doneProblem = null,
        doneToday = listOf(CareRowUi("5", PantopusIcon.Clock, CareTone.Sky, "Checked on the car service", "You got a reminder at 9:00 AM")),
        hasEarlier = true,
        off =
            listOf(
                CareRowUi(
                    "6",
                    PantopusIcon.Pause,
                    CareTone.Muted,
                    "Sunday potluck",
                    "Stopped: nobody joined two weeks in a row",
                    action = "Turn on",
                ),
            ),
    )

@Preview(showBackground = true, widthDp = 412, heightDp = 915)
@Preview(showBackground = true, widthDp = 412, heightDp = 1600, fontScale = 2f)
@Composable
private fun TakenCarePreview() {
    CarePage("Taken care of", onBack = {}, action = { PauseAllButton("Pause all", {}, it) }) {
        TakenCareList(PREVIEW, TakenCareActions({}, {}, {}, {}))
    }
}

@Preview(showBackground = true, widthDp = 412, heightDp = 915)
@Composable
private fun CareThingPreview() {
    CarePage("Saturday walk", onBack = {}) {
        CareThingContent(
            CareThingUi(
                title = "Saturday walk",
                sentence = "Post “Saturday walk” again every Saturday, 9:00 to 10:30 AM, at Riverfront Park, until May 22.",
                nextTitle = "Next: this Saturday at 10:30 AM",
                nextWords = "Once this week's walk has ended, next week's goes up. People nearby will see it.",
                controls = listOf(CareControlUi("pause", "Pause"), CareControlUi("delete", "Delete")),
                lately = listOf(CareRowUi("r1", PantopusIcon.Users, CareTone.Sky, "February 27", "Posted · 6 came")),
            ),
            onControl = {},
            onOpenRun = {},
        )
    }
}
