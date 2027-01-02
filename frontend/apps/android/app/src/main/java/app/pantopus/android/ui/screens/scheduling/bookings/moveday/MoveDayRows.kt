package app.pantopus.android.ui.screens.scheduling.bookings.moveday

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.scheduling.DayVisitDto
import app.pantopus.android.data.api.models.scheduling.SuggestedTimeDto
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.scheduling.bookings.dialable
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** The title over the day's visits, and a way beside it. */
@Composable
internal fun MoveDayHeading(
    title: String,
    beside: @Composable () -> Unit,
) = Row(
    modifier = Modifier.fillMaxWidth(),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
) {
    Text(
        title,
        fontSize = 16.sp,
        lineHeight = 21.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appText,
        modifier = Modifier.weight(1f).semantics { heading() },
    )
    beside()
}

/** One line of a list with dots. */
@Composable
internal fun MoveDayPoint(text: String) =
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        RowLine("•")
        RowLine(text)
    }

/** Who still has to answer, and that nothing is canceled by itself. */
@Composable
internal fun WaitingCard(waiting: List<DayVisitDto>) {
    val one = waiting.singleOrNull()
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.warningBg)
                .border(1.dp, PantopusColors.warningLight, shape)
                .padding(Spacing.s4)
                .semantics(mergeDescendants = true) {}
                .testTag("moveDay.waiting"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        RowTitle(one?.let { "${it.customer} hasn’t answered." } ?: "${waiting.size} customers haven’t answered.")
        RowLine(
            "${if (one == null) "Their visits stay" else "The visit stays"} at the old time until they say yes. " +
                "Nothing is canceled by itself, so call or write if you can’t come.",
        )
    }
}

// ─── A visit of the day ───────────────────────────────────────────────────────

internal class DayVisitActions(
    val toggle: () -> Unit,
    val sendAgain: () -> Unit,
    val open: () -> Unit,
)

@Composable
internal fun DayVisitRow(
    visit: DayVisitDto,
    picked: Boolean,
    /** Why its customer wasn't asked just now. */
    why: String?,
    enabled: Boolean,
    does: DayVisitActions,
) {
    val words = visit.asked?.let { AskedNewTimeWords.of(it, visit.startAt) }
    val tap =
        if (visit.canAsk) {
            Modifier.toggleable(value = picked, enabled = enabled, role = Role.Checkbox, onValueChange = { does.toggle() })
        } else {
            Modifier.semantics(mergeDescendants = true) {}
        }
    Column(modifier = Modifier.fillMaxWidth().testTag("moveDay.visit.${visit.id}")) {
        Row(
            modifier = tap.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = Spacing.s4, vertical = Spacing.s3),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            PickBox(picked, shown = visit.canAsk)
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                TitleAndPill("${VisitTime.time(visit.dayStartAt)}, ${visit.customer}", words)
                if (visit.what.isNotEmpty()) RowLine(visit.what)
                if (words != null) {
                    RowLine(words.line)
                } else if (!visit.canAsk) {
                    RowLine(if (visit.status == "pending") "Waiting for your yes. Answer the request first." else "This visit has started.")
                }
                why?.let { RowLine(it, PantopusColors.error, live = true) }
            }
        }
        // Something for the business to do about it.
        if (why != null || visit.asked?.state in TO_REACH) Ways(visit, enabled, does)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TitleAndPill(
    title: String,
    words: AskedNewTimeWords?,
) = FlowRow(
    modifier = Modifier.fillMaxWidth(),
    horizontalArrangement = Arrangement.SpaceBetween,
    verticalArrangement = Arrangement.spacedBy(Spacing.s1),
) {
    RowTitle(title, Modifier.padding(end = Spacing.s2))
    words?.let {
        Text(
            it.label,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = it.tone.ink,
            modifier =
                Modifier
                    .clip(CircleShape)
                    .background(it.tone.fill)
                    .padding(horizontal = Spacing.s2, vertical = Spacing.s1),
        )
    }
}

/** Checked or not; only its room where the visit can't be asked about. */
@Composable
private fun PickBox(
    picked: Boolean,
    shown: Boolean,
) {
    val shape = RoundedCornerShape(Radii.sm)
    val look =
        when {
            !shown -> Modifier
            picked -> Modifier.background(PantopusColors.primary600, shape)
            else -> Modifier.border(1.5.dp, PantopusColors.appTextMuted, shape)
        }
    Box(modifier = Modifier.size(BOX).then(look), contentAlignment = Alignment.Center) {
        if (shown && picked) {
            PantopusIconImage(
                PantopusIcon.Check,
                contentDescription = null,
                size = 14.dp,
                strokeWidth = 3f,
                tint = PantopusColors.appTextInverse,
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Ways(
    visit: DayVisitDto,
    enabled: Boolean,
    does: DayVisitActions,
) {
    val context = LocalContext.current
    FlowRow(
        modifier = Modifier.fillMaxWidth().padding(start = Spacing.s4 + BOX + Spacing.s2, end = Spacing.s4),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        if (visit.asked?.state == "not_told") CareTextAction("Send again", does.sendAgain, enabled = enabled)
        visit.phone?.let(::dialable)?.let { number ->
            CareTextAction(
                "Call ${visit.customer}",
                // A device with no phone does nothing.
                { runCatching { context.startActivity(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number, null))) } },
                enabled = enabled,
            )
        }
        CareTextAction("Open the visit", does.open, enabled = enabled)
    }
}

// ─── A visit with its new time ────────────────────────────────────────────────

internal class NewTimeActions(
    val change: () -> Unit,
    val leaveOut: () -> Unit,
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun NewTimeRow(
    visit: DayVisitDto,
    time: SuggestedTimeDto?,
    /** Who has this time too. */
    clash: DayVisitDto?,
    asking: Boolean,
    enabled: Boolean,
    does: NewTimeActions,
) = Row(
    modifier =
        Modifier
            .fillMaxWidth()
            .padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3)
            .testTag("moveDay.time.${visit.id}"),
    horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
) {
    Box(
        modifier = Modifier.size(36.dp).background(PantopusColors.primary50, RoundedCornerShape(Radii.md)),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(PantopusIcon.CalendarClock, contentDescription = null, size = 18.dp, tint = PantopusColors.primary600)
    }
    Column(modifier = Modifier.weight(1f)) {
        Column(
            modifier = Modifier.semantics(mergeDescendants = true) {},
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            RowTitle(visit.customer)
            if (visit.what.isNotEmpty()) RowLine(visit.what)
            RowLine("Now ${VisitTime.dayTime(visit.startAt)}")
            val start = time?.newStartAt
            if (start != null) {
                RowTitle("New ${VisitTime.dayTime(start)}")
            } else {
                time?.reason?.let { RowLine(it, PantopusColors.error) }
            }
            clash?.let { RowLine("${it.customer} has this time too. Pick another for one of them.", PantopusColors.warning, live = true) }
            if (asking) RowLine("Asking…", live = true)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            if (time?.canAsk == true) {
                CareTextAction(
                    if (time.newStartAt == null) "Pick" else "Change",
                    does.change,
                    enabled = enabled,
                    saidAs = "Change ${visit.customer}’s new time",
                )
            }
            CareTextAction("Leave out", does.leaveOut, enabled = enabled, saidAs = "Leave ${visit.customer} out")
        }
    }
}

// ─── Words ────────────────────────────────────────────────────────────────────

@Composable
private fun RowTitle(
    text: String,
    modifier: Modifier = Modifier,
) = Text(
    text,
    fontSize = 15.sp,
    lineHeight = 20.sp,
    fontWeight = FontWeight.SemiBold,
    color = PantopusColors.appText,
    modifier = modifier,
)

@Composable
private fun RowLine(
    text: String,
    tint: Color = PantopusColors.appTextSecondary,
    /** It came while the page was open. */
    live: Boolean = false,
) = Text(
    text,
    fontSize = 14.sp,
    lineHeight = 20.sp,
    color = tint,
    modifier = if (live) Modifier.semantics { liveRegion = LiveRegionMode.Polite } else Modifier,
)

private val AskedTone.ink: Color
    get() =
        when (this) {
            AskedTone.Waiting -> PantopusColors.warning
            AskedTone.Good -> PantopusColors.success
            AskedTone.Quiet -> PantopusColors.appTextStrong
            AskedTone.Problem -> PantopusColors.error
        }

private val AskedTone.fill: Color
    get() =
        when (this) {
            AskedTone.Waiting -> PantopusColors.warningBg
            AskedTone.Good -> PantopusColors.successBg
            AskedTone.Quiet -> PantopusColors.appSurfaceSunken
            AskedTone.Problem -> PantopusColors.errorBg
        }

private val BOX = 22.dp
private val TO_REACH = setOf("asked", "not_told", "taken", "unanswered", "kept")
