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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.away.AwayRowLinkDto
import app.pantopus.android.data.api.models.deals.DealBadgeDto
import app.pantopus.android.data.api.models.deals.RecapRowDto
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
import app.pantopus.android.ui.screens.deals.DealBadge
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
    /** A deal that waits for a decision of theirs, in the server's one word for it. */
    val badge: DealBadgeDto? = null,
    /** Pantopus is at it now, with something on record: "Working for you" (84). */
    val works: Boolean = false,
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
    /** The deal agent is on: what was done before today is a row at the end, "View earlier activity". */
    val deals: Boolean = false,
    /** "Your December", in the month after. */
    val recap: RecapRowDto? = null,
)

/** More that belongs on the page and draws itself (`deal_learning`): under "Coming up", and at the end of "Done today". */
class CareExtras(
    val afterComingUp: (@Composable () -> Unit)? = null,
    val afterDone: (@Composable () -> Unit)? = null,
)

/** What the page's rows do. */
class TakenCareActions(
    val onOpen: (CareRowUi) -> Unit,
    val onTurnOn: (CareRowUi) -> Unit,
    val onEarlier: () -> Unit,
    val onMemory: () -> Unit,
    val onOpenLink: (String) -> Unit = {},
)

@Composable
fun TakenCareList(
    ui: TakenCareUi,
    actions: TakenCareActions,
    extras: CareExtras = CareExtras(),
) {
    ui.updating?.let { UpdatingLine(it, turning = ui.online) }
    ui.paused?.let { CareNote(PantopusIcon.Pause, it, Modifier.testTag("takenCare.paused")) }
    val (working, coming) = ui.comingUp.partition { it.works }
    if (working.isNotEmpty()) CareSection("Working for you") { CareUiRows(working, actions, "takenCare.working") }
    if (coming.isNotEmpty()) CareSection("Coming up") { CareUiRows(coming, actions, "takenCare.comingUp") }
    extras.afterComingUp?.invoke()
    val earlierBeside = ui.hasEarlier && !ui.deals
    val anythingDone = ui.doneToday.isNotEmpty() || ui.doneProblem != null
    if (anythingDone || earlierBeside || extras.afterDone != null) {
        Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            CareSectionTitle(
                "Done today",
                action = "Earlier".takeIf { earlierBeside },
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
            extras.afterDone?.invoke()
        }
    }
    if (ui.off.isNotEmpty()) CareSection("Off") { CareUiRows(ui.off, actions, "takenCare.off") }
    MemoryRow(actions.onMemory)
    ui.recap?.let { RecapRow(it, actions.onOpenLink) }
    if (ui.hasEarlier && ui.deals) {
        CareTextAction("View earlier activity", actions.onEarlier, Modifier.fillMaxWidth().testTag("takenCare.earlier"))
    }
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
            below = row.badge?.let { { DealBadge(it) } },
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

/** What was completed in the month before: one quiet row, without a dot or a count. */
@Composable
internal fun RecapRow(
    row: RecapRowDto,
    onOpenLink: (String) -> Unit,
) {
    val link = row.link?.takeIf(DeepLinkRouter::canRoute) ?: return
    CareCard {
        CareRow(
            PantopusIcon.CalendarCheck,
            CareTone.Muted,
            row.title,
            null,
            { onOpenLink(link) },
            Modifier.testTag("takenCare.recap"),
            plainIcon = true,
        )
    }
}

/** The way to what falls in the days they are away, after everything else. */
@Composable
internal fun GoingAwayRow(
    row: AwayRowLinkDto,
    onOpenLink: (String) -> Unit,
) {
    val link = row.link?.takeIf(DeepLinkRouter::canRoute) ?: return
    CareCard {
        CareRow(
            PantopusIcon.Home,
            CareTone.Muted,
            row.title,
            row.line,
            { onOpenLink(link) },
            Modifier.testTag("takenCare.away"),
            plainIcon = true,
        )
    }
}

/** Jobs for a weekend that don't overlap, towards a target after costs (`deal_learning`). */
@Composable
internal fun PlanWeekendEntry(onOpen: () -> Unit) =
    CareCard {
        CareRow(
            PantopusIcon.CalendarDays,
            CareTone.Muted,
            "Plan my weekend",
            "Say how much you want to earn. I suggest jobs that don’t overlap.",
            onOpen,
            Modifier.testTag("takenCare.planWeekend"),
            plainIcon = true,
        )
    }

/** A search of their own that Pantopus could do for them, while `deal_agent` is on for items. */
@Composable
internal fun FindItemEntry(onOpen: () -> Unit) =
    CareCard {
        CareRow(
            PantopusIcon.Search,
            CareTone.Muted,
            "Find it for me",
            "Say what you’re looking for. You approve before anything is bought.",
            onOpen,
            Modifier.testTag("takenCare.findItem"),
            plainIcon = true,
        )
    }

/** The way to the one inbox of everything they sell. */
@Composable
internal fun SellingEntry(
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) = CareCard(modifier) {
    CareRow(
        PantopusIcon.Tag,
        CareTone.Muted,
        "What you sell",
        "Every offer in one place, also on your private matches.",
        onOpen,
        Modifier.testTag("takenCare.selling"),
        plainIcon = true,
    )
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
