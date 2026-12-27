package app.pantopus.android.ui.screens.dispatch

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.dispatch.CrewDayDto
import app.pantopus.android.ui.components.FutureDateTimePickerDialogs
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.place.components.PlaceIconTile
import app.pantopus.android.ui.screens.place.components.PlaceTileTone
import app.pantopus.android.ui.screens.place.components.placeSurface
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import java.time.format.DateTimeFormatter
import java.util.Locale

// Sub-Wave 2B on the ask (Track A, addendum `ta-core` 2B.3, 2B.4, 2B.7): asking people privately for a free favor or
// paid help (a count only, never who), and Crew Days. Everything here is drawn only from what the draft answered.

/** How long the help is wanted for, in hours. */
private val HOURS = listOf(1, 2, 3, 4)

/** "4 people near you can help" ("10+" above 10): the count only, never who (D2-INV-3). */
private fun peopleWords(count: Int): String =
    when {
        count >= COUNT_CAP -> "10+ people near you can help"
        count == 1 -> "1 person near you can help"
        else -> "$count people near you can help"
    }

private const val COUNT_CAP = 10

/** Asking people: who can help (a count), when, the offer for paid help, and one button. */
@Composable
internal fun PeopleCard(
    ui: DispatchAskUi,
    viewModel: DispatchAskViewModel,
) {
    val count = ui.people?.eligibleCount ?: return
    val paid = ui.peopleRoute == DispatchAskUi.ROUTE_PAID
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatchAsk.people"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            PlaceIconTile(icon = PantopusIcon.Users, tone = PlaceTileTone.SKY)
            Column(modifier = Modifier.weight(1f)) {
                Text(peopleWords(count), fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                Text(
                    if (paid) {
                        "Paid help. You set the amount; it's held on your card now, and charged when you confirm the work. " +
                            "If you don't answer or report a problem within three days after it's marked done, it counts as confirmed."
                    } else {
                        "A free favor. We ask them privately, and the first who can, helps."
                    },
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
        WhenField(ui, viewModel)
        if (paid) {
            PantopusTextField(
                label = "Your offer (dollars)",
                value = ui.offer,
                onValueChange = viewModel::setOffer,
                placeholder = "Amount, e.g. 40",
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                fieldTestTag = "dispatchAsk.offer",
                modifier = Modifier.fillMaxWidth(),
            )
            ui.draft?.priceHint?.text?.takeIf { it.isNotBlank() }?.let {
                Text(it, fontSize = 12.5.sp, color = PantopusColors.appTextSecondary, modifier = Modifier.testTag("dispatchAsk.priceHint"))
            }
        }
        PrimaryButton(
            title = if (paid) "Hold it on my card and ask" else "Ask people near you",
            onClick = viewModel::askPeople,
            isLoading = ui.sending,
            modifier = Modifier.fillMaxWidth().testTag("dispatchAsk.people.ask"),
        )
        PrivacyLine("They see your area, your words and the time. Your name and address show only to the one who helps.")
    }
}

/** When: the start (date, then time) and how long. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun WhenField(
    ui: DispatchAskUi,
    viewModel: DispatchAskViewModel,
) {
    var picking by rememberSaveable { mutableStateOf(false) }
    val format = DateTimeFormatter.ofPattern("EEE MMM d, h:mm a", Locale.US)
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clickable(role = Role.Button) { picking = true }
                    .testTag("dispatchAsk.when"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            PantopusIconImage(PantopusIcon.CalendarDays, null, size = 18.dp, tint = PantopusColors.appTextSecondary)
            Text(
                ui.start?.let { format.format(it) } ?: "Choose when",
                fontSize = 15.sp,
                fontWeight = FontWeight.Medium,
                color = if (ui.start == null) PantopusColors.primary600 else PantopusColors.appText,
                modifier = Modifier.weight(1f),
            )
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            HOURS.forEach { h ->
                AccessChip(if (h == 1) "1 hour" else "$h hours", ui.hours == h, "dispatchAsk.hours.$h") { viewModel.setHours(h) }
            }
        }
    }
    if (picking) {
        FutureDateTimePickerDialogs(
            initial = ui.start,
            onPicked = {
                viewModel.setStart(it)
                picking = false
            },
            onDismiss = { picking = false },
        )
    }
}

/** A crew already coming near the person: one tap joins its day (never which homes or how many). */
@Composable
internal fun CrewDayJoinCard(
    crew: CrewDayDto,
    busy: Boolean,
    onJoin: () -> Unit,
) {
    val name = crew.business?.name?.takeIf { it.isNotBlank() } ?: return
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatchAsk.crewDay"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            PlaceIconTile(icon = PantopusIcon.Truck, tone = PlaceTileTone.SKY)
            Column(modifier = Modifier.weight(1f)) {
                Text("Join $name's Crew Day", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                (crew.text?.takeIf { it.isNotBlank() } ?: windowText(crew.window))?.let {
                    Text(it, fontSize = 13.sp, color = PantopusColors.appTextSecondary)
                }
            }
        }
        Text(
            "They quote your home on its own. You approve your own price, and pay only for your home.",
            fontSize = 12.5.sp,
            lineHeight = 17.sp,
            color = PantopusColors.appTextSecondary,
        )
        PrimaryButton(
            title = "Ask to join",
            onClick = onJoin,
            isLoading = busy,
            modifier = Modifier.fillMaxWidth().testTag("dispatchAsk.crewDay.join"),
        )
    }
}

/** With one business picked for work that needs no licence: let others near you join its day. */
@Composable
internal fun CrewDayOption(
    ui: DispatchAskUi,
    viewModel: DispatchAskViewModel,
) {
    if (ui.picked.size != 1) return
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.testTag("dispatchAsk.crewDayOption")) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clickable(role = Role.Checkbox) { viewModel.setCrewDay(!ui.crewDay) },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("Make it a Crew Day", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                Text(
                    "One day within the next 5 days. Others near you can join it; each home gets its own quote.",
                    fontSize = 12.5.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
            CheckMark(ui.crewDay)
        }
        if (ui.crewDay) WhenField(ui, viewModel)
    }
}

/** 2C: the two other doors under the ask: putting something up, and looking for something to buy or borrow. */
@Composable
internal fun GoodsDoors(
    onSell: (() -> Unit)?,
    onLookFor: (() -> Unit)?,
) {
    if (onSell == null && onLookFor == null) return
    Column(modifier = Modifier.fillMaxWidth().placeSurface().padding(horizontal = 14.dp).testTag("dispatchAsk.goodsDoors")) {
        onSell?.let {
                open ->
            DoorRow(
                PantopusIcon.Tag,
                "Sell, rent out or give away something",
                "Snap a photo; people nearby who want one are told privately.",
                "dispatchAsk.sell",
                open,
            )
        }
        if (onSell != null && onLookFor != null) app.pantopus.android.ui.screens.place.detail.TodayHairline()
        onLookFor?.let {
                open ->
            DoorRow(
                PantopusIcon.Search,
                "Looking for something?",
                "To buy, rent or borrow from someone near you.",
                "dispatchAsk.lookFor",
                open,
            )
        }
    }
}

@Composable
private fun DoorRow(
    icon: PantopusIcon,
    title: String,
    line: String,
    tag: String,
    onOpen: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .clickable(role = Role.Button, onClick = onOpen)
                .padding(vertical = 12.dp)
                .testTag(
                    tag,
                ),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        PlaceIconTile(icon = icon, tone = PlaceTileTone.SKY)
        Column(modifier = Modifier.weight(1f)) {
            Text(title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            Text(line, fontSize = 12.5.sp, color = PantopusColors.appTextSecondary)
        }
        PantopusIconImage(PantopusIcon.ChevronRight, null, size = 16.dp, tint = PantopusColors.appTextMuted)
    }
}
