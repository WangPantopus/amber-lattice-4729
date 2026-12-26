@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.inbox.conversation.ai

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.WhatYouAllow
import app.pantopus.android.ui.screens.inbox.conversation.ChatAIActionCard
import app.pantopus.android.ui.screens.inbox.conversation.ChatAICardAction
import app.pantopus.android.ui.screens.inbox.conversation.ChatAICardLine
import app.pantopus.android.ui.screens.inbox.conversation.ChatAICardRun
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import kotlinx.coroutines.delay
import java.time.Duration
import java.time.Instant

/** What a value ends in where nobody said it (`services/ai/dealTools.js`, understood). */
private const val SUGGESTED = ", my suggestion"

/**
 * One sentence, one card, one tap (drawing 85): what was understood, the whole permission, and the button. Nothing starts from the
 * chat's words, only from the button, and only what stands here.
 */
@Composable
internal fun DealStartCard(
    card: ChatAIActionCard,
    onStart: (ChatAICardAction) -> Unit,
    onOpenLink: (String) -> Unit,
    canOpen: (String) -> Boolean,
    viewModel: DealStartViewModel = hiltViewModel(),
) {
    val deal = card.deal ?: return
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val run = card.runs[ChatAIActionCard.CARD_SCOPE]
    val failed = run as? ChatAICardRun.Failed
    val isOver = card.runsOut() || card.id in ui.over || failed?.isOver == true
    val waits = card.isRunning || ui.opening != null
    val adjust = { viewModel.adjust(card, onOpenLink) }
    val canChange = online && !waits && run !is ChatAICardRun.Done
    Column(modifier = Modifier.fillMaxWidth().testTag("dealStart"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (deal.lead.isNotBlank()) DealNote(deal.lead)
            DealHeading(card.title)
        }
        if (card.lines.isNotEmpty()) {
            val onChange = adjust.takeIf { canChange && !isOver }
            DealRowsCard(Modifier.testTag("dealStart.lines"), card.lines.map { line -> { UnderstoodRow(line, onChange) } })
        }
        WhatYouAllow(deal, settled = true, ends = deal.endsLine, also = deal.privateLine)
        card.note?.let { DealNote(it) }
        (ui.problems[card.id] ?: failed?.message?.takeIf { !isOver })?.let { DealProblem(it, Modifier.testTag("dealStart.problem")) }
        if (run is ChatAICardRun.Done) {
            Started(card.actions.firstOrNull { it.id == run.actionId }?.doneLabel, run.link?.takeIf(canOpen), onOpenLink)
        } else {
            if (!online) DealNote(DealWords.OFFLINE)
            val main = card.mainButton(isOver, onStart, adjust) { viewModel.review(deal, opensSheet = false, onOpenLink) }
            CardButtons(
                main,
                enabled = canChange,
                busy = run is ChatAICardRun.Running || (isOver && ui.opening == card.id),
                adjustLabel = deal.adjustLabel.takeIf { !isOver },
                onAdjust = adjust,
            )
        }
    }
}

@Composable
private fun CardButtons(
    main: MainButton?,
    enabled: Boolean,
    busy: Boolean,
    /** Null once the card is over: its one button leads to the same sheet then. */
    adjustLabel: String?,
    onAdjust: () -> Unit,
) = Column {
    main?.let {
        val place = Modifier.fillMaxWidth().testTag(it.tag)
        CareButton(it.label, it.onClick, place, kind = CareButtonKind.Filled, enabled = enabled, busy = busy)
    }
    adjustLabel?.let {
        CareTextAction("$it ›", onAdjust, Modifier.fillMaxWidth().testTag("dealStart.adjust"), enabled, saidAs = it)
    }
}

private class MainButton(val label: String, val tag: String, val onClick: () -> Unit)

/** Its own button; "Look at it again" once the card doesn't hold; or the way to the composer, for a task that isn't posted yet. */
private fun ChatAIActionCard.mainButton(
    isOver: Boolean,
    onStart: (ChatAICardAction) -> Unit,
    onAgain: () -> Unit,
    onReview: () -> Unit,
): MainButton? {
    val action = actions.firstOrNull()
    val task = deal?.task
    return when {
        isOver -> MainButton(AGAIN, "dealStart.again", onAgain)
        action != null -> MainButton(action.label, "dealStart.start") { onStart(action) }
        task != null -> MainButton(task.label, "dealStart.review", onReview)
        else -> null
    }
}

private const val AGAIN = "Look at it again"

/** Whether its time is up, also while somebody looks at it. */
@Composable
private fun ChatAIActionCard.runsOut(): Boolean {
    var over by remember(id, expiresAt, expiredOnServer) { mutableStateOf(isExpired()) }
    LaunchedEffect(id, expiresAt, expiredOnServer) {
        val left = expiresAt?.let { Duration.between(Instant.now(), it).toMillis() } ?: return@LaunchedEffect
        if (left > 0) delay(left + 1)
        over = isExpired()
    }
    return over
}

/** A thing that was understood. What nobody said is marked as Pantopus's, and a tap changes it. */
@Composable
private fun UnderstoodRow(
    line: ChatAICardLine,
    onChange: (() -> Unit)?,
) {
    val change = onChange.takeIf { line.value.endsWith(SUGGESTED) }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .then(if (change != null) Modifier.clickable(role = Role.Button, onClickLabel = "Change", onClick = change) else Modifier)
                .semantics(mergeDescendants = true) {}
                .heightIn(min = if (change != null) 48.dp else 0.dp)
                .padding(horizontal = 14.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(line.label, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
            Text(line.value, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        }
        if (change != null) {
            Text("Change", fontSize = 14.sp, lineHeight = 19.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary600)
        }
    }
}

/** On, as the server said. */
@Composable
private fun Started(
    label: String?,
    link: String?,
    onOpenLink: (String) -> Unit,
) = Row(
    modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }.testTag("dealStart.done"),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(8.dp),
) {
    PantopusIconImage(PantopusIcon.CheckCircle, null, size = 20.dp, tint = PantopusColors.success)
    Text(
        label ?: "On",
        fontSize = 16.sp,
        lineHeight = 21.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.success,
        modifier = Modifier.weight(1f),
    )
    link?.let { CareTextAction("See it ›", { onOpenLink(it) }, Modifier.testTag("dealStart.open"), saidAs = "See it") }
}
