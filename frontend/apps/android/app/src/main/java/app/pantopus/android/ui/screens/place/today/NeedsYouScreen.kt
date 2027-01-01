package app.pantopus.android.ui.screens.place.today

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.ai.AINeedsTodayItemDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareButtons
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTile
import app.pantopus.android.ui.components.RefreshOnStoreChange
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.components.wordyLabels
import app.pantopus.android.ui.screens.away.AtHomeLine
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/**
 * Everything that needs the person, by when (`taken_care_of`; contract section 3): the page behind "2 more, next by 7:40".
 * The order, the headings and the sentences are the server's. A row whose one button only opens something is that
 * button; any other opens in place to show them.
 */
@Composable
fun NeedsYouScreen(
    onBack: () -> Unit,
    /** Today's own calendar has the pickup days: back to it, with them in view. */
    onPickupDays: () -> Unit,
    onOpenLink: (String) -> Unit,
    plan: NeedsPlanWays,
    viewModel: NeedsNowViewModel = hiltViewModel(),
) {
    val needs = viewModel.needs
    val state by needs.state.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val actions =
        rememberNeedsYouActions(
            needs,
            onPickupDays = {
                needs.askPickupDays()
                onPickupDays()
            },
            onOpenLink = onOpenLink,
            plan = plan,
        )
    LifecycleResumeEffect(needs) {
        needs.appeared()
        onPauseOrDispose {}
    }
    SendDoneOnLeaving(needs)
    RefreshOnStoreChange { needs.recheck() }
    var open by rememberSaveable { mutableStateOf<String?>(null) }

    Box(modifier = Modifier.fillMaxSize().restsAfterAChange(needs).testTag("needsYou.page")) {
        CarePage(
            title = "Needs you",
            onBack = onBack,
            // The server's own count, until this app has taken something off its list.
            subtitle = state.answer?.pageLine?.takeUnless { state.tookAway },
            pull = rememberCarePull(state.refreshing, needs::pull),
        ) {
            val answer = state.answer
            pageAgeWords(state.refreshing, state.fetchedAt, online)?.let { UpdatingLine(it, turning = online) }
            when {
                answer == null && !state.failed && online -> repeat(2) { CareRowsPlaceholder(rows = 3) }
                answer == null || (answer.state == SimplerToday.PARTIAL && state.items.isEmpty()) ->
                    NeedsYouUncheckedCard(
                        NeedsYouUncheckedUi(
                            answer?.problem?.title ?: SimplerToday.COULDNT_CHECK,
                            answer?.problem?.line ?: SimplerToday.COULDNT_CHECK_WORDS,
                            "Try again",
                            state.refreshing,
                            needs::pull,
                        ),
                    )
                else -> {
                    NeedsYouGroups(state, actions, online, open) { id -> open = id.takeIf { it != open } }
                    if (state.items.isEmpty()) {
                        answer.quiet?.let { NeedsYouNow(NeedsYouNowUi.Quiet(it.title, it.line)) }
                        // While something at home is open the server says no "You're all set": the line about home stands here.
                        state.away?.takeIf { answer.quiet == null }?.let { AtHomeLine(it, actions::openLink) }
                    }
                    answer.elsewhere?.line?.let {
                        Text(it, fontSize = 15.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
                    }
                    if (answer.state == SimplerToday.PARTIAL) {
                        NeedsYouUncheckedLine(
                            NeedsYouUncheckedUi(SimplerToday.COULDNT_CHECK_ALL, null, "Try again", state.refreshing, needs::pull),
                        )
                    }
                }
            }
        }
        NeedsNowToasts(needs, Modifier.align(Alignment.BottomCenter).padding(bottom = 24.dp))
    }
}

/** The items under the server's headings, in the server's order; one it gave no heading for stands last without one. */
@Composable
private fun NeedsYouGroups(
    state: NeedsNowState,
    actions: NeedsYouActions,
    online: Boolean,
    open: String?,
    onToggle: (String) -> Unit,
) {
    val titles = state.answer?.groups.orEmpty()
    val known = titles.map { it.key }.toSet()
    val groups =
        titles.map {
            it.title to
                state.items.filter {
                        item ->
                    item.group == it.key
                }
        } + (null to state.items.filterNot { it.group in known })
    groups.filter { it.second.isNotEmpty() }.forEach { (title, items) ->
        Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            title?.let {
                Text(
                    it,
                    fontSize = 14.sp,
                    lineHeight = 19.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appTextMuted,
                    modifier = Modifier.padding(horizontal = 2.dp).semantics { heading() },
                )
            }
            CareRows(items) { item ->
                NeedsYouListRow(
                    item,
                    actions.buttons(item, state.busy, online),
                    actions.open(item),
                    open == item.id,
                ) { onToggle(item.id) }
            }
        }
    }
}

@Composable
@Suppress("CyclomaticComplexMethod") // folded or opened, one button or two
private fun NeedsYouListRow(
    item: AINeedsTodayItemDto,
    buttons: List<NeedsYouButtonUi>,
    onOpen: (() -> Unit)?,
    open: Boolean,
    onToggle: () -> Unit,
) {
    // What it is about, and until when: the way it is said on Today.
    val words = listOfNotNull(item.subtitle, item.line).filter { it.isNotBlank() }.joinToString("\n").ifEmpty { null }
    // One button that only opens something is the row itself; one that changes something is always a button of its own.
    if (buttons.size < 2 && buttons.none { it.sends }) {
        CareRow(
            needsNowIcon(item.type),
            needsNowTone(item.type),
            item.title,
            words,
            onOpen ?: buttons.firstOrNull()?.onClick,
            Modifier.testTag("needsYou.row.${item.type}"),
        )
        return
    }
    // Without an "Open" of its own ("Still coming?"), a tap on the opened row opens the plan; the arrow folds it again.
    val opens = onOpen?.takeIf { open && buttons.none { it.key == "open" } }
    Column(modifier = Modifier.fillMaxWidth().animateContentSize()) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clickable(
                        role = Role.Button,
                        onClickLabel = toggleWords(open).takeIf { opens == null } ?: "Open it",
                        onClick = opens ?: onToggle,
                    )
                    .semantics { stateDescription = if (open) "Expanded" else "Collapsed" }
                    .padding(horizontal = 16.dp)
                    .heightIn(min = 56.dp)
                    .padding(vertical = 11.dp)
                    .testTag("needsYou.row.${item.type}"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (!largestText) CareTile(needsNowIcon(item.type), needsNowTone(item.type))
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(item.title, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                if (open && item.line != null) {
                    // Opened, the row says what the lead would, in its order.
                    item.subtitle?.let { Text(it, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary) }
                    Text(item.line, fontSize = 14.sp, lineHeight = 19.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.warning)
                } else {
                    words?.let { Text(it, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary) }
                }
            }
            PantopusIconImage(
                if (open) PantopusIcon.ChevronUp else PantopusIcon.ChevronDown,
                toggleWords(open).takeIf { opens != null },
                Modifier.then(if (opens == null) Modifier else Modifier.clickable(role = Role.Button, onClick = onToggle).padding(15.dp)),
                size = 18.dp,
                tint = PantopusColors.appTextMuted,
            )
        }
        if (open) {
            CareButtons(
                buttons.map { button ->
                    { place ->
                        CareButton(
                            button.label,
                            button.onClick,
                            place.testTag("needsYou.action.${button.key}"),
                            kind = if (button.filled) CareButtonKind.Filled else CareButtonKind.Quiet,
                            enabled = button.enabled,
                            busy = button.busy,
                        )
                    }
                },
                Modifier.padding(start = 16.dp, end = 16.dp, bottom = 14.dp),
                wordy = wordyLabels(buttons.map { it.label }),
            )
        }
    }
}

private fun toggleWords(open: Boolean): String = if (open) "Hide its buttons" else "Show its buttons"
