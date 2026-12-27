@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals.learning

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.WeekendJobDto
import app.pantopus.android.data.api.models.deals.WeekendScheduleDto
import app.pantopus.android.data.api.models.deals.WeekendSumsDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/** How each state of a job looks. None is ever drawn as another. */
private enum class JobLook(
    val wire: String,
    /** Under a job's name in the breakdown. */
    val says: String,
    val ink: Color,
    val fill: Color,
    val edge: Color,
    /** A broken outline: it is only suggested. */
    val open: Boolean = false,
    val booked: Boolean = true,
) {
    Paid("paid", "Paid", PantopusColors.success, PantopusColors.successBg, PantopusColors.successLight),
    Done("done", "Done, not paid yet", PantopusColors.success, PantopusColors.appSurface, PantopusColors.appBorder),
    Booked("booked", "Booked", PantopusColors.success, PantopusColors.appSurface, PantopusColors.appBorder),
    Waiting(
        "waiting",
        "Not booked. Your bid is waiting",
        PantopusColors.primary700,
        PantopusColors.appSurface,
        PantopusColors.appBorder,
        booked = false,
    ),
    Suggested(
        "suggested",
        "Not booked. A suggestion",
        PantopusColors.primary700,
        Color.Transparent,
        PantopusColors.appBorderStrong,
        open = true,
        booked = false,
    ),
    Problem("problem", "Not counted", PantopusColors.warning, PantopusColors.warningBg, PantopusColors.warmAmberBorder),
    ;

    companion object {
        /** A state this build doesn't know is at least not booked. */
        fun of(state: String): JobLook = entries.firstOrNull { it.wire == state } ?: Waiting
    }
}

private const val ALL = "all"
private const val GO = "go"

/**
 * "Weekend schedule" (10B, drawings 74B to 75; docs/product/deal-agent/10-learning-contract.md, section 9). The sums, the words and the
 * states are the server's: nothing is added up here. A job opens what it leaves; what is only suggested has a broken outline.
 */
@Composable
fun WeekendSchedule(
    schedule: WeekendScheduleDto,
    /** "PLANNING YOUR WEEKEND" */
    status: String?,
    onOpenLink: (String) -> Unit,
) {
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    val sums = schedule.breakdown.jobs
    DealGroup(Modifier.testTag("schedule")) {
        status?.let { DealLabel(it.lowercase().replaceFirstChar { c -> c.uppercase() }, Modifier.testTag("deal.status")) }
        DealHeading(schedule.title, Modifier.testTag("schedule.title"))
        DealRows(schedule.money, Modifier.testTag("schedule.money"))
        if (schedule.hasStopped) {
            DealCard(schedule.line, null, Modifier.testTag("schedule.line"), tone = DealTone.Good)
        } else {
            Text(
                schedule.line,
                fontSize = 16.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                modifier = Modifier.padding(horizontal = 2.dp).testTag("schedule.line"),
            )
        }
    }
    schedule.days.forEach { day ->
        DealGroup(Modifier.testTag("schedule.${day.day}")) {
            DealLabel(day.day)
            day.rows.forEach { job ->
                val known = sums.any { it.gigId == job.gigId }
                JobCard(
                    job,
                    onClick =
                        when {
                            known -> ({ open = job.gigId })
                            job.link != null -> ({ onOpenLink(job.link.orEmpty()) })
                            else -> null
                        },
                )
            }
            day.gapLine?.let { DealNote(it) }
        }
    }
    DealGroup {
        DealNote(schedule.note, Modifier.testTag("schedule.note"))
        schedule.button?.let { button ->
            CareButton(
                button.label,
                { onOpenLink(button.link) },
                Modifier.fillMaxWidth().testTag("schedule.go"),
                kind = CareButtonKind.Filled,
            )
        }
        if (sums.isNotEmpty()) {
            CareTextAction(
                "See earnings breakdown",
                { open = ALL },
                Modifier.fillMaxWidth().testTag("schedule.breakdown"),
            )
        }
    }
    val shown = sums.filter { open == ALL || it.gigId == open }
    if (open != null && shown.isNotEmpty()) {
        Breakdown(schedule, shown, one = open != ALL, onOpenLink = onOpenLink) { open = null }
    }
}

@Composable
private fun JobCard(
    job: WeekendJobDto,
    onClick: (() -> Unit)?,
) {
    val look = JobLook.of(job.state)
    // The server's line says the state; that nothing is booked yet is seen by its outline alone.
    val said = listOfNotNull(job.timeLine, job.title, "Not booked".takeIf { !look.booked }, job.line).joinToString(". ")
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(CARD)
                .background(look.fill)
                .outlined(look)
                .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
                .semantics(mergeDescendants = true) { contentDescription = said }
                .heightIn(min = 56.dp)
                .padding(horizontal = 14.dp, vertical = 11.dp)
                .testTag("schedule.job.${job.state}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(modifier = Modifier.weight(1f).clearAndSetSemantics {}, verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(
                "${job.timeLine} · ${job.title}",
                fontSize = 16.sp,
                lineHeight = 21.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
            )
            Text(job.line, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = look.ink)
        }
        if (onClick != null) PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
    }
}

private val CARD = RoundedCornerShape(14.dp)

private fun Modifier.outlined(look: JobLook): Modifier =
    drawBehind {
        val width = (if (look.open) 1.5.dp else 1.dp).toPx()
        val radius = 14.dp.toPx()
        val dashes = if (look.open) PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx())) else null
        drawRoundRect(
            color = look.edge,
            topLeft = Offset(width / 2, width / 2),
            size = Size(size.width - width, size.height - width),
            cornerRadius = CornerRadius(radius, radius),
            style = Stroke(width = width, pathEffect = dashes),
        )
    }

/** What a job leaves, line by line in the server's numbers: one of them, or all. */
@Composable
private fun Breakdown(
    schedule: WeekendScheduleDto,
    jobs: List<WeekendSumsDto>,
    one: Boolean,
    onOpenLink: (String) -> Unit,
    onClose: () -> Unit,
) {
    val row = schedule.days.flatMap { it.rows }.firstOrNull { one && it.gigId == jobs.first().gigId }
    val button = schedule.button?.takeIf { it.link == row?.link }
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.CalendarClock,
                tone = CareTone.Sky,
                title = schedule.breakdown.title,
                smallPrint = "Each job needs your own yes.".takeIf { row != null && JobLook.of(row.state) == JobLook.Suggested },
                primary = button?.let { DecisionButton(it.label, GO) },
                outlined = DecisionButton("See the task", GO).takeIf { button == null && row?.link != null },
                quiet = listOf(DecisionButton("Close", "close")),
            ),
        onButton = { pressed ->
            onClose()
            if (pressed.key == GO) row?.link?.let(onOpenLink)
        },
        onClose = onClose,
        picture = {
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                jobs.forEach { job ->
                    DealGroup(Modifier.testTag("breakdown.${job.state}")) {
                        Text(job.title, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
                        DealNote(JobLook.of(job.state).says)
                        DealRows(job.rows)
                    }
                }
            }
        },
    )
}
