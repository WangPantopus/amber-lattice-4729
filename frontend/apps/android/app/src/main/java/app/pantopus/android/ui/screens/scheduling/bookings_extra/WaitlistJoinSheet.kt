@file:Suppress(
    "PackageNaming",
    "LongMethod",
    "LongParameterList",
    "TooManyFunctions",
    "CyclomaticComplexMethod",
    "LargeClass",
    "MatchingDeclarationName",
)
@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.screens.scheduling.bookings_extra

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.scheduling.WaitlistOfferQuery
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.scheduling.resources.ResourceTimePickerDialog
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

const val WAITLIST_JOIN_TAG = "scheduling.waitlistJoin"

private val dateLabel = DateTimeFormatter.ofLocalizedDate(FormatStyle.FULL)
private val timeLabel = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT)
private const val INITIAL_FINISH_HOUR = 18

@Composable
internal fun WaitlistJoinSheet(
    args: WaitlistJoinArgs,
    accent: Color,
    onDismiss: () -> Unit,
    viewModel: WaitlistJoinViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(args) { viewModel.start(args) }
    if (state.args != args) return
    ModalBottomSheet(
        onDismissRequest = {
            // System Back can already have hidden the sheet. Remove its modal window too.
            // The waitlist view model keeps the in-flight request and its eventual receipt.
            if (!viewModel.state.value.joining) viewModel.setConsent(false)
            onDismiss()
        },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.sheetKeyboardRules().testTag(WAITLIST_JOIN_TAG),
    ) {
        if (state.stopped || state.unconfirmed) {
            Column(modifier = Modifier.fillMaxWidth().padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                state.error?.let { ExtrasInlineError(message = it) }
                if (!state.unconfirmed) {
                    Text("Reopen the booking page to start again.", style = ExtrasType.body13, color = PantopusColors.appText)
                }
                GhostButton(title = "Done", onClick = onDismiss, modifier = Modifier.fillMaxWidth())
            }
        } else if (state.didJoin) {
            JoinedConfirmation(args, state, onDismiss)
        } else {
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = Spacing.s4, vertical = Spacing.s2),
                verticalArrangement = Arrangement.spacedBy(Spacing.s4),
            ) {
                FullyBookedPill()
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                    Text(text = "Join the waitlist", style = ExtrasType.header, color = PantopusColors.appText)
                    Text(text = args.serviceLabel, style = PantopusTextStyle.body, color = PantopusColors.appText)
                    val price = args.listedPrice?.let { "Full price $it" } ?: "Price not listed"
                    Text(text = "${args.hostName} · $price", style = ExtrasType.body13, color = PantopusColors.appTextSecondary)
                }
                LabeledField("Which times would work?") {
                    Text(text = args.day.format(dateLabel), style = PantopusTextStyle.body, color = PantopusColors.appText)
                    TimezoneChip(label = args.timezone)
                    TimeChoice("Start from", state.start, state.start, state.editable, viewModel::setStart)
                    TimeChoice("Finish by", state.finish, LocalTime.of(INITIAL_FINISH_HOUR, 0), state.editable, viewModel::setFinish)
                    if (state.editable) state.windowError?.let { ExtrasInlineError(message = it) }
                }
                if (args.provider == null) {
                    LabeledField("Your name (optional)") {
                        ExtrasInputField(
                            value = state.name,
                            onValueChange = viewModel::setName,
                            placeholder = "Full name",
                            leadingIcon = PantopusIcon.User,
                            accent = accent,
                        )
                    }
                    LabeledField(if (state.signedIn) "Account email" else "Email") {
                        if (state.signedIn) {
                            Text(state.email, style = PantopusTextStyle.body, color = PantopusColors.appText)
                        } else {
                            ExtrasInputField(
                                value = state.email,
                                onValueChange = viewModel::setEmail,
                                placeholder = "For a notice if a time opens",
                                leadingIcon = PantopusIcon.Mail,
                                accent = accent,
                                keyboardType = KeyboardType.Email,
                            )
                        }
                        state.contactError?.let { ExtrasInlineError(message = it) }
                    }
                }
                Text(
                    text = "Others may hear too. An opening isn't guaranteed. Nothing is held, booked or charged when you join.",
                    style = ExtrasType.body13,
                    color = PantopusColors.appTextSecondary,
                )
                Row(
                    modifier =
                        Modifier.fillMaxWidth().toggleable(
                            value = state.consent,
                            enabled = state.editable,
                            role = Role.Checkbox,
                            onValueChange = viewModel::setConsent,
                        ),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    Checkbox(checked = state.consent, onCheckedChange = null, enabled = state.editable)
                    Text(
                        text = args.consent,
                        style = PantopusTextStyle.small,
                        color = PantopusColors.appText,
                    )
                }
                state.error?.let { ExtrasInlineError(message = it) }
                PrimaryButton(
                    title = "Join the waitlist",
                    onClick = { viewModel.join(args) },
                    modifier = Modifier.fillMaxWidth().padding(bottom = Spacing.s4),
                    isLoading = state.joining,
                    isEnabled = state.canJoin,
                )
            }
        }
    }
}

@Composable
private fun TimeChoice(
    label: String,
    time: LocalTime?,
    initial: LocalTime,
    enabled: Boolean,
    onSelect: (LocalTime) -> Unit,
) {
    var picking by remember { mutableStateOf(false) }
    GhostButton(
        title = "$label · " + (time?.format(timeLabel) ?: "Choose a time"),
        onClick = { picking = true },
        modifier = Modifier.fillMaxWidth(),
        isEnabled = enabled,
    )
    if (picking) {
        ResourceTimePickerDialog(
            initial = time ?: initial,
            onSelect = {
                onSelect(it)
                picking = false
            },
            onDismiss = { picking = false },
        )
    }
}

@Composable
private fun LabeledField(
    label: String,
    content: @Composable () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        ExtrasOverline(label)
        content()
    }
}

@Composable
private fun FullyBookedPill() {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.warningBg)
                .border(1.dp, PantopusColors.warningLight, RoundedCornerShape(Radii.pill))
                .padding(horizontal = Spacing.s3, vertical = Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(icon = PantopusIcon.UsersRound, contentDescription = null, size = 13.dp, tint = PantopusColors.warning)
        Text(text = "No open times", style = PantopusTextStyle.caption, fontWeight = FontWeight.SemiBold, color = PantopusColors.warning)
    }
}

@Composable
private fun TimezoneChip(label: String) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.appSurfaceSunken)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(icon = PantopusIcon.Globe, contentDescription = null, size = 13.dp, tint = PantopusColors.appTextSecondary)
        Text(text = label, style = PantopusTextStyle.caption, fontWeight = FontWeight.Medium, color = PantopusColors.appTextStrong)
    }
}

@Composable
private fun JoinedConfirmation(
    args: WaitlistJoinArgs,
    state: WaitlistJoinUiState,
    onDone: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = Spacing.s4, vertical = Spacing.s6),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            modifier =
                Modifier
                    .size(74.dp)
                    .clip(CircleShape)
                    .background(PantopusColors.successBg)
                    .border(1.dp, PantopusColors.successLight, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = PantopusIcon.Check, contentDescription = null, size = 34.dp, tint = PantopusColors.success)
        }
        Text(
            text = "Waitlist request received",
            style = ExtrasType.header.copy(fontSize = 17.5.sp),
            color = PantopusColors.appText,
            textAlign = TextAlign.Center,
        )
        Text(
            text =
                args.serviceLabel + " · " + args.hostName + "\n" +
                    args.day.format(dateLabel) + " · " + args.timezone + "\n" +
                    state.start.format(timeLabel) + " – " + state.finish?.format(timeLabel),
            style = PantopusTextStyle.small,
            color = PantopusColors.appText,
            textAlign = TextAlign.Center,
        )
        Text(
            text = "You asked for a notice if a time opens. This request didn't book or hold a time.",
            style = ExtrasType.body13,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
        )
        GhostButton(
            title = "Done",
            onClick = onDone,
            modifier = Modifier.fillMaxWidth().padding(top = Spacing.s2, bottom = Spacing.s4),
        )
    }
}

private const val CLOCK_TICK_MS = 60_000L

@Composable
internal fun WaitlistOfferChoice(
    query: WaitlistOfferQuery,
    provider: String,
    taken: Boolean,
    timezone: String,
    onWaiting: (Boolean) -> Unit,
    viewModel: WaitlistOfferViewModel = hiltViewModel(),
) {
    DisposableEffect(query) {
        viewModel.open(query)
        onDispose { viewModel.close(query) }
    }
    val observed by viewModel.state.collectAsStateWithLifecycle()
    val current = observed?.takeIf { it.request == query }
    LaunchedEffect(current) {
        onWaiting(current?.saving == true || current?.receipt?.waiting == true || current?.uncertain == true)
    }
    if (current == null) return
    if (current.uncertain) {
        Text("We couldn't confirm your request. Check Waiting in My bookings before trying again.")
        return
    }
    val receipt = current.receipt ?: return
    val end = Instant.parse(receipt.to)
    val start = Instant.parse(query.start)
    val label = DateTimeFormatter.ofPattern("EEE, MMM d · h:mm a z").withZone(ZoneId.of(timezone))
    var now by remember(query) { mutableStateOf(Instant.now()) }
    LaunchedEffect(query) {
        while (true) {
            delay(CLOCK_TICK_MS)
            now = Instant.now()
        }
    }
    val open = !taken && start.isAfter(now)
    when {
        end.isBefore(now.plusSeconds(query.minutes.toLong() * SECONDS_PER_VISIT_MINUTE)) ->
            Text("Your waitlist window ended. Nothing was booked.")
        receipt.waiting -> Text("You're still on the list for $provider until ${label.format(end)}.")
        else -> {
            val title = if (open) "An opening with $provider" else "This opening is no longer available"
            Text(title, style = PantopusTextStyle.body, color = PantopusColors.appText)
            Text("${label.format(start)} · ${query.minutes} min")
            Text("You can keep waiting for $provider until ${label.format(end)}. Nothing is held or booked.")
            GhostButton(
                title = if (open) "No, stay on the list" else "Stay on the list",
                onClick = { viewModel.stay(current) },
                modifier = Modifier.fillMaxWidth().testTag("opening.stay"),
            )
        }
    }
}

private const val SECONDS_PER_VISIT_MINUTE = 60L
