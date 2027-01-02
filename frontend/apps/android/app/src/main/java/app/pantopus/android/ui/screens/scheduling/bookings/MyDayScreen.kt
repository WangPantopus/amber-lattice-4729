@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.scheduling.bookings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.scheduling.availability.A3DatePickerDialog
import app.pantopus.android.ui.screens.scheduling.business.BizCard
import app.pantopus.android.ui.screens.scheduling.business.BizChevron
import app.pantopus.android.ui.screens.scheduling.business.BizRowDivider
import app.pantopus.android.ui.screens.scheduling.business.BizTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay

private const val READ_AGAIN_MS = 60_000L
private const val LOADING_ROWS = 3

/**
 * My day, opened from a business's Bookings: the person's own visits and other busy time on one day, the next visit, and
 * the way to mark time busy.
 */
@Composable
fun MyDayScreen(
    businessName: String?,
    onBack: () -> Unit,
    onNavigate: (String) -> Unit,
    viewModel: MyDayViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var picksDay by remember { mutableStateOf(false) }
    LaunchedEffect(lifecycle, state.day, state.zone) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                viewModel.read()
                delay(READ_AGAIN_MS)
            }
        }
    }
    AppLeftEffect(viewModel::clear)
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("scheduling.myDay")) {
        BizTopBar(title = "My day", onBack = onBack, trailing = { RefreshButton(viewModel::refresh) })
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.s3),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            DayBar(state, businessName, viewModel, onPick = { picksDay = true })
            val open: (MyDayRow) -> Unit = { row -> viewModel.visitRoute(row)?.let(onNavigate) }
            when (val phase = state.phase) {
                MyDayPhase.Loading -> LoadingDay()
                is MyDayPhase.Loaded -> Schedule(phase.day, state, open)
                MyDayPhase.Denied -> MyDayProblem("You don't have access to this team's schedule.", viewModel::refresh)
                MyDayPhase.Failed ->
                    MyDayProblem("We couldn't load your day. Check your connection and try again.", viewModel::refresh)
            }
            state.upcoming?.let { NextVisit(it, state, open) }
            if (state.phase != MyDayPhase.Denied && state.phase != MyDayPhase.Failed) {
                BusyTimeRow { onNavigate(viewModel.busyRoute()) }
            }
        }
    }
    if (picksDay) {
        A3DatePickerDialog(initial = state.day, onPick = viewModel::show, onDismiss = { picksDay = false })
    }
}

/** When the app is left, not when another page covers this one or the phone is turned. */
@Composable
internal fun AppLeftEffect(onLeft: () -> Unit) {
    val activity = LocalContext.current.activity()
    val left by rememberUpdatedState(onLeft)
    DisposableEffect(activity) {
        val lifecycle = (activity as? LifecycleOwner)?.lifecycle
        val observer =
            LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_STOP && activity?.isChangingConfigurations == false) left()
            }
        lifecycle?.addObserver(observer)
        onDispose { lifecycle?.removeObserver(observer) }
    }
}

private tailrec fun android.content.Context.activity(): android.app.Activity? =
    when (this) {
        is android.app.Activity -> this
        is android.content.ContextWrapper -> baseContext.activity()
        else -> null
    }

// ─── The day ──────────────────────────────────────────────────────────────────

@Composable
private fun RefreshButton(onClick: () -> Unit) {
    Box(
        modifier = Modifier.size(34.dp).clip(CircleShape).clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.RefreshCw,
            contentDescription = "Refresh day",
            size = 18.dp,
            tint = PantopusColors.appTextSecondary,
        )
    }
}

/** Which business this is. */
@Composable
internal fun MyDayBusinessName(name: String?) {
    if (name.isNullOrBlank()) return
    Text(
        text = name,
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.businessBg)
                .padding(horizontal = Spacing.s2, vertical = Spacing.s1),
        color = PantopusColors.business,
        fontSize = 12.sp,
        fontWeight = FontWeight.SemiBold,
    )
}

@Composable
private fun DayBar(
    state: MyDayUiState,
    businessName: String?,
    viewModel: MyDayViewModel,
    onPick: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        MyDayBusinessName(businessName)
        Text(
            text = state.loaded?.summary ?: "Your confirmed visits here and other time marked busy.",
            color = PantopusColors.appTextSecondary,
            fontSize = 13.sp,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalAlignment = Alignment.CenterVertically) {
            DayArrow(PantopusIcon.ChevronLeft, "Previous day") { viewModel.move(-1) }
            Box(
                modifier =
                    Modifier
                        .weight(1f)
                        .dayControl()
                        .clickable(role = Role.Button, onClickLabel = "Open the month", onClick = onPick)
                        .padding(Spacing.s2)
                        .testTag("scheduling.myDay.date"),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = MyDayTime.name(state.day),
                    color = PantopusColors.appText,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.Center,
                )
            }
            DayArrow(PantopusIcon.ChevronRight, "Next day") { viewModel.move(1) }
        }
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.heightIn(min = 44.dp)) {
            Text(
                text = MyDayTime.zoneName(state.zone),
                modifier = Modifier.weight(1f),
                color = PantopusColors.appTextMuted,
                fontSize = 12.sp,
            )
            if (state.day != state.today) TextLink("Today", "scheduling.myDay.today", viewModel::showToday)
        }
    }
}

@Composable
private fun Modifier.dayControl(): Modifier {
    val shape = RoundedCornerShape(Radii.lg)
    return heightIn(min = 44.dp).clip(shape).background(PantopusColors.appSurface).border(1.dp, PantopusColors.appBorder, shape)
}

@Composable
private fun DayArrow(
    icon: PantopusIcon,
    label: String,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier.widthIn(min = 44.dp).dayControl().clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = icon, contentDescription = label, size = 20.dp, tint = PantopusColors.appText)
    }
}

@Composable
private fun TextLink(
    text: String,
    tag: String,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(Radii.md))
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s2)
                .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Text(text = text, color = PantopusColors.primary600, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

/** Over a business's bookings, for everybody on its team. */
@Composable
internal fun MyDayLink(onClick: () -> Unit) = TextLink("My day", "scheduling.bookingsInbox.myDay", onClick)

// ─── The schedule and what stands under it ────────────────────────────────────

@Composable
private fun LoadingDay() {
    BizCard(modifier = Modifier.clearAndSetSemantics { contentDescription = "Loading your day" }) {
        repeat(LOADING_ROWS) { place ->
            if (place > 0) BizRowDivider()
            Row(
                modifier = Modifier.padding(vertical = Spacing.s3),
                horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Shimmer(width = 64.dp, height = 14.dp)
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    Shimmer(width = 140.dp, height = 14.dp)
                    Shimmer(width = 90.dp, height = 11.dp)
                }
            }
        }
    }
}

@Composable
private fun Schedule(
    day: MyDay,
    state: MyDayUiState,
    onOpen: (MyDayRow) -> Unit,
) {
    BizCard {
        if (day.rows.isEmpty()) {
            Text(
                text = "No confirmed visits or busy time to show for this day.",
                modifier = Modifier.padding(vertical = Spacing.s4),
                color = PantopusColors.appTextSecondary,
                fontSize = 14.sp,
            )
        }
        day.rows.forEachIndexed { place, row ->
            if (place > 0) BizRowDivider()
            ScheduleRow(row, day, tag = (if (state.isLaterDay) "First" else "Next").takeIf { row.id == state.upcoming?.id }, onOpen)
        }
    }
}

@Composable
private fun ScheduleRow(
    row: MyDayRow,
    day: MyDay,
    tag: String?,
    onOpen: (MyDayRow) -> Unit,
) {
    val opens =
        if (row.visit == null) {
            Modifier.semantics(mergeDescendants = true) {}
        } else {
            Modifier
                .clickable(role = Role.Button, onClickLabel = "Open the visit") { onOpen(row) }
                .testTag("scheduling.myDay.visit.${row.id}")
        }
    Row(
        modifier = Modifier.fillMaxWidth().then(opens).heightIn(min = 48.dp).padding(vertical = Spacing.s3),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = MyDayTime.clock(row.start, day.date, day.zone),
            modifier = Modifier.widthIn(min = 72.dp, max = 110.dp),
            color = if (tag == null) PantopusColors.appText else PantopusColors.primary600,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(text = row.title, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Text(
                text = "Until ${MyDayTime.clock(row.end, day.date, day.zone)}",
                color = PantopusColors.appTextSecondary,
                fontSize = 12.5.sp,
            )
        }
        tag?.let { Tag(it) }
        if (row.visit != null) BizChevron()
    }
}

@Composable
private fun Tag(text: String) {
    Text(
        text = text,
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.primary50)
                .padding(horizontal = Spacing.s2, vertical = Spacing.s1),
        color = PantopusColors.primary700,
        fontSize = 12.sp,
        fontWeight = FontWeight.SemiBold,
    )
}

@Composable
private fun NextVisit(
    row: MyDayRow,
    state: MyDayUiState,
    onOpen: (MyDayRow) -> Unit,
) {
    BizCard {
        Column(
            modifier = Modifier.padding(vertical = Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Tag(if (state.isLaterDay) "First visit" else "Next visit")
            Text(
                text = MyDayTime.range(row, state.day, state.zone),
                color = PantopusColors.appText,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
            )
            Text(text = "${row.title}, ${MyDayTime.length(row)}", color = PantopusColors.appTextSecondary, fontSize = 14.sp)
            GhostButton(
                title = if (state.isLaterDay) "Open first visit" else "Open next visit",
                onClick = { onOpen(row) },
                modifier = Modifier.fillMaxWidth().testTag("scheduling.myDay.openNext"),
            )
        }
    }
}

@Composable
private fun BusyTimeRow(onClick: () -> Unit) {
    val shape = RoundedCornerShape(Radii.xl)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(Spacing.s4)
                .testTag("scheduling.myDay.addBusy"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.CalendarPlus,
            contentDescription = null,
            size = 20.dp,
            tint = PantopusColors.primary600,
        )
        Text(
            text = "Add busy time",
            modifier = Modifier.weight(1f),
            color = PantopusColors.appText,
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
        )
        BizChevron()
    }
}

/** What went wrong, in the place of what can't be shown. */
@Composable
internal fun MyDayProblem(
    text: String,
    onRetry: () -> Unit,
) {
    BizCard(modifier = Modifier.testTag("scheduling.myDay.problem")) {
        Column(
            modifier = Modifier.padding(vertical = Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(text = text, color = PantopusColors.appText, fontSize = 14.sp)
            GhostButton(title = "Try again", onClick = onRetry, modifier = Modifier.fillMaxWidth())
        }
    }
}
